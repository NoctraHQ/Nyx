"use client";

import { useCallback, useState } from "react";

import { Card, CardTitle } from "./ui/Card";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { useWallet } from "./WalletProvider";
import {
  addWatchOnlyEntry,
  removeWatchOnlyEntry,
  loadWatchOnlyEntries,
  type WatchOnlyEntry,
} from "../lib/wallet/storage";
import { isValidWatchOnlyPublicKey } from "../lib/stellar/validation";

/**
 * Watch-only account manager: add, list, and remove public keys that are
 * tracked for balances/history without holding their secret key.
 */
export function WatchOnlyManager() {
  const { publicKey, ownedPublicKey, watchOnly, selectWatchOnlyAccount, walletStatus } =
    useWallet();
  const canView = walletStatus === "unlocked";
  const [entries, setEntries] = useState<WatchOnlyEntry[]>(() => {
    try {
      return loadWatchOnlyEntries();
    } catch {
      return [];
    }
  });
  const [newKey, setNewKey] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const reload = useCallback(() => {
    try {
      setEntries(loadWatchOnlyEntries());
    } catch {
      setEntries([]);
    }
  }, []);

  const handleAdd = () => {
    setError(null);
    setStatus(null);
    const trimmed = newKey.trim();
    if (!isValidWatchOnlyPublicKey(trimmed)) {
      setError("That is not a valid Stellar public key.");
      return;
    }
    try {
      addWatchOnlyEntry(
        { publicKey: trimmed, label: newLabel.trim() || undefined },
        { ownedPublicKey: ownedPublicKey ?? null }
      );
      setNewKey("");
      setNewLabel("");
      setStatus("Watch-only account added.");
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add watch-only account.");
    }
  };

  const handleRemove = (key: string) => {
    setError(null);
    setStatus(null);
    try {
      const wasActive = watchOnly && publicKey === key;
      const removed = removeWatchOnlyEntry(key);
      if (removed) {
        if (wasActive) selectWatchOnlyAccount(null);
        setStatus("Watch-only account removed.");
        reload();
      } else {
        setError("Account was not found.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove watch-only account.");
    }
  };

  return (
    <Card>
      <CardTitle>Watch-only accounts</CardTitle>
      <p className="mb-3 text-xs text-dim dark:text-dim-dark">
        Track balances and history for a public key without holding its secret. Watch-only
        accounts cannot send or change trustlines.
      </p>
      {!canView && (
        <p className="mb-3 text-xs text-dim dark:text-dim-dark">
          Unlock your wallet to view a watched account.
        </p>
      )}
      {watchOnly && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blush-200 bg-blush-50 px-3 py-2 dark:border-blush-800 dark:bg-blush-900">
          <p className="text-xs font-medium text-ink dark:text-ink-dark">
            Viewing a watch-only account. Sending and trustline changes are disabled.
          </p>
          <Button variant="secondary" onClick={() => selectWatchOnlyAccount(null)}>
            Switch to my account
          </Button>
        </div>
      )}
      {status && (
        <p role="status" className="mb-3 text-sm text-success dark:text-success-dark">
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className="mb-3 text-sm text-danger dark:text-danger-dark">
          {error}
        </p>
      )}
      <div className="mb-4 flex flex-col gap-2">
        <Input
          id="watch-only-key"
          label="Public key"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="G…"
          value={newKey}
          onChange={(e) => setNewKey(e.target.value)}
        />
        <Input
          id="watch-only-label"
          label="Label (optional)"
          autoComplete="off"
          placeholder="Watched account"
          value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)}
        />
        <Button type="button" onClick={handleAdd}>
          Add watch-only account
        </Button>
      </div>
      {entries.length === 0 ? (
        <p className="text-sm text-dim dark:text-dim-dark">No watch-only accounts yet.</p>
      ) : (
        <ul className="divide-y divide-blush-200 dark:divide-blush-800">
          {entries.map((entry) => {
            const active = watchOnly && publicKey === entry.publicKey;
            return (
              <li
                key={entry.publicKey}
                className="flex items-center justify-between py-2"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink dark:text-ink-dark">
                    {entry.label}
                  </p>
                  <p className="truncate font-mono text-xs text-dim dark:text-dim-dark">
                    {entry.publicKey}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant={active ? "secondary" : "ghost"}
                    disabled={!canView || active}
                    onClick={() => selectWatchOnlyAccount(entry.publicKey)}
                  >
                    {active ? "Viewing" : "View"}
                  </Button>
                  <Button variant="ghost" onClick={() => handleRemove(entry.publicKey)}>
                    Remove
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
