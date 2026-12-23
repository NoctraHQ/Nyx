import { isSafeAnchorUrl } from "./auth";
import {
  AnchorError,
  safeAnchorText,
  validateAnchorConfig,
  type AnchorAsset,
  type AnchorConfig,
  type AnchorDirection,
} from "./sep24";
import { isValidAmount } from "../stellar/validation";

/**
 * SEP-38 indicative quotes (issue #61).
 *
 * SEP-38 is a draft standard, so every quote here is explicitly indicative:
 * the UI must label it as a draft and the user must confirm the real figures
 * with the anchor. No quote is ever treated as guaranteed, and no quote id
 * is persisted as a promise. The quote server comes only from the reviewed
 * allowlist entry, never from user input.
 */

/** UI label for every quote, required by the SEP-38 draft guardrail. */
export const SEP38_DRAFT_LABEL = "Indicative quote (SEP-38 draft)";

export interface Sep38Fee {
  total: string;
  asset: string;
}

export interface Sep38Quote {
  /** Optional anchor quote id; advisory only. */
  id?: string;
  /** Sell asset identifier (SEP-38 format), when returned by the anchor. */
  sellAsset?: string;
  /** Buy asset identifier (SEP-38 format), when returned by the anchor. */
  buyAsset?: string;
  /** Price as an exact decimal string. */
  price: string;
  /** Total price including fee, when returned by the anchor. */
  totalPrice?: string;
  /** Optional fee breakdown; may be in a third asset. */
  fee?: Sep38Fee;
  /** Amount of the sell asset, exact decimal string. */
  sellAmount: string;
  /** Amount of the buy asset, exact decimal string. */
  buyAmount: string;
  /** ISO timestamp after which the anchor no longer honours the quote. */
  expiresAt?: string;
  /** SEP-38 quotes are always indicative (draft standard), never firm. */
  indicative: true;
}

export interface Sep38InfoAsset {
  asset: string;
  sellDeliveryMethods?: Array<{ name: string; description?: string }>;
  buyDeliveryMethods?: Array<{ name: string; description?: string }>;
  countryCodes?: string[];
}

export interface Sep38Info {
  assets: Sep38InfoAsset[];
}

export interface Sep38Price {
  totalPrice?: string;
  price: string;
  sellAmount: string;
  buyAmount: string;
  fee?: Sep38Fee;
  indicative: true;
}

export interface Sep38ComparisonEntry {
  anchorId: string;
  anchorName: string;
  status: "ok" | "error";
  quote?: Sep38Quote;
  error?: string;
}

export interface Sep38QuoteRequest {
  direction: AnchorDirection;
  asset: AnchorAsset;
  /** Amount the user entered for the on-chain asset; must be valid. */
  amount: string;
  /** Optional SEP-10 JWT bearer token when the anchor requires authentication. */
  authToken?: string;
}

export interface Sep38Deps {
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  now?: () => number;
  authToken?: string;
}

/** SEP-38 asset identifier for an allowlisted anchor asset. */
export function anchorAssetId(asset: AnchorAsset): string {
  return asset.issuer ? `stellar:${asset.code}:${asset.issuer}` : `stellar:${asset.code}`;
}

/** Off-chain asset identifier for quotes; defaults to USD. */
export function offChainAssetId(anchor: AnchorConfig): string {
  const configured = anchor.offChainAsset?.trim();
  return configured && /^[a-z0-9]+:[A-Za-z0-9._-]+$/.test(configured)
    ? configured
    : "iso4217:USD";
}

function quoteServerBase(anchor: AnchorConfig): string {
  validateAnchorConfig(anchor);
  if (!anchor.quoteServer) {
    throw new AnchorError(
      "sep38_unavailable",
      "This anchor does not offer SEP-38 quotes in Nyx. Continue without a quote and check the figures on the anchor site."
    );
  }
  let url: URL;
  try {
    url = new URL(anchor.quoteServer);
  } catch {
    throw new AnchorError(
      "invalid_config",
      "The anchor quote server is not a valid URL."
    );
  }
  if (!isSafeAnchorUrl(url) || url.username || url.password) {
    throw new AnchorError(
      "invalid_config",
      "The anchor quote server must be an https URL without embedded credentials."
    );
  }
  return url.toString().replace(/\/+$/, "");
}

function quoteUrl(anchor: AnchorConfig): URL {
  return new URL(`${quoteServerBase(anchor)}/quote`);
}

function parseFee(value: unknown): Sep38Fee | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return undefined;
  const raw = value as Record<string, unknown>;
  const total =
    typeof raw.total === "string" && /^\d+(\.\d{1,12})?$/.test(raw.total.trim())
      ? raw.total.trim()
      : undefined;
  const asset =
    typeof raw.asset === "string" && /^[a-z0-9]+:[A-Za-z0-9._:-]+$/.test(raw.asset.trim())
      ? raw.asset.trim()
      : undefined;
  if (!total || !asset) return undefined;
  return { total, asset };
}

function buildHeaders(authToken?: string, jsonBody = false): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (jsonBody) headers["Content-Type"] = "application/json";
  if (authToken && authToken.trim()) {
    headers.Authorization = `Bearer ${authToken.trim()}`;
  }
  return headers;
}

async function fetchSep38Json(
  url: URL,
  init: RequestInit,
  fetchFn: typeof fetch
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchFn(url.toString(), { ...init, redirect: "error" });
  } catch {
    throw new AnchorError(
      "network",
      "Nyx could not reach the anchor's quote service. You can retry or continue and check the figures on the anchor site."
    );
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new AnchorError(
      "invalid_response",
      "The anchor's quote service returned a response Nyx could not read."
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new AnchorError(
      "invalid_response",
      "The anchor's quote service returned a response Nyx could not read."
    );
  }
  const raw = parsed as Record<string, unknown>;
  if (!response.ok) {
    const message = typeof raw.error === "string" ? safeAnchorText(raw.error) : "";
    throw new AnchorError(
      "anchor_error",
      message || "The anchor could not provide an indicative quote."
    );
  }
  return raw;
}

/** GET /info against the allowlisted anchor quote server. */
export async function getSep38Info(
  anchor: AnchorConfig,
  deps: Sep38Deps = {}
): Promise<Sep38Info> {
  const url = new URL(`${quoteServerBase(anchor)}/info`);
  const raw = await fetchSep38Json(
    url,
    {
      method: "GET",
      headers: buildHeaders(deps.authToken),
      signal: deps.signal,
    },
    deps.fetchFn ?? fetch
  );
  if (!Array.isArray(raw.assets)) {
    throw new AnchorError(
      "invalid_response",
      "The anchor's /info response did not include an assets list."
    );
  }
  const assets: Sep38InfoAsset[] = [];
  for (const item of raw.assets) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.asset !== "string" || !entry.asset.trim()) continue;
    assets.push({
      asset: entry.asset.trim(),
      countryCodes: Array.isArray(entry.country_codes)
        ? entry.country_codes.filter((c): c is string => typeof c === "string")
        : undefined,
    });
  }
  return { assets };
}

/** GET /prices (indicative buy-asset rates for a sell asset). */
export async function getIndicativePrices(
  anchor: AnchorConfig,
  params: { sellAsset: string; sellAmount: string; countryCode?: string },
  deps: Sep38Deps = {}
): Promise<Array<{ buyAsset: string; price: string; decimals?: number }>> {
  const amount = params.sellAmount.trim();
  if (!isValidAmount(amount)) {
    throw new AnchorError(
      "invalid_request",
      "Enter a positive amount with at most 7 decimal places first."
    );
  }
  const url = new URL(`${quoteServerBase(anchor)}/prices`);
  url.searchParams.set("sell_asset", params.sellAsset);
  url.searchParams.set("sell_amount", amount);
  if (params.countryCode) url.searchParams.set("country_code", params.countryCode);

  const raw = await fetchSep38Json(
    url,
    { method: "GET", headers: buildHeaders(deps.authToken), signal: deps.signal },
    deps.fetchFn ?? fetch
  );
  if (!Array.isArray(raw.buy_assets)) {
    throw new AnchorError(
      "invalid_response",
      "The anchor's /prices response did not include buy_assets."
    );
  }
  const results: Array<{ buyAsset: string; price: string; decimals?: number }> = [];
  for (const item of raw.buy_assets) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const price = parseDecimal(entry.price);
    if (typeof entry.asset === "string" && price) {
      results.push({
        buyAsset: entry.asset,
        price,
        decimals:
          typeof entry.decimals === "number" && Number.isInteger(entry.decimals)
            ? entry.decimals
            : undefined,
      });
    }
  }
  return results;
}

/** GET /price (indicative rate + optional fee breakdown for one pair). */
export async function getIndicativePrice(
  anchor: AnchorConfig,
  req: Sep38QuoteRequest,
  deps: Sep38Deps = {}
): Promise<Sep38Price> {
  const amount = req.amount.trim();
  if (!isValidAmount(amount)) {
    throw new AnchorError(
      "invalid_request",
      "Enter a positive amount with at most 7 decimal places first."
    );
  }
  const url = new URL(`${quoteServerBase(anchor)}/price`);
  const onChain = anchorAssetId(req.asset);
  const offChain = offChainAssetId(anchor);
  if (req.direction === "deposit") {
    url.searchParams.set("sell_asset", offChain);
    url.searchParams.set("buy_asset", onChain);
    url.searchParams.set("buy_amount", amount);
  } else {
    url.searchParams.set("sell_asset", onChain);
    url.searchParams.set("buy_asset", offChain);
    url.searchParams.set("sell_amount", amount);
  }
  url.searchParams.set("context", "sep24");

  const raw = await fetchSep38Json(
    url,
    {
      method: "GET",
      headers: buildHeaders(req.authToken ?? deps.authToken),
      signal: deps.signal,
    },
    deps.fetchFn ?? fetch
  );
  const price = parseDecimal(raw.price);
  const sellAmount = parseDecimal(raw.sell_amount);
  const buyAmount = parseDecimal(raw.buy_amount);
  if (!price || !sellAmount || !buyAmount) {
    throw new AnchorError(
      "invalid_response",
      "The anchor's indicative price was missing amounts Nyx could verify."
    );
  }
  return {
    price,
    totalPrice: parseDecimal(raw.total_price),
    sellAmount,
    buyAmount,
    fee: parseFee(raw.fee),
    indicative: true,
  };
}

function parseDecimal(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return String(value);
  }
  if (typeof value === "string" && isValidAmount(value.trim())) return value.trim();
  return undefined;
}

/**
 * Fetch one indicative SEP-38 quote for an allowlisted anchor. The request
 * is a POST to the allowlisted quote server only, refuses redirects, and the
 * response is shape-checked; failures surface as safe, plain-language text.
 */
export async function getIndicativeQuote(
  anchor: AnchorConfig,
  req: Sep38QuoteRequest,
  deps: Sep38Deps = {}
): Promise<Sep38Quote> {
  const url = quoteUrl(anchor);
  if (!req.asset || !req.asset.code) {
    throw new AnchorError("invalid_request", "Choose an asset first.");
  }
  const amount = req.amount.trim();
  if (!isValidAmount(amount)) {
    throw new AnchorError(
      "invalid_request",
      "Enter a positive amount with at most 7 decimal places first."
    );
  }

  const onChain = anchorAssetId(req.asset);
  const offChain = offChainAssetId(anchor);
  const body: Record<string, string> =
    req.direction === "deposit"
      ? {
          sell_asset: offChain,
          buy_asset: onChain,
          buy_amount: amount,
          context: "sep24",
        }
      : {
          sell_asset: onChain,
          buy_asset: offChain,
          sell_amount: amount,
          context: "sep24",
        };

  const raw = await fetchSep38Json(
    url,
    {
      method: "POST",
      headers: buildHeaders(req.authToken ?? deps.authToken, true),
      body: JSON.stringify(body),
      signal: deps.signal,
    },
    deps.fetchFn ?? fetch
  );

  const price = parseDecimal(raw.price);
  const sellAmount = parseDecimal(raw.sell_amount);
  const buyAmount = parseDecimal(raw.buy_amount);
  if (!price || !sellAmount || !buyAmount) {
    throw new AnchorError(
      "invalid_response",
      "The anchor's quote was missing amounts Nyx could verify."
    );
  }

  let expiresAt: string | undefined;
  if (typeof raw.expires_at === "string") {
    const parsedExpiry = Date.parse(raw.expires_at);
    if (!Number.isNaN(parsedExpiry)) expiresAt = new Date(parsedExpiry).toISOString();
  }
  const id =
    typeof raw.id === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(raw.id)
      ? raw.id
      : undefined;

  return {
    id,
    sellAsset: typeof raw.sell_asset === "string" ? raw.sell_asset : body.sell_asset,
    buyAsset: typeof raw.buy_asset === "string" ? raw.buy_asset : body.buy_asset,
    price,
    totalPrice: parseDecimal(raw.total_price),
    fee: parseFee(raw.fee),
    sellAmount,
    buyAmount,
    expiresAt,
    indicative: true,
  };
}

/**
 * Anchor-agnostic comparison across allowlisted anchors with neutral ordering
 * (preserves input allowlist order) and per-anchor failure isolation.
 */
export async function compareIndicativeQuotes(
  anchors: AnchorConfig[],
  req: Sep38QuoteRequest,
  deps: Sep38Deps = {}
): Promise<Sep38ComparisonEntry[]> {
  return Promise.all(
    anchors.map(async (anchor): Promise<Sep38ComparisonEntry> => {
      try {
        const quote = await getIndicativeQuote(anchor, req, deps);
        return { anchorId: anchor.id, anchorName: anchor.name, status: "ok", quote };
      } catch (err) {
        return {
          anchorId: anchor.id,
          anchorName: anchor.name,
          status: "error",
          error:
            err instanceof Error
              ? err.message
              : "Could not fetch an indicative quote from this anchor.",
        };
      }
    })
  );
}

/** Whether a quote's expiry timestamp is in the past at `nowMs`. */
export function isQuoteExpired(quote: Sep38Quote, nowMs: number = Date.now()): boolean {
  if (!quote.expiresAt) return false;
  const expires = Date.parse(quote.expiresAt);
  return !Number.isNaN(expires) && expires <= nowMs;
}
