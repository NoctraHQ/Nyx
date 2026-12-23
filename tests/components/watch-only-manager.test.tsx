// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WatchOnlyManager } from "../../components/WatchOnlyManager";
import { addWatchOnlyEntry, loadWatchOnlyEntries, removeWatchOnlyEntry } from "../../lib/wallet/wallet";
import { click, createHarness, type Harness } from "./helpers";

/**
 * WatchOnlyManager activation controls (issue #32): entries are listed, the
 * View action selects a key, and the active entry is marked and switchable.
 */

const OWNED_KEY = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const WATCH_KEY = "GCDNJUBQSX7AJWLJACMJ7I4BC3Z47BQUTMHEICZLE6MU4KQBRYG5JY6B";

const mocks = vi.hoisted(() => ({
  selectWatchOnlyAccount: vi.fn(),
}));

let wallet: Record<string, unknown>;
vi.mock("../../components/WalletProvider", () => ({
  useWallet: () => wallet,
}));

let h: Harness;
beforeEach(() => {
  localStorage.clear();
  addWatchOnlyEntry(
    { publicKey: WATCH_KEY, label: "Treasury" },
    { ownedPublicKey: OWNED_KEY }
  );
  mocks.selectWatchOnlyAccount.mockClear();
  wallet = {
    publicKey: OWNED_KEY,
    ownedPublicKey: OWNED_KEY,
    watchOnly: false,
    walletStatus: "unlocked",
    selectWatchOnlyAccount: mocks.selectWatchOnlyAccount,
    watchOnlyEntries: loadWatchOnlyEntries(),
    addWatchOnly: (e: { publicKey: string; label?: string }) => {
      addWatchOnlyEntry(e, { ownedPublicKey: OWNED_KEY });
      (wallet.watchOnlyEntries as unknown[]).splice(0, Infinity, ...loadWatchOnlyEntries());
    },
    removeWatchOnly: (k: string) => {
      const r = removeWatchOnlyEntry(k);
      (wallet.watchOnlyEntries as unknown[]).splice(0, Infinity, ...loadWatchOnlyEntries());
      return r;
    },
  };
  h = createHarness();
});

afterEach(async () => {
  await h.unmount();
});

describe("WatchOnlyManager", () => {
  it("View selects the watch-only public key", async () => {
    await h.render(<WatchOnlyManager />);
    expect(h.text()).toContain("Treasury");
    await click(h.button("View"));
    expect(mocks.selectWatchOnlyAccount).toHaveBeenCalledWith(WATCH_KEY);
  });

  it("marks the active entry and offers switching back to the owned account", async () => {
    wallet = {
      ...wallet,
      publicKey: WATCH_KEY,
      watchOnly: true,
    };
    await h.render(<WatchOnlyManager />);
    expect(h.text()).toContain("Viewing a watch-only account");
    const viewing = h.button("Viewing");
    expect(viewing.disabled).toBe(true);
    await click(h.button("Switch to my account"));
    expect(mocks.selectWatchOnlyAccount).toHaveBeenCalledWith(null);
  });

  it("disables View while the owned wallet is locked", async () => {
    wallet = { ...wallet, walletStatus: "locked" };
    await h.render(<WatchOnlyManager />);
    expect(h.text()).toContain("Unlock your wallet to view a watched account.");
    expect(h.button("View").disabled).toBe(true);
  });

  it("removing the active entry returns to the owned account", async () => {
    wallet = { ...wallet, publicKey: WATCH_KEY, watchOnly: true };
    await h.render(<WatchOnlyManager />);
    await click(h.button("Remove"));
    expect(mocks.selectWatchOnlyAccount).toHaveBeenCalledWith(null);
    expect(h.text()).toContain("No watch-only accounts yet.");
  });
});
