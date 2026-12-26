import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";

import {
  DEFAULT_ITERATIONS,
  IV_BYTES,
  InvalidPasswordError,
  InvalidSecretKeyError,
  KEYSTORE_VERSION,
  MIN_PASSWORD_LENGTH,
  SALT_BYTES,
  WalletPasswordError,
  decryptSecretKey,
  encryptSecretKey,
  fromBase64,
  generateKeyPair,
  isValidSecretKey,
  isValidWalletPassword,
  toBase64,
  type EncryptedKeystore,
} from "../lib/wallet/keystore";
import {
  KEYSTORE_STORAGE_KEY,
  KeystoreCorruptedError,
  deleteKeystore,
  hasKeystore,
  inspectStoredWallet,
  loadKeystore,
  saveKeystore,
} from "../lib/wallet/storage";

// Low iteration count keeps the suite fast; the iteration count is stored in
// the blob, so this exercises the same code path production uses.
const FAST = { iterations: 1_000 };
const PASSWORD = "correct horse battery staple";

const { publicKey, secretKey } = generateKeyPair();

describe("generateKeyPair", () => {
  it("returns a matching, well-formed keypair", () => {
    expect(isValidSecretKey(secretKey)).toBe(true);
    expect(secretKey.startsWith("S")).toBe(true);
    expect(publicKey.startsWith("G")).toBe(true);
    expect(Keypair.fromSecret(secretKey).publicKey()).toBe(publicKey);
  });

  it("produces a different key each call", () => {
    expect(generateKeyPair().secretKey).not.toBe(secretKey);
  });
});

describe("isValidSecretKey", () => {
  it("accepts a genuine secret key", () => {
    expect(isValidSecretKey(secretKey)).toBe(true);
  });

  it.each([
    ["empty string", ""],
    ["a public key", publicKey],
    ["a truncated secret", secretKey.slice(0, 30)],
    ["an invalid character", `S${"1".repeat(30)}!=`],
    ["a tampered checksum", `${secretKey.slice(0, 34)}A`],
    ["non-string value", "S"],
  ])("rejects %s", (_label, value) => {
    expect(isValidSecretKey(value)).toBe(false);
  });

  it("rejects non-strings", () => {
    expect(isValidSecretKey(undefined)).toBe(false);
    expect(isValidSecretKey(123)).toBe(false);
  });
});

describe("isValidWalletPassword", () => {
  it("requires the minimum length", () => {
    expect(isValidWalletPassword("x".repeat(MIN_PASSWORD_LENGTH - 1))).toBe(false);
    expect(isValidWalletPassword("x".repeat(MIN_PASSWORD_LENGTH))).toBe(true);
  });
});

describe("encryptSecretKey / decryptSecretKey", () => {
  it("uses a production-grade default iteration count", () => {
    expect(DEFAULT_ITERATIONS).toBeGreaterThanOrEqual(600_000);
  });

  it("round-trips the secret key through password-based encryption", async () => {
    const keystore = await encryptSecretKey(secretKey, PASSWORD, FAST);
    await expect(decryptSecretKey(keystore, PASSWORD)).resolves.toBe(secretKey);
  });

  it("records salt, iv, iterations, and schema in the blob", async () => {
    const keystore = await encryptSecretKey(secretKey, PASSWORD, FAST);
    expect(keystore.version).toBe(KEYSTORE_VERSION);
    expect(keystore.kdf).toBe("PBKDF2-SHA256");
    expect(keystore.cipher).toBe("AES-GCM");
    expect(keystore.iterations).toBe(FAST.iterations);
    expect(fromBase64(keystore.salt)).toHaveLength(SALT_BYTES);
    expect(fromBase64(keystore.iv)).toHaveLength(IV_BYTES);
    expect(keystore.publicKey).toBe(publicKey);
  });

  it("uses a fresh random salt and IV per encryption", async () => {
    const a = await encryptSecretKey(secretKey, PASSWORD, FAST);
    const b = await encryptSecretKey(secretKey, PASSWORD, FAST);
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it("rejects a wrong password", async () => {
    const keystore = await encryptSecretKey(secretKey, PASSWORD, FAST);
    await expect(
      decryptSecretKey(keystore, "wrong password here!!")
    ).rejects.toBeInstanceOf(WalletPasswordError);
  });

  it("surfaces one generic message for wrong passwords and tampering alike", async () => {
    const keystore = await encryptSecretKey(secretKey, PASSWORD, FAST);
    const tampered = { ...keystore, ciphertext: flipLastBit(keystore.ciphertext) };
    await expect(decryptSecretKey(keystore, "definitely wrong")).rejects.toThrow(
      "Could not unlock this wallet with that password."
    );
    await expect(decryptSecretKey(tampered, PASSWORD)).rejects.toThrow(
      "Could not unlock this wallet with that password."
    );
  });

  it("rejects tampered ciphertext", async () => {
    const keystore = await encryptSecretKey(secretKey, PASSWORD, FAST);
    const tampered: EncryptedKeystore = {
      ...keystore,
      ciphertext: flipLastBit(keystore.ciphertext),
    };
    await expect(decryptSecretKey(tampered, PASSWORD)).rejects.toBeInstanceOf(
      WalletPasswordError
    );
  });

  it("rejects a tampered salt or IV", async () => {
    const keystore = await encryptSecretKey(secretKey, PASSWORD, FAST);
    await expect(
      decryptSecretKey({ ...keystore, salt: flipLastBit(keystore.salt) }, PASSWORD)
    ).rejects.toBeInstanceOf(WalletPasswordError);
    await expect(
      decryptSecretKey({ ...keystore, iv: flipLastBit(keystore.iv) }, PASSWORD)
    ).rejects.toBeInstanceOf(WalletPasswordError);
  });

  it("never places the plaintext secret in the stored blob", async () => {
    const keystore = await encryptSecretKey(secretKey, PASSWORD, FAST);
    const serialized = JSON.stringify(keystore);
    expect(serialized).not.toContain(secretKey);
    expect(serialized).not.toContain(PASSWORD);
    expect(keystore.ciphertext).not.toBe(secretKey);
    // The public key is expected to be present; the secret must not be.
    expect(serialized).toContain(publicKey);
  });

  it("rejects malformed secret keys and weak passwords", async () => {
    await expect(encryptSecretKey(publicKey, PASSWORD, FAST)).rejects.toBeInstanceOf(
      InvalidSecretKeyError
    );
    await expect(encryptSecretKey("", PASSWORD, FAST)).rejects.toBeInstanceOf(
      InvalidSecretKeyError
    );
    await expect(encryptSecretKey(secretKey, "short", FAST)).rejects.toBeInstanceOf(
      InvalidPasswordError
    );
  });

  it("rejects a blob whose version is unknown", async () => {
    const keystore = await encryptSecretKey(secretKey, PASSWORD, FAST);
    await expect(
      decryptSecretKey({ ...keystore, version: 99 }, PASSWORD)
    ).rejects.toBeInstanceOf(WalletPasswordError);
  });
});

describe("storage", () => {
  beforeEach(() => {
    installFakeLocalStorage();
  });

  afterEach(() => {
    uninstallFakeLocalStorage();
  });

  it("round-trips the encrypted blob and reports presence", async () => {
    const keystore = await encryptSecretKey(secretKey, PASSWORD, FAST);
    expect(hasKeystore()).toBe(false);
    saveKeystore(keystore);
    expect(hasKeystore()).toBe(true);
    expect(loadKeystore()).toEqual(keystore);
    deleteKeystore();
    expect(hasKeystore()).toBe(false);
    expect(loadKeystore()).toBeNull();
  });

  it("stores only the blob under a single key", async () => {
    const keystore = await encryptSecretKey(secretKey, PASSWORD, FAST);
    saveKeystore(keystore);
    const stored = rawStored(KEYSTORE_STORAGE_KEY) ?? "";
    expect(stored).toContain("ciphertext");
    expect(stored).not.toContain(secretKey);
  });

  it("refuses to save a malformed blob", () => {
    expect(() => saveKeystore({ ...brokenKeystore(), publicKey: "not-G" })).toThrow(
      KeystoreCorruptedError
    );
  });

  it("throws a friendly error when stored data is not valid wallet JSON", async () => {
    const keystore = await encryptSecretKey(secretKey, PASSWORD, FAST);
    saveKeystore(keystore);
    setRaw(KEYSTORE_STORAGE_KEY, "{not json");
    expect(() => loadKeystore()).toThrow(KeystoreCorruptedError);
    setRaw(KEYSTORE_STORAGE_KEY, JSON.stringify({ hello: "world" }));
    expect(() => loadKeystore()).toThrow(KeystoreCorruptedError);
  });

  it("refuses to load a blob with a malformed public key", async () => {
    const keystore = await encryptSecretKey(secretKey, PASSWORD, FAST);
    setRaw(KEYSTORE_STORAGE_KEY, JSON.stringify({ ...keystore, publicKey: "Ginvalid" }));
    expect(() => loadKeystore()).toThrow(KeystoreCorruptedError);
    expect(() => saveKeystore({ ...keystore, publicKey: "Ginvalid" })).toThrow(
      KeystoreCorruptedError
    );
  });
});

/**
 * A minimal Storage replacement for the node test environment.
 * (The project deliberately avoids a jsdom dependency.)
 */
function installFakeLocalStorage(): void {
  const map = new Map<string, string>();
  const fake = {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => map.clear(),
    key: () => null,
    get length() {
      return map.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: fake,
    configurable: true,
    writable: true,
  });
}

function uninstallFakeLocalStorage(): void {
  Reflect.deleteProperty(globalThis, "localStorage");
}

function rawStored(key: string): string | null {
  return localStorage.getItem(key);
}

function setRaw(key: string, value: string): void {
  localStorage.setItem(key, value);
}

/** Flip the final data bit of a base64 string, guaranteeing a different payload. */
function flipLastBit(base64: string): string {
  const bytes = fromBase64(base64);
  bytes[bytes.length - 1] ^= 0x01;
  return toBase64(bytes);
}

/** Flip the low bit of one byte in a base64 payload. */
function flipByte(base64: string, index: number): string {
  const bytes = fromBase64(base64);
  bytes[index] ^= 0x01;
  return toBase64(bytes);
}

/** Keep only the first `byteLength` decoded bytes of a base64 payload. */
function sliceBase64(base64: string, byteLength: number): string {
  return toBase64(fromBase64(base64).slice(0, byteLength));
}

/**
 * Adversarial envelope matrix (issue #17).
 *
 * Every field an attacker with localStorage write access can mutate is
 * exercised here. Vectors are fixed synthetic test seeds (never a real key),
 * and FAST iterations keep the suite quick while using the production code
 * path. Cases marked KNOWN GAP pin behaviour that currently fails open or
 * has no guard; they are reported as maintainer follow-ups, not fixed here.
 */
describe("adversarial envelope matrix (issue #17)", () => {
  const FIXED_A = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 0x11));
  const FIXED_B = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 0x22));
  const SECRET_A = FIXED_A.secret();
  const SECRET_B = FIXED_B.secret();
  const UNICODE_PASSWORD = "correct \uD83D\uDC0E battery \uD83D\uDD10 staple";
  let base: EncryptedKeystore;
  let peer: EncryptedKeystore;

  beforeAll(async () => {
    base = await encryptSecretKey(SECRET_A, PASSWORD, FAST);
    peer = await encryptSecretKey(SECRET_B, PASSWORD, FAST);
  });

  it("rejects a bit flip in every byte of ciphertext, salt, and IV", async () => {
    for (const field of ["ciphertext", "salt", "iv"] as const) {
      const bytes = fromBase64(base[field]);
      for (let i = 0; i < bytes.length; i += 1) {
        await expect(
          decryptSecretKey({ ...base, [field]: flipByte(base[field], i) }, PASSWORD)
        ).rejects.toBeInstanceOf(WalletPasswordError);
      }
    }
  });

  it("rejects truncated ciphertext, auth tag, salt, and IV at multiple lengths", async () => {
    const ctLen = fromBase64(base.ciphertext).length;
    for (const n of [0, 1, Math.floor(ctLen / 2), ctLen - 16, ctLen - 1]) {
      await expect(
        decryptSecretKey(
          { ...base, ciphertext: sliceBase64(base.ciphertext, n) },
          PASSWORD
        )
      ).rejects.toBeInstanceOf(WalletPasswordError);
    }
    for (const cut of [1, 8, 15]) {
      await expect(
        decryptSecretKey(
          { ...base, ciphertext: sliceBase64(base.ciphertext, ctLen - cut) },
          PASSWORD
        )
      ).rejects.toBeInstanceOf(WalletPasswordError);
    }
    for (const n of [0, 1, 8]) {
      await expect(
        decryptSecretKey({ ...base, salt: sliceBase64(base.salt, n) }, PASSWORD)
      ).rejects.toBeInstanceOf(WalletPasswordError);
    }
    for (const n of [0, 1, 8, 11]) {
      await expect(
        decryptSecretKey({ ...base, iv: sliceBase64(base.iv, n) }, PASSWORD)
      ).rejects.toBeInstanceOf(WalletPasswordError);
    }
  });

  it.each([
    ["invalid base64 ciphertext", { ciphertext: "!!!" }],
    ["invalid base64 salt", { salt: "!!!" }],
    ["invalid base64 IV", { iv: "!!!" }],
    ["numeric ciphertext", { ciphertext: 42 }],
    ["null salt", { salt: null }],
    ["object IV", { iv: {} }],
    ["empty ciphertext", { ciphertext: "" }],
    ["empty salt", { salt: "" }],
    ["empty IV", { iv: "" }],
  ])("rejects %s without a raw exception", async (_label, override) => {
    await expect(
      decryptSecretKey({ ...base, ...override } as EncryptedKeystore, PASSWORD)
    ).rejects.toBeInstanceOf(WalletPasswordError);
  });

  it.each([
    ["zero", 0],
    ["future", 2],
    ["far future", 99],
    ["negative", -1],
    ["string", "1"],
    ["null", null],
    ["missing", undefined],
  ])("rejects an unknown or wrong-type version (%s)", async (_label, version) => {
    await expect(
      decryptSecretKey({ ...base, version } as unknown as EncryptedKeystore, PASSWORD)
    ).rejects.toBeInstanceOf(WalletPasswordError);
  });

  it("rejects numerically weakened or altered iteration counts", async () => {
    for (const iterations of [
      0,
      -1,
      1,
      500,
      999,
      1001,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      await expect(
        decryptSecretKey({ ...base, iterations }, PASSWORD)
      ).rejects.toBeInstanceOf(WalletPasswordError);
    }
  });

  it("rejects swapped salt, IV, and ciphertext from another wallet", async () => {
    await expect(decryptSecretKey(peer, PASSWORD)).resolves.toBe(SECRET_B);
    await expect(
      decryptSecretKey({ ...base, ciphertext: peer.ciphertext }, PASSWORD)
    ).rejects.toBeInstanceOf(WalletPasswordError);
    await expect(
      decryptSecretKey({ ...base, salt: peer.salt }, PASSWORD)
    ).rejects.toBeInstanceOf(WalletPasswordError);
    await expect(
      decryptSecretKey({ ...base, iv: peer.iv }, PASSWORD)
    ).rejects.toBeInstanceOf(WalletPasswordError);
    await expect(
      decryptSecretKey({ ...base, salt: peer.salt, iv: peer.iv }, PASSWORD)
    ).rejects.toBeInstanceOf(WalletPasswordError);
    await expect(
      decryptSecretKey(base, "another valid password!!")
    ).rejects.toBeInstanceOf(WalletPasswordError);
  });

  it("round-trips Unicode/emoji passwords and rejects a near miss", async () => {
    const keystore = await encryptSecretKey(SECRET_A, UNICODE_PASSWORD, FAST);
    await expect(decryptSecretKey(keystore, UNICODE_PASSWORD)).resolves.toBe(SECRET_A);
    const nearMiss = UNICODE_PASSWORD.replace("\uD83D\uDC0E", "\uD83D\uDC34");
    await expect(decryptSecretKey(keystore, nearMiss)).rejects.toBeInstanceOf(
      WalletPasswordError
    );
  });

  it("rejects an extremely large ciphertext without crashing", async () => {
    const huge: EncryptedKeystore = {
      ...base,
      ciphertext: toBase64(new Uint8Array(256 * 1024).fill(7)),
    };
    await expect(decryptSecretKey(huge, PASSWORD)).rejects.toBeInstanceOf(
      WalletPasswordError
    );
  });

  it("returns one indistinct generic error for wrong password and every tamper class", async () => {
    const cases: Array<[string, EncryptedKeystore, string]> = [
      ["wrong password", base, "definitely wrong password"],
      [
        "ciphertext flip",
        { ...base, ciphertext: flipLastBit(base.ciphertext) },
        PASSWORD,
      ],
      ["salt flip", { ...base, salt: flipLastBit(base.salt) }, PASSWORD],
      ["IV flip", { ...base, iv: flipLastBit(base.iv) }, PASSWORD],
      [
        "truncated ciphertext",
        { ...base, ciphertext: sliceBase64(base.ciphertext, 10) },
        PASSWORD,
      ],
      ["unknown version", { ...base, version: 99 }, PASSWORD],
      ["empty ciphertext", { ...base, ciphertext: "" }, PASSWORD],
    ];
    const shapes = new Set<string>();
    for (const [label, keystore, password] of cases) {
      let caught: unknown;
      try {
        await decryptSecretKey(keystore, password);
      } catch (e) {
        caught = e;
      }
      expect(caught, label).toBeInstanceOf(WalletPasswordError);
      const err = caught as WalletPasswordError;
      expect(err.name, label).toBe("WalletPasswordError");
      expect(err.message, label).toBe("Could not unlock this wallet with that password.");
      for (const sensitive of [
        SECRET_A,
        SECRET_B,
        PASSWORD,
        keystore.salt,
        keystore.iv,
        keystore.ciphertext,
      ]) {
        if (sensitive) expect(err.message, label).not.toContain(sensitive);
      }
      shapes.add(`${err.name}:${err.message}`);
    }
    expect(shapes.size).toBe(1);
  });

  it("KNOWN GAP: decryptSecretKey coerces wrong-type iterations instead of failing closed", async () => {
    // storage.ts rejects a string iteration count as invalid-shape, but
    // decryptSecretKey itself passes it to WebCrypto, which coerces "1000"
    // to 1000 and unlocks. Reported as a maintainer follow-up; not fixed here.
    await expect(
      decryptSecretKey(
        { ...base, iterations: String(FAST.iterations) } as unknown as EncryptedKeystore,
        PASSWORD
      )
    ).resolves.toBe(SECRET_A);
  });

  it("KNOWN GAP: decrypt has no minimum iteration floor", async () => {
    // An envelope created with a trivially low iteration count decrypts. The
    // production encrypt path uses 600,000, but decrypt accepts any > 0 count.
    const weak = await encryptSecretKey(SECRET_A, PASSWORD, { iterations: 1 });
    await expect(decryptSecretKey(weak, PASSWORD)).resolves.toBe(SECRET_A);
  });

  it("KNOWN GAP: publicKey is not bound to the ciphertext", async () => {
    // Relabelling base's publicKey does not stop decryption of base's secret.
    const relabeled = { ...base, publicKey: peer.publicKey };
    await expect(decryptSecretKey(relabeled, PASSWORD)).resolves.toBe(SECRET_A);
    expect(relabeled.publicKey).toBe(FIXED_B.publicKey());
    // Replacing all crypto fields with peer's decrypts peer's secret under the
    // original label: unlockWithPassword would return base's publicKey while
    // the session holds peer's keypair. Maintainer follow-up.
    const swapped: EncryptedKeystore = {
      ...base,
      salt: peer.salt,
      iv: peer.iv,
      ciphertext: peer.ciphertext,
    };
    await expect(decryptSecretKey(swapped, PASSWORD)).resolves.toBe(SECRET_B);
  });

  describe("envelope metadata tampering through storage", () => {
    beforeEach(() => {
      installFakeLocalStorage();
    });

    afterEach(() => {
      uninstallFakeLocalStorage();
    });

    it.each([
      ["future version", { version: 2 }],
      ["zero version", { version: 0 }],
      ["string version", { version: "1" }],
      ["wrong kdf", { kdf: "scrypt" }],
      ["wrong cipher", { cipher: "AES-CBC" }],
      ["zero iterations", { iterations: 0 }],
      ["negative iterations", { iterations: -1 }],
      ["fractional iterations", { iterations: 1.5 }],
      ["string iterations", { iterations: "1000" }],
      ["empty salt", { salt: "" }],
      ["numeric salt", { salt: 123 }],
      ["empty IV", { iv: "" }],
      ["null IV", { iv: null }],
      ["empty ciphertext", { ciphertext: "" }],
      ["null ciphertext", { ciphertext: null }],
      ["malformed publicKey", { publicKey: "Ginvalid" }],
      ["secret key in publicKey", { publicKey: SECRET_B }],
    ] as Array<[string, Record<string, unknown>]>)(
      "fails closed on %s",
      (_label, override) => {
        setRaw(KEYSTORE_STORAGE_KEY, JSON.stringify({ ...base, ...override }));
        expect(inspectStoredWallet().state).toBe("damaged");
        expect(() => loadKeystore()).toThrow(KeystoreCorruptedError);
      }
    );

    it("KNOWN GAP: storage accepts an extreme iteration count (no upper bound)", () => {
      setRaw(
        KEYSTORE_STORAGE_KEY,
        JSON.stringify({ ...base, iterations: Number.MAX_SAFE_INTEGER })
      );
      expect(inspectStoredWallet().state).toBe("valid");
    });
  });
});

function brokenKeystore(): EncryptedKeystore {
  return {
    version: KEYSTORE_VERSION,
    kdf: "PBKDF2-SHA256",
    cipher: "AES-GCM",
    iterations: 1_000,
    salt: "c2FsdA==",
    iv: "aXZpdmk=",
    ciphertext: "ZGF0YQ==",
    publicKey,
  };
}

// Issue #88 audit: boundary tests for failure paths the suite never ran.
describe("decryptSecretKey fails the same way for every crypto failure", () => {
  it("raises the generic WalletPasswordError for corrupted ciphertext, bad base64 and a bad IV", async () => {
    const secret = Keypair.random().secret();
    const keystore = await encryptSecretKey(secret, PASSWORD, { iterations: 1000 });

    const wrongPassword = await decryptSecretKey(keystore, "not the password!!").catch(
      (e) => e
    );
    expect(wrongPassword).toBeInstanceOf(WalletPasswordError);

    const flipped = Uint8Array.from(atob(keystore.ciphertext), (c) => c.charCodeAt(0));
    flipped[0] ^= 0xff;
    const variants = [
      { ...keystore, ciphertext: toBase64(flipped) }, // authentication tag mismatch
      { ...keystore, ciphertext: "%%%not-base64%%%" }, // undecodable
      { ...keystore, iv: toBase64(new Uint8Array(3)) }, // wrong IV length
      { ...keystore, salt: "%%%not-base64%%%" },
      { ...keystore, ciphertext: "" },
    ];
    for (const broken of variants) {
      const error = await decryptSecretKey(broken, PASSWORD).catch((e) => e);
      expect(error).toBeInstanceOf(WalletPasswordError);
      // Indistinguishable from a wrong password: same message, nothing leaked.
      expect(error.message).toBe(wrongPassword.message);
    }
    // The untouched keystore still decrypts, so the failures above were the tampering.
    await expect(decryptSecretKey(keystore, PASSWORD)).resolves.toBe(secret);
  });
});

describe("isValidSecretKey stays total when the decoder throws", () => {
  afterEach(() => vi.restoreAllMocks());

  it("isValidSecretKey returns false, never throws, if the seed decoder throws", () => {
    vi.spyOn(StrKey, "isValidEd25519SecretSeed").mockImplementation(() => {
      throw new Error("decode failure");
    });
    expect(isValidSecretKey(Keypair.random().secret())).toBe(false);
  });
});
