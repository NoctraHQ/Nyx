"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import {
  classifyImportSecret,
  createMockImportAccountService,
  IMPORT_SAFETY_COPY,
  POST_IMPORT_GUIDANCE,
  type ImportAccountService,
  type InspectResult,
} from "../lib/accounts/import-account";

/**
 * Import-existing-account UI layer (issue #31). Safety copy and the
 * sweep-to-fresh-account alternative come before any secret field. The
 * secret is masked, never persisted or logged, and cleared on unmount,
 * navigation, and auto-lock. Inspection goes through the documented
 * maintainer-layer interface; the default mock is gated and cannot
 * complete an import, so there is no client-side secret-storage shortcut.
 */
export function ImportAccountPanel({
  service,
  locked = false,
  guidanceOnly = false,
}: {
  service?: ImportAccountService;
  locked?: boolean;
  guidanceOnly?: boolean;
}) {
  const [secret, setSecret] = useState("");
  const [result, setResult] = useState<InspectResult | null>(null);
  const [busy, setBusy] = useState(false);
  const serviceRef = useRef(service ?? createMockImportAccountService());
  const classification = secret ? classifyImportSecret(secret) : null;

  useEffect(() => {
    if (locked) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear secret on auto-lock
      setSecret("");
      setResult(null);
    }
  }, [locked]);
  useEffect(
    () => () => {
      setSecret("");
    },
    []
  );

  const inspect = async () => {
    if (!classification || classification.kind !== "valid-format") return;
    setBusy(true);
    try {
      setResult(await serviceRef.current.inspect(secret));
    } finally {
      setSecret("");
      setBusy(false);
    }
  };

  return (
    <section aria-label="Import an existing account" className="flex flex-col gap-3">
      <div className="rounded-xl border border-blush-200 bg-blush-50 px-4 py-3 dark:border-blush-800 dark:bg-blush-900">
        <p className="text-sm font-medium text-ink dark:text-ink-dark">
          Consider sweeping to a fresh account first
        </p>
        <p className="mt-1 text-sm text-dim dark:text-dim-dark">
          {IMPORT_SAFETY_COPY.sweepFirst}
        </p>
        <p className="mt-2 text-sm text-dim dark:text-dim-dark">
          {IMPORT_SAFETY_COPY.deviceTrust} Nyx encrypts locally and never transmits your
          secret.
        </p>
      </div>
      {!guidanceOnly && (
        <>
          <Input
            id="import-secret-key"
            label="Secret key to inspect"
            type="password"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="text"
            dir="ltr"
            placeholder="S…"
            value={secret}
            onChange={(e) => {
              setSecret(e.target.value);
              setResult(null);
            }}
            onPaste={() => setResult(null)}
            hint="Paste only on a trusted device. The field is masked, never stored or logged, and clears on navigation or auto-lock."
            error={
              classification && classification.kind !== "valid-format"
                ? classification.message
                : undefined
            }
          />
          <Button
            type="button"
            variant="secondary"
            disabled={busy || classification?.kind !== "valid-format"}
            onClick={() => void inspect()}
          >
            {busy ? "Checking…" : "Check account before import"}
          </Button>
          {result && (
            <p role="status" className="text-sm text-ink dark:text-ink-dark">
              {result.ok
                ? `${result.message} Public key: ${result.publicKey}`
                : result.error.message}
            </p>
          )}
        </>
      )}
      <div>
        <p className="text-sm font-medium text-ink dark:text-ink-dark">After importing</p>
        <ul className="mt-1 list-disc space-y-1 ps-5 text-sm text-dim dark:text-dim-dark">
          {POST_IMPORT_GUIDANCE.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
