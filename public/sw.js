/*
 * Nyx offline app shell (issue #77).
 *
 * Hand-rolled on purpose: no Workbox, no new dependency. This worker caches
 * ONLY versioned, same-origin, static app-shell assets chosen by an
 * ALLOWLIST. Anything the allowlist does not name goes straight to the
 * network and is never written to Cache Storage. In particular it never
 * caches:
 *   - Horizon / Soroban RPC / anchor / federation responses (cross-origin);
 *   - balances, history, or any other account data (all of it is fetched
 *     cross-origin from Horizon at runtime, never baked into HTML);
 *   - non-GET requests (POST /transactions, unlock/create, anything else);
 *   - responses marked `Cache-Control: no-store` or `private`, non-200, or
 *     opaque/redirected responses;
 *   - anything with a query string (RSC payloads, `?_rsc=`, cache-busters).
 *
 * The worker never reads or writes localStorage, sessionStorage, IndexedDB,
 * cookies, or the keystore. It has no `sync`, `periodicsync`, or `push`
 * handler, so nothing is ever queued or submitted on reconnect.
 *
 * Versioning: the page registers `/sw.js?v=<build commit>`. The version is
 * part of the cache name, so every deploy gets a fresh cache, and `activate`
 * deletes every older `nyx-shell-` cache. Navigations are network-first, so
 * an online user always gets the current build's HTML; the cached copy is
 * only an offline fallback for the exact same build.
 *
 * Kept as plain, side-effect-light script so tests/offline-cache-policy.test.ts
 * can evaluate this exact file in a sandbox and exercise the real policy.
 */

var CACHE_PREFIX = "nyx-shell-";

function readBuildVersion(locationHref) {
  try {
    var v = new URL(locationHref).searchParams.get("v");
    if (v && /^[A-Za-z0-9._-]{1,64}$/.test(v)) return v;
  } catch (e) {
    /* fall through */
  }
  return "unversioned";
}

var BUILD_VERSION = readBuildVersion(self.location && self.location.href);
var CACHE_NAME = CACHE_PREFIX + BUILD_VERSION;

/** Static asset path prefixes that may be cached (content-hashed by Next). */
var STATIC_PREFIXES = ["/_next/static/", "/icons/"];

/** Exact static files that may be cached. */
var STATIC_FILES = ["/manifest.webmanifest", "/icon.svg", "/offline.html"];

/**
 * App routes whose prerendered HTML is a pure shell: every byte of account
 * data is fetched client-side from Horizon after unlock, so the HTML holds
 * no balances, history, keys, or session state.
 */
var SHELL_ROUTES = [
  "/",
  "/unlock",
  "/create",
  "/send",
  "/receive",
  "/receive-request",
  "/trustlines",
  "/status",
  "/anchors",
  "/contracts",
  "/market",
  "/streams",
  "/swap",
];

/** Precached on install so a first offline reload has something to show. */
var PRECACHE = ["/offline.html", "/manifest.webmanifest"];

function normalisePath(pathname) {
  if (pathname.length > 1 && pathname.charAt(pathname.length - 1) === "/") {
    return pathname.slice(0, -1);
  }
  return pathname;
}

/**
 * The allowlist decision for a request. Pure: takes plain values so it is
 * unit-tested without a browser.
 *
 * @param {{url: string, method: string, mode?: string, origin: string}} req
 * @returns {"static" | "shell" | null} why it may be cached, or null (never).
 */
function classifyRequest(req) {
  if (!req || String(req.method).toUpperCase() !== "GET") return null;
  var url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return null;
  }
  if (url.origin !== req.origin) return null;
  if (url.protocol !== "https:" && url.hostname !== "localhost") return null;
  if (url.search !== "" || url.hash !== "") return null;
  if (url.username || url.password) return null;
  var path = url.pathname;
  if (path.indexOf("..") !== -1) return null;
  for (var i = 0; i < STATIC_PREFIXES.length; i++) {
    if (path.indexOf(STATIC_PREFIXES[i]) === 0) return "static";
  }
  if (STATIC_FILES.indexOf(path) !== -1) return "static";
  if (req.mode === "navigate" && SHELL_ROUTES.indexOf(normalisePath(path)) !== -1) {
    return "shell";
  }
  return null;
}

/**
 * Whether a network response may be written to the cache. Only plain 200s
 * from the same origin that do not opt out of storage.
 */
function isStorableResponse(res) {
  if (!res || res.status !== 200 || res.type !== "basic" || res.redirected) {
    return false;
  }
  var cc = (res.headers && res.headers.get && res.headers.get("cache-control")) || "";
  if (/no-store|private/i.test(cc)) return false;
  return true;
}

function isNyxCache(name) {
  return typeof name === "string" && name.indexOf(CACHE_PREFIX) === 0;
}

function cachesToDelete(names, current) {
  return names.filter(function (n) {
    return isNyxCache(n) && n !== current;
  });
}

async function putIfStorable(cache, request, response) {
  if (isStorableResponse(response)) {
    await cache.put(request, response.clone());
  }
  return response;
}

async function handleStatic(request) {
  var cache = await caches.open(CACHE_NAME);
  var hit = await cache.match(request);
  if (hit) return hit;
  var response = await fetch(request);
  return putIfStorable(cache, request, response);
}

async function handleShell(request) {
  var cache = await caches.open(CACHE_NAME);
  try {
    var response = await fetch(request);
    return await putIfStorable(cache, request, response);
  } catch (e) {
    var hit = await cache.match(request);
    if (hit) return hit;
    var fallback = await cache.match("/offline.html");
    if (fallback) return fallback;
    throw e;
  }
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(PRECACHE);
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(
        cachesToDelete(names, CACHE_NAME).map(function (n) {
          return caches.delete(n);
        })
      );
    })
  );
});

// Only the page decides when a waiting update takes over (after the user
// chooses to reload), so a deploy never swaps code under an open session.
self.addEventListener("message", function (event) {
  if (event.data && event.data.type === "NYX_SW_SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", function (event) {
  var request = event.request;
  var kind = classifyRequest({
    url: request.url,
    method: request.method,
    mode: request.mode,
    origin: self.location.origin,
  });
  // Not allowlisted: do not call respondWith, so the browser handles it
  // exactly as if there were no worker. Nothing is cached.
  if (kind === "static") {
    event.respondWith(handleStatic(request));
  } else if (kind === "shell") {
    event.respondWith(handleShell(request));
  }
});
