/**
 * Origin-scoped permission grants for the dApp signing API prototype (#67).
 *
 * Design: docs/adr/0006-signing-api.md. This module is pure and UI-free. It
 * knows nothing about key material: a grant records only that the user
 * approved a given web origin to *ask* for a given kind of request, bound to
 * one account and one network passphrase. A grant never authorises signing
 * by itself — every signing request still needs its own review screen and
 * explicit user approval (see lib/dapp/signing-api.ts). There is no scope
 * that means "sign without asking", and none may be added without a new ADR.
 *
 * Grants live in memory only in this prototype. Persisting them (and the
 * revocation UI that must come with persistence) is maintainer work.
 */

/**
 * What an origin may ask for. `signAuthEntry` is part of the protocol shape
 * but is not grantable in API v1 (see SUPPORTED_SCOPES); it is listed here so
 * the wire type does not change when a later version enables it.
 */
export type PermissionScope = "connect" | "signTransaction" | "signAuthEntry";

export const ALL_SCOPES: readonly PermissionScope[] = [
  "connect",
  "signTransaction",
  "signAuthEntry",
];

/** Scopes a user can actually grant under API v1. */
export const SUPPORTED_SCOPES: readonly PermissionScope[] = [
  "connect",
  "signTransaction",
];

export function isPermissionScope(value: unknown): value is PermissionScope {
  return value === "connect" || value === "signTransaction" || value === "signAuthEntry";
}

/** The account + network a grant (or request) is bound to. */
export interface AccountNetworkBinding {
  /** Stellar public key (G…) the grant applies to. Never a secret key. */
  account: string;
  /** Exact network passphrase, e.g. "Test SDF Network ; September 2015". */
  networkPassphrase: string;
}

export interface PermissionGrant extends AccountNetworkBinding {
  /** Normalised web origin, e.g. "https://app.example.com". Never a wildcard. */
  origin: string;
  scopes: readonly PermissionScope[];
  /** Epoch milliseconds when the user granted this. */
  grantedAt: number;
  /** Epoch milliseconds after which the grant is void, if it expires. */
  expiresAt?: number;
}

/**
 * Normalise and validate a web origin for binding purposes.
 *
 * Returns the canonical origin string ("https://host[:port]") or null when
 * the input is not a trustworthy origin:
 *
 * - only `https:` is accepted, plus `http:` for loopback hosts so local dApp
 *   development against testnet keeps working;
 * - embedded credentials, paths, queries, and fragments are rejected (an
 *   origin has none of those; their presence means the caller passed a URL,
 *   not an origin, and silently truncating it could bind a grant to a
 *   different site than the user saw). A single trailing "/" is tolerated
 *   because `location.href`-style strings commonly carry one;
 * - the opaque origin "null" (sandboxed iframes, `file:` pages) is rejected:
 *   it identifies nobody, so nothing may be bound to it;
 * - wildcards are rejected: grants are always for one exact origin.
 *
 * The transport must stamp the origin from the browser (`MessageEvent.origin`
 * / the popup opener), never trust an origin field inside the request body;
 * this function only canonicalises and sanity-checks that stamped value.
 */
export function normalizeOrigin(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (trimmed === "" || trimmed === "null" || trimmed.includes("*")) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.username !== "" || url.password !== "") return null;
  if (url.search !== "" || url.hash !== "") return null;
  if (url.pathname !== "" && url.pathname !== "/") return null;

  const isLoopback =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1" ||
    url.hostname === "[::1]";
  if (url.protocol === "https:") {
    // Any https origin is bindable; the user still approves each grant.
  } else if (url.protocol === "http:" && isLoopback) {
    // Local development only.
  } else {
    return null;
  }
  // URL.origin is already canonical: lowercased host, default port removed.
  return url.origin === "null" ? null : url.origin;
}

function grantKey(origin: string, binding: AccountNetworkBinding): string {
  return `${origin}\n${binding.account}\n${binding.networkPassphrase}`;
}

/**
 * In-memory store of permission grants, keyed by
 * (origin, account, networkPassphrase) so switching account or network can
 * never silently carry a grant across — the lookup simply misses.
 */
export class PermissionStore {
  private readonly grants = new Map<string, PermissionGrant>();

  /**
   * Record (or replace) a grant. The origin is normalised; an unbindable
   * origin throws, because granting to it would be a programming error in
   * the wallet, not something a dApp can cause. Unsupported scopes are
   * dropped rather than stored, so a future scope can never be pre-granted
   * by an old build.
   */
  grant(grant: PermissionGrant): PermissionGrant {
    const origin = normalizeOrigin(grant.origin);
    if (origin === null) {
      throw new Error(`Cannot grant permissions to invalid origin: ${grant.origin}`);
    }
    const stored: PermissionGrant = {
      ...grant,
      origin,
      scopes: grant.scopes.filter((scope) => SUPPORTED_SCOPES.includes(scope)),
    };
    this.grants.set(grantKey(origin, stored), stored);
    return stored;
  }

  /**
   * Does this origin currently hold `scope` for exactly this account and
   * network? Expired grants count as absent (and are pruned).
   */
  has(
    origin: string,
    scope: PermissionScope,
    binding: AccountNetworkBinding,
    now: number = Date.now()
  ): boolean {
    const normalized = normalizeOrigin(origin);
    if (normalized === null) return false;
    const key = grantKey(normalized, binding);
    const grant = this.grants.get(key);
    if (!grant) return false;
    if (grant.expiresAt !== undefined && grant.expiresAt <= now) {
      this.grants.delete(key);
      return false;
    }
    return grant.scopes.includes(scope);
  }

  /** The live grant for an origin + binding, or undefined. */
  get(
    origin: string,
    binding: AccountNetworkBinding,
    now: number = Date.now()
  ): PermissionGrant | undefined {
    const normalized = normalizeOrigin(origin);
    if (normalized === null) return undefined;
    const grant = this.grants.get(grantKey(normalized, binding));
    if (!grant) return undefined;
    if (grant.expiresAt !== undefined && grant.expiresAt <= now) return undefined;
    return grant;
  }

  /** Revoke one origin's grant for one binding. Returns true if one existed. */
  revoke(origin: string, binding: AccountNetworkBinding): boolean {
    const normalized = normalizeOrigin(origin);
    if (normalized === null) return false;
    return this.grants.delete(grantKey(normalized, binding));
  }

  /** Revoke every grant an origin holds, across accounts and networks. */
  revokeAllForOrigin(origin: string): number {
    const normalized = normalizeOrigin(origin);
    if (normalized === null) return 0;
    let removed = 0;
    for (const [key, grant] of this.grants) {
      if (grant.origin === normalized) {
        this.grants.delete(key);
        removed++;
      }
    }
    return removed;
  }

  /** Drop all grants (wallet lock / logout hook for the future transport). */
  clear(): void {
    this.grants.clear();
  }

  /** Snapshot of live grants, for a future "connected sites" screen. */
  list(now: number = Date.now()): PermissionGrant[] {
    return [...this.grants.values()].filter(
      (grant) => grant.expiresAt === undefined || grant.expiresAt > now
    );
  }
}
