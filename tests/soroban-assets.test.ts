import { describe, expect, it } from "vitest";
import { StrKey } from "@stellar/stellar-sdk";

import {
  CONTRACT_WATCHLIST_KEY,
  MAX_WATCHLIST_CONTRACTS,
  contractAssetRef,
  createContractWatchlistStore,
  truncateContractId,
  validateWatchlistContractId,
  type WatchlistStorage,
} from "../lib/soroban/assets";

const account = (n: number) => StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(n));
const contract = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));

function memoryStorage(initial: Record<string, string> = {}): WatchlistStorage & {
  data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe("Soroban contract asset watchlist model (#62)", () => {
  it("validates C-addresses and rejects G-addresses, secrets, and malformed strings", () => {
    const valid = contract(1);
    expect(validateWatchlistContractId(`  ${valid}  `)).toBe(valid);
    expect(contractAssetRef(valid)).toEqual({
      kind: "soroban-contract",
      contractId: valid,
    });

    expect(() => validateWatchlistContractId(account(1))).toThrow(
      /valid Soroban contract id/i
    );
    expect(() => validateWatchlistContractId("not-a-contract")).toThrow(
      /valid Soroban contract id/i
    );
    expect(truncateContractId(valid)).toBe(`${valid.slice(0, 6)}…${valid.slice(-4)}`);
  });

  it("starts empty, persists per network, prevents duplicates, and removes cleanly", () => {
    const storage = memoryStorage();
    const testnetStore = createContractWatchlistStore("testnet", storage);
    const mainnetStore = createContractWatchlistStore("mainnet", storage);
    const c1 = contract(11);
    const c2 = contract(12);

    expect(testnetStore.list()).toEqual([]);
    expect(testnetStore.isPersistent()).toBe(true);
    expect(testnetStore.warning()).toBe("");

    testnetStore.add(c1);
    testnetStore.add(c2);
    expect(testnetStore.list().map((e) => e.contractId)).toEqual([c1, c2]);
    expect(testnetStore.list().every((e) => e.kind === "soroban-contract")).toBe(true);
    expect(mainnetStore.list()).toEqual([]);

    expect(() => testnetStore.add(c1)).toThrow(/already on your watchlist/i);

    const reloaded = createContractWatchlistStore("testnet", storage);
    expect(reloaded.list().map((e) => e.contractId)).toEqual([c1, c2]);

    reloaded.remove(c1);
    expect(reloaded.list().map((e) => e.contractId)).toEqual([c2]);
  });

  it("drops invalid, duplicate, and unknown-field entries without discarding valid ones", () => {
    const good = contract(21);
    const storage = memoryStorage({
      [CONTRACT_WATCHLIST_KEY]: JSON.stringify({
        version: 1,
        entries: [
          { contractId: good, network: "testnet", addedAt: 10 },
          { contractId: good, network: "testnet", addedAt: 11 }, // duplicate
          { contractId: good, network: "testnet", addedAt: 12, secret: "SAAA" }, // unknown field
          { contractId: account(1), network: "testnet", addedAt: 13 }, // G-address
          { contractId: contract(22), network: "devnet", addedAt: 14 }, // bad network
        ],
      }),
    });

    const store = createContractWatchlistStore("testnet", storage);
    expect(store.list()).toEqual([
      { kind: "soroban-contract", contractId: good, network: "testnet", addedAt: 10 },
    ]);
    expect(store.isPersistent()).toBe(true);
  });

  it("falls back to in-memory mode on corrupt JSON and enforces max capacity", () => {
    const corrupt = createContractWatchlistStore(
      "testnet",
      memoryStorage({ [CONTRACT_WATCHLIST_KEY]: "{not-json" })
    );
    expect(corrupt.isPersistent()).toBe(false);
    expect(corrupt.warning()).toMatch(/could not be read/i);
    corrupt.add(contract(30));
    expect(corrupt.list()).toHaveLength(1);

    const fullEntries = Array.from({ length: MAX_WATCHLIST_CONTRACTS }, (_, i) => ({
      contractId: contract((i % 250) + 1 === 0 ? 1 : i + 1),
      network: "testnet",
      addedAt: i,
    }));
    const fullStore = createContractWatchlistStore(
      "testnet",
      memoryStorage({
        [CONTRACT_WATCHLIST_KEY]: JSON.stringify({ version: 1, entries: fullEntries }),
      })
    );
    expect(() => fullStore.add(contract(250))).toThrow(/watchlist is full/i);
  });
});
