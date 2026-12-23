"use client";

import { useEffect, useState } from "react";

import {
  fetchTrustlineRisk,
  isTrustlineRiskStale,
  type TrustlineRiskReport,
} from "../lib/stellar/trustline-risk";

const ICON: Record<string, string> = {
  high: "⛔",
  caution: "⚠",
  unknown: "?",
  info: "ℹ",
};

/**
 * Trustline risk checklist (issue #46): icon + text severity, never
 * colour alone, freshness-labelled, unknown shown as unknown.
 */
export function TrustlineRiskPanel({
  assetCode,
  assetIssuer,
  ownPublicKey,
  report: supplied,
}: {
  assetCode: string;
  assetIssuer?: string;
  ownPublicKey?: string | null;
  report?: TrustlineRiskReport;
}) {
  const [report, setReport] = useState<TrustlineRiskReport | null>(supplied ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (supplied || assetCode === "native" || !assetIssuer) return;
    let alive = true;
    fetchTrustlineRisk({ code: assetCode, issuer: assetIssuer }, ownPublicKey)
      .then((loaded) => {
        if (alive) setReport(loaded);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [supplied, assetCode, assetIssuer, ownPublicKey]);

  if (assetCode === "native") return null;
  if (failed) {
    return (
      <p role="status" className="text-xs text-dim dark:text-dim-dark">
        ? Could not verify issuer risk signals right now — treat this asset as unknown,
        not safe.
      </p>
    );
  }
  if (!report) {
    return (
      <p role="status" className="text-xs text-dim dark:text-dim-dark">
        Checking issuer risk signals…
      </p>
    );
  }
  return (
    <div className="mt-2 rounded-xl border border-blush-200 px-3 py-2 dark:border-blush-800">
      <p className="text-xs font-medium text-ink dark:text-ink-dark">
        {ICON[report.overall] ?? "ℹ"} Issuer risk: {report.overall}
        {isTrustlineRiskStale(report.fetchedAt) ? " (stale — refresh to re-check)" : ""}
      </p>
      <p className="mt-1 text-xs text-dim dark:text-dim-dark">{report.summary}</p>
      <ul className="mt-1 space-y-1">
        {report.signals.map((signal) => (
          <li key={signal.code} className="text-xs text-dim dark:text-dim-dark">
            <span aria-hidden="true">{ICON[signal.severity]} </span>
            <span className="font-medium text-ink dark:text-ink-dark">
              {signal.severity}: {signal.title}.
            </span>{" "}
            {signal.consequence}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-dim dark:text-dim-dark">
        Checked {new Date(report.fetchedAt).toLocaleTimeString()} · read-only
      </p>
    </div>
  );
}
