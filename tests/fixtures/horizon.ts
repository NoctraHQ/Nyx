import { Horizon, StrKey } from "@stellar/stellar-sdk";

/** JSON fields from the SDK's hydrated Horizon account record. */
export type HorizonAccountFixture = Pick<
  Horizon.ServerApi.AccountRecord,
  | "id"
  | "account_id"
  | "sequence"
  | "subentry_count"
  | "num_sponsoring"
  | "num_sponsored"
  | "signers"
> & { balances: HorizonBalanceFixture[] };

export interface HorizonBalanceFixture {
  asset_type: Horizon.ServerApi.AccountRecord["balances"][number]["asset_type"];
  balance: string;
  asset_code?: string;
  asset_issuer?: string;
  liquidity_pool_id?: string;
  limit?: string;
  buying_liabilities?: string;
  selling_liabilities?: string;
}

interface OperationFixtureBase {
  id: Horizon.ServerApi.OperationRecord["id"];
  paging_token: Horizon.ServerApi.OperationRecord["paging_token"];
  type: Horizon.ServerApi.OperationRecord["type"];
  type_i: Horizon.ServerApi.OperationRecord["type_i"];
  created_at: Horizon.ServerApi.OperationRecord["created_at"];
  transaction_hash: Horizon.ServerApi.OperationRecord["transaction_hash"];
  transaction_successful: Horizon.ServerApi.OperationRecord["transaction_successful"];
  source_account: Horizon.ServerApi.OperationRecord["source_account"];
}

export interface HorizonPaymentFixture extends OperationFixtureBase {
  type: Horizon.ServerApi.PaymentOperationRecord["type"];
  type_contains: string;
  from: string;
  to: string;
  asset_type: Horizon.ServerApi.PaymentOperationRecord["asset_type"];
  asset_code?: string;
  asset_issuer?: string;
  amount: string;
}

export interface HorizonCreateAccountFixture extends OperationFixtureBase {
  type: Horizon.ServerApi.CreateAccountOperationRecord["type"];
  type_i: Horizon.ServerApi.CreateAccountOperationRecord["type_i"];
  account: string;
  funder: string;
  starting_balance: string;
}

export interface HorizonChangeTrustFixture extends OperationFixtureBase {
  type: Horizon.ServerApi.ChangeTrustOperationRecord["type"];
  type_i: Horizon.ServerApi.ChangeTrustOperationRecord["type_i"];
  asset_type: Horizon.ServerApi.ChangeTrustOperationRecord["asset_type"];
  asset_code: string;
  asset_issuer: string;
  trustor: string;
  limit: string;
}

export interface HorizonHistoryPageFixture<T> {
  records: T[];
  _links: {
    self: { href: string };
    next?: { href: string };
  };
}

export interface HorizonProblemFixture {
  type: string;
  title: string;
  status: number;
  detail: string;
  extras?: {
    result_codes?: {
      transaction?: string;
      operations?: string[];
    };
  };
}

export interface HorizonFeeDistributionFixture {
  min: string;
  mode: string;
  max: string;
  p10: string;
  p20: string;
  p30: string;
  p40: string;
  p50: string;
  p60: string;
  p70: string;
  p80: string;
  p90: string;
  p95: string;
  p99: string;
}

export interface HorizonFeeStatsFixture {
  last_ledger: string;
  last_ledger_base_fee: string;
  ledger_capacity_usage: string;
  fee_charged: HorizonFeeDistributionFixture;
  max_fee: HorizonFeeDistributionFixture;
}

/** Stable, public-only addresses derived from fixed bytes; no secret is kept. */
export const HORIZON_FIXTURE_ACCOUNT = StrKey.encodeEd25519PublicKey(
  new Uint8Array(32).fill(1)
);
export const HORIZON_FIXTURE_ISSUER = StrKey.encodeEd25519PublicKey(
  new Uint8Array(32).fill(2)
);
export const HORIZON_FIXTURE_COUNTERPARTY = StrKey.encodeEd25519PublicKey(
  new Uint8Array(32).fill(3)
);

export const HORIZON_UNLIMITED_LIMIT = "922337203685.4775807";
const BASE_TIME = "2026-01-01T00:00:00.000Z";

export function nativeBalance(
  balance = "100.0000000",
  overrides: Partial<HorizonBalanceFixture> = {}
): HorizonBalanceFixture {
  return {
    asset_type: "native" as HorizonBalanceFixture["asset_type"],
    balance,
    buying_liabilities: "0.0000000",
    selling_liabilities: "0.0000000",
    ...overrides,
  };
}

export function issuedBalance(
  assetCode = "USDC",
  assetIssuer = HORIZON_FIXTURE_ISSUER,
  balance = "5.0000000",
  overrides: Partial<HorizonBalanceFixture> = {}
): HorizonBalanceFixture {
  return {
    asset_type: (assetCode.length <= 4
      ? "credit_alphanum4"
      : "credit_alphanum12") as HorizonBalanceFixture["asset_type"],
    asset_code: assetCode,
    asset_issuer: assetIssuer,
    balance,
    limit: HORIZON_UNLIMITED_LIMIT,
    buying_liabilities: "0.0000000",
    selling_liabilities: "0.0000000",
    ...overrides,
  };
}

export function liquidityPoolBalance(
  balance = "1.0000000",
  liquidityPoolId = "d4".repeat(32)
): HorizonBalanceFixture {
  return {
    asset_type: "liquidity_pool_shares" as HorizonBalanceFixture["asset_type"],
    liquidity_pool_id: liquidityPoolId,
    balance,
  };
}

export function createHorizonAccount(
  overrides: Partial<HorizonAccountFixture> = {}
): HorizonAccountFixture {
  const publicKey = overrides.account_id ?? overrides.id ?? HORIZON_FIXTURE_ACCOUNT;
  return {
    id: publicKey,
    account_id: publicKey,
    sequence: "123456789",
    subentry_count: 0,
    num_sponsoring: 0,
    num_sponsored: 0,
    signers: [{ key: publicKey, weight: 1, type: "ed25519_public_key" }],
    balances: [nativeBalance()],
    ...overrides,
  };
}

export function createPaymentOperation(
  overrides: Partial<Omit<HorizonPaymentFixture, "asset_type">> & {
    asset_type?: "native" | "credit_alphanum4" | "credit_alphanum12";
  } = {}
): HorizonPaymentFixture {
  const { asset_type: assetType, ...otherOverrides } = overrides;
  return {
    id: "1001",
    paging_token: "1001",
    type: "payment" as HorizonPaymentFixture["type"],
    type_i: 1 as HorizonPaymentFixture["type_i"],
    type_contains: "payment",
    source_account: HORIZON_FIXTURE_COUNTERPARTY,
    transaction_hash: "a1".repeat(32),
    transaction_successful: true,
    created_at: BASE_TIME,
    from: HORIZON_FIXTURE_COUNTERPARTY,
    to: HORIZON_FIXTURE_ACCOUNT,
    ...otherOverrides,
    asset_type: (assetType ?? "native") as HorizonPaymentFixture["asset_type"],
    amount: overrides.amount ?? "5.0000000",
  };
}

export function createCreateAccountOperation(
  overrides: Partial<HorizonCreateAccountFixture> = {}
): HorizonCreateAccountFixture {
  return {
    id: "1002",
    paging_token: "1002",
    type: "create_account" as HorizonCreateAccountFixture["type"],
    type_i: 0 as HorizonCreateAccountFixture["type_i"],
    source_account: HORIZON_FIXTURE_COUNTERPARTY,
    transaction_hash: "b2".repeat(32),
    transaction_successful: true,
    created_at: BASE_TIME,
    account: HORIZON_FIXTURE_ACCOUNT,
    funder: HORIZON_FIXTURE_COUNTERPARTY,
    starting_balance: "2.0000000",
    ...overrides,
  };
}

export function createChangeTrustOperation(
  overrides: Partial<HorizonChangeTrustFixture> = {}
): HorizonChangeTrustFixture {
  return {
    id: "1003",
    paging_token: "1003",
    type: "change_trust" as HorizonChangeTrustFixture["type"],
    type_i: 6 as HorizonChangeTrustFixture["type_i"],
    source_account: HORIZON_FIXTURE_ACCOUNT,
    transaction_hash: "c3".repeat(32),
    transaction_successful: true,
    created_at: BASE_TIME,
    asset_type: "credit_alphanum4" as HorizonChangeTrustFixture["asset_type"],
    asset_code: "USDC",
    asset_issuer: HORIZON_FIXTURE_ISSUER,
    trustor: HORIZON_FIXTURE_ACCOUNT,
    limit: HORIZON_UNLIMITED_LIMIT,
    ...overrides,
  };
}

export function createHistoryPage<T>(
  records: T[],
  options: { href?: string; nextHref?: string } = {}
): HorizonHistoryPageFixture<T> {
  return {
    records,
    _links: {
      self: { href: options.href ?? "https://horizon-testnet.stellar.org/operations" },
      ...(options.nextHref ? { next: { href: options.nextHref } } : {}),
    },
  };
}

export function createFeeStats(
  baseFee = "100",
  overrides: Partial<HorizonFeeStatsFixture> = {}
): HorizonFeeStatsFixture {
  const distribution: HorizonFeeDistributionFixture = {
    min: baseFee,
    mode: baseFee,
    max: baseFee,
    p10: baseFee,
    p20: baseFee,
    p30: baseFee,
    p40: baseFee,
    p50: baseFee,
    p60: baseFee,
    p70: baseFee,
    p80: baseFee,
    p90: baseFee,
    p95: baseFee,
    p99: baseFee,
  };
  return {
    last_ledger: "123456",
    last_ledger_base_fee: baseFee,
    ledger_capacity_usage: "0.01",
    fee_charged: distribution,
    max_fee: distribution,
    ...overrides,
  };
}

export function createHorizonError(
  status: number,
  overrides: Partial<HorizonProblemFixture> = {}
): Error & { response: { status: number; data: HorizonProblemFixture } } {
  const data: HorizonProblemFixture = {
    type: `https://stellar.org/horizon-errors/${status}`,
    title:
      status === 429
        ? "Rate Limit Exceeded"
        : status === 404
          ? "Resource Missing"
          : "Horizon Error",
    status,
    detail: "Deterministic Horizon fixture error.",
    ...overrides,
  };
  return Object.assign(new Error(data.detail), {
    response: { status, data },
  });
}

export function createResultCodeError(
  transaction: string,
  operations: string[] = []
): Error & { response: { status: number; data: HorizonProblemFixture } } {
  return createHorizonError(400, {
    title: "Transaction Failed",
    extras: { result_codes: { transaction, operations } },
  });
}
