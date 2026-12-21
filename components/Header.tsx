"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { useWallet } from "./WalletProvider";
import { LocaleSwitcher, useLocale } from "./LocaleProvider";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { stellarConfig } from "../lib/stellar/config";
import type { MessageKey } from "../lib/i18n/messages";
import { RpcHealthBadge } from "./RpcHealthBadge";

const TABS: { href: string; labelKey: MessageKey }[] = [
  { href: "/", labelKey: "nav.dashboard" },
  { href: "/send", labelKey: "nav.send" },
  { href: "/receive", labelKey: "nav.receive" },
  { href: "/receive-request", labelKey: "nav.receiveRequest" },
  { href: "/streams", labelKey: "nav.streams" },
  { href: "/trustlines", labelKey: "nav.trustlines" },
  { href: "/market", labelKey: "nav.market" },
  { href: "/swap", labelKey: "nav.swap" },
  { href: "/contracts", labelKey: "nav.contracts" },
  { href: "/anchors", labelKey: "nav.anchors" },
];

/**
 * Top bar: Nyx wordmark, tab navigation, network badge, and the session
 * controls. "Lock" keeps the wallet but clears the key from memory;
 * "Log out" erases the stored wallet and requires confirming you hold the
 * secret key backup, because it is otherwise unrecoverable.
 */
export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useLocale();
  const { publicKey, accountLabel, walletStatus, lock, logout } = useWallet();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [lastWalletStatus, setLastWalletStatus] = useState(walletStatus);

  // Auto-lock must fully close and reset the dialog, not just hide it.
  // Otherwise unlocking would reopen it with the box already ticked.
  if (walletStatus !== lastWalletStatus) {
    setLastWalletStatus(walletStatus);
    if (walletStatus !== "unlocked") {
      setConfirmOpen(false);
      setAcknowledged(false);
    }
  }

  const isCreate = pathname === "/create" || pathname === "/unlock";

  const closeConfirm = useCallback(() => {
    setConfirmOpen(false);
    setAcknowledged(false);
  }, []);

  const doLogout = () => {
    if (!acknowledged) return;
    logout();
    closeConfirm();
    router.replace("/create");
  };

  return (
    <header className="border-b border-blush-200 bg-white">
      <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
        <div className="flex items-center gap-6">
          <Link href="/" className="text-xl font-bold tracking-tight text-blush-700">
            Nyx
          </Link>
          {!isCreate && (
            <nav
              aria-label={t("nav.primaryLabel")}
              className="hidden items-center gap-1 sm:flex"
            >
              {TABS.map((tab) => (
                <Link
                  key={tab.href}
                  href={tab.href}
                  aria-current={pathname === tab.href ? "page" : undefined}
                  className={`rounded-xl px-3 py-1.5 text-sm transition-colors ${
                    pathname === tab.href
                      ? "bg-blush-100 font-medium text-blush-700"
                      : "text-dim hover:text-ink"
                  }`}
                >
                  {t(tab.labelKey)}
                </Link>
              ))}
            </nav>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <LocaleSwitcher />
          <RpcHealthBadge />
          <span className="rounded-full bg-blush-100 px-2.5 py-0.5 text-xs font-medium text-blush-700">
            {stellarConfig.name}
          </span>
          {publicKey && (
            <div className="flex items-center gap-2">
              {accountLabel && (
                <span className="max-w-[9rem] truncate text-xs font-medium text-ink">
                  {accountLabel}
                </span>
              )}
              <span
                dir="ltr"
                className="hidden max-w-[10rem] truncate font-mono text-xs text-dim min-[420px]:block"
              >
                {publicKey.slice(0, 6)}…{publicKey.slice(-6)}
              </span>
              <Button variant="ghost" onClick={lock}>
                {t("header.lock")}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setAcknowledged(false);
                  setConfirmOpen(true);
                }}
              >
                {t("header.logout")}
              </Button>
            </div>
          )}
        </div>
      </div>
      {!isCreate && walletStatus === "unlocked" && (
        <nav
          aria-label={t("nav.mobileLabel")}
          className="flex items-center gap-1 overflow-x-auto border-t border-blush-200 px-4 py-2 sm:hidden"
        >
          {TABS.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={pathname === tab.href ? "page" : undefined}
              className={`shrink-0 rounded-xl px-3 py-1.5 text-sm ${
                pathname === tab.href
                  ? "bg-blush-100 font-medium text-blush-700"
                  : "text-dim"
              }`}
            >
              {t(tab.labelKey)}
            </Link>
          ))}
        </nav>
      )}

      <Dialog
        open={confirmOpen && walletStatus === "unlocked"}
        onClose={closeConfirm}
        labelledBy="logout-dialog-title"
        describedBy="logout-dialog-summary"
      >
        <h2 id="logout-dialog-title" className="text-base font-semibold text-ink">
          {t("logout.title")}
        </h2>
        <div id="logout-dialog-summary" className="mt-2 space-y-2 text-sm text-ink">
          <p>
            {t("logout.accountPrefix")}{" "}
            <span dir="ltr" className="inline-block font-mono text-xs">
              {publicKey ? `${publicKey.slice(0, 6)}\u2026${publicKey.slice(-6)}` : ""}
            </span>
          </p>
          <p>{t("logout.warningDelete")}</p>
          <p>{t("logout.warningLockDifference")}</p>
          <p className="font-medium text-danger">{t("logout.warningBackupFirst")}</p>
        </div>
        <label className="mt-4 flex items-start gap-2 text-sm text-ink">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
            className="mt-0.5 accent-blush-500"
          />
          {t("logout.acknowledge")}
        </label>
        <div className="mt-5 flex justify-end gap-3">
          <Button variant="secondary" onClick={closeConfirm}>
            {t("logout.cancel")}
          </Button>
          <Button variant="danger" disabled={!acknowledged} onClick={doLogout}>
            {t("logout.confirm")}
          </Button>
        </div>
      </Dialog>
    </header>
  );
}
