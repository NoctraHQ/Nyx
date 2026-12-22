/**
 * Offline app shell helpers (issue #77).
 *
 * The caching policy itself lives in `public/sw.js` (a hand-rolled worker, no
 * dependency) and is unit-tested by evaluating that exact file in
 * tests/offline-cache-policy.test.ts. This module only holds the page-side
 * pieces: where the worker is registered, how its build version is derived,
 * and the plain-language offline copy shared by the banner and blocked
 * actions. Nothing here touches secrets, the keystore, or session state.
 */

/** Script path of the service worker; the build version rides in `?v=`. */
export const SERVICE_WORKER_PATH = "/sw.js";

/** Message the page posts to a waiting worker once the user opts to reload. */
export const SKIP_WAITING_MESSAGE = { type: "NYX_SW_SKIP_WAITING" } as const;

/**
 * Registration URL for a build. The version names the worker's cache, so a
 * new deploy installs a fresh cache and the old one is purged on activate.
 * Unsafe characters are dropped so the URL stays a plain same-origin path.
 */
export function serviceWorkerUrl(buildVersion: string | undefined | null): string {
  const cleaned = (buildVersion ?? "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 64);
  return `${SERVICE_WORKER_PATH}?v=${encodeURIComponent(cleaned || "local")}`;
}

/**
 * Whether this environment should register the offline shell worker.
 * Production builds only (the dev server's HMR assets must never be cached),
 * and only where the browser supports service workers.
 */
export function shouldRegisterServiceWorker(env: {
  nodeEnv: string | undefined;
  hasServiceWorker: boolean;
  isSecureContext: boolean;
}): boolean {
  return env.nodeEnv === "production" && env.hasServiceWorker && env.isSecureContext;
}

/** Banner copy while the browser reports no network at all. */
export const OFFLINE_SHELL_MESSAGE =
  "You're offline. Nyx is running from its saved app shell: balances and activity are not live, and sending or changing trustlines is blocked until you reconnect. Nothing is queued.";
