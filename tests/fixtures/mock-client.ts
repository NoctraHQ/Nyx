import {
  createFeeStats,
  createHistoryPage,
  createHorizonAccount,
  createHorizonError,
  createPaymentOperation,
  createResultCodeError,
  HORIZON_FIXTURE_ACCOUNT,
  HORIZON_FIXTURE_COUNTERPARTY,
  HORIZON_FIXTURE_ISSUER,
  issuedBalance,
  nativeBalance,
  type HorizonAccountFixture,
  type HorizonChangeTrustFixture,
  type HorizonCreateAccountFixture,
  type HorizonFeeStatsFixture,
  type HorizonHistoryPageFixture,
  type HorizonPaymentFixture,
} from "./horizon";

type HorizonOperationFixture =
  HorizonPaymentFixture | HorizonCreateAccountFixture | HorizonChangeTrustFixture;

export interface MockHorizonScenario {
  account?: HorizonAccountFixture;
  accountErrorStatus?: number;
  paymentPages?: Record<string, HorizonPaymentFixture[]>;
  operationPages?: Record<string, HorizonOperationFixture[]>;
  transactionMemos?: Record<string, string>;
  feeStats?: HorizonFeeStatsFixture;
  submitError?: Error;
  latencyMs?: number;
}

interface CollectionBuilder<T extends { paging_token: string }> {
  forAccount(accountId: string): CollectionBuilder<T>;
  limit(count: number): CollectionBuilder<T>;
  order(direction: "asc" | "desc"): CollectionBuilder<T>;
  cursor(cursor: string): CollectionBuilder<T>;
  call(): Promise<HorizonHistoryPageFixture<T>>;
}

export interface MockHorizonClient {
  accounts(): {
    accountId(accountId: string): { call(): Promise<HorizonAccountFixture> };
  };
  payments(): CollectionBuilder<HorizonPaymentFixture>;
  operations(): CollectionBuilder<HorizonOperationFixture>;
  transactions(): {
    transaction(hash: string): {
      call(): Promise<{ memo: string; memo_type: string }>;
    };
  };
  feeStats(): Promise<HorizonFeeStatsFixture>;
  ledgers(): {
    order(direction: "asc" | "desc"): {
      limit(count: number): {
        call(): Promise<{
          records: Array<{ sequence: number; base_reserve_in_stroops: number }>;
        }>;
      };
    };
  };
  submitTransaction(transaction: unknown): Promise<{ hash: string }>;
}

/** Reusable, explicit scenarios. Combine or spread one to make a variation. */
export const horizonScenarios = {
  emptyAccount: {
    account: createHorizonAccount({
      subentry_count: 0,
      balances: [nativeBalance("1.0000000")],
    }),
    paymentPages: { "": [] },
  },
  fundedAccount: {
    account: createHorizonAccount(),
  },
  unfundedAccount: {
    accountErrorStatus: 404,
  },
  multiAssetAccount: {
    account: createHorizonAccount({
      subentry_count: 3,
      balances: [
        nativeBalance("250.0000000"),
        issuedBalance("USDC", HORIZON_FIXTURE_ISSUER, "50.0000000"),
        issuedBalance("LONGASSET123", HORIZON_FIXTURE_COUNTERPARTY, "12.3456789"),
      ],
    }),
  },
  paginatedHistory: {
    paymentPages: {
      "": [
        createPaymentOperation({
          id: "2001",
          paging_token: "2001",
          from: HORIZON_FIXTURE_ACCOUNT,
          to: HORIZON_FIXTURE_COUNTERPARTY,
        }),
      ],
      "2001": [
        createPaymentOperation({
          id: "1999",
          paging_token: "1999",
          from: HORIZON_FIXTURE_COUNTERPARTY,
          to: HORIZON_FIXTURE_ACCOUNT,
        }),
      ],
    },
  },
  failingHorizon: {
    accountErrorStatus: 503,
  },
  rateLimited: {
    accountErrorStatus: 429,
  },
  resultCodeFailure: {
    submitError: createResultCodeError("tx_failed", ["op_no_trust_line"]),
  },
  slowResponse: {
    latencyMs: 100,
  },
} satisfies Record<string, MockHorizonScenario>;

/** Build a small Horizon-shaped client for unit and component tests. */
export function createMockHorizonClient(
  scenario: MockHorizonScenario = horizonScenarios.fundedAccount
): MockHorizonClient {
  const latencyMs = scenario.latencyMs ?? 0;
  const respond = async <T>(value: T): Promise<T> => {
    if (latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, latencyMs));
    }
    return value;
  };

  const collection = <T extends { paging_token: string }>(
    source: Record<string, T[]> | undefined
  ): CollectionBuilder<T> => {
    let cursor = "";
    const builder: CollectionBuilder<T> = {
      forAccount: () => builder,
      limit: () => builder,
      order: () => builder,
      cursor: (value) => {
        cursor = value;
        return builder;
      },
      call: async () => {
        const records = source?.[cursor] ?? [];
        const nextToken = records.at(-1)?.paging_token;
        const page = createHistoryPage(records, {
          nextHref:
            nextToken && source?.[nextToken]
              ? `https://horizon-testnet.stellar.org/operations?cursor=${nextToken}`
              : undefined,
        });
        return respond(page);
      },
    };
    return builder;
  };

  return {
    accounts: () => ({
      accountId: () => ({
        call: async () => {
          if (scenario.accountErrorStatus !== undefined) {
            throw await respond(createHorizonError(scenario.accountErrorStatus));
          }
          return respond(scenario.account ?? createHorizonAccount());
        },
      }),
    }),
    payments: () => collection(scenario.paymentPages),
    operations: () => collection(scenario.operationPages),
    transactions: () => ({
      transaction: (hash) => ({
        call: async () =>
          respond({
            memo: scenario.transactionMemos?.[hash] ?? "none",
            memo_type: scenario.transactionMemos?.[hash] ? "text" : "none",
          }),
      }),
    }),
    feeStats: async () => respond(scenario.feeStats ?? createFeeStats()),
    ledgers: () => ({
      order: () => ({
        limit: () => ({
          call: async () =>
            respond({
              records: [{ sequence: 123456, base_reserve_in_stroops: 5_000_000 }],
            }),
        }),
      }),
    }),
    submitTransaction: async () => {
      if (scenario.submitError) throw await respond(scenario.submitError);
      return respond({ hash: "d4".repeat(32) });
    },
  };
}
