import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";

import { buildSendTransaction } from "../lib/stellar/payments";
import {
  INACTIVITY_TIMEOUT_MS,
  InvalidSecretKeyError,
  KeystoreMissingError,
  WalletLockedError,
  createWallet,
  finalizeWallet,
  inspectStoredWallet,
  isUnlocked,
  isValidSecretKey,
  lockSession,
  logoutWallet,
  signTransactionXdr,
  storedPublicKey,
  subscribeSession,
  unlockSession,
  unlockWithPassword,
  walletStored,
} from "../lib/wallet/wallet";

/**
 * Public-boundary tests for lib/wallet/wallet.ts (issue #84).
 *
 * wallet.ts is the only wallet module UI screens import. These tests treat it
 * as a black box: keystore, session, and storage are mocked at the module
 * boundary, no network/Horizon call is made, and no implementation file in
 * lib/wallet/ is changed.
 *
 * The keystore and session doubles delegate to the real implementations
 * through spies instead of reimplementing crypto or session state, so error
 * classes and lock transitions cannot drift from the code under test. Key
 * material is generated fresh at runtime per test; no fixed or real seed is
 * used, stored, or asserted in snapshots.
 *
 * Maintainer follow-ups (not pinned here because they need a code/seam change
 * outside this tests-only issue):
 * - Async lock race: an in-flight finalize/unlock still calls unlockSession()
 *   after a concurrent lockSession(); wallet.ts has no cancellation token to
 *   test or enforce "lock wins" ordering.
 * - logoutWallet() calls deleteKeystore() before lockSession(): if storage
 *   removal throws, the in-memory secret is not cleared. Pinning the current
 *   order would freeze that behavior, so it is reported instead.
 */

const PASSWORD = "correct horse battery staple";
const DESTINATION = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 7));

const mocks = vi.hoisted(() => ({
  generateKeyPair: vi.fn(),
  encryptSecretKey: vi.fn(),
  decryptSecretKey: vi.fn(),
  unlockSession: vi.fn(),
  lockSession: vi.fn(),
  signTransactionXdr: vi.fn(),
  isUnlocked: vi.fn(),
  subscribeSession: vi.fn(),
  saveKeystore: vi.fn(),
  loadKeystore: vi.fn(),
  deleteKeystore: vi.fn(),
  hasKeystore: vi.fn(),
  inspectStoredWallet: vi.fn(),
}));

const store = vi.hoisted(() => ({ blob: null as unknown }));

vi.mock("../lib/wallet/keystore", async (importOriginal) => {
  const actual = (await importOriginal()) as {
    generateKeyPair: () => { publicKey: string; secretKey: string };
    encryptSecretKey: (
      secretKey: string,
      password: string,
      options?: { iterations?: number }
    ) => Promise<unknown>;
    decryptSecretKey: (keystore: unknown, password: string) => Promise<string>;
    [key: string]: unknown;
  };

  mocks.generateKeyPair.mockImplementation(() => actual.generateKeyPair());
  mocks.encryptSecretKey.mockImplementation(
    (secretKey: string, password: string, options?: { iterations?: number }) =>
      actual.encryptSecretKey(secretKey, password, options)
  );
  mocks.decryptSecretKey.mockImplementation((keystore: unknown, password: string) =>
    actual.decryptSecretKey(keystore, password)
  );

  return {
    ...actual,
    generateKeyPair: () => mocks.generateKeyPair(),
    encryptSecretKey: (
      secretKey: string,
      password: string,
      options?: { iterations?: number }
    ) =>
      options === undefined
        ? mocks.encryptSecretKey(secretKey, password)
        : mocks.encryptSecretKey(secretKey, password, options),
    decryptSecretKey: (keystore: unknown, password: string) =>
      mocks.decryptSecretKey(keystore, password),
  };
});

vi.mock("../lib/wallet/session", async (importOriginal) => {
  const actual = (await importOriginal()) as {
    unlockSession: (secretKey: string) => void;
    lockSession: () => void;
    signTransactionXdr: (xdr: string) => string;
    isUnlocked: () => boolean;
    subscribeSession: (listener: () => void) => () => void;
    [key: string]: unknown;
  };

  mocks.unlockSession.mockImplementation((secretKey: string) =>
    actual.unlockSession(secretKey)
  );
  mocks.lockSession.mockImplementation(() => actual.lockSession());
  mocks.signTransactionXdr.mockImplementation((xdr: string) =>
    actual.signTransactionXdr(xdr)
  );
  mocks.isUnlocked.mockImplementation(() => actual.isUnlocked());
  mocks.subscribeSession.mockImplementation((listener: () => void) =>
    actual.subscribeSession(listener)
  );

  return {
    ...actual,
    unlockSession: (secretKey: string) => mocks.unlockSession(secretKey),
    lockSession: () => mocks.lockSession(),
    signTransactionXdr: (xdr: string) => mocks.signTransactionXdr(xdr),
    isUnlocked: () => mocks.isUnlocked(),
    subscribeSession: (listener: () => void) => mocks.subscribeSession(listener),
  };
});

vi.mock("../lib/wallet/storage", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;

  mocks.saveKeystore.mockImplementation((keystore: unknown) => {
    store.blob = keystore;
  });
  mocks.loadKeystore.mockImplementation(() => store.blob);
  mocks.deleteKeystore.mockImplementation(() => {
    store.blob = null;
  });
  mocks.hasKeystore.mockImplementation(() => store.blob !== null);
  mocks.inspectStoredWallet.mockImplementation(() =>
    store.blob ? { state: "valid", keystore: store.blob } : { state: "missing" }
  );

  return {
    ...actual,
    saveKeystore: (keystore: unknown) => mocks.saveKeystore(keystore),
    loadKeystore: () => mocks.loadKeystore(),
    deleteKeystore: () => mocks.deleteKeystore(),
    hasKeystore: () => mocks.hasKeystore(),
    inspectStoredWallet: () => mocks.inspectStoredWallet(),
  };
});

let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  store.blob = null;
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {})
  );
});

afterEach(() => {
  lockSession();
  for (const spy of consoleSpies) spy.mockRestore();
});

type TestPair = { publicKey: string; secretKey: string };

/** Generate a fresh runtime-only keypair through the mocked boundary. */
function freshPair(): TestPair {
  const pair = mocks.generateKeyPair() as TestPair;
  mocks.generateKeyPair.mockClear();
  return pair;
}

/** Run a successful finalize, then lock and clear call history. */
async function seedStoredWallet(password = PASSWORD): Promise<TestPair> {
  const pair = freshPair();
  await finalizeWallet(pair.secretKey, password);
  lockSession();
  vi.clearAllMocks();
  return pair;
}

function unsignedXdr(sourcePublicKey: string): string {
  return buildSendTransaction({
    source: sourcePublicKey,
    sequence: "1",
    destination: DESTINATION,
    assetCode: "native",
    amount: "10",
  }).toXdr();
}

/** Assert wallet.ts never writes secrets or any log output at the boundary. */
function expectNoSecretLogged(...secrets: string[]): void {
  for (const spy of consoleSpies) {
    expect(spy, "wallet.ts must not log at the public boundary").not.toHaveBeenCalled();
    for (const call of spy.mock.calls) {
      const rendered = call
        .map((arg) =>
          typeof arg === "string" ? arg : (JSON.stringify(arg) ?? String(arg))
        )
        .join(" ");
      for (const secret of secrets) {
        expect(rendered).not.toContain(secret);
      }
    }
  }
}

function expectLockedAndBlockedSigning(sourcePublicKey: string): void {
  expect(isUnlocked()).toBe(false);
  expect(() => signTransactionXdr(unsignedXdr(sourcePublicKey))).toThrow(
    WalletLockedError
  );
}

describe("createWallet", () => {
  it("returns the fresh backup keypair and touches no storage", () => {
    const created = createWallet();

    expect(isValidSecretKey(created.secretKey)).toBe(true);
    expect(created.publicKey.startsWith("G")).toBe(true);
    expect(Keypair.fromSecret(created.secretKey).publicKey()).toBe(created.publicKey);
    expect(Object.keys(created).sort()).toEqual(["publicKey", "secretKey"]);
    expect(mocks.saveKeystore).not.toHaveBeenCalled();
    expect(mocks.unlockSession).not.toHaveBeenCalled();
    expect(isUnlocked()).toBe(false);
    expectNoSecretLogged(created.secretKey);
  });

  it("propagates key generation failures without opening a session", () => {
    const failure = new Error("random source unavailable");
    mocks.generateKeyPair.mockImplementationOnce(() => {
      throw failure;
    });

    expect(() => createWallet()).toThrow(failure);
    expect(isUnlocked()).toBe(false);
    expect(mocks.saveKeystore).not.toHaveBeenCalled();
    expectNoSecretLogged(failure.message);
  });
});

describe("finalizeWallet", () => {
  it("encrypts, saves before unlocking, and returns only the public key", async () => {
    const pair = freshPair();

    const address = await finalizeWallet(pair.secretKey, PASSWORD);

    expect(address).toBe(pair.publicKey);
    expect(address).not.toBe(pair.secretKey);
    expect(mocks.encryptSecretKey).toHaveBeenCalledWith(pair.secretKey, PASSWORD);
    expect(mocks.saveKeystore).toHaveBeenCalledTimes(1);
    expect(mocks.saveKeystore.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.unlockSession.mock.invocationCallOrder[0]
    );
    expect(mocks.unlockSession).toHaveBeenCalledWith(pair.secretKey);
    expect(isUnlocked()).toBe(true);
    expect(storedPublicKey()).toBe(pair.publicKey);
    expect(walletStored()).toBe(true);

    const persisted = JSON.stringify(mocks.saveKeystore.mock.calls[0][0]);
    expect(persisted).not.toContain(pair.secretKey);
    expect(persisted).not.toContain(PASSWORD);
    expect(persisted).toContain(pair.publicKey);

    const xdr = unsignedXdr(pair.publicKey);
    expect(() => signTransactionXdr(xdr)).not.toThrow();
    expectNoSecretLogged(pair.secretKey, PASSWORD);
  });

  it("rejects a malformed secret key and stays locked", async () => {
    const reason = await finalizeWallet("not-a-secret", PASSWORD).catch((e) => e);

    expect(reason).toBeInstanceOf(InvalidSecretKeyError);
    expect(mocks.saveKeystore).not.toHaveBeenCalled();
    expect(mocks.unlockSession).not.toHaveBeenCalled();
    expectLockedAndBlockedSigning(DESTINATION);
    expectNoSecretLogged("not-a-secret", PASSWORD);
  });

  it("rejects a weak password before storing or unlocking", async () => {
    const pair = freshPair();
    const reason = await finalizeWallet(pair.secretKey, "short").catch((e) => e);

    expect(reason).toMatchObject({
      name: "InvalidPasswordError",
      message: expect.stringContaining("at least 12 characters"),
    });
    expect(mocks.saveKeystore).not.toHaveBeenCalled();
    expect(mocks.unlockSession).not.toHaveBeenCalled();
    expectLockedAndBlockedSigning(pair.publicKey);
    expectNoSecretLogged(pair.secretKey, "short");
  });

  it("propagates storage failures without leaving an unlocked session", async () => {
    const pair = freshPair();
    const storageError = Object.assign(new Error("storage unavailable"), {
      name: "StorageUnavailableError",
    });
    mocks.saveKeystore.mockImplementationOnce(() => {
      throw storageError;
    });

    await expect(finalizeWallet(pair.secretKey, PASSWORD)).rejects.toBe(storageError);
    expect(mocks.unlockSession).not.toHaveBeenCalled();
    expectLockedAndBlockedSigning(pair.publicKey);
    expectNoSecretLogged(pair.secretKey, PASSWORD);
  });
});

describe("unlockWithPassword", () => {
  it("decrypts the stored blob, unlocks, and returns only the public key", async () => {
    const pair = await seedStoredWallet();
    expect(isUnlocked()).toBe(false);

    const address = await unlockWithPassword(PASSWORD);

    expect(address).toBe(pair.publicKey);
    expect(address).not.toBe(pair.secretKey);
    expect(mocks.loadKeystore).toHaveBeenCalledTimes(1);
    expect(mocks.decryptSecretKey).toHaveBeenCalledWith(
      expect.objectContaining({ publicKey: pair.publicKey }),
      PASSWORD
    );
    expect(mocks.unlockSession).toHaveBeenCalledWith(pair.secretKey);
    expect(isUnlocked()).toBe(true);
    expect(storedPublicKey()).toBe(pair.publicKey);
    expect(() => signTransactionXdr(unsignedXdr(pair.publicKey))).not.toThrow();
    expectNoSecretLogged(pair.secretKey, PASSWORD);
  });

  it("throws KeystoreMissingError when no wallet is stored", async () => {
    await expect(unlockWithPassword(PASSWORD)).rejects.toBeInstanceOf(
      KeystoreMissingError
    );

    expect(mocks.decryptSecretKey).not.toHaveBeenCalled();
    expect(mocks.unlockSession).not.toHaveBeenCalled();
    expectLockedAndBlockedSigning(DESTINATION);
    expectNoSecretLogged(PASSWORD);
  });

  it("fails safely on a wrong password with no session or secret leak", async () => {
    const pair = await seedStoredWallet();
    const wrongPassword = "definitely wrong password";

    await expect(unlockWithPassword(wrongPassword)).rejects.toMatchObject({
      name: "WalletPasswordError",
      message: "Could not unlock this wallet with that password.",
    });

    expect(mocks.unlockSession).not.toHaveBeenCalled();
    expectLockedAndBlockedSigning(pair.publicKey);
    expectNoSecretLogged(pair.secretKey, PASSWORD, wrongPassword);
  });

  it("fails safely on a corrupt stored blob with no partial session", async () => {
    const pair = await seedStoredWallet();
    const blob = store.blob as Record<string, unknown>;
    store.blob = { ...blob, ciphertext: "%%%%" };

    await expect(unlockWithPassword(PASSWORD)).rejects.toMatchObject({
      name: "WalletPasswordError",
      message: "Could not unlock this wallet with that password.",
    });

    expect(mocks.unlockSession).not.toHaveBeenCalled();
    expectLockedAndBlockedSigning(pair.publicKey);
    expectNoSecretLogged(pair.secretKey, PASSWORD);
  });

  it("propagates damaged storage errors without decrypting or unlocking", async () => {
    const pair = freshPair();
    const damaged = Object.assign(
      new Error("The stored wallet data is damaged. Restore from your secret key."),
      { name: "KeystoreCorruptedError" }
    );
    mocks.loadKeystore.mockImplementationOnce(() => {
      throw damaged;
    });

    await expect(unlockWithPassword(PASSWORD)).rejects.toBe(damaged);
    expect(mocks.decryptSecretKey).not.toHaveBeenCalled();
    expect(mocks.unlockSession).not.toHaveBeenCalled();
    expectLockedAndBlockedSigning(pair.publicKey);
    expectNoSecretLogged(pair.secretKey, PASSWORD);
  });

  it("keeps signing blocked while an async unlock is still in flight", async () => {
    const pair = await seedStoredWallet();
    let resolveDecrypt: (secret: string) => void = () => {};
    mocks.decryptSecretKey.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveDecrypt = resolve;
        })
    );

    const pending = unlockWithPassword(PASSWORD);
    expectLockedAndBlockedSigning(pair.publicKey);
    expect(mocks.unlockSession).not.toHaveBeenCalled();

    resolveDecrypt(pair.secretKey);
    await expect(pending).resolves.toBe(pair.publicKey);
    expect(isUnlocked()).toBe(true);
    expectNoSecretLogged(pair.secretKey, PASSWORD);
  });
});

describe("storedPublicKey, walletStored, inspectStoredWallet", () => {
  it("reports no wallet when storage is empty", () => {
    expect(storedPublicKey()).toBeNull();
    expect(walletStored()).toBe(false);
    expect(inspectStoredWallet()).toEqual({ state: "missing" });
  });

  it("exposes only the public key of a stored wallet", async () => {
    const pair = await seedStoredWallet();

    expect(storedPublicKey()).toBe(pair.publicKey);
    expect(storedPublicKey()).not.toBe(pair.secretKey);
    expect(JSON.stringify(storedPublicKey())).not.toContain(pair.secretKey);
    expect(walletStored()).toBe(true);
    expect(inspectStoredWallet()).toMatchObject({
      state: "valid",
      keystore: { publicKey: pair.publicKey },
    });
    expectNoSecretLogged(pair.secretKey, PASSWORD);
  });

  it("propagates corrupted-storage errors", () => {
    const damaged = Object.assign(new Error("damaged"), {
      name: "KeystoreCorruptedError",
    });
    mocks.loadKeystore.mockImplementationOnce(() => {
      throw damaged;
    });
    expect(() => storedPublicKey()).toThrow(damaged);
    expectNoSecretLogged("damaged");
  });
});

describe("logoutWallet and lock transitions", () => {
  it("erases the stored blob and locks the session so signing is refused", async () => {
    const pair = await seedStoredWallet();
    mocks.unlockSession(pair.secretKey);
    expect(isUnlocked()).toBe(true);

    logoutWallet();

    expect(mocks.deleteKeystore).toHaveBeenCalledTimes(1);
    expect(mocks.lockSession).toHaveBeenCalledTimes(1);
    expect(mocks.deleteKeystore.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.lockSession.mock.invocationCallOrder[0]
    );
    expect(storedPublicKey()).toBeNull();
    expect(walletStored()).toBe(false);
    expectLockedAndBlockedSigning(pair.publicKey);
    expectNoSecretLogged(pair.secretKey, PASSWORD);
  });

  it("is safe when already locked with no stored wallet", () => {
    expect(() => logoutWallet()).not.toThrow();
    expect(mocks.deleteKeystore).toHaveBeenCalledTimes(1);
    expect(mocks.lockSession).toHaveBeenCalledTimes(1);
    expect(isUnlocked()).toBe(false);
    expect(storedPublicKey()).toBeNull();
  });

  it("keeps session transitions explicit and blocks signing after a direct lock", () => {
    const pair = freshPair();
    expectLockedAndBlockedSigning(pair.publicKey);

    unlockSession(pair.secretKey);
    expect(isUnlocked()).toBe(true);
    expect(() => signTransactionXdr(unsignedXdr(pair.publicKey))).not.toThrow();

    lockSession();
    expectLockedAndBlockedSigning(pair.publicKey);
    expectNoSecretLogged(pair.secretKey);
  });

  it("re-exports validation and session constants at the public boundary", () => {
    const pair = freshPair();

    expect(isValidSecretKey(pair.secretKey)).toBe(true);
    expect(isValidSecretKey("not-a-secret")).toBe(false);
    expect(isValidSecretKey(pair.publicKey)).toBe(false);
    expect(INACTIVITY_TIMEOUT_MS).toBe(5 * 60_000);
    expect(new InvalidSecretKeyError().name).toBe("InvalidSecretKeyError");
    expect(new WalletLockedError().name).toBe("WalletLockedError");

    const unsubscribe = subscribeSession(() => {});
    expect(typeof unsubscribe).toBe("function");
    unsubscribe();
  });
});
