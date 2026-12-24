import { StrKey } from "@stellar/stellar-sdk";
import { beforeEach, describe, expect, it } from "vitest";

import {
  BALANCE_SNAPSHOTS_STORAGE_KEY,
  MAX_BALANCE_SNAPSHOTS_CHARS,
  MAX_BALANCE_SNAPSHOTS,
  MAX_SNAPSHOT_ASSETS,
  clearBalanceSnapshots,
  recordBalanceSnapshot,
  retainBalanceSnapshotsForAccount,
  type BalanceSnapshotAsset,
  type BalanceSnapshotStorage,
} from "../lib/history/snapshots";

class MemoryStorage implements BalanceSnapshotStorage {
  readonly values = new Map<string, string>();
  failReads = false;
  failWrites = false;

  getItem(key: string): string | null {
    if (this.failReads) throw new Error("storage blocked");
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error("storage blocked");
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    if (this.failWrites) throw new Error("storage blocked");
    this.values.delete(key);
  }
}

const accountA = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
const accountB = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));
const issuerA = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(3));
const issuerB = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(4));

let storage: MemoryStorage;

function record(
  publicKey: string,
  timestamp: number,
  balances: BalanceSnapshotAsset[],
  network = "testnet"
) {
  return recordBalanceSnapshot({ publicKey, timestamp, network, balances }, storage);
}

beforeEach(() => {
  storage = new MemoryStorage();
});

describe("local balance snapshots", () => {
  it("uses exact signed deltas and does not report unchanged balances", () => {
    expect(
      record(accountA, 100, [
        { assetCode: "native", balance: "100.0000000" },
        { assetCode: "USDC", assetIssuer: issuerA, balance: "5.0000000" },
      ])
    ).toEqual([]);

    expect(
      record(accountA, 200, [
        { assetCode: "native", balance: "100.0000001" },
        { assetCode: "USDC", assetIssuer: issuerA, balance: "4.5000000" },
      ])
    ).toEqual([
      expect.objectContaining({ assetCode: "native", delta: "+0.0000001" }),
      expect.objectContaining({ assetCode: "USDC", delta: "-0.5" }),
    ]);

    expect(
      record(accountA, 300, [
        { assetCode: "native", balance: "100.0000001" },
        { assetCode: "USDC", assetIssuer: issuerA, balance: "4.5000000" },
      ])
    ).toEqual([]);
  });

  it("treats new and removed assets as zero while keeping issuers distinct", () => {
    record(accountA, 100, [
      { assetCode: "native", balance: "0" },
      { assetCode: "USDC", assetIssuer: issuerA, balance: "3.0000000" },
      { assetCode: "USDC", assetIssuer: issuerB, balance: "1.5000000" },
      { assetCode: "ZERO", assetIssuer: issuerA, balance: "0.0000000" },
    ]);

    expect(
      record(accountA, 200, [
        { assetCode: "native", balance: "1.0000000" },
        { assetCode: "USDC", assetIssuer: issuerB, balance: "2.0000000" },
        { assetCode: "EUR", assetIssuer: issuerA, balance: "2.2500000" },
        { assetCode: "ZERO", assetIssuer: issuerA, balance: "0" },
      ])
    ).toEqual([
      expect.objectContaining({ assetCode: "native", delta: "+1" }),
      expect.objectContaining({
        assetCode: "USDC",
        assetIssuer: issuerA,
        delta: "-3",
      }),
      expect.objectContaining({
        assetCode: "USDC",
        assetIssuer: issuerB,
        delta: "+0.5",
      }),
      expect.objectContaining({ assetCode: "EUR", delta: "+2.25" }),
    ]);
  });

  it("scopes comparisons by network and removes records for other accounts", () => {
    record(accountA, 100, [{ assetCode: "native", balance: "1" }]);
    expect(
      record(accountA, 200, [{ assetCode: "native", balance: "8" }], "mainnet")
    ).toEqual([]);
    expect(
      record(accountA, 300, [{ assetCode: "native", balance: "9" }], "mainnet")
    ).toEqual([expect.objectContaining({ delta: "+1" })]);

    expect(record(accountB, 400, [{ assetCode: "native", balance: "20" }])).toEqual([]);
    const stored = JSON.parse(storage.getItem(BALANCE_SNAPSHOTS_STORAGE_KEY)!);
    expect(
      stored.snapshots.every(
        (snapshot: { publicKey: string }) => snapshot.publicKey === accountB
      )
    ).toBe(true);

    retainBalanceSnapshotsForAccount(accountA, storage);
    expect(storage.getItem(BALANCE_SNAPSHOTS_STORAGE_KEY)).toBeNull();
  });

  it("caps snapshot history and refuses oversized asset lists", () => {
    for (let timestamp = 1; timestamp <= MAX_BALANCE_SNAPSHOTS + 2; timestamp += 1) {
      record(accountA, timestamp, [{ assetCode: "native", balance: String(timestamp) }]);
    }
    let stored = JSON.parse(storage.getItem(BALANCE_SNAPSHOTS_STORAGE_KEY)!);
    expect(stored.snapshots).toHaveLength(MAX_BALANCE_SNAPSHOTS);
    expect(stored.snapshots[0].timestamp).toBe(3);

    const tooManyAssets = Array.from({ length: MAX_SNAPSHOT_ASSETS + 1 }, (_, index) => ({
      assetCode: `A${index}`,
      assetIssuer: issuerA,
      balance: "1",
    }));
    expect(record(accountA, 100, tooManyAssets)).toEqual([]);
    stored = JSON.parse(storage.getItem(BALANCE_SNAPSHOTS_STORAGE_KEY)!);
    expect(stored.snapshots.at(-1).timestamp).toBe(7);
  });

  it("keeps delayed older writes from overwriting a newer tab snapshot", () => {
    record(accountA, 100, [{ assetCode: "native", balance: "1" }]);
    record(accountA, 300, [{ assetCode: "native", balance: "3" }]);
    expect(record(accountA, 200, [{ assetCode: "native", balance: "2" }])).toEqual([]);
    expect(record(accountA, 400, [{ assetCode: "native", balance: "4" }])).toEqual([
      expect.objectContaining({ delta: "+1" }),
    ]);
  });

  it("keeps the serialized snapshot book within its byte-independent size cap", () => {
    const manyBalances = Array.from({ length: MAX_SNAPSHOT_ASSETS }, (_, index) => ({
      assetCode: `A${index}`,
      assetIssuer: issuerA,
      balance: "9".repeat(32),
    }));
    for (let timestamp = 1; timestamp <= MAX_BALANCE_SNAPSHOTS; timestamp += 1) {
      record(accountA, timestamp, manyBalances);
    }
    const raw = storage.getItem(BALANCE_SNAPSHOTS_STORAGE_KEY)!;
    expect(raw.length).toBeLessThanOrEqual(MAX_BALANCE_SNAPSHOTS_CHARS);
  });

  it("silently disables itself on corrupt or unavailable storage", () => {
    storage.values.set(BALANCE_SNAPSHOTS_STORAGE_KEY, "{bad json");
    expect(() =>
      record(accountA, 100, [{ assetCode: "native", balance: "1" }])
    ).not.toThrow();
    expect(
      recordBalanceSnapshot(
        {
          network: "testnet",
          publicKey: accountA,
          balances: [{ assetCode: "native", balance: "1" }],
        },
        null
      )
    ).toEqual([]);

    storage.failReads = true;
    expect(record(accountA, 200, [{ assetCode: "native", balance: "2" }])).toEqual([]);
    storage.failReads = false;
    storage.failWrites = true;
    expect(record(accountA, 300, [{ assetCode: "native", balance: "3" }])).toEqual([]);
  });

  it("clears snapshots without touching the encrypted keystore", () => {
    storage.values.set("nyx.keystore.v1", "encrypted");
    record(accountA, 100, [{ assetCode: "native", balance: "1" }]);

    expect(clearBalanceSnapshots(storage)).toBe(true);
    expect(storage.getItem(BALANCE_SNAPSHOTS_STORAGE_KEY)).toBeNull();
    expect(storage.getItem("nyx.keystore.v1")).toBe("encrypted");
    expect(clearBalanceSnapshots(null)).toBe(false);
  });
});
