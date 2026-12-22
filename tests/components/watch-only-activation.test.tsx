// @vitest-environment jsdom
import { createElement } from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addWatchOnlyEntry } from "../../lib/wallet/storage";
import { saveSendDraft, SEND_DRAFT_STORAGE_KEY } from "../../lib/stellar/draft";
import { stellarConfig } from "../../lib/stellar/config";
import { createHarness, flush, type Harness } from "./helpers";

/**
 * Watch-only account activation through the real WalletProvider (issue #32).
 *
 * Selecting a watch-only entry must route account reads to its public key,
 * keep the owned key available for switching back, and hard-block signing at
 * the provider boundary even if a component bypasses the disabled UI.
 */

const OWNED_KEY = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const WATCH_KEY = "GCDNJUBQSX7AJWLJACMJ7I4BC3Z47BQUTMHEICZLE6MU4KQBRYG5JY6B";
const UNKNOWN_KEY = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ";

const mocks = vi.hoisted(() => ({
  unlocked: true,
  loadAccount: vi.fn(),
  signTransactionXdr: vi.fn(() => "signed-xdr"),
  submitSignedTransaction: vi.fn(async (_xdr: string) => "hash-1"),
  logoutWallet: vi.fn(),
}));

vi.mock("../../lib/wallet/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/wallet/storage")>();
  return {
    ...actual,
    inspectStoredWallet: () =>
      ({ state: "valid", keystore: {} }) as ReturnType<typeof actual.inspectStoredWallet>,
  };
});

vi.mock("../../lib/wallet/session", () => ({
  getPublicKey: () => (mocks.unlocked ? OWNED_KEY : null),
  isUnlocked: () => mocks.unlocked,
  lockSession: vi.fn(),
  signTransactionXdr: mocks.signTransactionXdr,
  startSessionWatchers: () => () => {},
  subscribeSession: () => () => {},
}));

vi.mock("../../lib/wallet/wallet", () => ({
  logoutWallet: mocks.logoutWallet,
}));

vi.mock("../../lib/stellar/account", () => ({
  loadAccount: (address: string) => mocks.loadAccount(address),
  getBalances: (account: { account_id: string }) => [
    {
      assetCode: "native",
      total: account.account_id === WATCH_KEY ? "77" : "100",
      available: "50",
      sellingLiabilities: "0",
      buyingLiabilities: "0",
    },
  ],
  getReserveInfo: () => ({
    baseReserveXlm: "1",
    perEntryReserveXlm: "0.5",
    subentryCount: 0,
    totalReserved: "1",
    estimated: false,
  }),
  AccountNotFundedError: class AccountNotFundedError extends Error {},
}));

vi.mock("../../lib/stellar/reserves", () => ({
  fetchNetworkReserveParams: vi.fn(async () => ({
    baseReserveStroops: 5_000_000n,
    estimated: false,
  })),
}));

vi.mock("../../lib/stellar/payments", () => ({
  submitSignedTransaction: (xdr: string) => mocks.submitSignedTransaction(xdr),
}));

vi.mock("../../lib/stellar/watcher", () => ({
  createHorizonTransport: () => ({}),
  createLocalStorageCursorStore: () => ({ remove: () => {} }),
  eventDedupeKey: (event: unknown) => JSON.stringify(event),
  WatcherRegistry: class {
    acquire() {
      return {
        setPaused: () => {},
        watcher: { pollNow: async () => {} },
        release: () => {},
      };
    }
  },
}));

import { WalletProvider, useWallet } from "../../components/WalletProvider";

type WalletValue = ReturnType<typeof useWallet>;
let captured: WalletValue | null = null;

function Probe() {
  // Test probe: capturing the context value is the point of this component.
  // eslint-disable-next-line react-hooks/globals
  captured = useWallet();
  return createElement("div", null, `key:${captured.publicKey ?? "none"}`);
}

let h: Harness;

beforeEach(() => {
  localStorage.clear();
  mocks.unlocked = true;
  mocks.loadAccount.mockReset().mockImplementation(async (address: string) => ({
    account_id: address,
    sequence: "1",
    balances: [],
  }));
  mocks.signTransactionXdr.mockClear();
  mocks.submitSignedTransaction.mockClear();
  mocks.logoutWallet.mockClear();
  captured = null;
  h = createHarness();
});

afterEach(async () => {
  await h.unmount();
});

async function renderProvider() {
  await h.render(createElement(WalletProvider, null, createElement(Probe)));
  await flush();
  await flush();
}

describe("watch-only account activation", () => {
  it("selecting an entry makes its public key active for reads and can switch back", async () => {
    addWatchOnlyEntry(
      { publicKey: WATCH_KEY, label: "Treasury" },
      { ownedPublicKey: OWNED_KEY }
    );
    await renderProvider();

    expect(captured?.publicKey).toBe(OWNED_KEY);
    expect(captured?.ownedPublicKey).toBe(OWNED_KEY);
    expect(captured?.watchOnly).toBe(false);
    expect(captured?.balances[0]?.total).toBe("100");
    mocks.loadAccount.mockClear();

    await act(async () => {
      captured?.selectWatchOnlyAccount(WATCH_KEY);
    });
    await flush();
    await flush();

    expect(captured?.publicKey).toBe(WATCH_KEY);
    expect(captured?.ownedPublicKey).toBe(OWNED_KEY);
    expect(captured?.watchOnly).toBe(true);
    expect(captured?.accountLabel).toBe("Treasury");
    expect(mocks.loadAccount).toHaveBeenCalledWith(WATCH_KEY);
    expect(captured?.balances[0]?.total).toBe("77");

    // An unknown key is ignored and cannot become active.
    await act(async () => {
      captured?.selectWatchOnlyAccount(UNKNOWN_KEY);
    });
    expect(captured?.publicKey).toBe(WATCH_KEY);

    await act(async () => {
      captured?.selectWatchOnlyAccount(null);
    });
    await flush();
    await flush();

    expect(captured?.publicKey).toBe(OWNED_KEY);
    expect(captured?.watchOnly).toBe(false);
    expect(captured?.balances[0]?.total).toBe("100");
  });

  it("signing is impossible while a watch-only account is active", async () => {
    addWatchOnlyEntry({ publicKey: WATCH_KEY }, { ownedPublicKey: OWNED_KEY });
    await renderProvider();

    await act(async () => {
      captured?.selectWatchOnlyAccount(WATCH_KEY);
    });
    await flush();
    await flush();

    const fakeTx = { toXdr: () => "unsigned-xdr" } as never;
    await expect(captured!.signAndSubmit(fakeTx)).rejects.toThrow(/watch-only/i);
    expect(mocks.signTransactionXdr).not.toHaveBeenCalled();
    expect(mocks.submitSignedTransaction).not.toHaveBeenCalled();

    // The owned account still signs normally after switching back.
    await act(async () => {
      captured?.selectWatchOnlyAccount(null);
    });
    await flush();
    await flush();
    await expect(captured!.signAndSubmit(fakeTx)).resolves.toBe("hash-1");
    expect(mocks.signTransactionXdr).toHaveBeenCalledTimes(1);
    expect(mocks.submitSignedTransaction).toHaveBeenCalledTimes(1);
  });

  it("switching to a watch-only account clears a half-filled send draft", async () => {
    addWatchOnlyEntry({ publicKey: WATCH_KEY }, { ownedPublicKey: OWNED_KEY });
    await renderProvider();

    saveSendDraft(
      {
        network: stellarConfig.name,
        account: OWNED_KEY,
        destination: WATCH_KEY,
        assetCode: "native",
        amount: "12.5",
        memoType: "none",
        memoValue: "",
        tabId: "tab-1",
      },
      { revision: 1 }
    );
    expect(localStorage.getItem(SEND_DRAFT_STORAGE_KEY)).not.toBeNull();

    await act(async () => {
      captured?.selectWatchOnlyAccount(WATCH_KEY);
    });
    await flush();
    await flush();

    expect(localStorage.getItem(SEND_DRAFT_STORAGE_KEY)).toBeNull();
  });
});
