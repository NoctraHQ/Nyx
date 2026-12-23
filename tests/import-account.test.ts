import { StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";

import {
  IMPORT_ACCOUNT_STATE_MESSAGES,
  IMPORT_ERROR_CODES,
  IMPORT_SAFETY_COPY,
  IMPORT_SECRET_MESSAGES,
  MOCK_IMPORT_PUBLIC_KEY,
  POST_IMPORT_GUIDANCE,
  classifyImportSecret,
  createMockImportAccountService,
  describeImportError,
  type ImportAccountState,
  type MockImportScenario,
} from "../lib/accounts/import-account";

const SECRET = StrKey.encodeEd25519SecretSeed(new Uint8Array(32).fill(9));
const OTHER_SECRET = StrKey.encodeEd25519SecretSeed(new Uint8Array(32).fill(10));
const PUBLIC_KEY = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(9));
const MUXED = StrKey.encodeMed25519PublicKey(new Uint8Array(40).fill(9));
const CONTRACT = StrKey.encodeContract(new Uint8Array(32).fill(9));

/** Flip the final character: same shape, broken checksum. */
function corruptChecksum(value: string): string {
  return value.slice(0, -1) + (value.endsWith("A") ? "B" : "A");
}

describe("classifyImportSecret", () => {
  it("accepts a correctly formatted secret, trimming outer paste whitespace", () => {
    for (const input of [SECRET, `  ${SECRET}  `, `\n${SECRET}\n`]) {
      const result = classifyImportSecret(input);
      expect(result.kind).toBe("valid-format");
      expect(result.canProceed).toBe(true);
      expect(result.message).toBe(IMPORT_SECRET_MESSAGES["valid-format"]);
    }
  });

  it("classifies empty and whitespace-only input as empty", () => {
    for (const input of ["", "   ", "\n\t "]) {
      const result = classifyImportSecret(input);
      expect(result.kind).toBe("empty");
      expect(result.canProceed).toBe(false);
    }
  });

  it("recognises a pasted public key and a muxed address distinctly", () => {
    expect(classifyImportSecret(PUBLIC_KEY).kind).toBe("public-key");
    expect(classifyImportSecret(MUXED).kind).toBe("muxed");
    expect(classifyImportSecret(PUBLIC_KEY).message).toMatch(/public key/i);
    expect(classifyImportSecret(MUXED).message).toMatch(/muxed/i);
  });

  it("distinguishes bad checksum from bad format for key-shaped input", () => {
    expect(classifyImportSecret(corruptChecksum(SECRET)).kind).toBe("invalid-checksum");
    expect(classifyImportSecret(corruptChecksum(PUBLIC_KEY)).kind).toBe(
      "invalid-checksum"
    );
    expect(classifyImportSecret(corruptChecksum(MUXED)).kind).toBe("invalid-checksum");
    expect(classifyImportSecret(corruptChecksum(SECRET)).message).toMatch(/checksum/i);
  });

  it("rejects malformed input as invalid-format without repairing it", () => {
    const malformed = [
      SECRET.slice(0, 55), // truncated
      `${SECRET}A`, // over-long
      SECRET.toLowerCase(), // StrKeys are uppercase; never normalised
      `${SECRET.slice(0, 28)} ${SECRET.slice(28)}`, // internal whitespace
      `${SECRET.slice(0, 28)}\n${SECRET.slice(28)}`, // split-line paste
      "correct horse battery staple extra words here", // seed phrase
      CONTRACT, // a real StrKey, but not a secret
      "S".repeat(56), // right shape, impossible version/checksum bytes
      "not-a-key",
      `${SECRET.slice(0, 55)}1`, // 1 is outside the base32 alphabet
      `${SECRET.slice(0, 55)}0`,
      `${SECRET.slice(0, 55)}8`,
    ];
    for (const input of malformed) {
      const result = classifyImportSecret(input);
      // "S".repeat(56) is key-shaped, so a checksum verdict is also honest.
      expect(["invalid-format", "invalid-checksum"]).toContain(result.kind);
      expect(result.canProceed).toBe(false);
    }
    // Everything except the all-S shape is strictly invalid-format.
    for (const input of malformed.filter((v) => v !== "S".repeat(56))) {
      expect(classifyImportSecret(input).kind).toBe("invalid-format");
    }
  });

  it("never echoes the input, for any kind", () => {
    const inputs = [
      SECRET,
      OTHER_SECRET,
      PUBLIC_KEY,
      MUXED,
      corruptChecksum(SECRET),
      ` ${SECRET} `,
      "hunter2-secret-phrase",
    ];
    for (const input of inputs) {
      const result = classifyImportSecret(input);
      expect(JSON.stringify(result)).not.toContain(input.trim());
      expect(result.message).not.toContain(SECRET);
    }
  });

  it("has a distinct message for every kind", () => {
    const messages = Object.values(IMPORT_SECRET_MESSAGES);
    expect(new Set(messages).size).toBe(messages.length);
    expect(messages.every((m) => m.length > 20)).toBe(true);
  });
});

describe("error taxonomy", () => {
  it("covers exactly the contract codes, each with distinct copy", () => {
    expect([...IMPORT_ERROR_CODES].sort()).toEqual(
      [
        "auto_locked",
        "duplicate_account",
        "invalid_format",
        "maintainer_layer_unavailable",
        "merged_or_closed",
        "public_key_pasted",
        "unknown",
        "unfunded_account",
        "wrong_network",
      ].sort()
    );
    const messages = IMPORT_ERROR_CODES.map((code) => describeImportError(code).message);
    expect(new Set(messages).size).toBe(messages.length);
  });

  it("marks only transient failures retryable", () => {
    const retryable = IMPORT_ERROR_CODES.filter(
      (code) => describeImportError(code).retryable
    );
    expect(retryable.sort()).toEqual(
      ["auto_locked", "maintainer_layer_unavailable", "unknown"].sort()
    );
  });

  it("has a distinct message for every inspected account state", () => {
    const messages = Object.values(IMPORT_ACCOUNT_STATE_MESSAGES);
    expect(new Set(messages).size).toBe(messages.length);
  });
});

describe("safety copy and post-import guidance", () => {
  it("leads with sweep-first guidance for exposed secrets", () => {
    expect(IMPORT_SAFETY_COPY.sweepFirst).toMatch(/sweep/i);
    expect(IMPORT_SAFETY_COPY.sweepFirst).toMatch(/fresh account/i);
    expect(IMPORT_SAFETY_COPY.sweepFirst).toMatch(/do not import/i);
  });

  it("covers sharing, network, public-key verification, and clipboard", () => {
    expect(IMPORT_SAFETY_COPY.neverShare).toMatch(/controls the account/i);
    expect(IMPORT_SAFETY_COPY.verifyNetwork).toMatch(/testnet and mainnet/i);
    expect(IMPORT_SAFETY_COPY.verifyPublicKey).toMatch(/public key/i);
    expect(IMPORT_SAFETY_COPY.clipboard).toMatch(/clipboard/i);
  });

  it("gives a concrete post-import checklist", () => {
    expect(POST_IMPORT_GUIDANCE.length).toBeGreaterThanOrEqual(5);
    const joined = POST_IMPORT_GUIDANCE.join(" ");
    expect(joined).toMatch(/signers/i);
    expect(joined).toMatch(/sweep/i);
    expect(joined).toMatch(/back up/i);
    expect(joined).toMatch(/clipboard/i);
    expect(joined).toMatch(/test payment/i);
  });
});

describe("createMockImportAccountService", () => {
  it("is gated by default: valid secrets get maintainer_layer_unavailable", async () => {
    const service = createMockImportAccountService();
    const inspected = await service.inspect(SECRET);
    expect(inspected).toEqual({
      ok: false,
      error: describeImportError("maintainer_layer_unavailable"),
    });
    const imported = await service.importAccount(SECRET);
    expect(imported).toEqual({
      ok: false,
      error: describeImportError("maintainer_layer_unavailable"),
    });
  });

  it("reports shape errors before consulting the scenario, even when gated", async () => {
    const service = createMockImportAccountService();
    await expect(service.inspect("")).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_format" },
    });
    await expect(service.inspect(PUBLIC_KEY)).resolves.toMatchObject({
      ok: false,
      error: { code: "public_key_pasted" },
    });
    await expect(service.importAccount(MUXED)).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_format", message: IMPORT_SECRET_MESSAGES.muxed },
    });
    await expect(service.importAccount(corruptChecksum(SECRET))).resolves.toMatchObject({
      ok: false,
      error: {
        code: "invalid_format",
        message: IMPORT_SECRET_MESSAGES["invalid-checksum"],
      },
    });
  });

  const stateScenarios: [MockImportScenario, ImportAccountState, boolean][] = [
    ["funded", "funded", true],
    ["unfunded", "unfunded", false],
    ["merged", "merged", false],
    ["duplicate", "duplicate", false],
    ["wrong-network", "wrong-network", false],
  ];

  it.each(stateScenarios)(
    "scenario %s inspects as %s (canImport=%s)",
    async (scenario, state, canImport) => {
      const service = createMockImportAccountService(scenario);
      const result = await service.inspect(SECRET);
      expect(result).toEqual({
        ok: true,
        state,
        publicKey: MOCK_IMPORT_PUBLIC_KEY,
        network: "testnet",
        canImport,
        message: IMPORT_ACCOUNT_STATE_MESSAGES[state],
      });
    }
  );

  it("imports successfully only in the funded scenario, with guidance", async () => {
    const service = createMockImportAccountService("funded");
    const result = await service.importAccount(SECRET, { network: "mainnet" });
    expect(result).toEqual({
      ok: true,
      publicKey: MOCK_IMPORT_PUBLIC_KEY,
      network: "mainnet",
      state: "funded",
      guidance: [...POST_IMPORT_GUIDANCE],
    });
    // Guidance is a copy: mutating it must not corrupt the constant.
    if (result.ok) result.guidance.push("mutated");
    expect(POST_IMPORT_GUIDANCE).not.toContain("mutated");
  });

  const errorScenarios: [MockImportScenario, string][] = [
    ["unfunded", "unfunded_account"],
    ["merged", "merged_or_closed"],
    ["duplicate", "duplicate_account"],
    ["wrong-network", "wrong_network"],
    ["auto-locked", "auto_locked"],
    ["unknown-error", "unknown"],
  ];

  it.each(errorScenarios)("scenario %s fails import with %s", async (scenario, code) => {
    const service = createMockImportAccountService(scenario);
    await expect(service.importAccount(SECRET)).resolves.toMatchObject({
      ok: false,
      error: { code },
    });
  });

  it("fails inspection for auto-locked and unknown scenarios", async () => {
    await expect(
      createMockImportAccountService("auto-locked").inspect(SECRET)
    ).resolves.toMatchObject({ ok: false, error: { code: "auto_locked" } });
    await expect(
      createMockImportAccountService("unknown-error").inspect(SECRET)
    ).resolves.toMatchObject({ ok: false, error: { code: "unknown" } });
  });

  it("never derives, stores, or logs the secret", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const service = createMockImportAccountService("funded");
      const first = await service.inspect(SECRET);
      const second = await service.inspect(OTHER_SECRET);
      const imported = await service.importAccount(SECRET);
      // Same placeholder for different secrets: nothing was derived.
      expect(first).toMatchObject({ publicKey: MOCK_IMPORT_PUBLIC_KEY });
      expect(second).toMatchObject({ publicKey: MOCK_IMPORT_PUBLIC_KEY });
      expect(MOCK_IMPORT_PUBLIC_KEY).not.toBe(PUBLIC_KEY);
      for (const result of [first, second, imported]) {
        expect(JSON.stringify(result)).not.toContain(SECRET);
        expect(JSON.stringify(result)).not.toContain(OTHER_SECRET);
      }
      expect(log).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });

  it("honours placeholder public key and network options, ignoring invalid keys", async () => {
    const custom = createMockImportAccountService("funded", {
      publicKey: PUBLIC_KEY,
      network: "mainnet",
    });
    await expect(custom.inspect(SECRET)).resolves.toMatchObject({
      publicKey: PUBLIC_KEY,
      network: "mainnet",
    });
    // Per-call network wins over the factory default.
    await expect(custom.inspect(SECRET, { network: "testnet" })).resolves.toMatchObject({
      network: "testnet",
    });

    const invalid = createMockImportAccountService("funded", {
      publicKey: "not-a-key",
    });
    await expect(invalid.inspect(SECRET)).resolves.toMatchObject({
      publicKey: MOCK_IMPORT_PUBLIC_KEY,
    });
  });
});
