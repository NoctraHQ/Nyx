import { StrKey } from "@stellar/stellar-sdk";

/**
 * Import-account contract layer (issue #31), UI-free.
 *
 * Scope boundary: this module is the *contract* a future import flow is
 * built against — input classification, the service interface, the error
 * taxonomy, safety copy, and a mock service for tests and UI development.
 * It deliberately does NOT store, encrypt, log, or derive anything from a
 * secret key. Deriving the public key from a secret, checking the account
 * on-chain, and persisting the imported key all belong to the maintainer
 * wallet layer (`lib/wallet/**`), which is the only layer allowed to touch
 * key material. The existing create page already imports through that
 * layer; nothing here wires secret storage.
 *
 * Consequences of that boundary, encoded in the types below:
 * - `classifyImportSecret` validates shape and checksum only. It never
 *   echoes the input back, in any field, for any kind.
 * - `InspectResult.publicKey` can only come from the service (the
 *   maintainer layer, or a mock scenario). Callers must never derive it
 *   themselves from the pasted secret.
 * - The mock factory never stores, logs, or derives from the secret it is
 *   handed; it classifies the shape and answers from its scenario. Its
 *   default scenario is gated (`maintainer_layer_unavailable`) so an
 *   unwired UI fails closed instead of pretending an import happened.
 */

// ---------------------------------------------------------------------------
// Secret input classification
// ---------------------------------------------------------------------------

/** What a pasted import value turned out to be, shape-wise. */
export type ImportSecretKind =
  | "empty"
  | "public-key"
  | "muxed"
  | "invalid-format"
  | "invalid-checksum"
  | "valid-format";

export interface ImportSecretClassification {
  kind: ImportSecretKind;
  /** Plain-language explanation. Never contains the input. */
  message: string;
  /** True only for `valid-format`: the shape may proceed to inspection. */
  canProceed: boolean;
}

/**
 * One distinct message per kind, so the UI can render `message` verbatim
 * and tests can pin that no two kinds collapse into the same copy.
 */
export const IMPORT_SECRET_MESSAGES: Record<ImportSecretKind, string> = {
  empty:
    "Paste the secret key for the account you want to import. It starts with S and is 56 characters long.",
  "public-key":
    "That is a public key (it starts with G), not a secret key. A public key can only watch an account — importing needs the secret key, which starts with S. Never share that secret key with anyone else.",
  muxed:
    "That is a muxed address (it starts with M), which bundles an account with an ID number. It is not a secret key and cannot be imported. Paste the secret key for the underlying account instead; it starts with S.",
  "invalid-format":
    "That does not look like a Stellar secret key. A secret key is exactly 56 uppercase characters, starts with S, and contains no spaces or line breaks. Check for missing or extra characters and try again.",
  "invalid-checksum":
    "That looks like a Stellar key, but its checksum does not match, so at least one character is wrong. Re-copy the whole key carefully instead of fixing characters by hand — guessing can import a different account.",
  "valid-format":
    "That is a correctly formatted secret key. Anyone who has it controls the account, so keep it private and continue only on a device you trust.",
};

/** Length of an unmuxed Stellar StrKey (secret seed and public key). */
const STRKEY_LENGTH = 56;
/** Length of a muxed (M…) StrKey: 32-byte key + 64-bit ID, checksummed. */
const MUXED_LENGTH = 69;
/** Base32 alphabet Stellar StrKeys use (no 0, 1, 8, or 9). */
const BASE32_SHAPE = /^[A-Z2-7]+$/;

function classification(kind: ImportSecretKind): ImportSecretClassification {
  return {
    kind,
    message: IMPORT_SECRET_MESSAGES[kind],
    canProceed: kind === "valid-format",
  };
}

function isValidSecretSeed(value: string): boolean {
  try {
    return StrKey.isValidEd25519SecretSeed(value);
  } catch {
    return false;
  }
}

function isValidPublicKey(value: string): boolean {
  try {
    return StrKey.isValidEd25519PublicKey(value);
  } catch {
    return false;
  }
}

function isValidMuxed(value: string): boolean {
  try {
    return StrKey.isValidMed25519PublicKey(value);
  } catch {
    return false;
  }
}

/**
 * Classify a pasted import value by shape and checksum only.
 *
 * Outer whitespace is trimmed (chat-app paste). Anything else — internal
 * whitespace or line breaks, lowercase, a seed phrase, a contract ID, a
 * truncated or over-long string — is `invalid-format`, never silently
 * repaired. A value with the right prefix, length, and alphabet but a bad
 * checksum is `invalid-checksum`, because the useful advice differs
 * ("re-copy it") from a wholly wrong format.
 *
 * The input is never echoed, stored, logged, or used to derive a public
 * key here. Callers must treat a `valid-format` value as live key material
 * from this point on: no persistence, no analytics, no error reports.
 */
export function classifyImportSecret(input: string): ImportSecretClassification {
  const trimmed = typeof input === "string" ? input.trim() : "";

  if (trimmed === "") return classification("empty");

  // Split-line pastes and seed phrases land here: unrecoverable as a key,
  // and guessing which fragment was meant could import the wrong account.
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) {
    return classification("invalid-format");
  }

  if (trimmed.length === STRKEY_LENGTH && BASE32_SHAPE.test(trimmed)) {
    if (trimmed.startsWith("S")) {
      return classification(
        isValidSecretSeed(trimmed) ? "valid-format" : "invalid-checksum"
      );
    }
    if (trimmed.startsWith("G")) {
      return classification(
        isValidPublicKey(trimmed) ? "public-key" : "invalid-checksum"
      );
    }
    // Any other 56-char StrKey (contract C…, pre-auth T…, hash X…) is a
    // real Stellar identifier but not an importable secret.
    return classification("invalid-format");
  }

  if (trimmed.length === MUXED_LENGTH && BASE32_SHAPE.test(trimmed)) {
    if (trimmed.startsWith("M")) {
      return classification(isValidMuxed(trimmed) ? "muxed" : "invalid-checksum");
    }
    return classification("invalid-format");
  }

  return classification("invalid-format");
}

// ---------------------------------------------------------------------------
// Error taxonomy
// ---------------------------------------------------------------------------

/**
 * Every way inspection or import can fail, as stable codes the UI maps to
 * copy and recovery actions. The maintainer layer must report failures
 * through these codes (via {@link describeImportError}) rather than raw
 * Horizon/SDK errors, which can embed request payloads.
 */
export type ImportErrorCode =
  | "invalid_format"
  | "public_key_pasted"
  | "duplicate_account"
  | "wrong_network"
  | "unfunded_account"
  | "merged_or_closed"
  | "maintainer_layer_unavailable"
  | "auto_locked"
  | "unknown";

export interface ImportAccountErrorInfo {
  code: ImportErrorCode;
  /** Plain-language explanation and next step. Never contains the secret. */
  message: string;
  /**
   * True when retrying the same action could succeed without the user
   * changing the pasted value first (unlock, wait for the maintainer
   * layer, transient failure).
   */
  retryable: boolean;
}

const IMPORT_ERROR_DETAILS: Record<
  ImportErrorCode,
  { message: string; retryable: boolean }
> = {
  invalid_format: {
    message: IMPORT_SECRET_MESSAGES["invalid-format"],
    retryable: false,
  },
  public_key_pasted: {
    message: IMPORT_SECRET_MESSAGES["public-key"],
    retryable: false,
  },
  duplicate_account: {
    message:
      "This account is already in Nyx, so it was not imported again. Switch to the existing account instead of adding a second copy.",
    retryable: false,
  },
  wrong_network: {
    message:
      "This account does not appear to be funded on the selected network. It may belong to the other Stellar network — check the network setting before importing, because the same secret controls a different account on each network.",
    retryable: false,
  },
  unfunded_account: {
    message:
      "This account is not funded on the selected network yet, so there is nothing to import. Fund it with XLM first, or double-check that you pasted the secret for the right account and network.",
    retryable: false,
  },
  merged_or_closed: {
    message:
      "This account was merged into another account or closed, so it no longer exists on the network and cannot be imported. Its remaining balance went to the account it was merged into.",
    retryable: false,
  },
  maintainer_layer_unavailable: {
    message:
      "Importing is not available yet. Nothing was imported and your secret key was not stored. Check for an app update, or use the existing create-account flow.",
    retryable: true,
  },
  auto_locked: {
    message:
      "Nyx locked itself before the import finished, so nothing was imported. Unlock Nyx and start the import again — for safety, the secret key was not kept.",
    retryable: true,
  },
  unknown: {
    message:
      "Something went wrong while importing and nothing was imported. Check your connection and try again. If it keeps failing, do not paste the secret key anywhere else to test it.",
    retryable: true,
  },
};

/** All error codes, for exhaustive UI/test coverage of the taxonomy. */
export const IMPORT_ERROR_CODES: readonly ImportErrorCode[] = [
  "invalid_format",
  "public_key_pasted",
  "duplicate_account",
  "wrong_network",
  "unfunded_account",
  "merged_or_closed",
  "maintainer_layer_unavailable",
  "auto_locked",
  "unknown",
];

/** Map an error code to its display info. */
export function describeImportError(code: ImportErrorCode): ImportAccountErrorInfo {
  const detail = IMPORT_ERROR_DETAILS[code];
  return { code, message: detail.message, retryable: detail.retryable };
}

// ---------------------------------------------------------------------------
// Service contract
// ---------------------------------------------------------------------------

/** Stellar network an import targets. A secret is network-agnostic; the
 * account it controls is not, which is why the network is explicit. */
export type ImportNetwork = "testnet" | "mainnet";

export interface InspectImportOptions {
  /** Network to inspect against. Defaults to the app's configured network
   * in the maintainer layer; the mock defaults to testnet. */
  network?: ImportNetwork;
}

export interface ImportAccountOptions extends InspectImportOptions {
  /** Optional display label for the imported account. Never the secret. */
  label?: string;
}

/** On-chain state inspection found for the account behind a secret. */
export type ImportAccountState =
  "funded" | "unfunded" | "merged" | "duplicate" | "wrong-network";

/** One distinct explanation per inspected state. */
export const IMPORT_ACCOUNT_STATE_MESSAGES: Record<ImportAccountState, string> = {
  funded:
    "This account exists and is funded on the selected network. Review its public key before importing — after import, this device will be able to sign for it.",
  unfunded:
    "This account is not funded on the selected network yet. Fund it with XLM first, or check that the secret and the selected network are the ones you meant.",
  merged:
    "This account was merged into another account or closed. It no longer exists on the network, so there is nothing to import.",
  duplicate:
    "This account is already in Nyx. Switch to the existing account instead of importing a second copy.",
  "wrong-network":
    "This account does not appear to be funded on the selected network. It may be funded on the other Stellar network — importing here would control the empty account on this network, not the funded one.",
};

export type InspectResult =
  | {
      ok: true;
      state: ImportAccountState;
      /**
       * Public key of the inspected account. Only the service (maintainer
       * layer, or a mock scenario) may supply this; it is never derived
       * from the secret outside that layer.
       */
      publicKey: string;
      network: ImportNetwork;
      /** Only a funded, non-duplicate account on the right network may
       * proceed to import under this contract. */
      canImport: boolean;
      message: string;
    }
  | { ok: false; error: ImportAccountErrorInfo };

export type ImportResult =
  | {
      ok: true;
      publicKey: string;
      network: ImportNetwork;
      state: "funded";
      /** Post-import checklist; see {@link POST_IMPORT_GUIDANCE}. */
      guidance: string[];
    }
  | { ok: false; error: ImportAccountErrorInfo };

/**
 * The import service the UI talks to. The real implementation lives in the
 * maintainer wallet layer, because both methods receive live key material:
 * implementations must not log, persist, transmit, or retain the secret
 * beyond the call, and must report failures through {@link ImportErrorCode}
 * instead of throwing raw network/SDK errors. Inspection must not import
 * anything; import must be all-or-nothing (a failure imports nothing).
 */
export interface ImportAccountService {
  inspect(secret: string, opts?: InspectImportOptions): Promise<InspectResult>;
  importAccount(secret: string, opts?: ImportAccountOptions): Promise<ImportResult>;
}

// ---------------------------------------------------------------------------
// Safety copy
// ---------------------------------------------------------------------------

/**
 * Safety copy shown before and during import. `sweepFirst` is the headline:
 * importing a secret that has ever been exposed keeps the exposure alive,
 * so moving funds to a fresh account is the safer default.
 */
export const IMPORT_SAFETY_COPY = {
  sweepFirst:
    "Safest option: if this secret key was ever shared, photographed, stored in cloud notes, or typed into another app or website, do not import it. Create a fresh account in Nyx and sweep (move) the funds there instead — importing an exposed secret keeps the exposure alive.",
  neverShare:
    "Nyx will never ask for your secret key outside this import screen. Anyone who has the secret key controls the account completely and irreversibly.",
  verifyNetwork:
    "Check the selected network before importing. The same secret key controls a different account on testnet and mainnet, and funds sent on the wrong network cannot be recovered by Nyx.",
  verifyPublicKey:
    "After inspection, compare the public key shown with the account you expect, character by character, before confirming the import.",
  clipboard:
    "If you copied the secret key, clear your clipboard after importing. Other apps may be able to read what is left there.",
  deviceTrust:
    "Import only on a device and browser profile you trust. After import, anyone who can unlock Nyx on this device can sign for the account.",
} as const;

/** Checklist shown after a successful import. */
export const POST_IMPORT_GUIDANCE: readonly string[] = [
  "Verify the imported public key matches the account you expected, then check its XLM balance, trustlines, and recent history before sending anything.",
  "Review the account's signers and thresholds. If you do not recognise a signer, treat the account as compromised and sweep the funds to a fresh account.",
  "If the secret key was ever shared or stored outside a password manager, sweep the funds to a fresh account now instead of keeping this one.",
  "Back up the secret key offline (for example on paper) if you have not already. Nyx cannot recover it for you.",
  "Clear your clipboard and delete any file, screenshot, or message the secret key was copied from.",
  "Make a small test payment first and confirm it arrives before moving larger amounts.",
];

// ---------------------------------------------------------------------------
// Mock service (tests / UI development; gated by default)
// ---------------------------------------------------------------------------

/**
 * Scenarios the mock can act out. The account-state scenarios answer
 * inspection with that state and import with the matching error code
 * (`funded` imports successfully); the remaining scenarios fail both calls
 * with their error code.
 */
export type MockImportScenario =
  | "maintainer-unavailable"
  | "funded"
  | "unfunded"
  | "merged"
  | "duplicate"
  | "wrong-network"
  | "auto-locked"
  | "unknown-error";

export interface MockImportAccountServiceOptions {
  /**
   * Placeholder public key inspection reports. Fixture data only — it is
   * never derived from the secret passed in. Defaults to a fixed
   * placeholder so tests can prove the same key comes back for different
   * secrets.
   */
  publicKey?: string;
  /** Network reported when the caller does not pass one. Default testnet. */
  network?: ImportNetwork;
}

/**
 * Fixed placeholder public key for the mock. It is a well-formed G-address
 * for display purposes only and is not derived from any secret.
 */
export const MOCK_IMPORT_PUBLIC_KEY =
  "GAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQDZ7H";

const SCENARIO_STATES: Partial<Record<MockImportScenario, ImportAccountState>> = {
  funded: "funded",
  unfunded: "unfunded",
  merged: "merged",
  duplicate: "duplicate",
  "wrong-network": "wrong-network",
};

const SCENARIO_IMPORT_ERRORS: Partial<Record<MockImportScenario, ImportErrorCode>> = {
  "maintainer-unavailable": "maintainer_layer_unavailable",
  unfunded: "unfunded_account",
  merged: "merged_or_closed",
  duplicate: "duplicate_account",
  "wrong-network": "wrong_network",
  "auto-locked": "auto_locked",
  "unknown-error": "unknown",
};

/**
 * Classification failures that never reach the maintainer layer, mapped to
 * taxonomy codes. Muxed and checksum failures have no dedicated code, so
 * they report `invalid_format` with the classification's own message,
 * which carries the specific advice.
 */
function classificationError(secret: string): ImportAccountErrorInfo | null {
  const result = classifyImportSecret(secret);
  switch (result.kind) {
    case "valid-format":
      return null;
    case "public-key":
      return describeImportError("public_key_pasted");
    case "invalid-checksum":
    case "muxed":
      return { code: "invalid_format", message: result.message, retryable: false };
    case "empty":
    case "invalid-format":
      return describeImportError("invalid_format");
  }
}

/**
 * Create a mock {@link ImportAccountService} for tests and UI development.
 *
 * The default scenario is gated: a correctly formatted secret gets
 * `maintainer_layer_unavailable`, so wiring the UI to the mock by accident
 * fails closed. Shape errors (empty, public key pasted, bad checksum) are
 * reported before the scenario is consulted, exactly as a real
 * implementation should validate before touching key material further.
 *
 * The mock never stores, logs, or derives anything from the secret: it
 * classifies the shape, discards the value, and answers from the scenario
 * and the placeholder public key.
 */
export function createMockImportAccountService(
  scenario: MockImportScenario = "maintainer-unavailable",
  options: MockImportAccountServiceOptions = {}
): ImportAccountService {
  const publicKey =
    options.publicKey && isValidPublicKey(options.publicKey)
      ? options.publicKey
      : MOCK_IMPORT_PUBLIC_KEY;
  const defaultNetwork: ImportNetwork = options.network ?? "testnet";

  return {
    async inspect(secret, opts) {
      const invalid = classificationError(secret);
      if (invalid) return { ok: false, error: invalid };

      const state = SCENARIO_STATES[scenario];
      if (!state) {
        return {
          ok: false,
          error: describeImportError(SCENARIO_IMPORT_ERRORS[scenario] ?? "unknown"),
        };
      }
      return {
        ok: true,
        state,
        publicKey,
        network: opts?.network ?? defaultNetwork,
        canImport: state === "funded",
        message: IMPORT_ACCOUNT_STATE_MESSAGES[state],
      };
    },

    async importAccount(secret, opts) {
      const invalid = classificationError(secret);
      if (invalid) return { ok: false, error: invalid };

      const errorCode = SCENARIO_IMPORT_ERRORS[scenario];
      if (errorCode) return { ok: false, error: describeImportError(errorCode) };

      return {
        ok: true,
        publicKey,
        network: opts?.network ?? defaultNetwork,
        state: "funded",
        guidance: [...POST_IMPORT_GUIDANCE],
      };
    },
  };
}
