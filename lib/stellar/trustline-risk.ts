import { horizon, withTimeout } from "./client";
import { horizonStatus, withReadRetry } from "./retry";
import { isValidAssetCode, isValidIssuer } from "./validation";

/**
 * Trustline issuer-risk derivation (issue #46), UI-free.
 *
 * Two layers:
 * - {@link assessTrustlineRisk}: pure derivation from already-known issuer
 *   flags, issuer existence, home-domain presence, and (when the user
 *   already holds the trustline) its authorisation and clawback flags.
 *   No network, no clock, deterministic signal ordering.
 * - {@link fetchTrustlineRisk}: read-only loader that fetches the issuer
 *   account (and optionally the user's own account) through the shared
 *   Horizon client with the standard read-retry policy, then feeds the
 *   pure derivation. The account loader is injectable for tests.
 *
 * Honesty rules encoded here:
 * - Missing data is `unknown`, never safe. An absent flag, an unverifiable
 *   issuer, or a failed Horizon read produces an `unknown` signal and can
 *   never yield an info-only verdict.
 * - Nothing here endorses an asset or issuer. Even the mildest verdict
 *   says so: flags describe issuer *controls*, not identity, solvency,
 *   liquidity, or value. A copycat asset can have perfect flags.
 * - Native XLM has no issuer and therefore no issuer risk: no signals,
 *   `not-applicable` overall, and the loader makes no network calls.
 */

// ---------------------------------------------------------------------------
// Pure derivation: input
// ---------------------------------------------------------------------------

/**
 * Issuer account authorisation flags, as Horizon reports them on the
 * issuer account (Horizon's `auth_clawback_enabled` is mapped to
 * `clawback_enabled` by the loader). Every flag is optional because
 * partial data must be representable: a missing flag is unknown, and
 * unknown is never treated as `false`.
 */
export interface IssuerFlags {
  /** Issuer must authorise each trustline before it can hold the asset. */
  auth_required?: boolean;
  /** Issuer can deauthorise (freeze) trustlines after the fact. */
  auth_revocable?: boolean;
  /** Authorisation flags can no longer be changed; account cannot merge. */
  auth_immutable?: boolean;
  /** Issuer has enabled clawback for its asset's trustlines. */
  clawback_enabled?: boolean;
}

/** Whether the issuer account was found on the selected network. */
export type IssuerExistence = "exists" | "not-found" | "unknown";

/**
 * Authorisation state of the user's own trustline for this asset.
 * Mirrors the derivation in `trustline-limits.ts`.
 */
export type TrustlineAuthorization =
  "authorized" | "unauthorized" | "maintain-liabilities-only" | "unknown";

export interface TrustlineRiskInput {
  /** True for native XLM: no issuer, no signals, `not-applicable`. */
  isNative: boolean;
  /**
   * Issuer flags, or null/undefined when they could not be read at all.
   * Individual flags may be missing; see {@link IssuerFlags}.
   */
  issuerFlags?: IssuerFlags | null;
  /**
   * Issuer existence. Defaults to `unknown` — existence is never inferred
   * from the presence of flags.
   */
  issuerExistence?: IssuerExistence;
  /**
   * Issuer-declared home domain. A non-empty string means present,
   * `null`/empty means the issuer declares none, and `undefined` means
   * presence was not checked. Presence is self-declared and unverified;
   * validated metadata lives in `asset-metadata.ts`.
   */
  homeDomain?: string | null;
  /**
   * Authorisation of the user's existing trustline. `undefined` means
   * not assessed (no trustline context, e.g. pre-add checks) and produces
   * no signal; explicit `"unknown"` means it was checked and could not be
   * determined, which does.
   */
  trustlineAuthorization?: TrustlineAuthorization;
  /**
   * Clawback flag on the user's existing trustline. `undefined` means not
   * assessed, `null` means checked but unknown, boolean is the flag.
   */
  trustlineClawbackEnabled?: boolean | null;
  /**
   * True when a Horizon read failed, so some inputs could not be verified.
   * Emits a single `could-not-verify` unknown signal instead of piling up
   * redundant per-field unknowns; known risk signals are still reported.
   */
  couldNotVerify?: boolean;
}

// ---------------------------------------------------------------------------
// Pure derivation: output
// ---------------------------------------------------------------------------

export type TrustlineRiskSeverity = "info" | "caution" | "high" | "unknown";

export type TrustlineRiskSignalCode =
  | "could-not-verify"
  | "issuer-not-found"
  | "issuer-existence-unknown"
  | "issuer-flags-unknown"
  | "issuer-flags-incomplete"
  | "clawback-and-revocable"
  | "issuer-clawback-enabled"
  | "trustline-clawback-enabled"
  | "trustline-clawback-unknown"
  | "auth-revocable"
  | "auth-required"
  | "trustline-unauthorized"
  | "trustline-maintain-liabilities-only"
  | "trustline-authorization-unknown"
  | "trustline-authorized"
  | "flags-immutable"
  | "flags-immutable-with-controls"
  | "flags-mutable"
  | "home-domain-present"
  | "home-domain-missing"
  | "home-domain-unknown";

export interface TrustlineRiskSignal {
  code: TrustlineRiskSignalCode;
  severity: TrustlineRiskSeverity;
  /** Short headline, e.g. "Issuer can claw back balances". */
  title: string;
  /** What it means for the holder, in plain language. */
  consequence: string;
}

/**
 * Overall verdict. Precedence is `high` > `unknown` > `caution` > `info`:
 * an unknown could be hiding a high-severity control, so it outranks a
 * known caution (which is still listed in the signals). There is no
 * "safe" verdict.
 */
export type TrustlineRiskOverall =
  "not-applicable" | "info" | "caution" | "unknown" | "high";

export interface TrustlineRiskAssessment {
  overall: TrustlineRiskOverall;
  /** Signals sorted high, then unknown, then caution, then info. */
  signals: TrustlineRiskSignal[];
  /** One-line verdict summary; never an endorsement. */
  summary: string;
}

const SEVERITY_RANK: Record<TrustlineRiskSeverity, number> = {
  high: 0,
  unknown: 1,
  caution: 2,
  info: 3,
};

const NO_ENDORSEMENT =
  "This describes issuer controls only — it does not verify the issuer's identity or the asset's value, and it is not an endorsement.";

function summarize(overall: TrustlineRiskOverall): string {
  switch (overall) {
    case "not-applicable":
      return "Native XLM has no issuer, so there are no issuer controls to check.";
    case "high":
      return `The issuer has controls that can freeze or remove balances of this asset. ${NO_ENDORSEMENT}`;
    case "unknown":
      return `Some issuer information could not be verified, so the risk of this asset is unknown — treat unknown as a warning, not as safe. ${NO_ENDORSEMENT}`;
    case "caution":
      return `The issuer has some control over this asset; read each warning before trusting it. ${NO_ENDORSEMENT}`;
    case "info":
      return `No issuer-control warnings were found in the data checked. ${NO_ENDORSEMENT}`;
  }
}

function overallOf(signals: readonly TrustlineRiskSignal[]): TrustlineRiskOverall {
  if (signals.some((s) => s.severity === "high")) return "high";
  if (signals.some((s) => s.severity === "unknown")) return "unknown";
  if (signals.some((s) => s.severity === "caution")) return "caution";
  return "info";
}

const FLAG_NAMES: (keyof IssuerFlags)[] = [
  "auth_required",
  "auth_revocable",
  "auth_immutable",
  "clawback_enabled",
];

/**
 * Derive trustline risk signals from known issuer/trustline facts.
 *
 * Signal rules, in brief:
 * - Native: no signals, `not-applicable`, whatever else was passed.
 * - Issuer not found: one distinct high signal; flag/home-domain signals
 *   are suppressed as meaningless, but the user's own trustline signals
 *   (authorisation, clawback) are still reported.
 * - Clawback + revocable together: a single high signal carrying both
 *   consequences (freeze *and* removal), replacing the individual ones.
 * - Immutable with no clawback/revocable: info, explicitly not an
 *   endorsement. Immutable *with* those controls: caution, because the
 *   controls are locked in and cannot be turned off.
 * - Missing flags: unknown. Flags are never defaulted to `false`.
 */
export function assessTrustlineRisk(input: TrustlineRiskInput): TrustlineRiskAssessment {
  if (input.isNative) {
    return {
      overall: "not-applicable",
      signals: [],
      summary: summarize("not-applicable"),
    };
  }

  const signals: TrustlineRiskSignal[] = [];
  const existence = input.issuerExistence ?? "unknown";
  const flags = input.issuerFlags ?? null;
  const notFound = existence === "not-found";

  if (input.couldNotVerify) {
    signals.push({
      code: "could-not-verify",
      severity: "unknown",
      title: "Could not verify issuer information",
      consequence:
        "The Stellar network could not be read, so this asset's issuer controls could not be checked. Do not treat this as safe — try again before adding the trustline.",
    });
  }

  if (notFound) {
    signals.push({
      code: "issuer-not-found",
      severity: "high",
      title: "Issuer account not found",
      consequence:
        "The issuer account does not exist on the selected network. The asset may be a copycat, use the wrong issuer address, or belong to the other network; a trustline for it may never be able to receive anything of value. Verify the issuer address and network before proceeding.",
    });
  } else if (existence === "unknown" && !input.couldNotVerify) {
    signals.push({
      code: "issuer-existence-unknown",
      severity: "unknown",
      title: "Issuer existence not verified",
      consequence:
        "Whether the issuer account exists on the selected network could not be confirmed, so its controls cannot be fully assessed.",
    });
  }

  // Issuer-flag signals are meaningless for a nonexistent issuer.
  if (!notFound) {
    if (flags === null) {
      if (!input.couldNotVerify) {
        signals.push({
          code: "issuer-flags-unknown",
          severity: "unknown",
          title: "Issuer flags unknown",
          consequence:
            "The issuer's authorisation flags could not be read, so it is unknown whether the issuer can freeze or claw back balances. Unknown is not safe.",
        });
      }
    } else {
      const missing = FLAG_NAMES.filter((name) => flags[name] === undefined);
      if (missing.length > 0) {
        signals.push({
          code: "issuer-flags-incomplete",
          severity: "unknown",
          title: "Some issuer flags are missing",
          consequence: `These issuer flags could not be verified: ${missing.join(", ")}. Missing flags are treated as unknown, never as off, so the issuer may have controls this check cannot see.`,
        });
      }

      const revocable = flags.auth_revocable === true;
      const clawback = flags.clawback_enabled === true;

      if (revocable && clawback) {
        signals.push({
          code: "clawback-and-revocable",
          severity: "high",
          title: "Issuer can freeze and claw back balances",
          consequence:
            "The issuer can deauthorise your trustline, freezing the balance so you cannot send or receive this asset, and can claw back (remove) the balance from your account entirely. Holding this asset means trusting the issuer not to do either.",
        });
      } else {
        if (clawback && input.trustlineClawbackEnabled !== true) {
          // A trustline that already reports clawback enabled gets its own
          // high signal below; the issuer-level signal covers the pre-add
          // and unknown cases, and is downgraded when this specific
          // trustline currently reports clawback disabled.
          const thisLineExempt = input.trustlineClawbackEnabled === false;
          signals.push({
            code: "issuer-clawback-enabled",
            severity: thisLineExempt ? "caution" : "high",
            title: "Issuer has clawback enabled",
            consequence: thisLineExempt
              ? "The issuer has clawback enabled at account level, although your current trustline reports clawback disabled. New trustlines for this asset can be clawed back, so recheck before trusting it again or on another account."
              : "The issuer can claw back (remove) balances of this asset from trustlines with clawback enabled, including a new trustline you add now.",
          });
        }
        if (revocable) {
          signals.push({
            code: "auth-revocable",
            severity: "caution",
            title: "Issuer can freeze trustlines",
            consequence:
              "The issuer can deauthorise your trustline after you add it, freezing the balance so you cannot send or receive this asset until the issuer authorises it again.",
          });
        }
      }

      if (flags.auth_required === true) {
        signals.push({
          code: "auth-required",
          severity: "caution",
          title: "Issuer approval required",
          consequence:
            "The issuer must authorise your trustline before it can hold this asset. Until the issuer approves — which may require identity checks with the issuer — payments of this asset to you can fail.",
        });
      }

      if (flags.auth_immutable === true) {
        if (revocable || clawback) {
          signals.push({
            code: "flags-immutable-with-controls",
            severity: "caution",
            title: "Issuer controls are locked in",
            consequence:
              "The issuer's flags can no longer be changed, which also means the freeze/clawback controls above cannot be turned off. They are permanent for this asset.",
          });
        } else if (flags.auth_revocable === false && flags.clawback_enabled === false) {
          signals.push({
            code: "flags-immutable",
            severity: "info",
            title: "Issuer flags are locked",
            consequence: `The issuer cannot later enable freeze or clawback controls for this asset. ${NO_ENDORSEMENT}`,
          });
        }
        // Immutable with revocable/clawback unverified: the incomplete-flags
        // unknown above already covers it; claiming locked-off controls
        // would overstate what is known.
      } else if (flags.auth_immutable === false) {
        signals.push({
          code: "flags-mutable",
          severity: "info",
          title: "Issuer can change its flags",
          consequence:
            "The issuer can change its authorisation flags later, so controls that are off today (such as clawback) could be enabled in future. Recheck before holding larger amounts.",
        });
      }
    }

    if (input.homeDomain === undefined) {
      if (!input.couldNotVerify) {
        signals.push({
          code: "home-domain-unknown",
          severity: "unknown",
          title: "Issuer home domain not checked",
          consequence:
            "Whether the issuer declares a home domain was not checked, so there is no issuer-published identity information to verify against.",
        });
      }
    } else if (input.homeDomain === null || input.homeDomain.trim() === "") {
      signals.push({
        code: "home-domain-missing",
        severity: "caution",
        title: "Issuer declares no home domain",
        consequence:
          "The issuer does not declare a home domain, so there is no issuer-published stellar.toml to verify this asset's identity against. Copycat assets often have no home domain.",
      });
    } else {
      signals.push({
        code: "home-domain-present",
        severity: "info",
        title: "Issuer declares a home domain",
        consequence:
          "The issuer declares a home domain. Verify that its stellar.toml lists this exact asset code and issuer before trusting it — a declared domain is self-asserted and is not proof of identity or an endorsement.",
      });
    }
  }

  // The user's own trustline state is reported even when the issuer is
  // missing or unverifiable: a frozen or clawback-enabled line is a fact
  // about the user's account regardless.
  switch (input.trustlineAuthorization) {
    case "unauthorized":
      signals.push({
        code: "trustline-unauthorized",
        severity: "high",
        title: "Your trustline is not authorised",
        consequence:
          "The issuer has not authorised (or has deauthorised) your trustline, so you cannot normally send or receive this asset and any balance is effectively frozen until the issuer authorises it again.",
      });
      break;
    case "maintain-liabilities-only":
      signals.push({
        code: "trustline-maintain-liabilities-only",
        severity: "caution",
        title: "Your trustline can only maintain liabilities",
        consequence:
          "Your trustline is authorised only to maintain existing offers/liabilities. You cannot make or receive normal payments of this asset until the issuer fully authorises the trustline again.",
      });
      break;
    case "unknown":
      signals.push({
        code: "trustline-authorization-unknown",
        severity: "unknown",
        title: "Your trustline authorisation is unknown",
        consequence:
          "Whether the issuer has authorised your trustline could not be determined, so it is unknown whether you can transact in this asset.",
      });
      break;
    case "authorized":
      if (flags?.auth_required === true) {
        signals.push({
          code: "trustline-authorized",
          severity: "info",
          title: "Your trustline is authorised",
          consequence:
            "The issuer requires approval for this asset and your trustline currently has it. The issuer can still change that if its flags allow it.",
        });
      }
      break;
    case undefined:
      break;
  }

  if (input.trustlineClawbackEnabled === true) {
    signals.push({
      code: "trustline-clawback-enabled",
      severity: "high",
      title: "Clawback is enabled on your trustline",
      consequence:
        "The issuer can claw back (remove) this asset's balance directly from your account. This applies to your existing trustline even if the issuer's account-level clawback flag is now off.",
    });
  } else if (input.trustlineClawbackEnabled === null) {
    signals.push({
      code: "trustline-clawback-unknown",
      severity: "unknown",
      title: "Clawback state of your trustline is unknown",
      consequence:
        "Whether clawback is enabled on your trustline could not be determined, so it is unknown whether the issuer can remove this balance.",
    });
  }

  const sorted = [...signals].sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
  );
  const overall = overallOf(sorted);
  return { overall, signals: sorted, summary: summarize(overall) };
}

// ---------------------------------------------------------------------------
// Loader
// ---------------------------------------------------------------------------

/** Asset identity for the loader. Code alone is never identity. */
export interface TrustlineRiskAsset {
  code: string;
  /** Issuer G-address for issued assets; omit only for native XLM. */
  issuer?: string;
  /** Explicit native flag. An issuer, when present, wins over this flag. */
  isNative?: boolean;
}

/** Raw Horizon balance line fields the loader reads. */
export interface TrustlineRiskBalanceLine {
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
  is_authorized?: boolean;
  is_authorized_to_maintain_liabilities?: boolean;
  is_clawback_enabled?: boolean;
}

/**
 * Raw Horizon account fields the loader reads. Extra Horizon fields are
 * ignored. Note Horizon's account-level clawback flag is named
 * `auth_clawback_enabled`; `clawback_enabled` is also accepted so test
 * fixtures and other sources can use the pure-input spelling.
 */
export interface TrustlineRiskAccountRecord {
  flags?: {
    auth_required?: boolean;
    auth_revocable?: boolean;
    auth_immutable?: boolean;
    auth_clawback_enabled?: boolean;
    clawback_enabled?: boolean;
  } | null;
  home_domain?: string | null;
  balances?: readonly TrustlineRiskBalanceLine[];
}

/**
 * Single-attempt account reader. The loader applies the standard read
 * retry and timeout policy around it, so injected loaders must not retry
 * on their own. Throw an error carrying `response.status === 404` (the
 * Horizon shape) for a nonexistent account.
 */
export type TrustlineRiskAccountLoader = (
  accountId: string
) => Promise<TrustlineRiskAccountRecord>;

export interface FetchTrustlineRiskOptions {
  /** Injectable account loader; defaults to the shared Horizon client. */
  loadAccount?: TrustlineRiskAccountLoader;
  /** Clock; injectable for tests. Defaults to Date.now. */
  now?: () => number;
  /** Read-retry base delay in ms; tests lower it to 0. */
  retryBaseDelayMs?: number;
}

export interface TrustlineRiskReport extends TrustlineRiskAssessment {
  assetCode: string;
  /** Issuer G-address, or null for native XLM. */
  issuer: string | null;
  isNative: boolean;
  issuerExistence: IssuerExistence | "not-applicable";
  /** Issuer-declared home domain as reported, or null when none/unknown. */
  homeDomain: string | null;
  /**
   * Whether the user's account already has a trustline for this asset.
   * Null when no own account was given, it could not be read, or the
   * asset is native.
   */
  hasTrustline: boolean | null;
  /** When this report was fetched (ms since epoch); see freshness helper. */
  fetchedAt: number;
}

/** Age after which a fetched report should be labelled stale. */
export const TRUSTLINE_RISK_STALE_MS = 60_000;

/** Whether a report fetched at `fetchedAt` is stale at `nowMs`. */
export function isTrustlineRiskStale(
  fetchedAt: number,
  nowMs: number = Date.now()
): boolean {
  if (!Number.isFinite(fetchedAt)) return true;
  return nowMs - fetchedAt > TRUSTLINE_RISK_STALE_MS;
}

function isNativeAsset(asset: TrustlineRiskAsset): boolean {
  if (asset.issuer) return false;
  const code = asset.code.trim();
  return asset.isNative === true || code === "native" || code === "XLM";
}

async function defaultLoadAccount(
  accountId: string
): Promise<TrustlineRiskAccountRecord> {
  const record = await withTimeout(horizon.accounts().accountId(accountId).call());
  return record as unknown as TrustlineRiskAccountRecord;
}

function mapIssuerFlags(record: TrustlineRiskAccountRecord): IssuerFlags | null {
  if (!record.flags) return null;
  return {
    auth_required: record.flags.auth_required,
    auth_revocable: record.flags.auth_revocable,
    auth_immutable: record.flags.auth_immutable,
    clawback_enabled: record.flags.auth_clawback_enabled ?? record.flags.clawback_enabled,
  };
}

function authorizationOf(line: TrustlineRiskBalanceLine): TrustlineAuthorization {
  if (line.is_authorized === true) return "authorized";
  if (line.is_authorized === false) {
    return line.is_authorized_to_maintain_liabilities === true
      ? "maintain-liabilities-only"
      : "unauthorized";
  }
  return "unknown";
}

type LoadOutcome =
  | { status: "loaded"; record: TrustlineRiskAccountRecord }
  | { status: "not-found" }
  | { status: "failed" };

async function loadOutcome(
  load: TrustlineRiskAccountLoader,
  accountId: string,
  retryBaseDelayMs?: number
): Promise<LoadOutcome> {
  try {
    const record = await withReadRetry(() => load(accountId), {
      baseDelayMs: retryBaseDelayMs,
    });
    return { status: "loaded", record };
  } catch (error) {
    return horizonStatus(error) === 404 ? { status: "not-found" } : { status: "failed" };
  }
}

/**
 * Fetch issuer (and optionally own-account) facts from Horizon and assess
 * trustline risk. Read-only; never throws for network or input problems —
 * failures degrade to a `could-not-verify` unknown report with a freshness
 * timestamp, because a risk panel must fail closed, not disappear.
 *
 * A 404 for the issuer is `not-found` (distinct high signal), not a
 * verification failure. A 404 for the user's own account means it is
 * unfunded: no trustline exists yet, which is known, not unknown.
 */
export async function fetchTrustlineRisk(
  asset: TrustlineRiskAsset,
  ownAccount?: string | null,
  options: FetchTrustlineRiskOptions = {}
): Promise<TrustlineRiskReport> {
  const now = options.now ?? Date.now;
  const code = asset.code.trim();

  if (isNativeAsset(asset)) {
    const assessment = assessTrustlineRisk({ isNative: true });
    return {
      ...assessment,
      assetCode: code || "XLM",
      issuer: null,
      isNative: true,
      issuerExistence: "not-applicable",
      homeDomain: null,
      hasTrustline: null,
      fetchedAt: now(),
    };
  }

  const issuer = asset.issuer?.trim() ?? "";
  if (!isValidAssetCode(code) || !isValidIssuer(issuer)) {
    const assessment = assessTrustlineRisk({
      isNative: false,
      issuerExistence: "unknown",
      couldNotVerify: true,
    });
    return {
      ...assessment,
      assetCode: code,
      issuer: issuer || null,
      isNative: false,
      issuerExistence: "unknown",
      homeDomain: null,
      hasTrustline: null,
      fetchedAt: now(),
    };
  }

  const load = options.loadAccount ?? defaultLoadAccount;
  const own = ownAccount?.trim() ? ownAccount.trim() : null;

  const [issuerOutcome, ownOutcome] = await Promise.all([
    loadOutcome(load, issuer, options.retryBaseDelayMs),
    own
      ? loadOutcome(load, own, options.retryBaseDelayMs)
      : Promise.resolve<LoadOutcome | null>(null),
  ]);

  let issuerExistence: IssuerExistence;
  let issuerFlags: IssuerFlags | null = null;
  let homeDomain: string | null | undefined;
  let couldNotVerify = false;

  if (issuerOutcome.status === "loaded") {
    issuerExistence = "exists";
    issuerFlags = mapIssuerFlags(issuerOutcome.record);
    const domain = issuerOutcome.record.home_domain?.trim();
    homeDomain = domain ? domain : null;
  } else if (issuerOutcome.status === "not-found") {
    issuerExistence = "not-found";
  } else {
    issuerExistence = "unknown";
    couldNotVerify = true;
  }

  let hasTrustline: boolean | null = null;
  let trustlineAuthorization: TrustlineAuthorization | undefined;
  let trustlineClawbackEnabled: boolean | null | undefined;

  if (ownOutcome?.status === "loaded") {
    const line = (ownOutcome.record.balances ?? []).find(
      (b) => b.asset_code === code && b.asset_issuer === issuer
    );
    hasTrustline = line !== undefined;
    if (line) {
      trustlineAuthorization = authorizationOf(line);
      trustlineClawbackEnabled =
        typeof line.is_clawback_enabled === "boolean" ? line.is_clawback_enabled : null;
    }
  } else if (ownOutcome?.status === "not-found") {
    // Unfunded own account: known to have no trustline yet.
    hasTrustline = false;
  } else if (ownOutcome?.status === "failed") {
    couldNotVerify = true;
  }

  const assessment = assessTrustlineRisk({
    isNative: false,
    issuerFlags,
    issuerExistence,
    homeDomain,
    trustlineAuthorization,
    trustlineClawbackEnabled,
    couldNotVerify,
  });

  return {
    ...assessment,
    assetCode: code,
    issuer,
    isNative: false,
    issuerExistence,
    homeDomain: homeDomain ?? null,
    hasTrustline,
    fetchedAt: now(),
  };
}
