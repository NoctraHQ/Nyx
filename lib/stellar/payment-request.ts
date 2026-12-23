import { Networks, StrKey } from "@stellar/stellar-sdk";

import { MAX_MEMO_BYTES, memoByteLength, stroopsToAmount } from "./validation";

/**
 * Strict, UI-free SEP-7 `web+stellar:pay` payment-request parser/generator
 * (issue #37).
 *
 * This is deliberately stricter than the lenient prototype in
 * `lib/dapp/sep7.ts`: a payment request is something a user may act on from
 * a QR code or a pasted link, so anything this module does not fully
 * understand is rejected with a typed error instead of being ignored.
 *
 * Rules, in short:
 *  - Only `web+stellar:pay` is accepted. `tx`, `callback` and `signature`
 *    (and every other non-allowlisted parameter) are rejected outright:
 *    Nyx never follows a callback or trusts an unverified signature claim
 *    from a payment link.
 *  - Allowlisted parameters only, each at most once:
 *    destination, amount, asset_code, asset_issuer, memo, memo_type, msg,
 *    origin_domain, network_passphrase.
 *  - No fragment, no raw whitespace/control/non-ASCII characters, and
 *    percent-encoding must be well-formed UTF-8 (`+` decodes to a space,
 *    per query-string convention; the generator always emits `%20`).
 *  - destination / asset_issuer must be checksum-valid G-addresses.
 *  - Asset pair: absent code+issuer (or `asset_code=XLM` with no issuer)
 *    means native XLM; a custom code requires its issuer; `XLM` with an
 *    issuer is rejected (native XLM has no issuer — an "XLM" issued by
 *    someone is a lookalike asset, not XLM).
 *  - amount, when present, is a positive decimal with at most 7 places,
 *    no sign/exponent, and fits the int64 stroop range. It is normalised
 *    through BigInt stroops, so `0001.5000000` round-trips as `1.5`.
 *  - memo is validated per memo_type: MEMO_TEXT ≤ 28 UTF-8 bytes,
 *    MEMO_ID an unsigned 64-bit integer, MEMO_HASH / MEMO_RETURN canonical
 *    base64 of exactly 32 bytes. A memo without memo_type means MEMO_TEXT;
 *    memo_type without a memo is rejected.
 *  - msg ≤ 300 characters; origin_domain must be a valid domain name (it
 *    remains an unverified claim — nothing here checks a signature).
 *  - network_passphrase, when present, must be exactly the Stellar
 *    testnet passphrase. When absent the request is still accepted and
 *    treated as a testnet request: SEP-7 defaults an absent passphrase to
 *    the public network, but this module exists for Nyx's testnet send
 *    flow, so guessing "public" would be the dangerous default. The
 *    generator always emits the passphrase explicitly so links Nyx creates
 *    are unambiguous in other wallets.
 *
 * Generation is deterministic (fixed parameter order, strict
 * percent-encoding), so `parse(generate(x))` returns the normalised `x`
 * and `generate(parse(uri))` is a canonical form of any accepted URI.
 */

/** The only network passphrase a Nyx payment request may name. */
export const TESTNET_NETWORK_PASSPHRASE: string = Networks.TESTNET;

/** Hard cap on the whole URI, so a pasted blob cannot pin unbounded memory. */
export const MAX_PAYMENT_REQUEST_URI_LENGTH = 4096;

/** SEP-7 caps the human-readable `msg` at 300 characters. */
export const MAX_PAYMENT_REQUEST_MSG_LENGTH = 300;

/**
 * Byte capacity of the densest QR code (version 40, error-correction
 * level L, byte mode). A URI longer than this cannot be shown as one QR.
 */
export const QR_MAX_BYTE_CAPACITY = 2953;

export type PaymentRequestMemoType =
  "MEMO_TEXT" | "MEMO_ID" | "MEMO_HASH" | "MEMO_RETURN";

/** A validated, normalised payment request. */
export interface PaymentRequest {
  /** Checksum-valid G-address the payment goes to. */
  destination: string;
  /** Canonical decimal amount (no trailing zeros); absent = any amount. */
  amount?: string;
  /** Custom asset code; absent (with no issuer) means native XLM. */
  assetCode?: string;
  /** Issuer G-address; present exactly when `assetCode` is. */
  assetIssuer?: string;
  /** Memo value, validated against `memoType`. */
  memo?: string;
  /** Present exactly when `memo` is; a bare memo normalises to MEMO_TEXT. */
  memoType?: PaymentRequestMemoType;
  /** Human-readable note for the payer (unverified, display only). */
  msg?: string;
  /** Lowercased origin domain claim (unverified — see module doc). */
  originDomain?: string;
  /** Always the testnet passphrase after normalisation. */
  networkPassphrase: string;
}

/** Input accepted by the generator; same fields, passphrase optional. */
export type PaymentRequestInput = Omit<PaymentRequest, "networkPassphrase"> & {
  networkPassphrase?: string;
};

export type PaymentRequestErrorCode =
  | "uri_too_long"
  | "invalid_uri"
  | "unsupported_operation"
  | "fragment_not_allowed"
  | "invalid_character"
  | "invalid_percent_encoding"
  | "malformed_parameter"
  | "duplicate_parameter"
  | "unknown_parameter"
  | "forbidden_parameter"
  | "missing_destination"
  | "invalid_destination"
  | "invalid_amount"
  | "invalid_asset_code"
  | "invalid_asset_issuer"
  | "asset_pair_mismatch"
  | "invalid_memo"
  | "invalid_memo_type"
  | "invalid_msg"
  | "invalid_origin_domain"
  | "unsupported_network_passphrase";

export type PaymentRequestParseResult =
  | { ok: true; request: PaymentRequest }
  | { ok: false; code: PaymentRequestErrorCode; message: string };

export type PaymentRequestGenerateResult =
  | { ok: true; uri: string; request: PaymentRequest }
  | { ok: false; code: PaymentRequestErrorCode; message: string };

const ALLOWED_PARAMETERS = new Set([
  "destination",
  "amount",
  "asset_code",
  "asset_issuer",
  "memo",
  "memo_type",
  "msg",
  "origin_domain",
  "network_passphrase",
]);

/** Parameters that exist in SEP-7 but Nyx refuses in a payment request. */
const FORBIDDEN_PARAMETERS = new Set(["tx", "xdr", "callback", "signature"]);

/** Deterministic emission order for generated URIs. */
const PARAMETER_ORDER = [
  "destination",
  "amount",
  "asset_code",
  "asset_issuer",
  "memo",
  "memo_type",
  "msg",
  "origin_domain",
  "network_passphrase",
] as const;

const MEMO_TYPES: readonly PaymentRequestMemoType[] = [
  "MEMO_TEXT",
  "MEMO_ID",
  "MEMO_HASH",
  "MEMO_RETURN",
];

const AMOUNT_PATTERN = /^\d+(\.\d{1,7})?$/;
const ASSET_CODE_PATTERN = /^[A-Za-z0-9]{1,12}$/;
const MEMO_ID_PATTERN = /^\d+$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
/** Raw characters allowed anywhere in the URI before percent-decoding. */
const RAW_URI_PATTERN = /^[A-Za-z0-9\-._~!$&'()*+,;=:@/?%]+$/;
const CONTROL_PATTERN = /[\u0000-\u001f\u007f-\u009f]/;

const MAX_STROOPS = 2n ** 63n - 1n;
const MAX_MEMO_ID = 2n ** 64n - 1n;

function fail(
  code: PaymentRequestErrorCode,
  message: string
): { ok: false; code: PaymentRequestErrorCode; message: string } {
  return { ok: false, code, message };
}

function isValidAccountId(value: string): boolean {
  if (value.length !== 56 || !value.startsWith("G")) return false;
  try {
    return StrKey.isValidEd25519PublicKey(value);
  } catch {
    return false;
  }
}

/**
 * Parse an amount string to BigInt stroops, or null when it is not a
 * positive decimal with at most 7 places inside the int64 stroop range.
 * No sign, no exponent, no surrounding whitespace — callers pass the exact
 * decoded value.
 */
function amountToStroops(amount: string): bigint | null {
  if (amount.length > 32 || !AMOUNT_PATTERN.test(amount)) return null;
  const [whole, frac = ""] = amount.split(".");
  const stroops = BigInt(whole) * 10_000_000n + BigInt((frac + "0000000").slice(0, 7));
  if (stroops <= 0n || stroops > MAX_STROOPS) return null;
  return stroops;
}

/** Canonical base64 of exactly 32 bytes (44 chars, one `=` of padding). */
function isCanonicalBase64Hash(value: string): boolean {
  if (value.length !== 44 || !BASE64_PATTERN.test(value)) return false;
  if (!value.endsWith("=") || value.endsWith("==")) return false;
  // The final quantum encodes 2 bytes in 3 chars + padding, so the low
  // 2 bits of the third char must be zero for the encoding to be canonical.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const third = alphabet.indexOf(value[42]);
  if (third < 0 || third % 4 !== 0) return false;
  try {
    return atob(value).length === 32;
  } catch {
    return false;
  }
}

function isValidOriginDomain(domain: string): boolean {
  if (domain.length === 0 || domain.length > 253) return false;
  if (domain.startsWith(".") || domain.endsWith(".")) return false;
  const labels = domain.split(".");
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) return false;
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i.test(label)) return false;
  }
  // The final label must not be all-numeric (that would be an IP-ish claim,
  // not a domain a stellar.toml could be served from).
  return !/^\d+$/.test(labels[labels.length - 1]);
}

interface RawFields {
  destination?: string;
  amount?: string;
  assetCode?: string;
  assetIssuer?: string;
  memo?: string;
  memoType?: string;
  msg?: string;
  originDomain?: string;
  networkPassphrase?: string;
}

/**
 * Validate raw (already percent-decoded, or generator-supplied) fields and
 * normalise them into a PaymentRequest. Shared by parse and generate so
 * the two can never drift apart.
 */
function validateFields(
  fields: RawFields
): { ok: true; request: PaymentRequest } | ReturnType<typeof fail> {
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (typeof value !== "string" || value === "") {
      return fail("malformed_parameter", `Parameter ${name} must not be empty.`);
    }
    if (CONTROL_PATTERN.test(value)) {
      return fail("invalid_character", `Parameter ${name} contains control characters.`);
    }
  }

  if (fields.destination === undefined) {
    return fail("missing_destination", "Payment request has no destination.");
  }
  if (!isValidAccountId(fields.destination)) {
    return fail(
      "invalid_destination",
      "destination is not a valid Stellar account address (G…)."
    );
  }

  let amount: string | undefined;
  if (fields.amount !== undefined) {
    const stroops = amountToStroops(fields.amount);
    if (stroops === null) {
      return fail(
        "invalid_amount",
        "amount must be a positive decimal with at most 7 places."
      );
    }
    amount = stroopsToAmount(stroops);
  }

  let assetCode: string | undefined;
  let assetIssuer: string | undefined;
  if (fields.assetCode !== undefined && !ASSET_CODE_PATTERN.test(fields.assetCode)) {
    return fail("invalid_asset_code", "asset_code must be 1-12 alphanumeric characters.");
  }
  if (fields.assetIssuer !== undefined && !isValidAccountId(fields.assetIssuer)) {
    return fail(
      "invalid_asset_issuer",
      "asset_issuer is not a valid Stellar account address (G…)."
    );
  }
  if (fields.assetCode === "XLM") {
    if (fields.assetIssuer !== undefined) {
      return fail(
        "asset_pair_mismatch",
        'Native XLM has no issuer; an issued "XLM" is not XLM.'
      );
    }
    // asset_code=XLM with no issuer is just native XLM spelled out.
  } else if ((fields.assetCode === undefined) !== (fields.assetIssuer === undefined)) {
    return fail(
      "asset_pair_mismatch",
      "asset_code and asset_issuer must be given together."
    );
  } else {
    assetCode = fields.assetCode;
    assetIssuer = fields.assetIssuer;
  }

  let memo: string | undefined;
  let memoType: PaymentRequestMemoType | undefined;
  if (fields.memoType !== undefined) {
    if (!(MEMO_TYPES as readonly string[]).includes(fields.memoType)) {
      return fail("invalid_memo_type", "memo_type is not a SEP-7 memo type.");
    }
    memoType = fields.memoType as PaymentRequestMemoType;
    if (fields.memo === undefined) {
      return fail("invalid_memo", "memo_type was given without a memo.");
    }
  }
  if (fields.memo !== undefined) {
    memoType = memoType ?? "MEMO_TEXT";
    if (memoType === "MEMO_TEXT") {
      if (memoByteLength(fields.memo) > MAX_MEMO_BYTES) {
        return fail("invalid_memo", `Text memo exceeds ${MAX_MEMO_BYTES} bytes.`);
      }
      memo = fields.memo;
    } else if (memoType === "MEMO_ID") {
      if (fields.memo.length > 20 || !MEMO_ID_PATTERN.test(fields.memo)) {
        return fail("invalid_memo", "MEMO_ID memo must be an unsigned integer.");
      }
      const id = BigInt(fields.memo);
      if (id > MAX_MEMO_ID) {
        return fail("invalid_memo", "MEMO_ID memo exceeds the uint64 range.");
      }
      memo = id.toString();
    } else {
      if (!isCanonicalBase64Hash(fields.memo)) {
        return fail(
          "invalid_memo",
          `${memoType} memo must be base64 of exactly 32 bytes.`
        );
      }
      memo = fields.memo;
    }
  }

  let msg: string | undefined;
  if (fields.msg !== undefined) {
    if ([...fields.msg].length > MAX_PAYMENT_REQUEST_MSG_LENGTH) {
      return fail(
        "invalid_msg",
        `msg exceeds ${MAX_PAYMENT_REQUEST_MSG_LENGTH} characters.`
      );
    }
    msg = fields.msg;
  }

  let originDomain: string | undefined;
  if (fields.originDomain !== undefined) {
    if (!isValidOriginDomain(fields.originDomain)) {
      return fail("invalid_origin_domain", "origin_domain is not a valid domain.");
    }
    originDomain = fields.originDomain.toLowerCase();
  }

  if (
    fields.networkPassphrase !== undefined &&
    fields.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE
  ) {
    return fail(
      "unsupported_network_passphrase",
      "Payment request names a network other than Stellar testnet."
    );
  }

  return {
    ok: true,
    request: {
      destination: fields.destination,
      ...(amount !== undefined ? { amount } : {}),
      ...(assetCode !== undefined ? { assetCode, assetIssuer } : {}),
      ...(memo !== undefined ? { memo, memoType } : {}),
      ...(msg !== undefined ? { msg } : {}),
      ...(originDomain !== undefined ? { originDomain } : {}),
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    },
  };
}

/**
 * Strictly percent-decode one query value: every `%` must be followed by
 * two hex digits, `+` decodes to a space, and the decoded bytes must be
 * valid UTF-8. Returns null on any malformation.
 */
function decodeValue(raw: string): string | null {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const char = raw[i];
    if (char === "%") {
      const hex = raw.slice(i + 1, i + 3);
      if (!/^[0-9A-Fa-f]{2}$/.test(hex)) return null;
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else if (char === "+") {
      bytes.push(0x20);
    } else {
      bytes.push(char.charCodeAt(0));
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
}

/** Percent-encode everything except RFC 3986 unreserved characters. */
function encodeValue(value: string): string {
  let encoded = "";
  for (const byte of new TextEncoder().encode(value)) {
    const char = String.fromCharCode(byte);
    encoded += /[A-Za-z0-9\-._~]/.test(char)
      ? char
      : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return encoded;
}

/**
 * Parse a `web+stellar:pay?…` URI under the strict rules in the module
 * doc. Never throws; every rejection is a typed `{ ok: false, code }`.
 */
export function parsePaymentRequest(uri: string): PaymentRequestParseResult {
  if (typeof uri !== "string" || uri === "") {
    return fail("invalid_uri", "Payment request URI is empty.");
  }
  if (uri.length > MAX_PAYMENT_REQUEST_URI_LENGTH) {
    return fail("uri_too_long", "Payment request URI is too long.");
  }
  if (uri.includes("#")) {
    return fail("fragment_not_allowed", "Payment request URI must not have a fragment.");
  }
  if (!RAW_URI_PATTERN.test(uri)) {
    return fail(
      "invalid_character",
      "Payment request URI contains whitespace, control, or non-ASCII characters."
    );
  }

  const match = /^web\+stellar:([A-Za-z]+)(?:\?(.*))?$/i.exec(uri);
  if (!match) {
    return fail("invalid_uri", "Not a web+stellar payment request URI.");
  }
  if (match[1].toLowerCase() !== "pay") {
    return fail(
      "unsupported_operation",
      `web+stellar:${match[1].toLowerCase()} is not a payment request.`
    );
  }

  const query = match[2];
  if (query === undefined || query === "") {
    return fail("missing_destination", "Payment request has no destination.");
  }
  if (query.includes("?")) {
    return fail("invalid_character", 'Payment request URI has a stray "?".');
  }

  const fields: RawFields = {};
  const seen = new Set<string>();
  for (const segment of query.split("&")) {
    const equals = segment.indexOf("=");
    if (equals <= 0) {
      return fail("malformed_parameter", "Malformed payment request parameter.");
    }
    const key = segment.slice(0, equals);
    const rawValue = segment.slice(equals + 1);
    if (FORBIDDEN_PARAMETERS.has(key)) {
      return fail(
        "forbidden_parameter",
        `Parameter ${key} is not accepted in a Nyx payment request.`
      );
    }
    if (!ALLOWED_PARAMETERS.has(key)) {
      return fail("unknown_parameter", `Unknown payment request parameter: ${key}.`);
    }
    if (seen.has(key)) {
      return fail("duplicate_parameter", `Duplicate payment request parameter: ${key}.`);
    }
    seen.add(key);
    if (rawValue === "") {
      return fail("malformed_parameter", `Parameter ${key} must not be empty.`);
    }
    const value = decodeValue(rawValue);
    if (value === null) {
      return fail(
        "invalid_percent_encoding",
        `Parameter ${key} is not valid percent-encoded UTF-8.`
      );
    }
    switch (key) {
      case "destination":
        fields.destination = value;
        break;
      case "amount":
        fields.amount = value;
        break;
      case "asset_code":
        fields.assetCode = value;
        break;
      case "asset_issuer":
        fields.assetIssuer = value;
        break;
      case "memo":
        fields.memo = value;
        break;
      case "memo_type":
        fields.memoType = value;
        break;
      case "msg":
        fields.msg = value;
        break;
      case "origin_domain":
        fields.originDomain = value;
        break;
      case "network_passphrase":
        fields.networkPassphrase = value;
        break;
    }
  }

  return validateFields(fields);
}

/**
 * Generate the canonical `web+stellar:pay?…` URI for a payment request.
 * The input goes through the same validation as parsing, the parameter
 * order is fixed, spaces encode as `%20`, and the testnet
 * network_passphrase is always emitted.
 */
export function generatePaymentRequest(
  input: PaymentRequestInput
): PaymentRequestGenerateResult {
  if (!input || typeof input !== "object") {
    return fail("missing_destination", "Payment request has no destination.");
  }
  const validated = validateFields({
    destination: input.destination,
    amount: input.amount,
    assetCode: input.assetCode,
    assetIssuer: input.assetIssuer,
    memo: input.memo,
    memoType: input.memoType,
    msg: input.msg,
    originDomain: input.originDomain,
    networkPassphrase: input.networkPassphrase,
  });
  if (!validated.ok) return validated;

  const { request } = validated;
  const values: Record<(typeof PARAMETER_ORDER)[number], string | undefined> = {
    destination: request.destination,
    amount: request.amount,
    asset_code: request.assetCode,
    asset_issuer: request.assetIssuer,
    memo: request.memo,
    memo_type: request.memoType,
    msg: request.msg,
    origin_domain: request.originDomain,
    network_passphrase: request.networkPassphrase,
  };
  const query = PARAMETER_ORDER.filter((key) => values[key] !== undefined)
    .map((key) => `${key}=${encodeValue(values[key] as string)}`)
    .join("&");
  return { ok: true, uri: `web+stellar:pay?${query}`, request };
}

/** UTF-8 byte length of a URI — the unit QR byte-mode capacity counts. */
export function paymentRequestQrByteLength(uri: string): number {
  return new TextEncoder().encode(uri).length;
}

/**
 * Whether a URI fits in a single QR code. Defaults to the densest QR
 * capacity; pass a smaller `maxBytes` for a lower-density code the UI
 * actually renders.
 */
export function paymentRequestFitsQr(
  uri: string,
  maxBytes: number = QR_MAX_BYTE_CAPACITY
): boolean {
  return paymentRequestQrByteLength(uri) <= maxBytes;
}
