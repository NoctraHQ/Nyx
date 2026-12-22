"use client";

import { useEffect, useState } from "react";

import {
  SKIP_WAITING_MESSAGE,
  serviceWorkerUrl,
  shouldRegisterServiceWorker,
} from "../lib/offline";

/**
 * Registers the offline app-shell worker (issue #77) and offers updates.
 *
 * - Registers only in production builds on browsers with service-worker
 *   support; elsewhere this renders nothing and Nyx works as before.
 * - The worker caches allowlisted static shell assets only (see
 *   public/sw.js and docs/security.md, "Offline app shell").
 * - A new deploy installs beside the old one and waits. The user is told a
 *   new version is ready; choosing Reload activates it and reloads, which
 *   locks the wallet exactly like any other reload. Nyx never swaps code
 *   under an open session on its own, and old caches are purged on activate.
 * - Reads no keystore, session, or account state.
 */
export function ServiceWorkerRegister({ buildVersion }: { buildVersion: string }) {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (
      !shouldRegisterServiceWorker({
        nodeEnv: process.env.NODE_ENV,
        hasServiceWorker:
          typeof navigator !== "undefined" && "serviceWorker" in navigator,
        isSecureContext: typeof window !== "undefined" && window.isSecureContext,
      })
    ) {
      return;
    }
    let cancelled = false;
    let reloading = false;
    const sw = navigator.serviceWorker;

    const onControllerChange = () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };

    sw.register(serviceWorkerUrl(buildVersion), { scope: "/" })
      .then((registration) => {
        if (cancelled) return;
        // Only offer an update when an older worker already controls the
        // page; a first install has nothing to replace.
        const offer = (worker: ServiceWorker | null) => {
          if (worker && sw.controller && !cancelled) setWaiting(worker);
        };
        offer(registration.waiting);
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          installing?.addEventListener("statechange", () => {
            if (installing.state === "installed") offer(installing);
          });
        });
        sw.addEventListener("controllerchange", onControllerChange);
      })
      .catch(() => {
        // Registration failure only means no offline shell; the app is
        // unaffected. Nothing is logged: errors here carry no user data but
        // the app keeps a quiet console by policy.
      });

    return () => {
      cancelled = true;
      sw.removeEventListener("controllerchange", onControllerChange);
    };
  }, [buildVersion]);

  if (!waiting) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b border-blush-200 bg-blush-100 px-4 py-2 text-center text-xs text-ink dark:text-ink-dark"
    >
      A new version of Nyx is ready. Reloading will lock your wallet.{" "}
      <button
        type="button"
        className="font-medium text-blush-700 underline underline-offset-2 hover:text-blush-600"
        onClick={() => waiting.postMessage(SKIP_WAITING_MESSAGE)}
      >
        Reload to update
      </button>
    </div>
  );
}
