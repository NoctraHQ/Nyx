import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, Networks, StrKey, Transaction } from "@stellar/stellar-sdk";

import { buildSendTransaction } from "../lib/stellar/payments";
import {
  INACTIVITY_TIMEOUT_MS,
  WalletLockedError,
  getInactivityDeadline,
  getPublicKey,
  isUnlocked,
  lockSession,
  signTransactionXdr,
  startSessionWatchers,
  subscribeSession,
  subscribeSessionActivity,
  touchSession,
  unlockSession,
} from "../lib/wallet/session";
import { InvalidSecretKeyError } from "../lib/wallet/keystore";

const SOURCE_KEYS = Keypair.random();
const DEST = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 1));

/** Build an unsigned XDR for the source account, as the send flow would. */
function unsignedXdr(): string {
  return buildSendTransaction({
    source: SOURCE_KEYS.publicKey(),
    sequence: "5",
    destination: DEST,
    assetCode: "native",
    amount: "10",
  }).toXdr();
}

describe("unlockSession / lockSession", () => {
  afterEach(() => {
    lockSession();
    vi.useRealTimers();
  });

  it("holds the key while unlocked and reports the public address", () => {
    expect(isUnlocked()).toBe(false);
    unlockSession(SOURCE_KEYS.secret());
    expect(isUnlocked()).toBe(true);
    expect(getPublicKey()).toBe(SOURCE_KEYS.publicKey());
  });

  it("rejects a malformed secret key", () => {
    expect(() => unlockSession("not-a-secret")).toThrow(InvalidSecretKeyError);
    expect(isUnlocked()).toBe(false);
  });

  it("clears the key on lock", () => {
    unlockSession(SOURCE_KEYS.secret());
    lockSession();
    expect(isUnlocked()).toBe(false);
    expect(getPublicKey()).toBeNull();
  });

  it("is safe to lock when already locked", () => {
    expect(() => lockSession()).not.toThrow();
  });

  it("can be unlocked again after locking", () => {
    unlockSession(SOURCE_KEYS.secret());
    lockSession();
    unlockSession(SOURCE_KEYS.secret());
    expect(isUnlocked()).toBe(true);
    expect(getPublicKey()).toBe(SOURCE_KEYS.publicKey());
  });
});

describe("inactivity auto-lock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    lockSession();
    vi.useRealTimers();
  });

  it("locks after five minutes without activity", () => {
    unlockSession(SOURCE_KEYS.secret());
    vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS - 1);
    expect(isUnlocked()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isUnlocked()).toBe(false);
    expect(getPublicKey()).toBeNull();
  });

  it("postpones the lock when activity refreshes the session", () => {
    unlockSession(SOURCE_KEYS.secret());
    vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS - 60_000);
    touchSession();
    vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS - 1);
    expect(isUnlocked()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isUnlocked()).toBe(false);
  });

  it("touch is a no-op while locked", () => {
    unlockSession(SOURCE_KEYS.secret());
    lockSession();
    expect(() => touchSession()).not.toThrow();
    expect(isUnlocked()).toBe(false);
  });

  it("exposes the real inactivity deadline, moves it on touch, clears it on lock", () => {
    expect(getInactivityDeadline()).toBeNull();
    unlockSession(SOURCE_KEYS.secret());
    const first = getInactivityDeadline();
    expect(first).not.toBeNull();
    vi.advanceTimersByTime(60_000);
    touchSession();
    const second = getInactivityDeadline();
    expect(second).not.toBeNull();
    expect(second! - first!).toBe(60_000);
    lockSession();
    expect(getInactivityDeadline()).toBeNull();
  });

  it("notifies read-only activity subscribers on timer resets and lock", () => {
    const listener = vi.fn();
    const stop = subscribeSessionActivity(listener);
    unlockSession(SOURCE_KEYS.secret());
    expect(listener).toHaveBeenCalledTimes(1);
    listener.mockClear();
    touchSession();
    expect(listener).toHaveBeenCalledTimes(1);
    listener.mockClear();
    lockSession();
    expect(listener).toHaveBeenCalledTimes(1);
    listener.mockClear();
    touchSession(); // no-op while locked
    expect(listener).not.toHaveBeenCalled();
    stop();
    unlockSession(SOURCE_KEYS.secret());
    expect(listener).not.toHaveBeenCalled();
  });

  it("keeps locking on schedule even if an activity subscriber throws", () => {
    const stop = subscribeSessionActivity(() => {
      throw new Error("bad activity listener");
    });
    unlockSession(SOURCE_KEYS.secret());
    expect(() => touchSession()).not.toThrow();
    vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS);
    expect(isUnlocked()).toBe(false);
    stop();
  });

  it("keeps the 5-minute schedule through the UI warning window", () => {
    // UI-observable only: the 30s warning window does not move the lock.
    unlockSession(SOURCE_KEYS.secret());
    vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS - 30_000);
    expect(isUnlocked()).toBe(true);
    vi.advanceTimersByTime(30_000);
    expect(isUnlocked()).toBe(false);
  });
});

describe("subscribeSession", () => {
  afterEach(() => {
    lockSession();
    vi.useRealTimers();
  });

  it("notifies on unlock and on lock", () => {
    const calls: boolean[] = [];
    const stop = subscribeSession(() => calls.push(isUnlocked()));
    unlockSession(SOURCE_KEYS.secret());
    lockSession();
    expect(calls).toEqual([true, false]);
    stop();
    unlockSession(SOURCE_KEYS.secret());
    expect(calls).toEqual([true, false]);
  });

  it("notifies when the inactivity timer locks the session", () => {
    vi.useFakeTimers();
    const listener = vi.fn();
    const stop = subscribeSession(listener);
    unlockSession(SOURCE_KEYS.secret());
    listener.mockClear(); // ignore the unlock notification
    vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(isUnlocked()).toBe(false);
    stop();
  });

  it("keeps locking even when a listener throws", () => {
    const stop = subscribeSession(() => {
      throw new Error("bad listener");
    });
    unlockSession(SOURCE_KEYS.secret());
    expect(() => lockSession()).not.toThrow();
    expect(isUnlocked()).toBe(false);
    stop();
  });
});

describe("signTransactionXdr", () => {
  afterEach(() => {
    lockSession();
    vi.useRealTimers();
  });

  it("throws a lock error when the wallet is not unlocked", () => {
    expect(() => signTransactionXdr(unsignedXdr())).toThrow(WalletLockedError);
  });

  it("signs with the in-memory key and returns a verifiable transaction", () => {
    unlockSession(SOURCE_KEYS.secret());
    const signed = signTransactionXdr(unsignedXdr());
    const tx = new Transaction(signed, Networks.TESTNET);
    expect(tx.signatures.length).toBe(1);
    const signature = tx.signatures[0]!.signature.toBytes();
    expect(SOURCE_KEYS.verify(tx.hash(), signature)).toBe(true);
  });

  it("produces a signature another key cannot verify", () => {
    unlockSession(SOURCE_KEYS.secret());
    const signed = signTransactionXdr(unsignedXdr());
    const tx = new Transaction(signed, Networks.TESTNET);
    const signature = tx.signatures[0]!.signature.toBytes();
    const other = Keypair.random();
    expect(other.verify(tx.hash(), signature)).toBe(false);
  });
});

// Issue #88 audit: the watchers had no direct test of the server-render and
// double-attach paths.
describe("startSessionWatchers outside a browser", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    lockSession();
  });

  it("is a safe no-op when there is no window (server rendering)", () => {
    vi.stubGlobal("window", undefined);
    const stop = startSessionWatchers();
    expect(typeof stop).toBe("function");
    expect(() => stop()).not.toThrow();
  });

  it("does not attach watchers twice and still locks once on cleanup", () => {
    const listeners = new Map<string, Set<() => void>>();
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: () => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: () => void) =>
        listeners.get(type)?.delete(fn),
    });
    unlockSession(Keypair.random().secret());

    const stopA = startSessionWatchers();
    const countAfterFirst = [...listeners.values()].reduce((n, s) => n + s.size, 0);
    const stopB = startSessionWatchers();
    const countAfterSecond = [...listeners.values()].reduce((n, s) => n + s.size, 0);

    expect(countAfterFirst).toBeGreaterThan(0);
    expect(countAfterSecond).toBe(countAfterFirst);

    stopA();
    expect(isUnlocked()).toBe(false);
    stopB();
  });

  it("locks the wallet when the tab is closing (beforeunload)", () => {
    const listeners = new Map<string, () => void>();
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    });
    unlockSession(Keypair.random().secret());
    const stop = startSessionWatchers();
    expect(isUnlocked()).toBe(true);

    listeners.get("beforeunload")?.();

    expect(isUnlocked()).toBe(false);
    stop();
  });
});
