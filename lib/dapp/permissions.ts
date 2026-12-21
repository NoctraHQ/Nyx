/**
 * Local-only, origin-scoped dApp connection permission store prototype (issue #66, ADR 0003).
 *
 * Security invariants:
 * - No live dApp provider, no `postMessage` bridge, and no signing path.
 * - No secret material is ever accepted or persisted (accounts starting with `S` are rejected).
 * - Exact canonical origin matching: no subdomain inheritance, no scheme downgrade,
 *   default ports normalized, trailing-dot hostnames rejected, IDNs canonicalized to punycode.
 * - Strict `(origin, account, network)` binding: switching accounts or networks never
 *   silently carries grants over.
 * - Clock-rollback defense via monotonic `highWaterNow` watermark + `now < grantedAt` check:
 *   turning the system clock backwards can never resurrect an expired grant.
 * - Storage corruption fails closed to zero grants.
 */

export const DAPP_PERMISSIONS_STORAGE_KEY = "nyx.dapp.permissions.v1";

export const DAPP_PERMISSIONS_VERSION = 1 as const;

/** Minimum allowed grant lifetime (5 minutes). */
export const MIN_GRANT_TTL_MS = 5 * 60 * 1000;

/** Default grant lifetime (24 hours). */
export const DEFAULT_GRANT_TTL_MS = 24 * 60 * 60 * 1000;

/** Maximum allowed grant lifetime (30 days) — permanent grants are disallowed. */
export const MAX_GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const ALL_DAPP_PERMISSION_SCOPES = [
  "view_address",
  "request_signature",
  "request_sep7",
] as const;

export type DappPermissionScope = (typeof ALL_DAPP_PERMISSION_SCOPES)[number];

/**
 * Plain-language scope labels and summaries, reviewed to state clearly what
 * each scope allows and what it does NOT allow (no overpromising, no auto-signing).
 */
export const SCOPE_DESCRIPTIONS: Record<
  DappPermissionScope,
  { label: string; summary: string }
> = {
  view_address: {
    label: "View public address",
    summary:
      "Can see your public Stellar address (read-only). Cannot view your secret key or move funds.",
  },
  request_signature: {
    label: "Request signatures",
    summary:
      "Can ask you to review and sign a transaction. Every signature still requires your explicit approval.",
  },
  request_sep7: {
    label: "Open SEP-7 requests",
    summary:
      "Can open a pre-filled payment or signing request for you to review. Never submits automatically.",
  },
};

export interface DappPermissionGrant {
  /** Exact canonical origin, e.g. `https://app.example.com` or `https://xn--...`. */
  origin: string;
  /** Bound public Stellar account address (`G…`). Never a secret key. */
  account: string;
  /** Bound Stellar network name, e.g. `"testnet"` or `"mainnet"`. */
  network: string;
  /** Non-empty, deduplicated list of granted scopes. */
  scopes: DappPermissionScope[];
  /** Unix epoch ms when the grant was issued. */
  grantedAt: number;
  /** Unix epoch ms when the grant expires. */
  expiresAt: number;
}

/** Storage interface mirroring `lib/wallet/storage.ts` patterns (localStorage-compatible). */
export interface DappPermissionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface StoredPermissionsEnvelope {
  version: typeof DAPP_PERMISSIONS_VERSION;
  /** Monotonic high-water clock watermark to prevent clock rollback resurrecting expired grants. */
  highWaterNow: number;
  grants: DappPermissionGrant[];
}

export interface GrantInput {
  origin: string;
  account: string;
  network: string;
  scopes: readonly DappPermissionScope[];
  /** Requested lifetime in ms; clamped to [MIN_GRANT_TTL_MS, MAX_GRANT_TTL_MS]. */
  ttlMs?: number;
}

export interface CheckPermissionInput {
  origin: string;
  account: string;
  network: string;
  scope: DappPermissionScope;
}

export interface RevokePermissionInput {
  origin: string;
  account: string;
  network: string;
}

export interface ListPermissionsFilter {
  account?: string;
  network?: string;
}

export interface DappPermissionStore {
  grant: (input: GrantInput) => DappPermissionGrant;
  check: (input: CheckPermissionInput) => boolean;
  revoke: (input: RevokePermissionInput) => boolean;
  revokeAll: (filter?: ListPermissionsFilter) => number;
  list: (filter?: ListPermissionsFilter) => DappPermissionGrant[];
  pruneExpired: () => number;
}

const VALID_SCOPE_SET = new Set<string>(ALL_DAPP_PERMISSION_SCOPES);
const LOCALHOST_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const PUBLIC_ACCOUNT_RE = /^G[A-Z2-7]{55}$/;

/** Return browser localStorage or null when unavailable (SSR / private mode). */
export function browserDappPermissionStorage(): DappPermissionStorage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    void localStorage.length;
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * Canonicalize and validate a dApp origin string.
 *
 * Rules (ADR 0003):
 * - Must parse as a URL with `https:` scheme, or `http:` strictly for localhost / loopback.
 * - Must not contain embedded credentials (`user:pass@host`).
 * - Must not have a trailing-dot hostname (`example.com.`).
 * - Default ports (`:443` for https, `:80` for http) are normalized by `URL.origin`.
 * - Non-ASCII IDNs are canonicalized to ASCII punycode (`xn--…`) by `URL.origin`.
 * - Returns `null` for any invalid, opaque, or disallowed origin.
 */
export function normalizeOrigin(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.username || parsed.password) return null;

  const isHttps = parsed.protocol === "https:";
  const isLocalHttp =
    parsed.protocol === "http:" && LOCALHOST_HOSTS.has(parsed.hostname.toLowerCase());
  if (!isHttps && !isLocalHttp) return null;

  if (!parsed.hostname || parsed.hostname.endsWith(".")) return null;
  if (parsed.origin === "null") return null;

  return parsed.origin;
}

/**
 * Returns true if any hostname label in `origin` is punycode (`xn--…`),
 * signalling that the UI should display a homograph-awareness badge.
 */
export function isPunycodeOrigin(origin: string): boolean {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  try {
    const { hostname } = new URL(normalized);
    return hostname
      .toLowerCase()
      .split(".")
      .some((label) => label.startsWith("xn--"));
  } catch {
    return false;
  }
}

function isValidAccount(account: unknown): account is string {
  if (typeof account !== "string") return false;
  const trimmed = account.trim();
  // Explicitly reject secret-key-shaped strings.
  if (trimmed.startsWith("S")) return false;
  return PUBLIC_ACCOUNT_RE.test(trimmed);
}

function isValidNetwork(network: unknown): network is string {
  return typeof network === "string" && network.trim().length > 0;
}

function normalizeScopes(scopes: unknown): DappPermissionScope[] | null {
  if (!Array.isArray(scopes) || scopes.length === 0) return null;
  const unique: DappPermissionScope[] = [];
  for (const s of scopes) {
    if (typeof s !== "string" || !VALID_SCOPE_SET.has(s)) return null;
    if (!unique.includes(s as DappPermissionScope)) {
      unique.push(s as DappPermissionScope);
    }
  }
  return unique.length > 0 ? unique : null;
}

function isValidGrantShape(value: unknown): value is DappPermissionGrant {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const g = value as Record<string, unknown>;
  if (typeof g.origin !== "string") return false;
  const canonicalOrigin = normalizeOrigin(g.origin);
  if (!canonicalOrigin || canonicalOrigin !== g.origin) return false;
  if (!isValidAccount(g.account)) return false;
  if (!isValidNetwork(g.network)) return false;
  const scopes = normalizeScopes(g.scopes);
  if (!scopes) return false;
  if (
    typeof g.grantedAt !== "number" ||
    !Number.isFinite(g.grantedAt) ||
    g.grantedAt <= 0
  ) {
    return false;
  }
  if (
    typeof g.expiresAt !== "number" ||
    !Number.isFinite(g.expiresAt) ||
    g.expiresAt <= g.grantedAt
  ) {
    return false;
  }
  if (g.expiresAt - g.grantedAt > MAX_GRANT_TTL_MS) return false;
  return true;
}

function isGrantActive(
  grant: DappPermissionGrant,
  now: number,
  highWaterNow: number
): boolean {
  const effectiveNow = Math.max(now, highWaterNow);
  if (now < grant.grantedAt) return false;
  if (effectiveNow >= grant.expiresAt) return false;
  return true;
}

/**
 * Create a local-only dApp permission store backed by `storage`.
 *
 * All reads fail closed: if `storage` is null, throws, or contains corrupted
 * data, the store behaves as empty (zero grants) and never authorizes.
 */
export function createDappPermissionStore(
  storage: DappPermissionStorage | null = browserDappPermissionStorage(),
  options: { now?: () => number } = {}
): DappPermissionStore {
  const nowFn = options.now ?? (() => Date.now());

  const readEnvelope = (): StoredPermissionsEnvelope => {
    const currentNow = nowFn();
    const empty: StoredPermissionsEnvelope = {
      version: DAPP_PERMISSIONS_VERSION,
      highWaterNow: currentNow,
      grants: [],
    };
    if (!storage) return empty;
    try {
      const raw = storage.getItem(DAPP_PERMISSIONS_STORAGE_KEY);
      if (raw === null) return empty;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty;
      const env = parsed as Record<string, unknown>;
      if (env.version !== DAPP_PERMISSIONS_VERSION) return empty;
      if (
        typeof env.highWaterNow !== "number" ||
        !Number.isFinite(env.highWaterNow) ||
        env.highWaterNow < 0
      ) {
        return empty;
      }
      if (!Array.isArray(env.grants)) return empty;
      // Strict validation: if ANY stored grant is malformed/tampered, fail closed.
      const validated: DappPermissionGrant[] = [];
      for (const item of env.grants) {
        if (!isValidGrantShape(item)) return empty;
        validated.push({
          origin: item.origin,
          account: item.account,
          network: item.network,
          scopes: [...item.scopes],
          grantedAt: item.grantedAt,
          expiresAt: item.expiresAt,
        });
      }
      return {
        version: DAPP_PERMISSIONS_VERSION,
        highWaterNow: Math.max(env.highWaterNow, currentNow),
        grants: validated,
      };
    } catch {
      return empty;
    }
  };

  const writeEnvelope = (envelope: StoredPermissionsEnvelope): void => {
    if (!storage) return;
    try {
      storage.setItem(DAPP_PERMISSIONS_STORAGE_KEY, JSON.stringify(envelope));
    } catch {
      // Ignore storage write errors (quota / private mode).
    }
  };

  const pruneAndSave = (
    envelope: StoredPermissionsEnvelope,
    now: number
  ): { envelope: StoredPermissionsEnvelope; removed: number } => {
    const highWaterNow = Math.max(envelope.highWaterNow, now);
    const active = envelope.grants.filter((g) => isGrantActive(g, now, highWaterNow));
    const removed = envelope.grants.length - active.length;
    const next: StoredPermissionsEnvelope = {
      version: DAPP_PERMISSIONS_VERSION,
      highWaterNow,
      grants: active,
    };
    if (removed > 0 || highWaterNow !== envelope.highWaterNow) {
      writeEnvelope(next);
    }
    return { envelope: next, removed };
  };

  const grant = (input: GrantInput): DappPermissionGrant => {
    const origin = normalizeOrigin(input.origin);
    if (!origin) {
      throw new Error("Invalid or disallowed dApp origin.");
    }
    if (!isValidAccount(input.account)) {
      throw new Error("Invalid public account address.");
    }
    if (!isValidNetwork(input.network)) {
      throw new Error("Invalid Stellar network.");
    }
    const scopes = normalizeScopes(input.scopes);
    if (!scopes) {
      throw new Error("At least one valid permission scope is required.");
    }

    const now = nowFn();
    const rawTtl = input.ttlMs ?? DEFAULT_GRANT_TTL_MS;
    const clampedTtl = Math.min(
      MAX_GRANT_TTL_MS,
      Math.max(MIN_GRANT_TTL_MS, Math.floor(rawTtl))
    );
    const account = input.account.trim();
    const network = input.network.trim();

    const record: DappPermissionGrant = {
      origin,
      account,
      network,
      scopes,
      grantedAt: now,
      expiresAt: now + clampedTtl,
    };

    const { envelope } = pruneAndSave(readEnvelope(), now);
    const remaining = envelope.grants.filter(
      (g) => !(g.origin === origin && g.account === account && g.network === network)
    );
    const next: StoredPermissionsEnvelope = {
      version: DAPP_PERMISSIONS_VERSION,
      highWaterNow: Math.max(envelope.highWaterNow, now),
      grants: [record, ...remaining],
    };
    writeEnvelope(next);
    return { ...record, scopes: [...record.scopes] };
  };

  const check = (input: CheckPermissionInput): boolean => {
    const origin = normalizeOrigin(input.origin);
    if (!origin) return false;
    if (!isValidAccount(input.account)) return false;
    if (!isValidNetwork(input.network)) return false;
    if (!VALID_SCOPE_SET.has(input.scope)) return false;

    const now = nowFn();
    const env = readEnvelope();
    const { envelope } = pruneAndSave(env, now);

    const found = envelope.grants.find(
      (g) =>
        g.origin === origin &&
        g.account === input.account.trim() &&
        g.network === input.network.trim()
    );
    if (!found) return false;
    if (!isGrantActive(found, now, envelope.highWaterNow)) return false;
    return found.scopes.includes(input.scope);
  };

  const revoke = (input: RevokePermissionInput): boolean => {
    const origin = normalizeOrigin(input.origin);
    if (!origin) return false;
    const now = nowFn();
    const env = readEnvelope();
    const account = input.account.trim();
    const network = input.network.trim();

    const nextGrants = env.grants.filter(
      (g) => !(g.origin === origin && g.account === account && g.network === network)
    );
    const removed = nextGrants.length !== env.grants.length;
    if (removed) {
      writeEnvelope({
        version: DAPP_PERMISSIONS_VERSION,
        highWaterNow: Math.max(env.highWaterNow, now),
        grants: nextGrants,
      });
    }
    return removed;
  };

  const revokeAll = (filter?: ListPermissionsFilter): number => {
    const now = nowFn();
    const env = readEnvelope();
    const nextGrants = filter
      ? env.grants.filter((g) => {
          const matchAccount =
            filter.account === undefined || g.account === filter.account;
          const matchNetwork =
            filter.network === undefined || g.network === filter.network;
          return !(matchAccount && matchNetwork);
        })
      : [];
    const removed = env.grants.length - nextGrants.length;
    if (removed > 0) {
      writeEnvelope({
        version: DAPP_PERMISSIONS_VERSION,
        highWaterNow: Math.max(env.highWaterNow, now),
        grants: nextGrants,
      });
    }
    return removed;
  };

  const list = (filter?: ListPermissionsFilter): DappPermissionGrant[] => {
    const now = nowFn();
    const { envelope } = pruneAndSave(readEnvelope(), now);
    return envelope.grants
      .filter((g) => {
        if (filter?.account !== undefined && g.account !== filter.account) return false;
        if (filter?.network !== undefined && g.network !== filter.network) return false;
        return true;
      })
      .map((g) => ({ ...g, scopes: [...g.scopes] }));
  };

  const pruneExpired = (): number => {
    const now = nowFn();
    const { removed } = pruneAndSave(readEnvelope(), now);
    return removed;
  };

  return {
    grant,
    check,
    revoke,
    revokeAll,
    list,
    pruneExpired,
  };
}

/**
 * Dev/test fixture grants for inspecting the ConnectedApps settings UI before
 * a live dApp provider exists. Never seeded automatically in production.
 */
export function createDevFixtureGrants(account: string, network: string): GrantInput[] {
  return [
    {
      origin: "https://dex.example.org",
      account,
      network,
      scopes: ["view_address", "request_signature"],
      ttlMs: 24 * 60 * 60 * 1000,
    },
    {
      origin: "https://pay.example.org",
      account,
      network,
      scopes: ["view_address", "request_sep7"],
      ttlMs: 60 * 60 * 1000,
    },
  ];
}
