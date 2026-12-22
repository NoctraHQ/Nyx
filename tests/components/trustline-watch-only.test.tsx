// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TrustlineManager } from "../../components/TrustlineManager";
import { click, createHarness, type Harness } from "./helpers";

/**
 * TrustlineManager watch-only read mode (issue #32): it lists the watched
 * account's trustlines using its public key, but every change control is
 * disabled and signing is never called.
 */

const WATCH_KEY = "GCDNJUBQSX7AJWLJACMJ7I4BC3Z47BQUTMHEICZLE6MU4KQBRYG5JY6B";
const ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

const mocks = vi.hoisted(() => ({
  signAndSubmit: vi.fn(async () => "hash-1"),
  refresh: vi.fn(async () => {}),
  useAssetPreferences: vi.fn(),
}));

let wallet: Record<string, unknown>;
vi.mock("../../components/WalletProvider", () => ({
  useWallet: () => wallet,
}));

vi.mock("../../components/useAssetPreferences", () => ({
  useAssetPreferences: (...args: unknown[]) => mocks.useAssetPreferences(...args),
}));

vi.mock("../../components/PriceHistory", () => ({ PriceHistory: () => null }));
vi.mock("../../components/AssetSearch", () => ({ AssetSearch: () => null }));
vi.mock("../../components/TrustlineLimitsDashboard", () => ({
  TrustlineLimitsDashboard: () => null,
}));

vi.mock("../../lib/stellar/asset-metadata", () => ({
  assetMetadataKey: (code: string, issuer: string) => `${code}:${issuer}`,
  loadAssetMetadata: vi.fn(async () => new Map()),
}));

function baseWallet() {
  return {
    publicKey: WATCH_KEY,
    walletStatus: "unlocked",
    account: { sequence: "1" },
    balances: [
      {
        assetCode: "native",
        total: "100",
        available: "98.5",
        sellingLiabilities: "0",
        buyingLiabilities: "0",
      },
      {
        assetCode: "USDC",
        assetIssuer: ISSUER,
        total: "50",
        limit: "1000",
        available: "50",
        sellingLiabilities: "0",
        buyingLiabilities: "0",
      },
    ],
    reserve: {
      baseReserveXlm: "1",
      perEntryReserveXlm: "0.5",
      subentryCount: 1,
      totalReserved: "1.5",
      estimated: false,
    },
    notFunded: false,
    status: "ready",
    error: null,
    fetchedAt: Date.now(),
    refresh: mocks.refresh,
    signAndSubmit: mocks.signAndSubmit,
    friendlyError: (e: unknown) => (e instanceof Error ? e.message : "error"),
    watchOnly: true,
  };
}

let h: Harness;
beforeEach(() => {
  localStorage.clear();
  mocks.signAndSubmit.mockClear();
  mocks.refresh.mockClear();
  mocks.useAssetPreferences.mockReset().mockReturnValue({
    prefs: { pinned: [], hideZero: false },
    togglePin: vi.fn(),
    setHideZero: vi.fn(),
  });
  wallet = baseWallet();
  h = createHarness();
});

afterEach(async () => {
  await h.unmount();
});

describe("TrustlineManager watch-only read mode", () => {
  it("reads trustlines for the watched public key and disables all changes", async () => {
    await h.render(<TrustlineManager />);

    expect(mocks.useAssetPreferences).toHaveBeenCalledWith(WATCH_KEY);
    expect(h.text()).toContain("Existing trustlines");
    expect(h.text()).toContain("USDC");
    expect(h.text()).toContain("50");
    expect(h.text()).toContain("Watch-only account");
    expect(h.text()).toContain("Disabled for watch-only accounts");

    const removeButtons = Array.from(h.container.querySelectorAll("button")).filter(
      (b) => b.textContent?.trim() === "Remove"
    );
    expect(removeButtons).toHaveLength(1);
    expect((removeButtons[0] as HTMLButtonElement).disabled).toBe(true);

    const addButtons = Array.from(h.container.querySelectorAll("button")).filter(
      (b) => b.textContent?.trim() === "Add trustline"
    );
    expect(addButtons.length).toBeGreaterThan(0);
    expect(addButtons.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);

    expect(h.container.querySelectorAll("form")).toHaveLength(0);

    await click(removeButtons[0] as HTMLElement);
    expect(mocks.signAndSubmit).not.toHaveBeenCalled();
  });
});
