import { StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";

import {
  preflightFingerprint,
  PreflightRunner,
  runPreflight,
  type PreflightAccountLoader,
  type PreflightInput,
  type RawPreflightAccount,
} from "../lib/stellar/preflight";

const DESTINATION = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
const ISSUER = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));
const OWN = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(3));

const USDC = { code: "USDC", issuer: ISSUER };

function account(overrides: Partial<RawPreflightAccount> = {}): RawPreflightAccount {
  return {
    id: DESTINATION,
    home_domain: null,
    flags: {
      auth_required: false,
      auth_revocable: false,
      auth_immutable: false,
      auth_clawback_enabled: false,
    },
    balances: [{ asset_type: "native", balance: "100.0000000" }],
    ...overrides,
  };
}

function trustline(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    asset_type: "credit_alphanum4",
    asset_code: "USDC",
    asset_issuer: ISSUER,
    balance: "10.0000000",
    limit: "100.0000000",
    buying_liabilities: "0.0000000",
    is_authorized: true,
    is_authorized_to_maintain_liabilities: true,
    ...overrides,
  };
}

function loaderFor(
  accounts: Record<string, RawPreflightAccount | null | Error>
): PreflightAccountLoader {
  return vi.fn(async (accountId: string) => {
    const entry = accounts[accountId];
    if (entry instanceof Error) throw entry;
    return entry ?? null;
  });
}

function horizonError(status: number): Error {
  return Object.assign(new Error(`horizon ${status}`), { response: { status } });
}

const nativeInput: PreflightInput = {
  destination: DESTINATION,
  asset: "native",
  amount: "5",
};

const usdcInput: PreflightInput = {
  destination: DESTINATION,
  asset: USDC,
  amount: "5",
};

describe("runPreflight: local input validation", () => {
  it.each([
    ["bad destination", { ...nativeInput, destination: "GAAAA" }, "invalid_destination"],
    ["zero amount", { ...nativeInput, amount: "0" }, "invalid_amount"],
    ["exponent amount", { ...nativeInput, amount: "1e3" }, "invalid_amount"],
    ["8dp amount", { ...nativeInput, amount: "1.00000001" }, "invalid_amount"],
    [
      "XLM with issuer",
      { ...usdcInput, asset: { code: "XLM", issuer: ISSUER } },
      "invalid_asset",
    ],
    [
      "bad asset code",
      { ...usdcInput, asset: { code: "US-DC", issuer: ISSUER } },
      "invalid_asset",
    ],
    [
      "bad issuer",
      { ...usdcInput, asset: { code: "USDC", issuer: "GAAAA" } },
      "invalid_asset",
    ],
    ["memo too long", { ...nativeInput, memo: "a".repeat(29) }, "invalid_memo"],
  ] as Array<[string, PreflightInput, string]>)(
    "blocks %s without loading accounts",
    async (_name, input, code) => {
      const loader = vi.fn(async () => account());
      const result = await runPreflight(input, loader);
      expect(result.status).toBe("blocking");
      expect(result.checks.map((c) => c.code)).toContain(code);
      expect(loader).not.toHaveBeenCalled();
    }
  );
});

describe("runPreflight: native XLM", () => {
  it("is ok for an existing account", async () => {
    const result = await runPreflight(
      nativeInput,
      loaderFor({ [DESTINATION]: account() })
    );
    expect(result.status).toBe("ok");
    expect(result.checks).toEqual([]);
  });

  it("blocks a non-existent account (Nyx send cannot create it)", async () => {
    const result = await runPreflight(nativeInput, loaderFor({}));
    expect(result.status).toBe("blocking");
    expect(result.checks).toEqual([
      expect.objectContaining({ code: "destination_not_found", severity: "blocking" }),
    ]);
    expect(result.checks[0].message).toContain("cannot create it");
  });

  it("warns when paying your own account", async () => {
    const result = await runPreflight(
      { ...nativeInput, ownPublicKey: DESTINATION },
      loaderFor({ [DESTINATION]: account() })
    );
    expect(result.status).toBe("warning");
    expect(result.checks.map((c) => c.code)).toEqual(["own_account"]);
  });

  it("warns that a home-domain account may expect a memo, unless one is set", async () => {
    const loader = loaderFor({
      [DESTINATION]: account({ home_domain: "exchange.example" }),
    });
    const without = await runPreflight(nativeInput, loader);
    expect(without.status).toBe("warning");
    expect(without.checks.map((c) => c.code)).toEqual(["memo_may_be_expected"]);

    const withMemo = await runPreflight({ ...nativeInput, memo: "acct-123" }, loader);
    expect(withMemo.status).toBe("ok");
  });

  it("is could-not-verify when the native balance line is absent", async () => {
    const result = await runPreflight(
      nativeInput,
      loaderFor({ [DESTINATION]: account({ balances: [] }) })
    );
    expect(result.status).toBe("could-not-verify");
    expect(result.checks.map((c) => c.code)).toEqual(["partial_account_data"]);
  });

  it("is could-not-verify (never ok) when balances are missing", async () => {
    const result = await runPreflight(
      nativeInput,
      loaderFor({ [DESTINATION]: account({ balances: undefined }) })
    );
    expect(result.status).toBe("could-not-verify");
    expect(result.checks.map((c) => c.code)).toEqual(["partial_account_data"]);
  });
});

describe("runPreflight: load failures", () => {
  it.each([
    ["429", horizonError(429)],
    ["500", horizonError(500)],
    ["503", horizonError(503)],
    ["network error", new Error("fetch failed")],
  ])("classifies a destination %s as could-not-verify", async (_name, error) => {
    const result = await runPreflight(nativeInput, loaderFor({ [DESTINATION]: error }));
    expect(result.status).toBe("could-not-verify");
    expect(result.checks).toEqual([
      expect.objectContaining({ code: "destination_unverified", severity: "unknown" }),
    ]);
  });
});

describe("runPreflight: custom asset trustline", () => {
  const issuerAccount = account({ id: ISSUER });

  function loaderWith(line: Record<string, unknown> | null) {
    return loaderFor({
      [DESTINATION]: account({
        balances: line ? [{ asset_type: "native", balance: "1" }, line] : [],
      }),
      [ISSUER]: issuerAccount,
    });
  }

  it("is ok with an authorised trustline and enough headroom", async () => {
    const result = await runPreflight(usdcInput, loaderWith(trustline()));
    expect(result.status).toBe("ok");
    expect(result.checks).toEqual([]);
  });

  it("blocks a non-existent destination", async () => {
    const result = await runPreflight(usdcInput, loaderFor({ [ISSUER]: issuerAccount }));
    expect(result.status).toBe("blocking");
    expect(result.checks.map((c) => c.code)).toContain("destination_not_found");
  });

  it("blocks a missing trustline, including same code from another issuer", async () => {
    const otherIssuer = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(9));
    const result = await runPreflight(
      usdcInput,
      loaderWith(trustline({ asset_issuer: otherIssuer }))
    );
    expect(result.status).toBe("blocking");
    expect(result.checks.map((c) => c.code)).toContain("missing_trustline");
  });

  it("blocks a frozen trustline", async () => {
    const result = await runPreflight(
      usdcInput,
      loaderWith(
        trustline({ is_authorized: false, is_authorized_to_maintain_liabilities: false })
      )
    );
    expect(result.status).toBe("blocking");
    expect(result.checks.map((c) => c.code)).toContain("trustline_frozen");
  });

  it("distinguishes maintain-liabilities-only from frozen", async () => {
    const result = await runPreflight(
      usdcInput,
      loaderWith(
        trustline({ is_authorized: false, is_authorized_to_maintain_liabilities: true })
      )
    );
    expect(result.status).toBe("blocking");
    expect(result.checks.map((c) => c.code)).toContain(
      "trustline_maintain_liabilities_only"
    );
    expect(result.checks.map((c) => c.code)).not.toContain("trustline_frozen");
  });

  it("is could-not-verify when authorisation fields are missing", async () => {
    const line = trustline();
    delete line.is_authorized;
    const result = await runPreflight(usdcInput, loaderWith(line));
    expect(result.status).toBe("could-not-verify");
    expect(result.checks.map((c) => c.code)).toContain("trustline_authorization_unknown");
  });

  it("blocks when limit - balance - buying liabilities is below the amount", async () => {
    // Headroom: 100 - 90 - 6 = 4 < 5.
    const result = await runPreflight(
      usdcInput,
      loaderWith(trustline({ balance: "90.0000000", buying_liabilities: "6.0000000" }))
    );
    expect(result.status).toBe("blocking");
    expect(result.checks.map((c) => c.code)).toContain("trustline_limit_exceeded");
  });

  it("allows an amount exactly equal to the headroom, in stroops", async () => {
    // Headroom: 100 - 94.9999999 - 0 = 5.0000001; send exactly that.
    const result = await runPreflight(
      { ...usdcInput, amount: "5.0000001" },
      loaderWith(trustline({ balance: "94.9999999" }))
    );
    expect(result.status).toBe("ok");
  });

  it("is could-not-verify when limit fields are malformed or missing", async () => {
    const malformed = await runPreflight(
      usdcInput,
      loaderWith(trustline({ limit: "lots" }))
    );
    expect(malformed.status).toBe("could-not-verify");
    expect(malformed.checks.map((c) => c.code)).toContain("trustline_limit_unknown");

    const line = trustline();
    delete line.buying_liabilities;
    const missing = await runPreflight(usdcInput, loaderWith(line));
    expect(missing.status).toBe("could-not-verify");
    expect(missing.checks.map((c) => c.code)).toContain("trustline_limit_unknown");
  });

  it("needs no trustline when the destination is the issuer", async () => {
    const loader = loaderFor({ [ISSUER]: account({ id: ISSUER, balances: [] }) });
    const result = await runPreflight({ ...usdcInput, destination: ISSUER }, loader);
    expect(result.status).toBe("ok");
    expect(result.checks).toEqual([
      expect.objectContaining({ code: "destination_is_issuer", severity: "info" }),
    ]);
    // Issuer account is not loaded a second time for flag checks.
    expect(loader).toHaveBeenCalledTimes(1);
  });
});

describe("runPreflight: issuer flags", () => {
  function loaderWithFlags(flags: RawPreflightAccount["flags"]) {
    return loaderFor({
      [DESTINATION]: account({ balances: [trustline()] }),
      [ISSUER]: account({ id: ISSUER, flags }),
    });
  }

  it.each([
    ["auth_required", "issuer_auth_required"],
    ["auth_revocable", "issuer_auth_revocable"],
    ["auth_immutable", "issuer_auth_immutable"],
    ["auth_clawback_enabled", "issuer_clawback_enabled"],
  ] as const)("warns on issuer flag %s", async (flag, code) => {
    const result = await runPreflight(
      usdcInput,
      loaderWithFlags({
        auth_required: false,
        auth_revocable: false,
        auth_immutable: false,
        auth_clawback_enabled: false,
        [flag]: true,
      })
    );
    expect(result.status).toBe("warning");
    expect(result.checks.map((c) => c.code)).toEqual([code]);
  });

  it.each([
    ["issuer 404", null],
    ["issuer 429", horizonError(429)],
    ["issuer 500", horizonError(500)],
  ])("is could-not-verify on %s, even with a good trustline", async (_name, entry) => {
    const result = await runPreflight(
      usdcInput,
      loaderFor({
        [DESTINATION]: account({ balances: [trustline()] }),
        [ISSUER]: entry,
      })
    );
    expect(result.status).toBe("could-not-verify");
    expect(result.checks.map((c) => c.code)).toContain("issuer_unverified");
  });

  it("is could-not-verify when individual issuer flags are missing", async () => {
    const result = await runPreflight(
      usdcInput,
      loaderWithFlags({ auth_required: false })
    );
    expect(result.status).toBe("could-not-verify");
    expect(result.checks.map((c) => c.code)).toContain("issuer_unverified");
  });

  it("blocking outranks could-not-verify", async () => {
    const result = await runPreflight(
      usdcInput,
      loaderFor({
        [DESTINATION]: account({ balances: [] }),
        [ISSUER]: horizonError(500),
      })
    );
    expect(result.status).toBe("blocking");
    expect(result.checks.map((c) => c.code)).toEqual(
      expect.arrayContaining(["missing_trustline", "issuer_unverified"])
    );
  });
});

describe("preflightFingerprint", () => {
  it("is stable and amount-format independent", () => {
    expect(preflightFingerprint(nativeInput)).toBe(
      preflightFingerprint({ ...nativeInput, amount: "5.0000000" })
    );
    expect(preflightFingerprint(nativeInput)).not.toBe(
      preflightFingerprint({ ...nativeInput, amount: "6" })
    );
    expect(preflightFingerprint(usdcInput)).not.toBe(preflightFingerprint(nativeInput));
    expect(preflightFingerprint({ ...nativeInput, memo: "x" })).not.toBe(
      preflightFingerprint(nativeInput)
    );
  });

  it("is attached to results", async () => {
    const result = await runPreflight(
      nativeInput,
      loaderFor({ [DESTINATION]: account() })
    );
    expect(result.fingerprint).toBe(preflightFingerprint(nativeInput));
  });
});

describe("PreflightRunner stale-result guard", () => {
  it("marks a superseded run stale and delivers the latest", async () => {
    const resolvers: Array<(account: RawPreflightAccount) => void> = [];
    const loader: PreflightAccountLoader = () =>
      new Promise((resolve) => resolvers.push(resolve));
    const runner = new PreflightRunner(loader);

    const first = runner.run(nativeInput);
    const second = runner.run({ ...nativeInput, amount: "6" });

    // Resolve the newer run first, then the older one.
    resolvers[1](account());
    await expect(second).resolves.toMatchObject({ stale: false });
    resolvers[0](account());
    await expect(first).resolves.toEqual({ stale: true });
  });

  it("cancel() invalidates an in-flight run", async () => {
    let resolveLoad: (account: RawPreflightAccount) => void = () => {};
    const loader: PreflightAccountLoader = () =>
      new Promise((resolve) => {
        resolveLoad = resolve;
      });
    const runner = new PreflightRunner(loader);
    const run = runner.run({ ...nativeInput, ownPublicKey: OWN });
    runner.cancel();
    resolveLoad(account());
    await expect(run).resolves.toEqual({ stale: true });
  });
});
