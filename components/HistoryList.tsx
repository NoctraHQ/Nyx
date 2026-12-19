"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card, CardTitle } from "./ui/Card";
import { Button } from "./ui/Button";
import { useWallet } from "./WalletProvider";
import { explorerTxUrl, stellarConfig } from "../lib/stellar/config";
import { fetchHistoryPage, type HistoryEntry } from "../lib/stellar/payments";
import { friendlyErrorMessage } from "../lib/errors";
import { explainHistoryFailure } from "../lib/stellar/history-errors";
import { formatHistoryReceipt } from "../lib/history/receipt";
import { formatAbsoluteHistoryTime, formatRelativeHistoryTime, groupHistoryEntries } from "../lib/history/grouping";
import { deriveAccountLifecycle, describeLifecycleError } from "../lib/stellar/lifecycle";
import {
  formatAssetLabel,
  formatStroops,
  summariseHistory,
  type HistorySummary,
} from "../lib/history/summary";

export function HistoryList({
  previouslyFunded: previouslyFundedProp,
}: {
  /** Dashboard-coordinated "was funded this view" (merged detection). */
  previouslyFunded?: boolean;
} = {}) {
  const { publicKey, status, friendlyError, notFunded, balances, reserve, refresh } =
    useWallet();
  // Merged-while-viewing detection for this view (see lifecycle.ts).
  const [wasFunded, setWasFunded] = useState(false);
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedFailures, setExpandedFailures] = useState<string[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [fallback, setFallback] = useState<{ id: string; text: string } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const requestId = useRef(0);

  const load = useCallback(
    async (after?: string) => {
      // An unfunded/merged account has no readable Horizon history;
      // never fabricate rows or surface a raw 404 for it.
      if (!publicKey || notFunded) return;
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const page = await fetchHistoryPage(publicKey, after);
        if (id !== requestId.current) return; // stale response
        setEntries((prev) => (after ? [...prev, ...page.entries] : page.entries));
        setCursor(page.nextCursor);
      } catch (e) {
        if (id !== requestId.current) return;
        console.error(friendlyErrorMessage(e));
        setError(
          describeLifecycleError(e, {
            context: "history",
            networkName: stellarConfig.name,
          }) ?? friendlyError(e)
        );
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [publicKey, friendlyError, notFunded]
  );

  useEffect(() => {
    if (!notFunded && (reserve !== null || balances.length > 0)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- recording observed funded state for merged detection
      setWasFunded(true);
    }
  }, [notFunded, reserve, balances.length]);

  useEffect(() => {
    if (publicKey && !notFunded) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch history when the connected account changes
      void load();
    } else if (!publicKey) {
      setEntries([]);
      setCursor(null);
    }
    // When the account becomes unfunded/merged mid-view, keep any rows
    // already loaded from Horizon (they are real) but label them stale
    // below; do not fetch or invent replacements.
  }, [publicKey, load, notFunded]);

  const copyReceipt = async (entry: HistoryEntry) => {
    const text = formatHistoryReceipt(entry, { accountAddress: publicKey ?? undefined });
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(text);
      setCopiedId(entry.id);
      setFallback(null);
      setAnnouncement("Receipt copied.");
    } catch {
      // Clipboard denied or unavailable: show the receipt as selectable
      // text so the user can still copy it by hand.
      setCopiedId(null);
      setFallback({ id: entry.id, text });
      setAnnouncement("Copy failed. Select the receipt text to copy it.");
    }
  };

  // Recomputed only when a page lands or the account changes, so hundreds of
  // loaded rows don't re-summarise on every render.
  const summary = useMemo(
    () => summariseHistory(entries, { accountId: publicKey ?? undefined }),
    [entries, publicKey]
  );

  if (!publicKey) return null;
  const groups = groupHistoryEntries(entries);

  const lifecycle = deriveAccountLifecycle({
    notFunded,
    accountKnown: reserve !== null || balances.length > 0,
    previouslyFunded: previouslyFundedProp ?? wasFunded,
    balances,
    reserve,
    networkName: stellarConfig.name,
    friendbotAvailable: Boolean(stellarConfig.friendbotUrl),
  });

  return (
    <Card>
      <CardTitle>Activity</CardTitle>
      <p className="mb-3 text-xs text-dim">
        Copy receipt shares that one payment&apos;s amount and counterparty with whoever
        you send it to. It does not include your balance or other activity.
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {notFunded && (
        <div
          className="mb-3 rounded-xl border border-blush-200 bg-blush-50 px-3 py-2"
          role={lifecycle.state === "merged-closed" ? "alert" : "status"}
        >
          <p className="text-sm font-medium text-ink">{lifecycle.headline}</p>
          <p className="mt-1 text-sm text-dim">
            {entries.length > 0
              ? "The activity below is the last history loaded from Horizon before the account disappeared; it may no longer be current. Nyx will not invent newer rows."
              : "There is no Horizon history to show for an account that does not exist on this network yet. If you just funded it, Horizon may still be catching up."}
          </p>
          <button
            type="button"
            disabled={status === "loading"}
            onClick={() => void refresh()}
            className="mt-2 text-sm font-medium text-blush-500 hover:text-blush-600 disabled:opacity-50"
          >
            Refresh
          </button>
        </div>
      )}
      {error && !notFunded && <p className="mb-3 text-sm text-danger">{error}</p>}
      {entries.length > 0 && (
        <HistorySummaryView summary={summary} hasMore={cursor !== null} />
      )}
      {entries.length === 0 && !loading && !error && !notFunded ? (
        <p className="text-sm text-dim">No transactions yet on this account.</p>
      ) : entries.length === 0 ? null : (
        <div className="flex flex-col gap-5">
          {groups.map((group) => (
            <section key={group.key} aria-labelledby={`history-group-${group.key}`}>
              <h3 id={`history-group-${group.key}`} className="mb-1 text-xs font-semibold uppercase tracking-wide text-dim">
                {group.label}
              </h3>
              <ul className="divide-y divide-blush-200">
                {group.entries.map((entry) => {
                  const expanded = expandedFailures.includes(entry.id);
                  const explanation = !entry.successful ? explainHistoryFailure(entry.resultCode) : null;
                  return (
                    <li key={entry.id} className="py-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className={`truncate text-sm font-medium ${entry.direction === "received" ? "text-success" : "text-ink"}`}>
                            {entry.direction === "received" ? "+" : "−"}
                            {entry.amount} {entry.assetCode === "native" ? "XLM" : entry.assetCode}
                          </p>
                          <p className="truncate text-xs text-dim">
                            {entry.direction === "received" ? "from" : "to"}{" "}
                            {entry.counterparty.slice(0, 6)}…{entry.counterparty.slice(-4)}
                            {entry.memo ? ` · ${entry.memo}` : ""}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <time dateTime={entry.createdAt} tabIndex={0}
                            title={formatAbsoluteHistoryTime(entry.createdAt)}
                            aria-label={formatAbsoluteHistoryTime(entry.createdAt)}
                            className="text-xs text-dim">
                            {formatRelativeHistoryTime(entry.createdAt)}
                          </time>
                          {!entry.successful ? (
                            <button type="button" aria-expanded={expanded}
                              aria-controls={`failure-${entry.id}`}
                              onClick={() => setExpandedFailures((current) => expanded
                                ? current.filter((id) => id !== entry.id)
                                : [...current, entry.id])}
                              className="text-xs font-medium text-danger underline underline-offset-2">
                              failed · {expanded ? "hide details" : "details"}
                            </button>
                          ) : (
                            <a href={explorerTxUrl(entry.hash)} target="_blank" rel="noreferrer"
                              className="text-xs font-medium text-blush-500 hover:text-blush-600">
                              view in explorer
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => void copyReceipt(entry)}
                            className="text-xs font-medium text-blush-500 hover:text-blush-600"
                          >
                            {copiedId === entry.id ? "Copied" : "Copy receipt"}
                          </button>
                        </div>
                      </div>
                      {expanded && explanation && (
                        <div id={`failure-${entry.id}`} className="mt-2 rounded-xl bg-blush-50 p-3 text-xs text-ink"
                          role="region" aria-label="Failure explanation">
                          <p className="font-medium">Funds did not move.</p>
                          <p className="mt-1">{explanation.cause}</p>
                          <p className="mt-1"><span className="font-medium">Next step:</span> {explanation.nextStep}</p>
                          {entry.resultCode && <p className="mt-1 text-dim">Result code: <code>{entry.resultCode}</code></p>}
                          {entry.feeCharged && <p className="mt-1 text-dim">Network fee charged: {(Number(entry.feeCharged) / 10_000_000).toFixed(7)} XLM. Failed transactions can still incur a network fee.</p>}
                          <a href={explorerTxUrl(entry.hash)} target="_blank" rel="noreferrer"
                            className="mt-2 inline-block font-medium text-blush-600 underline">
                            View transaction in explorer
                          </a>
                        </div>
                      )}
                      {fallback?.id === entry.id && (
                        <div className="mt-2 w-full">
                          <label htmlFor={`receipt-${entry.id}`} className="text-xs text-dim">
                            Receipt text. Select it and copy:
                          </label>
                          <textarea
                            id={`receipt-${entry.id}`}
                            readOnly
                            value={fallback.text}
                            rows={10}
                            autoFocus
                            onFocus={(e) => e.currentTarget.select()}
                            className="mt-1 w-full rounded-xl border border-blush-200 bg-white p-2 font-mono text-xs text-ink"
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
      {cursor && !notFunded && (
        <div className="mt-4 text-center">
          <Button variant="secondary" onClick={() => void load(cursor ?? undefined)} disabled={loading}>
            {loading ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
      {loading && entries.length === 0 && !notFunded && (
        <p className="mt-2 text-center text-xs text-dim">Loading activity…</p>
      )}
    </Card>
  );
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Monthly in/out/net per asset over the loaded rows only. Amounts are in
 * each asset's own units; nothing here is a price or fiat value.
 */
function HistorySummaryView({
  summary,
  hasMore,
}: {
  summary: HistorySummary;
  hasMore: boolean;
}) {
  const { months, totalEntries, skippedCount } = summary;
  return (
    <section aria-labelledby="history-summary-title" className="mb-5">
      <h3
        id="history-summary-title"
        className="mb-1 text-xs font-semibold uppercase tracking-wide text-dim"
      >
        Monthly summary
      </h3>
      <p className="mb-3 text-xs text-dim" aria-live="polite">
        Covers {plural(totalEntries, "loaded entry", "loaded entries")} across{" "}
        {plural(months.length, "month", "months")}.{" "}
        {hasMore
          ? "Older activity isn't included yet; Load more extends the summary."
          : "This is all the payment history for this account."}{" "}
        Totals are in each asset&apos;s own units, not a currency value.
        {skippedCount > 0
          ? ` ${plural(skippedCount, "entry", "entries")} could not be read and ${skippedCount === 1 ? "is" : "are"} left out.`
          : ""}
      </p>
      <div className="flex flex-col gap-4">
        {months.map((month) => (
          <div key={month.key}>
            <table className="w-full text-left text-sm">
              <caption className="mb-1 text-left text-sm font-medium text-ink">
                {month.label}
              </caption>
              <thead>
                <tr className="text-xs text-dim">
                  <th scope="col" className="py-1 font-medium">
                    Asset
                  </th>
                  <th scope="col" className="py-1 text-right font-medium">
                    Received
                  </th>
                  <th scope="col" className="py-1 text-right font-medium">
                    Sent
                  </th>
                  <th scope="col" className="py-1 text-right font-medium">
                    Net
                  </th>
                  <th scope="col" className="py-1 text-right font-medium">
                    Entries
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-blush-200">
                {month.assets.map((asset) => (
                  <tr key={asset.key}>
                    <th scope="row" className="py-1 font-medium text-ink">
                      <span title={asset.assetIssuer}>{formatAssetLabel(asset)}</span>
                    </th>
                    <td className="py-1 text-right text-success">
                      {formatStroops(asset.receivedStroops)}
                    </td>
                    <td className="py-1 text-right text-ink">
                      {formatStroops(asset.sentStroops)}
                    </td>
                    <td className="py-1 text-right text-ink">
                      {asset.netStroops > 0n ? "+" : ""}
                      {formatStroops(asset.netStroops)}
                    </td>
                    <td className="py-1 text-right text-dim">{asset.entryCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {(month.selfPaymentCount > 0 || month.failedCount > 0) && (
              <ul className="mt-1 text-xs text-dim">
                {month.assets
                  .filter((asset) => asset.selfPaymentCount > 0)
                  .map((asset) => (
                    <li key={`self-${asset.key}`}>
                      Self-payments, not counted as received or sent:{" "}
                      {plural(asset.selfPaymentCount, "entry", "entries")} moving{" "}
                      {formatStroops(asset.selfPaymentStroops)} {formatAssetLabel(asset)}
                    </li>
                  ))}
                {month.failedCount > 0 && (
                  <li>
                    Failed, excluded from totals:{" "}
                    {plural(month.failedCount, "entry", "entries")}
                  </li>
                )}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
