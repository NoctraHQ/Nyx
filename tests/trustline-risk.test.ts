import { StrKey } from "@stellar/stellar-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock the Horizon client so the default-loader tests stay offline; the
// real retry policy in retry.ts still runs against these responses.
const mocks = vi.hoisted(() => ({
  call: vi.fn(),
  accountId: vi.fn(),
  withTimeout: vi.fn((promise: Promise<unknown>) => promise),
}));

vi.mock("../lib/stellar/client", () => ({
  horizon: {
    accounts: () => ({ accountId: mocks.accountId }),
  },
  withTimeout: mocks.withTimeout,
  MIN_REFRESH_INTERVAL_MS: 10_000,
  HORIZON_TIMEOUT_MS: 15_000,
}));

import {
  TRUSTLINE_RISK_STALE_MS,
  assessTrustlineRisk,
  fetchTrustlineRisk,
  isTrustlineRiskStale,
  type IssuerFlags,
  type TrustlineRiskAccountRecord,
  type TrustlineRiskInput,
  type TrustlineRiskSignalCode,
} from "../lib/stellar/trustline-risk";

const ISSUER = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));
const OWN = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
const NOW = 1_700_000_000_000;

/** All flags known-off except immutable, home domain present: the floor. */
const QUIET_FLAGS: IssuerFlags = {
  auth_required: false,
  auth_revocable: false,
  auth_immutable: true,
  clawback_enabled: false,
};

function assess(overrides: Partial<TrustlineRiskInput> = {}) {
  return assessTrustlineRisk({
    isNative: false,
    issuerFlags: QUIET_FLAGS,
    issuerExistence: "exists",
    homeDomain: "issuer.example",
    ...overrides,
  });
}

function codes(input: Partial<TrustlineRiskInput> = {}): TrustlineRiskSignalCode[] {
  return assess(input).signals.map((s) => s.code);
}

function httpError(status: number): Error {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status },
  });
}

beforeEach(() => {
  mocks.call.mockReset();
  mocks.accountId.mockReset().mockImplementation(() => ({ call: mocks.call }));
  mocks.withTimeout
    .mockReset()
    .mockImplementation((promise: Promise<unknown>) => promise);
});

describe("assessTrustlineRisk: native", () => {
  it("returns no signals and not-applicable, whatever else is passed", () => {
    const result = assessTrustlineRisk({
      isNative: true,
      issuerFlags: {
        auth_required: true,
        auth_revocable: true,
        auth_immutable: false,
        clawback_enabled: true,
      },
      issuerExistence: "not-found",
      homeDomain: null,
      trustlineAuthorization: "unauthorized",
      trustlineClawbackEnabled: true,
      couldNotVerify: true,
    });
    expect(result.overall).toBe("not-applicable");
    expect(result.signals).toEqual([]);
    expect(result.summary).toMatch(/no issuer/i);
  });
});

describe("assessTrustlineRisk: issuer existence", () => {
  it("issuer not found is a distinct high signal, suppressing flag/domain noise", () => {
    const result = assess({
      issuerExistence: "not-found",
      issuerFlags: null,
      homeDomain: undefined,
    });
    expect(result.overall).toBe("high");
    expect(result.signals.map((s) => s.code)).toEqual(["issuer-not-found"]);
    expect(result.signals[0].severity).toBe("high");
    expect(result.signals[0].consequence).toMatch(/copycat|wrong issuer|other network/i);
  });

  it("still reports the user's own trustline state when the issuer is gone", () => {
    const result = assess({
      issuerExistence: "not-found",
      trustlineAuthorization: "unauthorized",
      trustlineClawbackEnabled: true,
    });
    expect(result.overall).toBe("high");
    expect(result.signals.map((s) => s.code)).toEqual([
      "issuer-not-found",
      "trustline-unauthorized",
      "trustline-clawback-enabled",
    ]);
  });

  it("unknown existence is an unknown signal, never safe", () => {
    const result = assess({ issuerExistence: "unknown" });
    expect(result.overall).toBe("unknown");
    expect(codes({ issuerExistence: "unknown" })).toContain("issuer-existence-unknown");
  });

  it("defaults existence to unknown rather than inferring it from flags", () => {
    const result = assessTrustlineRisk({
      isNative: false,
      issuerFlags: QUIET_FLAGS,
      homeDomain: "issuer.example",
    });
    expect(result.overall).toBe("unknown");
  });
});

describe("assessTrustlineRisk: missing flags are unknown, never safe", () => {
  it("null flags produce an unknown verdict", () => {
    const result = assess({ issuerFlags: null });
    expect(result.overall).toBe("unknown");
    expect(result.signals.map((s) => s.code)).toContain("issuer-flags-unknown");
  });

  it("omitted flags produce an unknown verdict", () => {
    const result = assessTrustlineRisk({
      isNative: false,
      issuerExistence: "exists",
      homeDomain: "issuer.example",
    });
    expect(result.overall).toBe("unknown");
    expect(result.signals.map((s) => s.code)).toContain("issuer-flags-unknown");
  });

  it("each individually missing flag is named in an unknown signal", () => {
    for (const missing of [
      "auth_required",
      "auth_revocable",
      "auth_immutable",
      "clawback_enabled",
    ] as const) {
      const flags: IssuerFlags = { ...QUIET_FLAGS };
      delete flags[missing];
      const result = assess({ issuerFlags: flags });
      expect(result.overall).toBe("unknown");
      const signal = result.signals.find((s) => s.code === "issuer-flags-incomplete");
      expect(signal?.severity).toBe("unknown");
      expect(signal?.consequence).toContain(missing);
      expect(signal?.consequence).toMatch(/never as off/i);
    }
  });

  it("does not claim locked-off controls when immutable but flags unverified", () => {
    const result = assess({
      issuerFlags: { auth_immutable: true, auth_required: false },
    });
    expect(result.signals.map((s) => s.code)).not.toContain("flags-immutable");
    expect(result.overall).toBe("unknown");
  });
});

describe("assessTrustlineRisk: flag semantics", () => {
  it("quiet known flags are info-only and explicitly not an endorsement", () => {
    const result = assess();
    expect(result.overall).toBe("info");
    expect(result.signals.map((s) => s.code)).toEqual([
      "flags-immutable",
      "home-domain-present",
    ]);
    expect(result.summary).toMatch(/not an endorsement/i);
    const immutable = result.signals.find((s) => s.code === "flags-immutable");
    expect(immutable?.severity).toBe("info");
    expect(immutable?.consequence).toMatch(/cannot later enable freeze or clawback/i);
    expect(immutable?.consequence).toMatch(/not an endorsement/i);
  });

  it("clawback + revocable is one highest-severity signal with both consequences", () => {
    const result = assess({
      issuerFlags: {
        auth_required: false,
        auth_revocable: true,
        auth_immutable: false,
        clawback_enabled: true,
      },
    });
    expect(result.overall).toBe("high");
    const combined = result.signals.find((s) => s.code === "clawback-and-revocable");
    expect(combined?.severity).toBe("high");
    expect(combined?.consequence).toMatch(/freez/i);
    expect(combined?.consequence).toMatch(/claw back/i);
    expect(combined?.consequence).toMatch(/remove/i);
    // Individual signals are replaced, not duplicated.
    expect(result.signals.map((s) => s.code)).not.toContain("auth-revocable");
    expect(result.signals.map((s) => s.code)).not.toContain("issuer-clawback-enabled");
    // Highest severity sorts first.
    expect(result.signals[0].code).toBe("clawback-and-revocable");
  });

  it("clawback alone is high; revocable alone is caution", () => {
    const clawbackOnly = assess({
      issuerFlags: { ...QUIET_FLAGS, auth_immutable: false, clawback_enabled: true },
    });
    expect(clawbackOnly.overall).toBe("high");
    expect(clawbackOnly.signals.map((s) => s.code)).toContain("issuer-clawback-enabled");

    const revocableOnly = assess({
      issuerFlags: { ...QUIET_FLAGS, auth_immutable: false, auth_revocable: true },
    });
    expect(revocableOnly.overall).toBe("caution");
    expect(revocableOnly.signals.find((s) => s.code === "auth-revocable")?.severity).toBe(
      "caution"
    );
  });

  it("auth_required is a caution about issuer approval", () => {
    const result = assess({
      issuerFlags: { ...QUIET_FLAGS, auth_required: true },
    });
    expect(result.overall).toBe("caution");
    const signal = result.signals.find((s) => s.code === "auth-required");
    expect(signal?.consequence).toMatch(/authorise/i);
    expect(signal?.consequence).toMatch(/fail/i);
  });

  it("immutable with controls locked in is a caution, not reassurance", () => {
    const result = assess({
      issuerFlags: { ...QUIET_FLAGS, auth_revocable: true },
    });
    expect(result.signals.map((s) => s.code)).toContain("flags-immutable-with-controls");
    expect(result.signals.map((s) => s.code)).not.toContain("flags-immutable");
    expect(
      result.signals.find((s) => s.code === "flags-immutable-with-controls")?.consequence
    ).toMatch(/cannot be turned off/i);
  });

  it("mutable flags are info: controls could be enabled later", () => {
    const result = assess({
      issuerFlags: { ...QUIET_FLAGS, auth_immutable: false },
    });
    expect(result.overall).toBe("info");
    expect(result.signals.map((s) => s.code)).toContain("flags-mutable");
  });
});

describe("assessTrustlineRisk: exhaustive flag combinations", () => {
  const values: (boolean | undefined)[] = [true, false, undefined];
  const combos: IssuerFlags[] = [];
  for (const auth_required of values)
    for (const auth_revocable of values)
      for (const auth_immutable of values)
        for (const clawback_enabled of values)
          combos.push({
            auth_required,
            auth_revocable,
            auth_immutable,
            clawback_enabled,
          });

  it("covers all 81 true/false/missing combinations with sound invariants", () => {
    expect(combos).toHaveLength(81);
    for (const flags of combos) {
      const result = assess({ issuerFlags: flags });
      const resultCodes = result.signals.map((s) => s.code);
      const missing = Object.values(flags).some((v) => v === undefined);
      const combined = flags.auth_revocable === true && flags.clawback_enabled === true;

      // Signals are severity-sorted and the verdict matches the worst one.
      const rank = { high: 0, unknown: 1, caution: 2, info: 3 } as const;
      const ranks = result.signals.map((s) => rank[s.severity]);
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
      const worst = result.signals[0]?.severity;
      expect(result.overall).toBe(worst ?? "info");
      expect(result.signals.length).toBeGreaterThan(0);

      if (missing) {
        // Missing is unknown, never safe: unknown signal always present,
        // verdict never info/caution unless a known high outranks it.
        expect(resultCodes).toContain("issuer-flags-incomplete");
        expect(["unknown", "high"]).toContain(result.overall);
      } else {
        expect(resultCodes).not.toContain("issuer-flags-incomplete");
        expect(result.overall).not.toBe("unknown");
      }

      if (combined) {
        expect(resultCodes).toContain("clawback-and-revocable");
        expect(resultCodes).not.toContain("auth-revocable");
        expect(resultCodes).not.toContain("issuer-clawback-enabled");
        expect(result.overall).toBe("high");
      } else {
        expect(resultCodes).not.toContain("clawback-and-revocable");
        expect(resultCodes.includes("auth-revocable")).toBe(
          flags.auth_revocable === true
        );
        expect(resultCodes.includes("issuer-clawback-enabled")).toBe(
          flags.clawback_enabled === true
        );
      }

      expect(resultCodes.includes("auth-required")).toBe(flags.auth_required === true);

      const lockedOff =
        flags.auth_immutable === true &&
        flags.auth_revocable === false &&
        flags.clawback_enabled === false;
      expect(resultCodes.includes("flags-immutable")).toBe(lockedOff);
      const lockedIn =
        flags.auth_immutable === true &&
        (flags.auth_revocable === true || flags.clawback_enabled === true);
      expect(resultCodes.includes("flags-immutable-with-controls")).toBe(lockedIn);
      expect(resultCodes.includes("flags-mutable")).toBe(flags.auth_immutable === false);

      if (flags.clawback_enabled === true) expect(result.overall).toBe("high");
    }
  });

  it("pins verdicts for all 16 fully-known combinations", () => {
    // [required, revocable, immutable, clawback] -> overall, home present.
    const expected: [boolean, boolean, boolean, boolean, string][] = [
      [false, false, false, false, "info"],
      [false, false, true, false, "info"],
      [true, false, false, false, "caution"],
      [true, false, true, false, "caution"],
      [false, true, false, false, "caution"],
      [false, true, true, false, "caution"],
      [true, true, false, false, "caution"],
      [true, true, true, false, "caution"],
      [false, false, false, true, "high"],
      [false, false, true, true, "high"],
      [true, false, false, true, "high"],
      [true, false, true, true, "high"],
      [false, true, false, true, "high"],
      [false, true, true, true, "high"],
      [true, true, false, true, "high"],
      [true, true, true, true, "high"],
    ];
    for (const [
      auth_required,
      auth_revocable,
      auth_immutable,
      clawback,
      overall,
    ] of expected) {
      const result = assess({
        issuerFlags: {
          auth_required,
          auth_revocable,
          auth_immutable,
          clawback_enabled: clawback,
        },
      });
      expect(result.overall).toBe(overall);
    }
  });
});

describe("assessTrustlineRisk: home domain", () => {
  it("present is info and self-asserted, missing is caution, unchecked is unknown", () => {
    const present = assess({ homeDomain: "issuer.example" });
    expect(present.overall).toBe("info");
    expect(
      present.signals.find((s) => s.code === "home-domain-present")?.consequence
    ).toMatch(/stellar\.toml/i);

    for (const homeDomain of [null, "", "   "]) {
      const missing = assess({ homeDomain });
      expect(missing.overall).toBe("caution");
      expect(missing.signals.map((s) => s.code)).toContain("home-domain-missing");
    }

    const unchecked = assess({ homeDomain: undefined });
    expect(unchecked.overall).toBe("unknown");
    expect(unchecked.signals.map((s) => s.code)).toContain("home-domain-unknown");
  });
});

describe("assessTrustlineRisk: own trustline state", () => {
  it("unauthorized is high, maintain-liabilities-only is caution, unknown is unknown", () => {
    const unauthorized = assess({ trustlineAuthorization: "unauthorized" });
    expect(unauthorized.overall).toBe("high");
    expect(
      unauthorized.signals.find((s) => s.code === "trustline-unauthorized")?.consequence
    ).toMatch(/frozen/i);

    const maintain = assess({
      trustlineAuthorization: "maintain-liabilities-only",
    });
    expect(maintain.overall).toBe("caution");
    expect(maintain.signals.map((s) => s.code)).toContain(
      "trustline-maintain-liabilities-only"
    );

    const unknown = assess({ trustlineAuthorization: "unknown" });
    expect(unknown.overall).toBe("unknown");
    expect(unknown.signals.map((s) => s.code)).toContain(
      "trustline-authorization-unknown"
    );
  });

  it("unassessed authorisation (undefined) produces no signal", () => {
    expect(codes({ trustlineAuthorization: undefined })).not.toContain(
      "trustline-authorization-unknown"
    );
    expect(assess().overall).toBe("info");
  });

  it("authorized is info only when the issuer requires approval", () => {
    const required = assess({
      issuerFlags: { ...QUIET_FLAGS, auth_required: true },
      trustlineAuthorization: "authorized",
    });
    expect(required.signals.map((s) => s.code)).toContain("trustline-authorized");

    const notRequired = assess({ trustlineAuthorization: "authorized" });
    expect(notRequired.signals.map((s) => s.code)).not.toContain("trustline-authorized");
    expect(notRequired.overall).toBe("info");
  });

  it("trustline clawback enabled is high even when the issuer flag is off", () => {
    const result = assess({ trustlineClawbackEnabled: true });
    expect(result.overall).toBe("high");
    expect(
      result.signals.find((s) => s.code === "trustline-clawback-enabled")?.consequence
    ).toMatch(/remove/i);
  });

  it("trustline clawback unknown (null) is unknown; unassessed is silent", () => {
    const unknown = assess({ trustlineClawbackEnabled: null });
    expect(unknown.overall).toBe("unknown");
    expect(unknown.signals.map((s) => s.code)).toContain("trustline-clawback-unknown");
    expect(codes({ trustlineClawbackEnabled: undefined })).not.toContain(
      "trustline-clawback-unknown"
    );
    expect(codes({ trustlineClawbackEnabled: false })).not.toContain(
      "trustline-clawback-enabled"
    );
  });

  it("issuer clawback is caution when this trustline reports it disabled", () => {
    const flags = { ...QUIET_FLAGS, auth_immutable: false, clawback_enabled: true };
    const exempt = assess({ issuerFlags: flags, trustlineClawbackEnabled: false });
    expect(exempt.overall).toBe("caution");
    expect(
      exempt.signals.find((s) => s.code === "issuer-clawback-enabled")?.severity
    ).toBe("caution");

    const subject = assess({ issuerFlags: flags, trustlineClawbackEnabled: true });
    expect(subject.overall).toBe("high");
    expect(subject.signals.map((s) => s.code)).toContain("trustline-clawback-enabled");
    expect(subject.signals.map((s) => s.code)).not.toContain("issuer-clawback-enabled");
  });

  it("known high outranks unknown; unknown outranks known caution", () => {
    const highAndUnknown = assess({
      issuerFlags: { ...QUIET_FLAGS, clawback_enabled: true },
      homeDomain: undefined,
    });
    expect(highAndUnknown.overall).toBe("high");
    expect(highAndUnknown.signals.map((s) => s.code)).toContain("home-domain-unknown");

    const cautionAndUnknown = assess({
      issuerFlags: { ...QUIET_FLAGS, auth_required: true },
      homeDomain: undefined,
    });
    expect(cautionAndUnknown.overall).toBe("unknown");
    expect(cautionAndUnknown.signals.map((s) => s.code)).toContain("auth-required");
  });
});

describe("assessTrustlineRisk: could-not-verify", () => {
  it("emits one unknown signal instead of per-field unknowns", () => {
    const result = assessTrustlineRisk({
      isNative: false,
      issuerFlags: null,
      issuerExistence: "unknown",
      homeDomain: undefined,
      couldNotVerify: true,
    });
    expect(result.overall).toBe("unknown");
    expect(result.signals.map((s) => s.code)).toEqual(["could-not-verify"]);
    expect(result.signals[0].consequence).toMatch(/do not treat this as safe/i);
  });

  it("keeps known risk signals alongside the verification failure", () => {
    const result = assess({
      issuerFlags: { ...QUIET_FLAGS, auth_revocable: true, clawback_enabled: true },
      couldNotVerify: true,
    });
    expect(result.overall).toBe("high");
    expect(result.signals.map((s) => s.code)).toContain("could-not-verify");
    expect(result.signals.map((s) => s.code)).toContain("clawback-and-revocable");
  });
});

// ---------------------------------------------------------------------------
// Loader
// ---------------------------------------------------------------------------

function issuerRecord(
  overrides: Partial<TrustlineRiskAccountRecord> = {}
): TrustlineRiskAccountRecord {
  return {
    flags: {
      auth_required: false,
      auth_revocable: false,
      auth_immutable: true,
      auth_clawback_enabled: false,
    },
    home_domain: "issuer.example",
    balances: [],
    ...overrides,
  };
}

describe("fetchTrustlineRisk", () => {
  it("native XLM makes no network calls and is not-applicable", async () => {
    const loadAccount = vi.fn();
    for (const asset of [
      { code: "XLM" },
      { code: "native" },
      { code: "XLM", isNative: true },
    ]) {
      const report = await fetchTrustlineRisk(asset, OWN, {
        loadAccount,
        now: () => NOW,
      });
      expect(report.overall).toBe("not-applicable");
      expect(report.signals).toEqual([]);
      expect(report.issuer).toBeNull();
      expect(report.issuerExistence).toBe("not-applicable");
      expect(report.hasTrustline).toBeNull();
      expect(report.fetchedAt).toBe(NOW);
    }
    expect(loadAccount).not.toHaveBeenCalled();
  });

  it("an issuer wins over the native flag and over the XLM code (copycat)", async () => {
    const loadAccount = vi.fn(async () => issuerRecord());
    const report = await fetchTrustlineRisk(
      { code: "XLM", issuer: ISSUER, isNative: true },
      null,
      { loadAccount, now: () => NOW }
    );
    expect(report.isNative).toBe(false);
    expect(report.issuer).toBe(ISSUER);
    expect(loadAccount).toHaveBeenCalledWith(ISSUER);
  });

  it("maps Horizon flags (auth_clawback_enabled) and home domain", async () => {
    const loadAccount = vi.fn(async () =>
      issuerRecord({
        flags: {
          auth_required: true,
          auth_revocable: true,
          auth_immutable: false,
          auth_clawback_enabled: true,
        },
        home_domain: "issuer.example",
      })
    );
    const report = await fetchTrustlineRisk({ code: "USDC", issuer: ISSUER }, null, {
      loadAccount,
      now: () => NOW,
    });
    expect(report.overall).toBe("high");
    expect(report.signals.map((s) => s.code)).toContain("clawback-and-revocable");
    expect(report.issuerExistence).toBe("exists");
    expect(report.homeDomain).toBe("issuer.example");
    expect(report.hasTrustline).toBeNull();
    expect(report.fetchedAt).toBe(NOW);
  });

  it("missing flags object and missing home domain degrade honestly", async () => {
    const loadAccount = vi.fn(async () =>
      issuerRecord({ flags: null, home_domain: null })
    );
    const report = await fetchTrustlineRisk({ code: "USDC", issuer: ISSUER }, null, {
      loadAccount,
      now: () => NOW,
    });
    expect(report.overall).toBe("unknown");
    expect(report.signals.map((s) => s.code)).toContain("issuer-flags-unknown");
    expect(report.signals.map((s) => s.code)).toContain("home-domain-missing");
    expect(report.homeDomain).toBeNull();
  });

  it("issuer 404 is not-found high, not a verification failure", async () => {
    const loadAccount = vi.fn(async () => {
      throw httpError(404);
    });
    const report = await fetchTrustlineRisk({ code: "USDC", issuer: ISSUER }, null, {
      loadAccount,
      now: () => NOW,
      retryBaseDelayMs: 0,
    });
    expect(report.overall).toBe("high");
    expect(report.issuerExistence).toBe("not-found");
    expect(report.signals.map((s) => s.code)).toEqual(["issuer-not-found"]);
    expect(loadAccount).toHaveBeenCalledTimes(1); // 404 is not retried
  });

  it("Horizon failure is could-not-verify unknown after the retry budget", async () => {
    const loadAccount = vi.fn(async () => {
      throw httpError(503);
    });
    const report = await fetchTrustlineRisk({ code: "USDC", issuer: ISSUER }, null, {
      loadAccount,
      now: () => NOW,
      retryBaseDelayMs: 0,
    });
    expect(report.overall).toBe("unknown");
    expect(report.issuerExistence).toBe("unknown");
    expect(report.signals.map((s) => s.code)).toEqual(["could-not-verify"]);
    expect(loadAccount).toHaveBeenCalledTimes(3); // bounded read retry
  });

  it("recovers when a transient Horizon failure clears within the budget", async () => {
    const loadAccount = vi
      .fn()
      .mockRejectedValueOnce(httpError(429))
      .mockResolvedValue(issuerRecord());
    const report = await fetchTrustlineRisk({ code: "USDC", issuer: ISSUER }, null, {
      loadAccount,
      now: () => NOW,
      retryBaseDelayMs: 0,
    });
    expect(report.overall).toBe("info");
    expect(loadAccount).toHaveBeenCalledTimes(2);
  });

  it("invalid asset identity fails closed without network calls", async () => {
    const loadAccount = vi.fn();
    for (const asset of [
      { code: "USDC" },
      { code: "USDC", issuer: "not-an-address" },
      { code: "bad code!", issuer: ISSUER },
      { code: "", issuer: ISSUER },
    ]) {
      const report = await fetchTrustlineRisk(asset, OWN, {
        loadAccount,
        now: () => NOW,
      });
      expect(report.overall).toBe("unknown");
      expect(report.signals.map((s) => s.code)).toEqual(["could-not-verify"]);
    }
    expect(loadAccount).not.toHaveBeenCalled();
  });

  it("reads the user's own trustline authorisation and clawback flags", async () => {
    const loadAccount = vi.fn(async (accountId: string) =>
      accountId === ISSUER
        ? issuerRecord()
        : {
            balances: [
              {
                asset_type: "credit_alphanum4",
                asset_code: "USDC",
                asset_issuer: ISSUER,
                is_authorized: false,
                is_authorized_to_maintain_liabilities: true,
                is_clawback_enabled: true,
              },
            ],
          }
    );
    const report = await fetchTrustlineRisk({ code: "USDC", issuer: ISSUER }, OWN, {
      loadAccount,
      now: () => NOW,
    });
    expect(report.hasTrustline).toBe(true);
    expect(report.overall).toBe("high");
    expect(report.signals.map((s) => s.code)).toContain(
      "trustline-maintain-liabilities-only"
    );
    expect(report.signals.map((s) => s.code)).toContain("trustline-clawback-enabled");
  });

  it("distinguishes no trustline, unfunded own account, and unreadable own account", async () => {
    const noLine = vi.fn(async (accountId: string) =>
      accountId === ISSUER ? issuerRecord() : { balances: [] }
    );
    const noLineReport = await fetchTrustlineRisk({ code: "USDC", issuer: ISSUER }, OWN, {
      loadAccount: noLine,
      now: () => NOW,
    });
    expect(noLineReport.hasTrustline).toBe(false);
    expect(noLineReport.overall).toBe("info");

    const unfundedOwn = vi.fn(async (accountId: string) => {
      if (accountId === ISSUER) return issuerRecord();
      throw httpError(404);
    });
    const unfundedReport = await fetchTrustlineRisk(
      { code: "USDC", issuer: ISSUER },
      OWN,
      { loadAccount: unfundedOwn, now: () => NOW, retryBaseDelayMs: 0 }
    );
    expect(unfundedReport.hasTrustline).toBe(false);
    expect(unfundedReport.overall).toBe("info");

    const failingOwn = vi.fn(async (accountId: string) => {
      if (accountId === ISSUER) return issuerRecord();
      throw httpError(500);
    });
    const failingReport = await fetchTrustlineRisk(
      { code: "USDC", issuer: ISSUER },
      OWN,
      { loadAccount: failingOwn, now: () => NOW, retryBaseDelayMs: 0 }
    );
    expect(failingReport.hasTrustline).toBeNull();
    expect(failingReport.overall).toBe("unknown");
    expect(failingReport.signals.map((s) => s.code)).toContain("could-not-verify");
    // Issuer facts that were read are still reported.
    expect(failingReport.signals.map((s) => s.code)).toContain("flags-immutable");
  });

  it("matches the own trustline by exact code and issuer only", async () => {
    const loadAccount = vi.fn(async (accountId: string) =>
      accountId === ISSUER
        ? issuerRecord()
        : {
            balances: [
              {
                asset_code: "usdc", // different case: different asset
                asset_issuer: ISSUER,
                is_authorized: false,
                is_clawback_enabled: true,
              },
              {
                asset_code: "USDC",
                asset_issuer: OWN, // copycat issuer
                is_authorized: false,
                is_clawback_enabled: true,
              },
            ],
          }
    );
    const report = await fetchTrustlineRisk({ code: "USDC", issuer: ISSUER }, OWN, {
      loadAccount,
      now: () => NOW,
    });
    expect(report.hasTrustline).toBe(false);
    expect(report.overall).toBe("info");
  });

  it("uses the shared Horizon client with timeout by default", async () => {
    mocks.call.mockResolvedValue(issuerRecord());
    const report = await fetchTrustlineRisk({ code: "USDC", issuer: ISSUER }, null, {
      now: () => NOW,
      retryBaseDelayMs: 0,
    });
    expect(mocks.accountId).toHaveBeenCalledWith(ISSUER);
    expect(mocks.withTimeout).toHaveBeenCalled();
    expect(report.overall).toBe("info");
    expect(report.fetchedAt).toBe(NOW);
  });

  it("default loader maps a Horizon 404 to issuer-not-found", async () => {
    mocks.call.mockRejectedValue(httpError(404));
    const report = await fetchTrustlineRisk({ code: "USDC", issuer: ISSUER }, null, {
      now: () => NOW,
      retryBaseDelayMs: 0,
    });
    expect(report.issuerExistence).toBe("not-found");
    expect(report.overall).toBe("high");
  });
});

describe("isTrustlineRiskStale", () => {
  it("labels reports stale only after the freshness window", () => {
    expect(isTrustlineRiskStale(NOW, NOW)).toBe(false);
    expect(isTrustlineRiskStale(NOW, NOW + TRUSTLINE_RISK_STALE_MS)).toBe(false);
    expect(isTrustlineRiskStale(NOW, NOW + TRUSTLINE_RISK_STALE_MS + 1)).toBe(true);
    expect(isTrustlineRiskStale(Number.NaN, NOW)).toBe(true);
  });
});
