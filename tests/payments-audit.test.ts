import { beforeEach, describe, expect, it, vi } from "vitest";
import { StrKey } from "@stellar/stellar-sdk";

// Issue #88 audit: payment paths the existing suite never ran (fee estimate,
// asset/source guards, two user-facing error messages, and the history
// enrichment that must survive a failing lookup). Offline: Horizon is mocked.
const { mockCall, mockTxCall, mockFeeStats, mockPaymentsBuilder } = vi.hoisted(() => ({
  mockCall: vi.fn(),
  mockTxCall: vi.fn(),
  mockFeeStats: vi.fn(),
  mockPaymentsBuilder: {} as Record<string, unknown>,
}));
Object.assign(mockPaymentsBuilder, {
  forAccount: vi.fn(() => mockPaymentsBuilder),
  limit: vi.fn(() => mockPaymentsBuilder),
  order: vi.fn(() => mockPaymentsBuilder),
  cursor: vi.fn(() => mockPaymentsBuilder),
  call: mockCall,
});

vi.mock("../lib/stellar/client", () => ({
  horizon: {
    payments: () => mockPaymentsBuilder,
    feeStats: mockFeeStats,
    transactions: () => ({
      transaction: (hash: string) => ({ call: () => mockTxCall(hash) }),
    }),
  },
  withTimeout: (promise: Promise<unknown>) => promise,
  MIN_REFRESH_INTERVAL_MS: 10_000,
  HORIZON_TIMEOUT_MS: 15_000,
}));

import {
  buildSendTransaction,
  describeSubmitError,
  fetchBaseFee,
  fetchHistoryPage,
  parseAsset,
} from "../lib/stellar/payments";

const SOURCE = StrKey.encodeEd25519PublicKey(new Uint8Array(32));
const DEST = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
const ISSUER = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));

const horizonError = (resultCodes: object) => ({
  response: { status: 400, data: { extras: { result_codes: resultCodes } } },
});

describe("fetchBaseFee", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the network's last ledger base fee as a bigint", async () => {
    mockFeeStats.mockResolvedValue({ last_ledger_base_fee: "250" });
    await expect(fetchBaseFee()).resolves.toBe(250n);
  });

  it("falls back to the SDK base fee when Horizon omits the field", async () => {
    mockFeeStats.mockResolvedValue({});
    await expect(fetchBaseFee()).resolves.toBe(100n);
  });
});

describe("buildSendTransaction and parseAsset guards", () => {
  it("rejects an invalid source address before building anything", () => {
    expect(() =>
      buildSendTransaction({
        source: "not-an-address",
        sequence: "5",
        destination: DEST,
        assetCode: "native",
        amount: "1",
      })
    ).toThrow("The connected account address is not valid.");
  });

  it("parseAsset resolves native without an issuer", () => {
    expect(parseAsset("native").isNative()).toBe(true);
  });

  it("parseAsset refuses an issued asset with no issuer instead of guessing one", () => {
    expect(() => parseAsset("USDC")).toThrow("Asset USDC is missing an issuer.");
    expect(() => parseAsset("USDC", "")).toThrow("missing an issuer");
  });

  it("parseAsset trims the code and issuer it is given", () => {
    const asset = parseAsset(" USDC ", ` ${ISSUER} `);
    expect(asset.getCode()).toBe("USDC");
    expect(asset.getIssuer()).toBe(ISSUER);
  });
});

describe("describeSubmitError: messages the user acts on", () => {
  it("tells the user a missing source account must be funded first", () => {
    expect(
      describeSubmitError(horizonError({ transaction: "tx_no_source_account" }))
    ).toBe("The sending account does not exist on this network yet. Fund it first.");
  });

  it("tells the user they lack enough of the asset after reserves", () => {
    expect(describeSubmitError(horizonError({ operations: ["op_underfunded"] }))).toBe(
      "The account does not have enough of this asset after reserves."
    );
  });
});

describe("fetchHistoryPage enrichment is best effort", () => {
  const record = (hash: string, extra: Record<string, unknown> = {}) => ({
    id: hash,
    paging_token: hash,
    type_contains: "payment",
    transaction_hash: hash,
    transaction_successful: true,
    created_at: "2026-01-01T00:00:00Z",
    from: SOURCE,
    to: DEST,
    asset_type: "native",
    amount: "1.0000000",
    ...extra,
  });

  beforeEach(() => vi.clearAllMocks());

  it("still returns every payment when a transaction lookup fails", async () => {
    mockCall.mockResolvedValue({ records: [record("H1"), record("H2")] });
    mockTxCall.mockImplementation(async (hash: string) => {
      if (hash === "H1") throw new Error("horizon 503");
      return { memo: "kept" };
    });

    const page = await fetchHistoryPage(SOURCE);

    expect(page.entries.map((e) => e.hash)).toEqual(["H1", "H2"]);
    expect(page.entries[0].memo).toBeUndefined();
    expect(page.entries[0].resultCode).toBeUndefined();
    expect(page.entries[1].memo).toBe("kept");
  });

  it("reads the result code and fee from result_codes, and accepts a legacy top-level code", async () => {
    mockCall.mockResolvedValue({ records: [record("H1"), record("H2")] });
    mockTxCall.mockImplementation(async (hash: string) =>
      hash === "H1"
        ? { memo: "none", result_codes: { transaction: "tx_failed" }, fee_charged: "300" }
        : { memo: "none", result_code: "tx_bad_seq", fee_charged: 300 }
    );

    const page = await fetchHistoryPage(SOURCE);

    expect(page.entries[0]).toMatchObject({ resultCode: "tx_failed", feeCharged: "300" });
    // A non-string fee is dropped rather than shown as a number or "NaN".
    expect(page.entries[1]).toMatchObject({
      resultCode: "tx_bad_seq",
      feeCharged: undefined,
    });
  });

  it("labels an issued asset without a code as ? and a missing amount as 0", async () => {
    mockCall.mockResolvedValue({
      records: [
        record("H1", {
          asset_type: "credit_alphanum4",
          amount: undefined,
          asset_issuer: ISSUER,
        }),
      ],
    });
    mockTxCall.mockResolvedValue({ memo: "none" });

    const page = await fetchHistoryPage(SOURCE);

    expect(page.entries[0]).toMatchObject({
      assetCode: "?",
      amount: "0",
      direction: "sent",
    });
  });
});
