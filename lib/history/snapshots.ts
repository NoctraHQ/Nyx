import { stroopsToAmount, toStroops } from "../stellar/validation";

export const BALANCE_SNAPSHOTS_STORAGE_KEY = "nyx.balance-snapshots.v1";
export const BALANCE_SNAPSHOTS_SCHEMA_VERSION = 1;
export const MAX_BALANCE_SNAPSHOTS = 5;
export const MAX_SNAPSHOT_ASSETS = 100;
export const MAX_BALANCE_SNAPSHOTS_CHARS = 32_768;

const BALANCE_PATTERN = /^\d{1,32}(?:\.\d{1,7})?$/;
const PUBLIC_KEY_PATTERN = /^G[A-Z2-7]{55}$/;
const NETWORK_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;
const ASSET_CODE_PATTERN = /^[A-Za-z0-9]{1,12}$/;

export interface BalanceSnapshotAsset {
  assetCode: string;
  assetIssuer?: string;
  balance: string;
}

export interface BalanceSnapshot {
  timestamp: number;
  network: string;
  publicKey: string;
  balances: BalanceSnapshotAsset[];
}

export interface BalanceChange {
  assetCode: string;
  assetIssuer?: string;
  previousBalance: string;
  balance: string;
  /** Exact decimal delta, including an explicit positive sign. */
  delta: string;
}

export interface BalanceSnapshotStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface StoredSnapshots {
  version: number;
  snapshots: BalanceSnapshot[];
}

function browserStorage(): BalanceSnapshotStorage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isSnapshotAsset(value: unknown): value is BalanceSnapshotAsset {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const asset = value as Record<string, unknown>;
  if (
    typeof asset.assetCode !== "string" ||
    (asset.assetCode !== "native" && !ASSET_CODE_PATTERN.test(asset.assetCode)) ||
    typeof asset.balance !== "string" ||
    asset.balance.length > 40 ||
    !BALANCE_PATTERN.test(asset.balance)
  ) {
    return false;
  }
  if (asset.assetCode === "native") return asset.assetIssuer === undefined;
  return (
    typeof asset.assetIssuer === "string" && PUBLIC_KEY_PATTERN.test(asset.assetIssuer)
  );
}

function assetId(asset: Pick<BalanceSnapshotAsset, "assetCode" | "assetIssuer">): string {
  return JSON.stringify([asset.assetCode, asset.assetIssuer ?? ""]);
}

function isBalanceSnapshot(value: unknown): value is BalanceSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const snapshot = value as Record<string, unknown>;
  if (
    !Number.isSafeInteger(snapshot.timestamp) ||
    (snapshot.timestamp as number) <= 0 ||
    typeof snapshot.network !== "string" ||
    !NETWORK_PATTERN.test(snapshot.network) ||
    typeof snapshot.publicKey !== "string" ||
    !PUBLIC_KEY_PATTERN.test(snapshot.publicKey) ||
    !Array.isArray(snapshot.balances) ||
    snapshot.balances.length > MAX_SNAPSHOT_ASSETS ||
    !snapshot.balances.every(isSnapshotAsset)
  ) {
    return false;
  }
  const ids = snapshot.balances.map(assetId);
  return new Set(ids).size === ids.length;
}

function readSnapshots(storage: BalanceSnapshotStorage): BalanceSnapshot[] | null {
  try {
    const raw = storage.getItem(BALANCE_SNAPSHOTS_STORAGE_KEY);
    if (raw === null) return [];
    if (raw.length > MAX_BALANCE_SNAPSHOTS_CHARS) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const book = parsed as Record<string, unknown>;
    if (
      book.version !== BALANCE_SNAPSHOTS_SCHEMA_VERSION ||
      !Array.isArray(book.snapshots) ||
      book.snapshots.length > MAX_BALANCE_SNAPSHOTS ||
      !book.snapshots.every(isBalanceSnapshot)
    ) {
      return null;
    }
    return book.snapshots;
  } catch {
    return null;
  }
}

function writeSnapshots(
  storage: BalanceSnapshotStorage,
  snapshots: BalanceSnapshot[]
): boolean {
  const bounded = [...snapshots]
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-MAX_BALANCE_SNAPSHOTS);
  while (bounded.length > 0) {
    const raw = JSON.stringify({
      version: BALANCE_SNAPSHOTS_SCHEMA_VERSION,
      snapshots: bounded,
    } satisfies StoredSnapshots);
    if (raw.length <= MAX_BALANCE_SNAPSHOTS_CHARS) {
      try {
        storage.setItem(BALANCE_SNAPSHOTS_STORAGE_KEY, raw);
        return true;
      } catch {
        return false;
      }
    }
    bounded.shift();
  }
  try {
    storage.removeItem(BALANCE_SNAPSHOTS_STORAGE_KEY);
  } catch {
    return false;
  }
  return true;
}

function normalizeBalances(
  balances: readonly BalanceSnapshotAsset[]
): BalanceSnapshotAsset[] | null {
  if (balances.length > MAX_SNAPSHOT_ASSETS) return null;
  const normalized = balances.map((balance) => ({ ...balance }));
  if (!normalized.every(isSnapshotAsset)) return null;
  const ids = normalized.map(assetId);
  if (new Set(ids).size !== ids.length) return null;
  return normalized;
}

function makeChanges(
  previous: readonly BalanceSnapshotAsset[],
  current: readonly BalanceSnapshotAsset[]
): BalanceChange[] {
  const previousById = new Map(previous.map((asset) => [assetId(asset), asset]));
  const currentById = new Map(current.map((asset) => [assetId(asset), asset]));
  const ids = new Set([...previousById.keys(), ...currentById.keys()]);
  const changes: BalanceChange[] = [];

  for (const id of ids) {
    const oldAsset = previousById.get(id);
    const newAsset = currentById.get(id);
    const oldBalance = oldAsset?.balance ?? "0";
    const newBalance = newAsset?.balance ?? "0";
    const delta = toStroops(newBalance) - toStroops(oldBalance);
    if (delta === 0n) continue;

    const asset = newAsset ?? oldAsset!;
    const magnitude = stroopsToAmount(delta < 0n ? -delta : delta);
    changes.push({
      assetCode: asset.assetCode,
      assetIssuer: asset.assetIssuer,
      previousBalance: oldBalance,
      balance: newBalance,
      delta: `${delta > 0n ? "+" : "-"}${magnitude}`,
    });
  }
  return changes;
}

/**
 * Compare with the most recent matching account/network snapshot, then save
 * the current public balances. Invalid data and unavailable storage disable
 * this convenience feature without affecting account loading.
 */
export function recordBalanceSnapshot(
  input: {
    network: string;
    publicKey: string;
    balances: readonly BalanceSnapshotAsset[];
    timestamp?: number;
  },
  storage: BalanceSnapshotStorage | null = browserStorage()
): BalanceChange[] {
  const timestamp = input.timestamp ?? Date.now();
  const balances = normalizeBalances(input.balances);
  if (
    !storage ||
    !NETWORK_PATTERN.test(input.network) ||
    !PUBLIC_KEY_PATTERN.test(input.publicKey) ||
    !Number.isSafeInteger(timestamp) ||
    timestamp <= 0 ||
    balances === null
  ) {
    return [];
  }

  const stored = readSnapshots(storage);
  const accountSnapshots = (stored ?? []).filter(
    (snapshot) => snapshot.publicKey === input.publicKey
  );
  const previous = accountSnapshots
    .filter((snapshot) => snapshot.network === input.network)
    .sort((a, b) => b.timestamp - a.timestamp)[0];
  if (previous && timestamp < previous.timestamp) return [];

  const current: BalanceSnapshot = {
    timestamp,
    network: input.network,
    publicKey: input.publicKey,
    balances,
  };
  const next = [...accountSnapshots, current];
  if (!writeSnapshots(storage, next)) return [];
  return previous ? makeChanges(previous.balances, balances) : [];
}

/** Keep only snapshots belonging to the currently unlocked public account. */
export function retainBalanceSnapshotsForAccount(
  publicKey: string,
  storage: BalanceSnapshotStorage | null = browserStorage()
): void {
  if (!storage || !PUBLIC_KEY_PATTERN.test(publicKey)) return;
  const stored = readSnapshots(storage);
  if (stored === null) {
    try {
      storage.removeItem(BALANCE_SNAPSHOTS_STORAGE_KEY);
    } catch {
      // Storage is optional; a later load will try again.
    }
    return;
  }
  const retained = stored.filter((snapshot) => snapshot.publicKey === publicKey);
  if (retained.length !== stored.length) writeSnapshots(storage, retained);
}

/** Erase only the non-secret balance snapshot key; never touches the keystore. */
export function clearBalanceSnapshots(
  storage: BalanceSnapshotStorage | null = browserStorage()
): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(BALANCE_SNAPSHOTS_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}
