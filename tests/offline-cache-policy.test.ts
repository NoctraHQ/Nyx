import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

import {
  OFFLINE_SHELL_MESSAGE,
  serviceWorkerUrl,
  shouldRegisterServiceWorker,
} from "../lib/offline";
import { connectivityGuidance, INITIAL_SNAPSHOT } from "../lib/connectivity";

/**
 * Offline app shell cache policy (issue #77).
 *
 * Evaluates the real public/sw.js in a sandbox (no copy of its rules lives
 * here) and checks that only allowlisted, same-origin, static shell assets can
 * ever reach Cache Storage, that deploys purge old caches, and that the worker
 * has no path to secrets, session state, or queued submissions.
 */

const ROOT = path.resolve(__dirname, "..");
const SW_SOURCE = readFileSync(path.join(ROOT, "public/sw.js"), "utf8");
const ORIGIN = "https://nyx.example";

type Listener = (event: unknown) => void;

interface FakeCache {
  store: Map<string, unknown>;
  put: (req: unknown, res: unknown) => Promise<void>;
  match: (req: unknown) => Promise<unknown>;
  addAll: (urls: string[]) => Promise<void>;
}

function keyOf(req: unknown): string {
  return typeof req === "string" ? req : (req as { url: string }).url;
}

function loadWorker(version = "abc123", fetchImpl?: (req: unknown) => Promise<unknown>) {
  const listeners: Record<string, Listener[]> = {};
  const cacheMap = new Map<string, FakeCache>();
  const openCache = (name: string): FakeCache => {
    let c = cacheMap.get(name);
    if (!c) {
      const store = new Map<string, unknown>();
      c = {
        store,
        put: async (req, res) => {
          store.set(keyOf(req), res);
        },
        match: async (req) => store.get(keyOf(req)),
        addAll: async (urls) => {
          for (const u of urls) store.set(u, response(200));
        },
      };
      cacheMap.set(name, c);
    }
    return c;
  };
  let skipped = false;
  const sandbox: Record<string, unknown> = {
    URL,
    Promise,
    self: {
      location: { href: `${ORIGIN}/sw.js?v=${version}`, origin: ORIGIN },
      addEventListener: (type: string, fn: Listener) => {
        (listeners[type] ??= []).push(fn);
      },
      skipWaiting: () => {
        skipped = true;
      },
    },
    caches: {
      open: async (name: string) => openCache(name),
      keys: async () => [...cacheMap.keys()],
      delete: async (name: string) => cacheMap.delete(name),
    },
    fetch: fetchImpl ?? (async () => response(200)),
  };
  vm.createContext(sandbox);
  vm.runInContext(SW_SOURCE, sandbox);
  return {
    sandbox,
    listeners,
    cacheMap,
    openCache,
    wasSkipped: () => skipped,
    classify: sandbox.classifyRequest as (req: {
      url: string;
      method: string;
      mode?: string;
      origin: string;
    }) => "static" | "shell" | null,
    storable: sandbox.isStorableResponse as (res: unknown) => boolean,
    cacheName: sandbox.CACHE_NAME as string,
  };
}

function response(
  status: number,
  headers: Record<string, string> = {},
  extra: Partial<{ type: string; redirected: boolean }> = {}
) {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const res = {
    status,
    type: extra.type ?? "basic",
    redirected: extra.redirected ?? false,
    headers: { get: (k: string) => h.get(k.toLowerCase()) ?? null },
    clone: () => res,
  };
  return res;
}

const get = (p: string, mode = "no-cors") => ({
  url: p.startsWith("http") ? p : `${ORIGIN}${p}`,
  method: "GET",
  mode,
  origin: ORIGIN,
});

async function dispatchFetch(
  w: ReturnType<typeof loadWorker>,
  req: { url: string; method: string; mode: string }
) {
  let responded: Promise<unknown> | null = null;
  for (const fn of w.listeners.fetch ?? []) {
    fn({
      request: req,
      respondWith: (p: Promise<unknown>) => {
        responded = p;
      },
    });
  }
  return responded;
}

describe("offline cache allowlist", () => {
  const w = loadWorker();

  it("allows content-hashed Next static assets, icons and the manifest", () => {
    expect(w.classify(get("/_next/static/chunks/app/page-1a2b3c.js"))).toBe("static");
    expect(w.classify(get("/_next/static/css/abc.css"))).toBe("static");
    expect(w.classify(get("/_next/static/media/inter-latin.woff2"))).toBe("static");
    expect(w.classify(get("/icons/icon-192.svg"))).toBe("static");
    expect(w.classify(get("/manifest.webmanifest"))).toBe("static");
    expect(w.classify(get("/offline.html"))).toBe("static");
  });

  it("allows app-shell HTML only for known routes on navigation", () => {
    expect(w.classify(get("/", "navigate"))).toBe("shell");
    expect(w.classify(get("/unlock", "navigate"))).toBe("shell");
    expect(w.classify(get("/send/", "navigate"))).toBe("shell");
    // Same path fetched by script (not a navigation) is not a shell document.
    expect(w.classify(get("/send", "cors"))).toBeNull();
    expect(w.classify(get("/not-a-route", "navigate"))).toBeNull();
  });

  it("never allows Horizon, RPC, anchor or any cross-origin request", () => {
    for (const url of [
      "https://horizon-testnet.stellar.org/accounts/GABC",
      "https://horizon.stellar.org/accounts/GABC/operations?cursor=1",
      "https://horizon-testnet.stellar.org/transactions",
      "https://friendbot.stellar.org/?addr=GABC",
      "https://soroban-testnet.stellar.org/",
      "https://anchor.example/.well-known/stellar.toml",
      "https://nyx.example.evil.test/_next/static/x.js",
    ]) {
      expect(w.classify(get(url)), url).toBeNull();
      expect(w.classify(get(url, "navigate")), url).toBeNull();
    }
  });

  it("never allows non-GET requests (submissions, unlock, create)", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD"]) {
      expect(w.classify({ ...get("/_next/static/x.js"), method })).toBeNull();
      expect(w.classify({ ...get("/", "navigate"), method })).toBeNull();
    }
  });

  it("never allows query strings, RSC payloads, or credentials in the URL", () => {
    expect(w.classify(get("/send?_rsc=abc", "navigate"))).toBeNull();
    expect(w.classify(get("/_next/static/x.js?v=1"))).toBeNull();
    expect(w.classify(get("/?secret=S123", "navigate"))).toBeNull();
    expect(w.classify(get("https://u:p@nyx.example/_next/static/x.js"))).toBeNull();
  });

  it("is an allowlist: unknown same-origin paths are not cached", () => {
    for (const p of [
      "/api/anything",
      "/sw.js",
      "/.well-known/stellar.toml",
      "/_next/data/x.json",
      "/keystore",
    ]) {
      expect(w.classify(get(p)), p).toBeNull();
    }
  });

  it("stores only plain same-origin 200s that do not opt out", () => {
    expect(w.storable(response(200))).toBe(true);
    expect(w.storable(response(200, { "Cache-Control": "no-store" }))).toBe(false);
    expect(w.storable(response(200, { "Cache-Control": "private, max-age=0" }))).toBe(
      false
    );
    expect(w.storable(response(404))).toBe(false);
    expect(w.storable(response(206))).toBe(false);
    expect(w.storable(response(200, {}, { type: "opaque" }))).toBe(false);
    expect(w.storable(response(200, {}, { type: "cors" }))).toBe(false);
    expect(w.storable(response(200, {}, { redirected: true }))).toBe(false);
    expect(w.storable(null)).toBe(false);
  });
});

describe("fetch handling", () => {
  it("does not intercept Horizon or POST requests at all", async () => {
    const w = loadWorker();
    expect(
      await dispatchFetch(w, {
        url: "https://horizon-testnet.stellar.org/accounts/GABC",
        method: "GET",
        mode: "cors",
      })
    ).toBeNull();
    expect(
      await dispatchFetch(w, {
        url: "https://horizon-testnet.stellar.org/transactions",
        method: "POST",
        mode: "cors",
      })
    ).toBeNull();
    expect(w.cacheMap.size).toBe(0);
  });

  it("serves the cached shell offline, else the offline page; never a browser error", async () => {
    let online = true;
    const w = loadWorker("build1", async () => {
      if (!online) throw new TypeError("Failed to fetch");
      return response(200);
    });
    // Install precaches the offline page.
    for (const fn of w.listeners.install ?? []) {
      fn({ waitUntil: () => {} });
    }
    await new Promise((r) => setTimeout(r, 0));
    const req = { url: `${ORIGIN}/send`, method: "GET", mode: "navigate" };
    await dispatchFetch(w, req);
    expect(w.openCache(w.cacheName).store.has(`${ORIGIN}/send`)).toBe(true);

    online = false;
    expect(await dispatchFetch(w, req)).toBeTruthy();
    const unseen = await dispatchFetch(w, {
      url: `${ORIGIN}/trustlines`,
      method: "GET",
      mode: "navigate",
    });
    expect(unseen).toBe(w.openCache(w.cacheName).store.get("/offline.html"));
  });

  it("never writes a no-store shell response to the cache", async () => {
    const w = loadWorker("b", async () => response(200, { "cache-control": "no-store" }));
    await dispatchFetch(w, { url: `${ORIGIN}/`, method: "GET", mode: "navigate" });
    await new Promise((r) => setTimeout(r, 0));
    expect(w.openCache(w.cacheName).store.size).toBe(0);
  });
});

describe("versioned deploys", () => {
  it("names the cache after the build and purges every older Nyx cache", async () => {
    const w = loadWorker("newbuild");
    expect(w.cacheName).toBe("nyx-shell-newbuild");
    w.openCache("nyx-shell-oldbuild");
    w.openCache("nyx-shell-newbuild");
    w.openCache("someone-elses-cache");
    const waits: Promise<unknown>[] = [];
    for (const fn of w.listeners.activate ?? []) {
      fn({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    }
    await Promise.all(waits);
    expect([...w.cacheMap.keys()].sort()).toEqual([
      "nyx-shell-newbuild",
      "someone-elses-cache",
    ]);
  });

  it("rejects an unsafe version string", () => {
    expect(loadWorker("../../x").cacheName).toBe("nyx-shell-unversioned");
  });

  it("only takes over when the page asks (after the user chooses to reload)", () => {
    const w = loadWorker();
    for (const fn of w.listeners.message ?? []) fn({ data: { type: "other" } });
    expect(w.wasSkipped()).toBe(false);
    for (const fn of w.listeners.message ?? [])
      fn({ data: { type: "NYX_SW_SKIP_WAITING" } });
    expect(w.wasSkipped()).toBe(true);
  });

  it("builds a clean registration URL from the build commit", () => {
    expect(serviceWorkerUrl("0b1f2f7")).toBe("/sw.js?v=0b1f2f7");
    expect(serviceWorkerUrl(undefined)).toBe("/sw.js?v=local");
    expect(serviceWorkerUrl("a/b?c=<x>")).toBe("/sw.js?v=abcx");
  });

  it("registers only in production with service-worker support", () => {
    const ok = { nodeEnv: "production", hasServiceWorker: true, isSecureContext: true };
    expect(shouldRegisterServiceWorker(ok)).toBe(true);
    expect(shouldRegisterServiceWorker({ ...ok, nodeEnv: "development" })).toBe(false);
    expect(shouldRegisterServiceWorker({ ...ok, hasServiceWorker: false })).toBe(false);
    expect(shouldRegisterServiceWorker({ ...ok, isSecureContext: false })).toBe(false);
  });
});

describe("no secret, session, or queued-submission paths", () => {
  const code = SW_SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

  it("never touches storage, cookies, or keystore material", () => {
    for (const banned of [
      "localStorage",
      "sessionStorage",
      "indexedDB",
      "document.cookie",
      "keystore",
      "secret",
      "importScripts",
    ]) {
      expect(code.includes(banned), banned).toBe(false);
    }
  });

  it("has no background sync, push, or periodic handlers (nothing is queued)", () => {
    const w = loadWorker();
    expect(Object.keys(w.listeners).sort()).toEqual([
      "activate",
      "fetch",
      "install",
      "message",
    ]);
  });

  it("blocks submission while the browser reports offline", () => {
    const offline = connectivityGuidance({
      ...INITIAL_SNAPSHOT,
      state: "offline",
      reason: "browser-offline",
    });
    expect(offline.level).toBe("block");
    expect(OFFLINE_SHELL_MESSAGE).toMatch(/blocked/);
    expect(OFFLINE_SHELL_MESSAGE).toMatch(/Nothing is queued/);
  });
});
