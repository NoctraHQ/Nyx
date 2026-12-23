import { StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";

import {
  generatePaymentRequest,
  MAX_PAYMENT_REQUEST_URI_LENGTH,
  parsePaymentRequest,
  paymentRequestFitsQr,
  paymentRequestQrByteLength,
  QR_MAX_BYTE_CAPACITY,
  TESTNET_NETWORK_PASSPHRASE,
  type PaymentRequestInput,
} from "../lib/stellar/payment-request";

const DESTINATION = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
const ISSUER = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));
const HASH_MEMO = Buffer.alloc(32, 7).toString("base64");

function pay(query: string): string {
  return `web+stellar:pay?${query}`;
}

describe("parsePaymentRequest: valid requests", () => {
  it("parses a minimal native request and fills the testnet passphrase", () => {
    const result = parsePaymentRequest(pay(`destination=${DESTINATION}`));
    expect(result).toEqual({
      ok: true,
      request: {
        destination: DESTINATION,
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      },
    });
  });

  it("parses a full custom-asset request", () => {
    const result = parsePaymentRequest(
      pay(
        `destination=${DESTINATION}&amount=12.5&asset_code=USDC&asset_issuer=${ISSUER}` +
          `&memo=invoice-42&memo_type=MEMO_TEXT&msg=Pay%20me&origin_domain=Example.COM` +
          `&network_passphrase=${encodeURIComponent(TESTNET_NETWORK_PASSPHRASE)}`
      )
    );
    expect(result).toEqual({
      ok: true,
      request: {
        destination: DESTINATION,
        amount: "12.5",
        assetCode: "USDC",
        assetIssuer: ISSUER,
        memo: "invoice-42",
        memoType: "MEMO_TEXT",
        msg: "Pay me",
        originDomain: "example.com",
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      },
    });
  });

  it("treats asset_code=XLM without issuer as native", () => {
    const result = parsePaymentRequest(pay(`destination=${DESTINATION}&asset_code=XLM`));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.assetCode).toBeUndefined();
      expect(result.request.assetIssuer).toBeUndefined();
    }
  });

  it("defaults a bare memo to MEMO_TEXT and decodes + as space", () => {
    const result = parsePaymentRequest(
      pay(`destination=${DESTINATION}&memo=hello+world&msg=hi+there`)
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.memo).toBe("hello world");
      expect(result.request.memoType).toBe("MEMO_TEXT");
      expect(result.request.msg).toBe("hi there");
    }
  });

  it("normalises amount and MEMO_ID through exact integer math", () => {
    const result = parsePaymentRequest(
      pay(`destination=${DESTINATION}&amount=0001.5000000&memo=00042&memo_type=MEMO_ID`)
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.amount).toBe("1.5");
      expect(result.request.memo).toBe("42");
    }
  });

  it.each(["MEMO_HASH", "MEMO_RETURN"] as const)("accepts a 32-byte %s memo", (type) => {
    const result = parsePaymentRequest(
      pay(
        `destination=${DESTINATION}&memo=${encodeURIComponent(HASH_MEMO)}&memo_type=${type}`
      )
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.request.memo).toBe(HASH_MEMO);
  });

  it("accepts the maximum MEMO_ID and a 28-byte multibyte text memo", () => {
    const id = parsePaymentRequest(
      pay(`destination=${DESTINATION}&memo=18446744073709551615&memo_type=MEMO_ID`)
    );
    expect(id.ok).toBe(true);
    const text = parsePaymentRequest(
      pay(`destination=${DESTINATION}&memo=${encodeURIComponent("é".repeat(14))}`)
    );
    expect(text.ok).toBe(true);
  });
});

describe("parsePaymentRequest: hostile and malformed URIs", () => {
  const cases: Array<[string, string, string]> = [
    ["empty", "", "invalid_uri"],
    ["not a URI", "hello", "invalid_uri"],
    ["wrong scheme", `stellar:pay?destination=${DESTINATION}`, "invalid_uri"],
    ["tx operation", `web+stellar:tx?xdr=AAAA`, "unsupported_operation"],
    [
      "unknown operation",
      `web+stellar:sign?destination=${DESTINATION}`,
      "unsupported_operation",
    ],
    ["no query", "web+stellar:pay", "missing_destination"],
    ["empty query", "web+stellar:pay?", "missing_destination"],
    ["fragment", pay(`destination=${DESTINATION}#frag`), "fragment_not_allowed"],
    ["raw space", pay(`destination=${DESTINATION}&msg=hi there`), "invalid_character"],
    ["raw newline", pay(`destination=${DESTINATION}\n`), "invalid_character"],
    ["raw non-ASCII", pay(`destination=${DESTINATION}&msg=café`), "invalid_character"],
    ["stray question mark", pay(`destination=${DESTINATION}?x=1`), "invalid_character"],
    [
      "bad percent hex",
      pay(`destination=${DESTINATION}&msg=%zz`),
      "invalid_percent_encoding",
    ],
    [
      "truncated percent",
      pay(`destination=${DESTINATION}&msg=%2`),
      "invalid_percent_encoding",
    ],
    [
      "invalid UTF-8",
      pay(`destination=${DESTINATION}&msg=%ff%fe`),
      "invalid_percent_encoding",
    ],
    ["encoded control", pay(`destination=${DESTINATION}&msg=a%00b`), "invalid_character"],
    [
      "segment without =",
      pay(`destination=${DESTINATION}&amount`),
      "malformed_parameter",
    ],
    ["empty value", pay(`destination=${DESTINATION}&amount=`), "malformed_parameter"],
    ["trailing ampersand", pay(`destination=${DESTINATION}&`), "malformed_parameter"],
    [
      "double ampersand",
      pay(`destination=${DESTINATION}&&amount=1`),
      "malformed_parameter",
    ],
    [
      "duplicate",
      pay(`destination=${DESTINATION}&amount=1&amount=2`),
      "duplicate_parameter",
    ],
    ["unknown param", pay(`destination=${DESTINATION}&foo=bar`), "unknown_parameter"],
    ["encoded key", pay(`destin%61tion=${DESTINATION}`), "unknown_parameter"],
    [
      "callback",
      pay(`destination=${DESTINATION}&callback=url%3Ahttps%3A%2F%2Fevil.example`),
      "forbidden_parameter",
    ],
    [
      "signature",
      pay(`destination=${DESTINATION}&signature=AAAA`),
      "forbidden_parameter",
    ],
    ["xdr", pay(`destination=${DESTINATION}&xdr=AAAA`), "forbidden_parameter"],
    ["missing destination", pay("amount=1"), "missing_destination"],
    ["bad destination", pay("destination=GAAAA"), "invalid_destination"],
    [
      "secret as destination",
      pay(`destination=${StrKey.encodeEd25519SecretSeed(new Uint8Array(32).fill(3))}`),
      "invalid_destination",
    ],
    [
      "muxed destination",
      pay(`destination=${StrKey.encodeMed25519PublicKey(new Uint8Array(40).fill(4))}`),
      "invalid_destination",
    ],
    ["zero amount", pay(`destination=${DESTINATION}&amount=0`), "invalid_amount"],
    [
      "zero amount decimals",
      pay(`destination=${DESTINATION}&amount=0.0000000`),
      "invalid_amount",
    ],
    ["negative amount", pay(`destination=${DESTINATION}&amount=-1`), "invalid_amount"],
    ["exponent amount", pay(`destination=${DESTINATION}&amount=1e3`), "invalid_amount"],
    ["8dp amount", pay(`destination=${DESTINATION}&amount=1.00000001`), "invalid_amount"],
    [
      "amount over int64 stroops",
      pay(`destination=${DESTINATION}&amount=922337203685.4775808`),
      "invalid_amount",
    ],
    [
      "code without issuer",
      pay(`destination=${DESTINATION}&asset_code=USDC`),
      "asset_pair_mismatch",
    ],
    [
      "issuer without code",
      pay(`destination=${DESTINATION}&asset_issuer=${ISSUER}`),
      "asset_pair_mismatch",
    ],
    [
      "XLM with issuer",
      pay(`destination=${DESTINATION}&asset_code=XLM&asset_issuer=${ISSUER}`),
      "asset_pair_mismatch",
    ],
    [
      "bad asset code",
      pay(`destination=${DESTINATION}&asset_code=US-DC&asset_issuer=${ISSUER}`),
      "invalid_asset_code",
    ],
    [
      "long asset code",
      pay(`destination=${DESTINATION}&asset_code=ABCDEFGHIJKLM&asset_issuer=${ISSUER}`),
      "invalid_asset_code",
    ],
    [
      "bad issuer",
      pay(`destination=${DESTINATION}&asset_code=USDC&asset_issuer=GAAAA`),
      "invalid_asset_issuer",
    ],
    [
      "memo_type without memo",
      pay(`destination=${DESTINATION}&memo_type=MEMO_ID`),
      "invalid_memo",
    ],
    [
      "bad memo_type",
      pay(`destination=${DESTINATION}&memo=x&memo_type=MEMO_NONE`),
      "invalid_memo_type",
    ],
    [
      "lowercase memo_type",
      pay(`destination=${DESTINATION}&memo=x&memo_type=memo_text`),
      "invalid_memo_type",
    ],
    [
      "text memo 29 bytes",
      pay(`destination=${DESTINATION}&memo=${"a".repeat(29)}`),
      "invalid_memo",
    ],
    [
      "text memo 30 multibyte bytes",
      pay(`destination=${DESTINATION}&memo=${encodeURIComponent("é".repeat(15))}`),
      "invalid_memo",
    ],
    [
      "MEMO_ID overflow",
      pay(`destination=${DESTINATION}&memo=18446744073709551616&memo_type=MEMO_ID`),
      "invalid_memo",
    ],
    [
      "MEMO_ID negative",
      pay(`destination=${DESTINATION}&memo=-1&memo_type=MEMO_ID`),
      "invalid_memo",
    ],
    [
      "hash memo short",
      pay(
        `destination=${DESTINATION}&memo=${encodeURIComponent(Buffer.alloc(31).toString("base64"))}&memo_type=MEMO_HASH`
      ),
      "invalid_memo",
    ],
    [
      "hash memo not base64",
      pay(`destination=${DESTINATION}&memo=!!!&memo_type=MEMO_HASH`),
      "invalid_memo",
    ],
    [
      "hash memo non-canonical",
      pay(
        `destination=${DESTINATION}&memo=${encodeURIComponent(`${"A".repeat(42)}B=`)}&memo_type=MEMO_HASH`
      ),
      "invalid_memo",
    ],
    [
      "msg too long",
      pay(`destination=${DESTINATION}&msg=${"a".repeat(301)}`),
      "invalid_msg",
    ],
    [
      "origin not a domain",
      pay(`destination=${DESTINATION}&origin_domain=localhost`),
      "invalid_origin_domain",
    ],
    [
      "origin with scheme",
      pay(`destination=${DESTINATION}&origin_domain=https%3A%2F%2Fexample.com`),
      "invalid_origin_domain",
    ],
    [
      "origin numeric TLD",
      pay(`destination=${DESTINATION}&origin_domain=example.123`),
      "invalid_origin_domain",
    ],
    [
      "public passphrase",
      pay(
        `destination=${DESTINATION}&network_passphrase=${encodeURIComponent("Public Global Stellar Network ; September 2015")}`
      ),
      "unsupported_network_passphrase",
    ],
  ];

  it.each(cases)("rejects %s", (_name, uri, code) => {
    const result = parsePaymentRequest(uri);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(code);
  });

  it("rejects an oversized URI before parsing it", () => {
    const uri = pay(
      `destination=${DESTINATION}&msg=${"a".repeat(MAX_PAYMENT_REQUEST_URI_LENGTH)}`
    );
    const result = parsePaymentRequest(uri);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("uri_too_long");
  });
});

describe("generatePaymentRequest", () => {
  it("emits deterministic order, %20 spaces and the testnet passphrase", () => {
    const result = generatePaymentRequest({
      destination: DESTINATION,
      amount: "1.5000000",
      assetCode: "USDC",
      assetIssuer: ISSUER,
      memo: "a b",
      msg: "hi there!",
      originDomain: "Example.COM",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.uri).toBe(
        `web+stellar:pay?destination=${DESTINATION}&amount=1.5&asset_code=USDC` +
          `&asset_issuer=${ISSUER}&memo=a%20b&memo_type=MEMO_TEXT&msg=hi%20there%21` +
          `&origin_domain=example.com&network_passphrase=Test%20SDF%20Network%20%3B%20September%202015`
      );
      expect(result.request.networkPassphrase).toBe(TESTNET_NETWORK_PASSPHRASE);
    }
  });

  it("round-trips losslessly through parse", () => {
    const inputs: PaymentRequestInput[] = [
      { destination: DESTINATION },
      { destination: DESTINATION, amount: "0.0000001" },
      {
        destination: DESTINATION,
        amount: "922337203685.4775807",
        assetCode: "ABCDEFGHIJKL",
        assetIssuer: ISSUER,
        memo: HASH_MEMO,
        memoType: "MEMO_RETURN",
        msg: "café ☕ + 100%",
        originDomain: "pay.example.co.uk",
      },
      { destination: DESTINATION, memo: "42", memoType: "MEMO_ID" },
    ];
    for (const input of inputs) {
      const generated = generatePaymentRequest(input);
      expect(generated.ok).toBe(true);
      if (!generated.ok) continue;
      const parsed = parsePaymentRequest(generated.uri);
      expect(parsed).toEqual({ ok: true, request: generated.request });
      const regenerated = generatePaymentRequest(generated.request);
      expect(regenerated.ok && regenerated.uri).toBe(generated.uri);
    }
  });

  it("canonicalises an accepted but non-canonical URI", () => {
    const parsed = parsePaymentRequest(
      pay(`msg=hi+there&amount=01.50&destination=${DESTINATION}&asset_code=XLM`)
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const generated = generatePaymentRequest(parsed.request);
    expect(generated.ok).toBe(true);
    if (generated.ok) {
      expect(generated.uri).toContain(`destination=${DESTINATION}&amount=1.5`);
      expect(generated.uri).toContain("msg=hi%20there");
      expect(generated.uri).not.toContain("asset_code");
    }
  });

  it.each([
    ["bad destination", { destination: "GAAAA" }, "invalid_destination"],
    ["zero amount", { destination: DESTINATION, amount: "0" }, "invalid_amount"],
    [
      "XLM with issuer",
      { destination: DESTINATION, assetCode: "XLM", assetIssuer: ISSUER },
      "asset_pair_mismatch",
    ],
    [
      "code without issuer",
      { destination: DESTINATION, assetCode: "USDC" },
      "asset_pair_mismatch",
    ],
    ["long memo", { destination: DESTINATION, memo: "a".repeat(29) }, "invalid_memo"],
    ["long msg", { destination: DESTINATION, msg: "a".repeat(301) }, "invalid_msg"],
    [
      "bad origin",
      { destination: DESTINATION, originDomain: "not a domain" },
      "invalid_origin_domain",
    ],
    [
      "public passphrase",
      {
        destination: DESTINATION,
        networkPassphrase: "Public Global Stellar Network ; September 2015",
      },
      "unsupported_network_passphrase",
    ],
  ] as Array<[string, PaymentRequestInput, string]>)(
    "rejects generator input: %s",
    (_name, input, code) => {
      const result = generatePaymentRequest(input);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe(code);
    }
  );
});

describe("QR capacity helpers", () => {
  it("counts UTF-8 bytes, not characters", () => {
    expect(paymentRequestQrByteLength("web+stellar:pay?msg=café")).toBe(
      "web+stellar:pay?msg=café".length + 1
    );
  });

  it("checks fit against the densest QR capacity by default", () => {
    expect(paymentRequestFitsQr("a".repeat(QR_MAX_BYTE_CAPACITY))).toBe(true);
    expect(paymentRequestFitsQr("a".repeat(QR_MAX_BYTE_CAPACITY + 1))).toBe(false);
    expect(paymentRequestFitsQr("a".repeat(101), 100)).toBe(false);
  });
});
