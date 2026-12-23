import { FeeBumpTransaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { stroopsToAmount } from "./validation";

/** Decoded operation summary for SEP-7 review screens (read-only). */
export interface Sep7DecodedOperation {
  type: string;
  summary: string;
  dangerous: boolean;
}

/** Human-readable, risk-annotated decode of a SEP-7 transaction XDR. */
export interface Sep7DecodedTransaction {
  status: "decoded" | "unreviewable";
  isFeeBump: boolean;
  feeStroops?: string;
  feeXlm?: string;
  memo?: string;
  timebounds?: { minTime?: string; maxTime?: string; expired?: boolean };
  operations: Sep7DecodedOperation[];
  warnings: string[];
  reason?: string;
}

/** High-fee warning threshold in stroops (0.1 XLM). */
export const SEP7_HIGH_FEE_STROOPS = 1_000_000n;

/**
 * Decode a SEP-7 transaction XDR safely without signing or submitting.
 * Flags high fees, account merge, signer/threshold changes (`setOptions`),
 * expired timebounds, fee-bump envelopes, and Soroban invocations.
 */
export function inspectSep7TransactionXdr(
  xdrBase64: string,
  networkPassphrase: string,
  nowUnixSecs: number = Math.floor(Date.now() / 1000)
): Sep7DecodedTransaction {
  let tx: ReturnType<typeof TransactionBuilder.fromXDR>;
  try {
    tx = TransactionBuilder.fromXDR(xdrBase64, networkPassphrase);
  } catch {
    return {
      status: "unreviewable",
      isFeeBump: false,
      operations: [],
      warnings: ["Transaction XDR could not be decoded for review; never blind-sign."],
      reason: "Invalid or unsupported XDR payload for this network passphrase.",
    };
  }

  const warnings: string[] = [];
  if (tx instanceof FeeBumpTransaction) {
    warnings.push("Fee-bump transaction envelope cannot be fully reviewed here.");
    return {
      status: "unreviewable",
      isFeeBump: true,
      feeStroops: tx.fee,
      feeXlm: stroopsToAmount(BigInt(tx.fee)),
      operations: [],
      warnings,
      reason: "Fee-bump transactions require manual review before signing.",
    };
  }

  const feeStroops = tx.fee;
  const feeBig = BigInt(feeStroops);
  if (feeBig >= SEP7_HIGH_FEE_STROOPS) {
    warnings.push(
      `High fee warning: ${stroopsToAmount(feeBig)} XLM (${feeStroops} stroops).`
    );
  }

  let timebounds: Sep7DecodedTransaction["timebounds"];
  if (tx.timeBounds) {
    const maxTimeNum = Number(tx.timeBounds.maxTime);
    const expired = maxTimeNum > 0 && maxTimeNum < nowUnixSecs;
    if (expired) warnings.push("Transaction timebounds are already expired.");
    timebounds = {
      minTime: tx.timeBounds.minTime !== "0" ? tx.timeBounds.minTime : undefined,
      maxTime: maxTimeNum > 0 ? tx.timeBounds.maxTime : undefined,
      expired,
    };
  }

  let unreviewable = false;
  const operations: Sep7DecodedOperation[] = tx.operations.map((op) => {
    switch (op.type) {
      case "payment":
        return {
          type: op.type,
          summary: `Send ${op.amount} ${op.asset.isNative() ? "XLM" : op.asset.code} to ${op.destination}`,
          dangerous: false,
        };
      case "accountMerge":
        warnings.push(
          `DANGER: accountMerge permanently closes the account and transfers all XLM to ${op.destination}.`
        );
        return {
          type: op.type,
          summary: `Merge account into ${op.destination}`,
          dangerous: true,
        };
      case "setOptions": {
        const changesSignerOrThreshold =
          op.signer !== undefined ||
          op.masterWeight !== undefined ||
          op.lowThreshold !== undefined ||
          op.medThreshold !== undefined ||
          op.highThreshold !== undefined;
        if (changesSignerOrThreshold) {
          warnings.push(
            "DANGER: setOptions modifies signers or account thresholds — review carefully."
          );
        }
        return {
          type: op.type,
          summary: changesSignerOrThreshold
            ? "Modify account signers or thresholds"
            : "Update account options",
          dangerous: changesSignerOrThreshold,
        };
      }
      case "invokeHostFunction":
        unreviewable = true;
        warnings.push(
          "Soroban contract invocation (invokeHostFunction) cannot be fully reviewed here; never blind-sign."
        );
        return {
          type: op.type,
          summary: "Soroban contract invocation (cannot fully review)",
          dangerous: true,
        };
      default:
        return { type: op.type, summary: `Operation: ${op.type}`, dangerous: false };
    }
  });

  const memo =
    tx.memo && tx.memo.type !== "none"
      ? `${tx.memo.type}: ${String(tx.memo.value ?? "")}`
      : undefined;

  return {
    status: unreviewable ? "unreviewable" : "decoded",
    isFeeBump: false,
    feeStroops,
    feeXlm: stroopsToAmount(feeBig),
    memo,
    timebounds,
    operations,
    warnings,
  };
}
