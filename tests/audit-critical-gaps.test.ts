import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";

import {
  isValidAddress,
  isValidContractId,
  isValidMuxedAddress,
  isValidWatchOnlyPublicKey,
  toStroops,
} from "../lib/stellar/validation";

// Issue #88 audit: boundary tests for gaps found by reading the uncovered
// lines and branches of the critical modules. Public API only; offline and
// deterministic (fixed fixtures, no network, no real timers).

const ADDRESS = Keypair.random().publicKey();

describe("watch-only validation accepts exactly what isValidAddress accepts", () => {
  it("accepts a valid G-address and rejects everything else the shared check rejects", () => {
    expect(isValidWatchOnlyPublicKey(ADDRESS)).toBe(true);
    const secret = Keypair.random().secret();
    const contract = StrKey.encodeContract(Buffer.alloc(32, 3));
    for (const input of [
      "",
      "  ",
      "G123",
      secret,
      contract,
      `${ADDRESS}x`,
      ADDRESS.toLowerCase(),
    ]) {
      expect(isValidWatchOnlyPublicKey(input)).toBe(isValidAddress(input));
      expect(isValidWatchOnlyPublicKey(input)).toBe(false);
    }
  });

  it("never lets a secret key be saved as a watch-only entry", () => {
    expect(isValidWatchOnlyPublicKey(Keypair.random().secret())).toBe(false);
  });
});

describe("address validators stay total when the SDK throws", () => {
  afterEach(() => vi.restoreAllMocks());

  it("returns false, never throws, if the strkey decoder throws", () => {
    vi.spyOn(StrKey, "isValidEd25519PublicKey").mockImplementation(() => {
      throw new Error("decode failure");
    });
    vi.spyOn(StrKey, "isValidContract").mockImplementation(() => {
      throw new Error("decode failure");
    });
    vi.spyOn(StrKey, "isValidMed25519PublicKey").mockImplementation(() => {
      throw new Error("decode failure");
    });
    expect(isValidAddress(ADDRESS)).toBe(false);
    expect(isValidContractId(StrKey.encodeContract(Buffer.alloc(32, 3)))).toBe(false);
    expect(isValidMuxedAddress(`M${"A".repeat(68)}`)).toBe(false);
    // A decoder failure must not turn a valid-looking watch-only key into an accepted one.
    expect(isValidWatchOnlyPublicKey(ADDRESS)).toBe(false);
  });
});

describe("toStroops edge inputs", () => {
  it("treats a missing whole or fraction part as zero", () => {
    expect(toStroops(".5")).toBe(5_000_000n);
    expect(toStroops("5.")).toBe(50_000_000n);
    expect(toStroops("0")).toBe(0n);
  });

  it("truncates beyond 7 decimals instead of rounding up", () => {
    expect(toStroops("1.00000019")).toBe(10_000_001n);
  });
});
