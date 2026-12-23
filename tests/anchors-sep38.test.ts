import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

import {
  SEP38_DRAFT_LABEL,
  anchorAssetId,
  compareIndicativeQuotes,
  getIndicativePrice,
  getIndicativePrices,
  getIndicativeQuote,
  getSep38Info,
  isQuoteExpired,
  offChainAssetId,
  type Sep38Quote,
} from "../lib/anchors/sep38";
import type { AnchorConfig } from "../lib/anchors/sep24";
import { AnchorQuote } from "../components/AnchorQuote";
import { MOCK_ASSET_ISSUER } from "./fixtures/anchors/constants";

const TEST_ANCHOR: AnchorConfig = {
  id: "practice-anchor",
  name: "Practice Anchor",
  homeDomain: "anchor.example.test",
  transferServerSep24: "https://anchor.example.test/sep24",
  webAuthEndpoint: "https://anchor.example.test/auth",
  signingKey: MOCK_ASSET_ISSUER,
  quoteServer: "https://anchor.example.test/sep38",
  offChainAsset: "iso4217:USD",
  assets: [{ code: "USDTEST", issuer: MOCK_ASSET_ISSUER }],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("SEP-38 indicative quotes (#60)", () => {
  it("formats asset identifiers and defaults off-chain asset safely", () => {
    expect(anchorAssetId({ code: "USDTEST", issuer: MOCK_ASSET_ISSUER })).toBe(
      `stellar:USDTEST:${MOCK_ASSET_ISSUER}`
    );
    expect(anchorAssetId({ code: "XLM" })).toBe("stellar:XLM");
    expect(offChainAssetId(TEST_ANCHOR)).toBe("iso4217:USD");
    expect(offChainAssetId({ ...TEST_ANCHOR, offChainAsset: "invalid value!" })).toBe(
      "iso4217:USD"
    );
  });

  it("fetches and normalises deposit and withdraw indicative quotes", async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({
        id: "draft_quote_001",
        price: "1.02",
        sell_amount: "102.00",
        buy_amount: "100.00",
        expires_at: "2027-01-01T00:05:00Z",
      })
    );

    const deposit = await getIndicativeQuote(
      TEST_ANCHOR,
      { direction: "deposit", asset: TEST_ANCHOR.assets[0], amount: "100" },
      { fetchFn: fetchFn as unknown as typeof fetch }
    );
    expect(deposit).toEqual({
      id: "draft_quote_001",
      sellAsset: "iso4217:USD",
      buyAsset: `stellar:USDTEST:${MOCK_ASSET_ISSUER}`,
      price: "1.02",
      totalPrice: undefined,
      fee: undefined,
      sellAmount: "102.00",
      buyAmount: "100.00",
      expiresAt: "2027-01-01T00:05:00.000Z",
      indicative: true,
    });

    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe("https://anchor.example.test/sep38/quote");
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    expect(JSON.parse(String(init?.body))).toEqual({
      sell_asset: "iso4217:USD",
      buy_asset: `stellar:USDTEST:${MOCK_ASSET_ISSUER}`,
      buy_amount: "100",
      context: "sep24",
    });

    await getIndicativeQuote(
      TEST_ANCHOR,
      { direction: "withdraw", asset: TEST_ANCHOR.assets[0], amount: "50" },
      { fetchFn: fetchFn as unknown as typeof fetch }
    );
    const [, withdrawInit] = fetchFn.mock.calls[1]!;
    expect(JSON.parse(String(withdrawInit?.body))).toEqual({
      sell_asset: `stellar:USDTEST:${MOCK_ASSET_ISSUER}`,
      buy_asset: "iso4217:USD",
      sell_amount: "50",
      context: "sep24",
    });
  });

  it("rejects missing quote server, unsafe URLs, invalid amounts, and malformed payloads", async () => {
    await expect(
      getIndicativeQuote(
        { ...TEST_ANCHOR, quoteServer: undefined },
        { direction: "deposit", asset: TEST_ANCHOR.assets[0], amount: "10" }
      )
    ).rejects.toMatchObject({ code: "sep38_unavailable" });

    await expect(
      getIndicativeQuote(
        { ...TEST_ANCHOR, quoteServer: "http://anchor.example.test/sep38" },
        { direction: "deposit", asset: TEST_ANCHOR.assets[0], amount: "10" }
      )
    ).rejects.toMatchObject({ code: "invalid_config" });

    await expect(
      getIndicativeQuote(
        { ...TEST_ANCHOR, quoteServer: "https://user:pass@anchor.example.test/sep38" },
        { direction: "deposit", asset: TEST_ANCHOR.assets[0], amount: "10" }
      )
    ).rejects.toMatchObject({ code: "invalid_config" });

    await expect(
      getIndicativeQuote(TEST_ANCHOR, {
        direction: "deposit",
        asset: TEST_ANCHOR.assets[0],
        amount: "0",
      })
    ).rejects.toMatchObject({ code: "invalid_request" });

    await expect(
      getIndicativeQuote(
        TEST_ANCHOR,
        { direction: "deposit", asset: TEST_ANCHOR.assets[0], amount: "10" },
        {
          fetchFn: vi.fn(async () =>
            jsonResponse({ price: "1.0" })
          ) as unknown as typeof fetch,
        }
      )
    ).rejects.toMatchObject({ code: "invalid_response" });

    await expect(
      getIndicativeQuote(
        TEST_ANCHOR,
        { direction: "deposit", asset: TEST_ANCHOR.assets[0], amount: "10" },
        { fetchFn: vi.fn(async () => jsonResponse(["bad"])) as unknown as typeof fetch }
      )
    ).rejects.toMatchObject({ code: "invalid_response" });

    await expect(
      getIndicativeQuote(
        TEST_ANCHOR,
        { direction: "deposit", asset: TEST_ANCHOR.assets[0], amount: "10" },
        {
          fetchFn: vi.fn(async () =>
            jsonResponse({ error: "pair unavailable" }, 400)
          ) as unknown as typeof fetch,
        }
      )
    ).rejects.toMatchObject({ code: "anchor_error", message: "pair unavailable" });

    await expect(
      getIndicativeQuote(
        TEST_ANCHOR,
        { direction: "deposit", asset: TEST_ANCHOR.assets[0], amount: "10" },
        {
          fetchFn: vi.fn(async () => {
            throw new TypeError("network down");
          }) as unknown as typeof fetch,
        }
      )
    ).rejects.toMatchObject({ code: "network" });
  });

  it("enforces quote expiry boundaries accurately", () => {
    const expiresAt = "2026-12-23T12:00:00.000Z";
    const quote: Sep38Quote = {
      price: "1.00",
      sellAmount: "10.00",
      buyAmount: "10.00",
      expiresAt,
      indicative: true,
    };
    const atExpiry = Date.parse(expiresAt);
    expect(isQuoteExpired(quote, atExpiry - 1)).toBe(false);
    expect(isQuoteExpired(quote, atExpiry)).toBe(true);
    expect(isQuoteExpired(quote, atExpiry + 5_000)).toBe(true);
    expect(isQuoteExpired({ ...quote, expiresAt: undefined }, atExpiry)).toBe(false);
  });

  it("always renders indicative draft-standard labelling in AnchorQuote", () => {
    const unavailableHtml = renderToStaticMarkup(
      createElement(AnchorQuote, {
        quote: null,
        loading: false,
        error: null,
        asset: TEST_ANCHOR.assets[0],
        quoteAvailable: false,
        canRequest: false,
        onRequest: () => {},
      })
    );
    expect(unavailableHtml).toContain(SEP38_DRAFT_LABEL);

    const expiredHtml = renderToStaticMarkup(
      createElement(AnchorQuote, {
        quote: {
          price: "1.02",
          sellAmount: "102.00",
          buyAmount: "100.00",
          fee: { total: "2.00", asset: "iso4217:USD" },
          expiresAt: "2020-01-01T00:00:00.000Z",
          indicative: true,
        },
        loading: false,
        error: null,
        asset: TEST_ANCHOR.assets[0],
        quoteAvailable: true,
        canRequest: true,
        onRequest: () => {},
      })
    );
    expect(expiredHtml).toContain(SEP38_DRAFT_LABEL);
    expect(expiredHtml).toContain("draft standard");
    expect(expiredHtml).toContain("has expired");
    expect(expiredHtml).toContain("2.00 iso4217:USD");
  });

  it("supports GET /info, /prices, /price with optional SEP-10 auth and isolates comparison failures", async () => {
    const infoFetch = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({
        assets: [{ asset: "iso4217:USD", country_codes: ["USA"] }],
      })
    );
    const info = await getSep38Info(TEST_ANCHOR, {
      fetchFn: infoFetch as unknown as typeof fetch,
      authToken: "sep10.jwt.token",
    });
    expect(info.assets[0].asset).toBe("iso4217:USD");
    const [, infoInit] = infoFetch.mock.calls[0]!;
    expect((infoInit?.headers as Record<string, string>).Authorization).toBe(
      "Bearer sep10.jwt.token"
    );

    const prices = await getIndicativePrices(
      TEST_ANCHOR,
      { sellAsset: "iso4217:USD", sellAmount: "100" },
      {
        fetchFn: vi.fn(async () =>
          jsonResponse({
            buy_assets: [
              {
                asset: `stellar:USDTEST:${MOCK_ASSET_ISSUER}`,
                price: "1.01",
                decimals: 7,
              },
            ],
          })
        ) as unknown as typeof fetch,
      }
    );
    expect(prices).toEqual([
      { buyAsset: `stellar:USDTEST:${MOCK_ASSET_ISSUER}`, price: "1.01", decimals: 7 },
    ]);

    const price = await getIndicativePrice(
      TEST_ANCHOR,
      { direction: "deposit", asset: TEST_ANCHOR.assets[0], amount: "100" },
      {
        fetchFn: vi.fn(async () =>
          jsonResponse({
            total_price: "1.02",
            price: "1.00",
            sell_amount: "102.00",
            buy_amount: "100.00",
            fee: { total: "2.00", asset: "iso4217:EUR" },
          })
        ) as unknown as typeof fetch,
      }
    );
    expect(price.indicative).toBe(true);
    expect(price.fee).toEqual({ total: "2.00", asset: "iso4217:EUR" });

    const secondAnchor: AnchorConfig = {
      ...TEST_ANCHOR,
      id: "second-anchor",
      name: "Second Anchor",
      quoteServer: undefined,
    };
    const comparison = await compareIndicativeQuotes(
      [TEST_ANCHOR, secondAnchor],
      { direction: "deposit", asset: TEST_ANCHOR.assets[0], amount: "100" },
      {
        fetchFn: vi.fn(async () =>
          jsonResponse({
            price: "1.01",
            sell_amount: "101.00",
            buy_amount: "100.00",
          })
        ) as unknown as typeof fetch,
      }
    );
    expect(comparison).toHaveLength(2);
    expect(comparison[0].status).toBe("ok");
    expect(comparison[1].status).toBe("error");
  });
});
