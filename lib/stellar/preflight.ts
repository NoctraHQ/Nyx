import { horizon, withTimeout } from "./client";
import type { AssetKind } from "./receive-request";
import { horizonStatus, withReadRetry } from "./retry";
import {
  isValidAddress,
  isValidAssetCode,
  isValidIssuer,
  isValidMemo,
  parseAmountToStroops,
} from "./validation";

/**
 * UI-free destination preflight for the send flow (issue #38).
 *
 * Before the user confirms a payment, this checks — against live Horizon
 * account data — whether the destination can actually receive it:
 * the account exists, a custom asset's trustline is present, authorised
 * and has enough limit headroom, and issuer flags that change what
 * "received" means (auth required/revocable/immutable, clawback) are
 * surfaced as warnings.
 *
 * Verdicts:
 *  - `blocking`: the payment would fail or must not be sent as-is.
 *  - `warning`: it can be sent, but the user should see why first.
 *  - `could-not-verify`: Horizon could not be read (429/5xx/network) or
 *    returned partial data. This is never reported as `ok` — an unchecked
 *    destination is not a checked one.
 *  - `ok`: every applicable check passed.
 *
 * Precedence when several apply: blocking > could-not-verify > warning > ok.
 *
 * One interpretation worth recording: a destination account that does not
 * exist (Horizon 404) is `blocking` for native XLM too, not just for
 * custom assets. A plain payment cannot create an account, and Nyx's send
 * flow has no create-account path, so "warning, send anyway" would only
 * produce a failed transaction. The message says exactly that.
 *
 * Account loading is injectable for tests; the default loader reads
 * Horizon through the shared client with the app's retry + timeout policy
 * and maps 404 to `null` (account does not exist) while rethrowing every
 * other failure so it can be classified as could-not-verify.
 */

/** Asset being sent: native XLM, or a custom code+issuer pair. */
export type PreflightAsset = AssetKind;

export interface PreflightInput {
  /** Destination G-address. */
  destination: string;
  asset: PreflightAsset;
  /** Decimal amount string, e.g. "12.5". */
  amount: string;
  /** Text memo, when the payment carries one. */
  memo?: string;
  /** The sender's own G-address, to warn on paying yourself. */
  ownPublicKey?: string;
}

export type PreflightSeverity = "blocking" | "warning" | "info" | "unknown";

export type PreflightCheckCode =
  | "invalid_destination"
  | "invalid_amount"
  | "invalid_asset"
  | "invalid_memo"
  | "invalid_own_account"
  | "own_account"
  | "destination_not_found"
  | "destination_unverified"
  | "partial_account_data"
  | "missing_trustline"
  | "trustline_frozen"
  | "trustline_maintain_liabilities_only"
  | "trustline_authorization_unknown"
  | "trustline_limit_exceeded"
  | "trustline_limit_unknown"
  | "destination_is_issuer"
  | "issuer_unverified"
  | "issuer_auth_required"
  | "issuer_auth_revocable"
  | "issuer_auth_immutable"
  | "issuer_clawback_enabled"
  | "memo_may_be_expected";

export interface PreflightCheck {
  code: PreflightCheckCode;
  severity: PreflightSeverity;
  message: string;
}

export type PreflightStatus = "ok" | "warning" | "blocking" | "could-not-verify";

export interface PreflightResult {
  status: PreflightStatus;
  checks: PreflightCheck[];
  /** Stable fingerprint of the input this result was computed for. */
  fingerprint: string;
}

/** One raw Horizon balance line, as far as preflight reads it. */
export interface RawPreflightBalance {
  asset_type?: unknown;
  asset_code?: unknown;
  asset_issuer?: unknown;
  balance?: unknown;
  limit?: unknown;
  buying_liabilities?: unknown;
  is_authorized?: unknown;
  is_authorized_to_maintain_liabilities?: unknown;
}

/** Raw Horizon account record, as far as preflight reads it. */
export interface RawPreflightAccount {
  id?: unknown;
  account_id?: unknown;
  home_domain?: unknown;
  flags?: {
    auth_required?: unknown;
    auth_revocable?: unknown;
    auth_immutable?: unknown;
    auth_clawback_enabled?: unknown;
  } | null;
  balances?: unknown;
}

/**
 * Loads a raw account record by G-address. Resolves `null` when the
 * account does not exist (Horizon 404); rejects on any other failure.
 */
export type PreflightAccountLoader = (
  accountId: string
) => Promise<RawPreflightAccount | null>;

/** Default loader: Horizon via the shared client, retry + timeout applied. */
export const defaultPreflightLoader: PreflightAccountLoader = async (accountId) => {
  try {
    const account = await withReadRetry(() =>
      withTimeout(horizon.accounts().accountId(accountId).call())
    );
    return account as unknown as RawPreflightAccount;
  } catch (error) {
    if (horizonStatus(error) === 404) return null;
    throw error;
  }
};

/**
 * Stable fingerprint of a preflight input, so a UI can tell whether a
 * result still matches the form it is showing. Amounts are fingerprinted
 * in stroops when parseable, so "1.5" and "1.5000000" match.
 */
export function preflightFingerprint(input: PreflightInput): string {
  const asset =
    input.asset === "native"
      ? "native"
      : `${input.asset?.code ?? ""}:${input.asset?.issuer ?? ""}`;
  const stroops =
    typeof input.amount === "string" ? parseAmountToStroops(input.amount) : null;
  return [
    input.destination ?? "",
    asset,
    stroops !== null ? stroops.toString() : (input.amount ?? ""),
    input.memo ?? "",
    input.ownPublicKey ?? "",
  ].join("|");
}

function check(
  code: PreflightCheckCode,
  severity: PreflightSeverity,
  message: string
): PreflightCheck {
  return { code, severity, message };
}

function statusFor(checks: PreflightCheck[]): PreflightStatus {
  if (checks.some((c) => c.severity === "blocking")) return "blocking";
  if (checks.some((c) => c.severity === "unknown")) return "could-not-verify";
  if (checks.some((c) => c.severity === "warning")) return "warning";
  return "ok";
}

/**
 * Parse a Horizon decimal string (balance/limit/liabilities) to stroops.
 * Unlike a payment amount, zero is valid here. Null when malformed.
 */
function decimalToStroops(value: unknown): bigint | null {
  if (typeof value !== "string" || !/^\d+(\.\d{1,7})?$/.test(value)) return null;
  const [whole, frac = ""] = value.split(".");
  return BigInt(whole) * 10_000_000n + BigInt((frac + "0000000").slice(0, 7));
}

function describeLoadFailure(error: unknown): string {
  const status = horizonStatus(error);
  if (status === 429) return "the network is rate-limiting requests";
  if (status !== undefined && status >= 500) return "the network returned an error";
  if ((error as { name?: string })?.name === "HorizonTimeoutError") {
    return "the network took too long to respond";
  }
  return "the network could not be reached";
}

/**
 * Run destination preflight. Never throws: input problems, missing
 * accounts and load failures all come back as checks.
 */
export async function runPreflight(
  input: PreflightInput,
  loader: PreflightAccountLoader = defaultPreflightLoader
): Promise<PreflightResult> {
  const fingerprint = preflightFingerprint(input);
  const checks: PreflightCheck[] = [];
  const finish = (): PreflightResult => ({
    status: statusFor(checks),
    checks,
    fingerprint,
  });

  // --- Local input validation (no network needed) -------------------------
  const destinationValid =
    typeof input.destination === "string" &&
    input.destination === input.destination.trim() &&
    isValidAddress(input.destination);
  if (!destinationValid) {
    checks.push(
      check(
        "invalid_destination",
        "blocking",
        "Destination is not a valid Stellar account address (G…)."
      )
    );
  }

  const amountStroops =
    typeof input.amount === "string" && input.amount === input.amount.trim()
      ? parseAmountToStroops(input.amount)
      : null;
  if (amountStroops === null) {
    checks.push(
      check(
        "invalid_amount",
        "blocking",
        "Amount must be a positive decimal with at most 7 places."
      )
    );
  }

  const isNative = input.asset === "native";
  let assetCode: string | undefined;
  let assetIssuer: string | undefined;
  if (input.asset !== "native") {
    assetCode = input.asset?.code;
    assetIssuer = input.asset?.issuer;
    if (
      typeof assetCode !== "string" ||
      !isValidAssetCode(assetCode) ||
      assetCode !== assetCode.trim() ||
      typeof assetIssuer !== "string" ||
      !isValidIssuer(assetIssuer) ||
      assetIssuer !== assetIssuer.trim() ||
      assetCode === "XLM"
    ) {
      checks.push(
        check(
          "invalid_asset",
          "blocking",
          assetCode === "XLM"
            ? 'Native XLM has no issuer; an issued "XLM" is not XLM.'
            : "Asset must be native XLM or a valid code and issuer pair."
        )
      );
    }
  }

  const hasMemo = typeof input.memo === "string" && input.memo !== "";
  if (input.memo !== undefined && typeof input.memo !== "string") {
    checks.push(check("invalid_memo", "blocking", "Memo must be text."));
  } else if (hasMemo && !isValidMemo(input.memo as string)) {
    checks.push(
      check("invalid_memo", "blocking", "Memo exceeds the 28-byte Stellar limit.")
    );
  }

  if (input.ownPublicKey !== undefined) {
    if (!isValidAddress(input.ownPublicKey)) {
      checks.push(
        check(
          "invalid_own_account",
          "warning",
          "Your own account address could not be recognised, so the self-payment check was skipped."
        )
      );
    } else if (destinationValid && input.destination === input.ownPublicKey) {
      checks.push(
        check(
          "own_account",
          "warning",
          "This is your own account. Sending to yourself still costs the network fee."
        )
      );
    }
  }

  if (checks.some((c) => c.severity === "blocking")) return finish();

  // --- Load destination (and issuer, for custom assets) -------------------
  const destinationIsIssuer = !isNative && input.destination === assetIssuer;
  const [destinationOutcome, issuerOutcome] = await Promise.all([
    loader(input.destination).then(
      (account) => ({ account }) as const,
      (error: unknown) => ({ error }) as const
    ),
    !isNative && !destinationIsIssuer
      ? loader(assetIssuer as string).then(
          (account) => ({ account }) as const,
          (error: unknown) => ({ error }) as const
        )
      : Promise.resolve(null),
  ]);

  if ("error" in destinationOutcome) {
    checks.push(
      check(
        "destination_unverified",
        "unknown",
        `Could not verify the destination account: ${describeLoadFailure(destinationOutcome.error)}. Try again before sending.`
      )
    );
    return finish();
  }

  const destination = destinationOutcome.account;
  if (destination === null) {
    checks.push(
      check(
        "destination_not_found",
        "blocking",
        isNative
          ? "This account does not exist on the network yet, and a Nyx payment cannot create it. Check the address, or ask the recipient to fund the account first."
          : `This account does not exist on the network yet, so it cannot hold ${assetCode}. Check the address.`
      )
    );
    return finish();
  }

  if (typeof destination !== "object") {
    checks.push(
      check(
        "partial_account_data",
        "unknown",
        "The destination account data was incomplete, so it could not be fully verified."
      )
    );
    return finish();
  }

  // Memo heuristic: an account with a home domain is usually operated by a
  // service (exchange/anchor) that credits deposits by memo.
  if (
    typeof destination.home_domain === "string" &&
    destination.home_domain !== "" &&
    !hasMemo
  ) {
    checks.push(
      check(
        "memo_may_be_expected",
        "warning",
        `This account belongs to ${destination.home_domain} and may expect a memo to credit the payment. Add the memo they gave you, if any.`
      )
    );
  } else if (
    destination.home_domain !== undefined &&
    destination.home_domain !== null &&
    typeof destination.home_domain !== "string"
  ) {
    checks.push(
      check(
        "partial_account_data",
        "unknown",
        "Part of the destination account data was unreadable, so it could not be fully verified."
      )
    );
  }

  if (isNative) {
    const hasNativeLine =
      Array.isArray(destination.balances) &&
      (destination.balances as RawPreflightBalance[]).some(
        (b) => b !== null && typeof b === "object" && b.asset_type === "native"
      );
    if (!hasNativeLine) {
      checks.push(
        check(
          "partial_account_data",
          "unknown",
          "The destination account data was incomplete, so it could not be fully verified."
        )
      );
    }
    return finish();
  }

  if (destinationIsIssuer) {
    checks.push(
      check(
        "destination_is_issuer",
        "info",
        `The destination is the issuer of ${assetCode}; no trustline is needed and the amount returns to the issuer.`
      )
    );
    return finish();
  }

  // --- Trustline checks ----------------------------------------------------
  if (!Array.isArray(destination.balances)) {
    checks.push(
      check(
        "partial_account_data",
        "unknown",
        "The destination account data did not include balances, so its trustline could not be verified."
      )
    );
  } else {
    const line = (destination.balances as RawPreflightBalance[]).find(
      (b) =>
        b !== null &&
        typeof b === "object" &&
        (b.asset_type === "credit_alphanum4" || b.asset_type === "credit_alphanum12") &&
        b.asset_code === assetCode &&
        b.asset_issuer === assetIssuer
    );

    if (!line) {
      checks.push(
        check(
          "missing_trustline",
          "blocking",
          `This account has no trustline for ${assetCode}, so it cannot receive it. Ask the recipient to add the trustline first.`
        )
      );
    } else {
      if (line.is_authorized === false) {
        if (line.is_authorized_to_maintain_liabilities === true) {
          checks.push(
            check(
              "trustline_maintain_liabilities_only",
              "blocking",
              `The issuer has restricted this account's ${assetCode} trustline to maintaining existing liabilities; it cannot receive new payments.`
            )
          );
        } else {
          checks.push(
            check(
              "trustline_frozen",
              "blocking",
              `The issuer has frozen this account's ${assetCode} trustline, so it cannot receive ${assetCode}.`
            )
          );
        }
      } else if (line.is_authorized !== true) {
        checks.push(
          check(
            "trustline_authorization_unknown",
            "unknown",
            `Could not confirm whether this account is authorised to hold ${assetCode}.`
          )
        );
      }

      const limit = decimalToStroops(line.limit);
      const balance = decimalToStroops(line.balance);
      const buying =
        line.buying_liabilities === undefined
          ? null
          : decimalToStroops(line.buying_liabilities);
      if (limit === null || balance === null) {
        checks.push(
          check(
            "trustline_limit_unknown",
            "unknown",
            `Could not read this account's ${assetCode} trustline limit, so headroom could not be verified.`
          )
        );
      } else {
        if (buying === null) {
          checks.push(
            check(
              "trustline_limit_unknown",
              "unknown",
              `Could not read this account's ${assetCode} buying liabilities, so trustline headroom could not be fully verified.`
            )
          );
        }
        const headroom = limit - balance - (buying ?? 0n);
        if (amountStroops !== null && headroom < amountStroops) {
          checks.push(
            check(
              "trustline_limit_exceeded",
              "blocking",
              `This amount exceeds the account's remaining ${assetCode} trustline limit. Ask the recipient to raise the limit or send less.`
            )
          );
        }
      }
    }
  }

  // --- Issuer flag warnings -------------------------------------------------
  if (
    issuerOutcome === null ||
    "error" in issuerOutcome ||
    issuerOutcome.account === null
  ) {
    checks.push(
      check(
        "issuer_unverified",
        "unknown",
        `Could not verify the ${assetCode} issuer account, so issuer restrictions could not be checked.`
      )
    );
  } else {
    const flags = issuerOutcome.account.flags;
    if (!flags || typeof flags !== "object") {
      checks.push(
        check(
          "issuer_unverified",
          "unknown",
          `The ${assetCode} issuer account data was incomplete, so issuer restrictions could not be checked.`
        )
      );
    } else {
      const flagValues = [
        flags.auth_required,
        flags.auth_revocable,
        flags.auth_immutable,
        flags.auth_clawback_enabled,
      ];
      if (flagValues.some((value) => typeof value !== "boolean")) {
        checks.push(
          check(
            "issuer_unverified",
            "unknown",
            `Part of the ${assetCode} issuer's flags were unreadable, so issuer restrictions could not be fully checked.`
          )
        );
      }
      if (flags.auth_required === true) {
        checks.push(
          check(
            "issuer_auth_required",
            "warning",
            `The ${assetCode} issuer requires authorisation for trustlines and can revoke it.`
          )
        );
      }
      if (flags.auth_revocable === true) {
        checks.push(
          check(
            "issuer_auth_revocable",
            "warning",
            `The ${assetCode} issuer can revoke trustline authorisation, freezing holders' balances.`
          )
        );
      }
      if (flags.auth_immutable === true) {
        checks.push(
          check(
            "issuer_auth_immutable",
            "warning",
            `The ${assetCode} issuer's authorisation flags are immutable and cannot be changed.`
          )
        );
      }
      if (flags.auth_clawback_enabled === true) {
        checks.push(
          check(
            "issuer_clawback_enabled",
            "warning",
            `The ${assetCode} issuer has clawback enabled and can reclaim ${assetCode} from holders.`
          )
        );
      }
    }
  }

  return finish();
}

/**
 * Guards against stale preflight results: each `run` supersedes the
 * previous one, and a superseded run resolves `{ stale: true }` instead of
 * a result the UI might mistake for current. Typical use: one runner per
 * send form, calling `run` whenever destination/asset/amount changes.
 */
export class PreflightRunner {
  private sequence = 0;

  constructor(private readonly loader: PreflightAccountLoader = defaultPreflightLoader) {}

  /** Invalidate any in-flight run without starting a new one. */
  cancel(): void {
    this.sequence += 1;
  }

  async run(
    input: PreflightInput
  ): Promise<{ stale: false; result: PreflightResult } | { stale: true }> {
    const token = ++this.sequence;
    const result = await runPreflight(input, this.loader);
    if (token !== this.sequence) return { stale: true };
    return { stale: false, result };
  }
}
