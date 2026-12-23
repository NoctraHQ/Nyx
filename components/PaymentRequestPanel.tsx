"use client";

import { useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";

import { Button } from "./ui/Button";
import { CopyButton } from "./ui/CopyButton";
import { Input } from "./ui/Input";
import { BRAND_ROSE, SURFACE_WHITE } from "../lib/theme";
import {
  generatePaymentRequest,
  paymentRequestFitsQr,
} from "../lib/stellar/payment-request";
import type { Balance } from "../lib/stellar/account";

/**
 * Receive-side SEP-7-style payment request generator (issue #37).
 * Copy-link and QR encode the byte-identical URI; oversized URIs degrade
 * to copy-link only with an explanation.
 */
export function PaymentRequestPanel({
  publicKey,
  balances,
}: {
  publicKey: string;
  balances: Balance[];
}) {
  const [assetKey, setAssetKey] = useState("native");
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const asset =
    assetKey === "native"
      ? undefined
      : balances.find((b) => `${b.assetCode}:${b.assetIssuer}` === assetKey);
  const generated = useMemo(
    () =>
      generatePaymentRequest({
        destination: publicKey,
        amount: amount.trim() || undefined,
        assetCode: asset?.assetCode,
        assetIssuer: asset?.assetIssuer,
        memo: memo || undefined,
        memoType: memo ? "MEMO_TEXT" : undefined,
      }),
    [publicKey, amount, memo, asset]
  );
  const uri = generated.ok ? generated.uri : null;
  const fitsQr = uri ? paymentRequestFitsQr(uri) : false;

  return (
    <section aria-label="Payment request link" className="mt-5 text-start">
      <p className="text-sm font-medium text-ink dark:text-ink-dark">
        Request a specific payment
      </p>
      <p className="mt-1 text-xs text-dim dark:text-dim-dark">
        Creates a shareable payment-request link with amount, asset, and memo prefilled.
        Whoever opens it must review and confirm before anything is sent.
      </p>
      <div className="mt-3 flex flex-col gap-3">
        <label className="text-sm font-medium text-ink dark:text-ink-dark">
          Asset
          <select
            aria-label="Request asset"
            value={assetKey}
            onChange={(e) => setAssetKey(e.target.value)}
            className="mt-1 w-full rounded-xl border border-blush-200 bg-white px-3 py-2 text-sm text-ink outline-none focus:ring-2 focus:ring-blush-400 dark:border-blush-800 dark:bg-blush-950 dark:text-ink-dark"
          >
            <option value="native">XLM (native)</option>
            {balances
              .filter((b) => b.assetCode !== "native" && b.assetIssuer)
              .map((b) => (
                <option
                  key={`${b.assetCode}:${b.assetIssuer}`}
                  value={`${b.assetCode}:${b.assetIssuer}`}
                >
                  {b.assetCode} · {b.assetIssuer}
                </option>
              ))}
          </select>
        </label>
        <Input
          id="request-amount"
          label="Amount (optional)"
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          error={!generated.ok && amount ? generated.message : undefined}
        />
        <Input
          id="request-memo"
          label="Memo (optional, max 28 bytes)"
          autoComplete="off"
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
        />
      </div>
      {uri && (
        <div className="mt-3 flex flex-col items-center gap-3">
          {fitsQr ? (
            <div className="rounded-xl border border-blush-200 bg-white p-4">
              <QRCodeSVG
                value={uri}
                size={180}
                bgColor={SURFACE_WHITE}
                fgColor={BRAND_ROSE}
                level="M"
              />
            </div>
          ) : (
            <p role="status" className="text-xs text-dim dark:text-dim-dark">
              This request is too long for a QR code — share the copy link instead.
            </p>
          )}
          <p className="w-full break-all font-mono text-xs text-ink dark:text-ink-dark">
            {uri}
          </p>
          <CopyButton
            value={uri}
            label="Copy payment request link"
            copiedLabel="Copied!"
          />
        </div>
      )}
      {!generated.ok && !amount && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {generated.message}
        </p>
      )}
    </section>
  );
}
