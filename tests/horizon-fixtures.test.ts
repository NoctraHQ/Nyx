import { describe, expect, it } from "vitest";

import {
  createChangeTrustOperation,
  createCreateAccountOperation,
  createHorizonAccount,
  createHorizonError,
  createHistoryPage,
  createPaymentOperation,
  createResultCodeError,
  HORIZON_FIXTURE_ACCOUNT,
  HORIZON_FIXTURE_ISSUER,
  issuedBalance,
  nativeBalance,
} from "./fixtures/horizon";
import { createMockHorizonClient, horizonScenarios } from "./fixtures/mock-client";
import { getBalances, type AccountRecord } from "../lib/stellar/account";

describe("Horizon fixture factories", () => {
  it("builds account records with native and issued balances and sequence data", () => {
    const account = createHorizonAccount({
      balances: [
        nativeBalance("10.0000000"),
        issuedBalance("USDC", HORIZON_FIXTURE_ISSUER, "2.5000000"),
      ],
    });

    expect(account.account_id).toBe(HORIZON_FIXTURE_ACCOUNT);
    expect(account.sequence).toMatch(/^\d+$/);
    expect(account.balances).toMatchObject([
      { asset_type: "native", balance: "10.0000000" },
      {
        asset_type: "credit_alphanum4",
        asset_code: "USDC",
        asset_issuer: HORIZON_FIXTURE_ISSUER,
        balance: "2.5000000",
      },
    ]);
    expect(
      getBalances(account as unknown as AccountRecord).map((balance) => [
        balance.assetCode,
        balance.total,
      ])
    ).toEqual([
      ["native", "10.0000000"],
      ["USDC", "2.5000000"],
    ]);
  });

  it("creates Horizon-shaped payment, account-creation, trust, and cursor pages", () => {
    expect(createPaymentOperation()).toMatchObject({
      type: "payment",
      type_i: 1,
      transaction_successful: true,
    });
    expect(createCreateAccountOperation()).toMatchObject({
      type: "create_account",
      starting_balance: "2.0000000",
    });
    expect(createChangeTrustOperation()).toMatchObject({
      type: "change_trust",
      asset_code: "USDC",
      limit: "922337203685.4775807",
    });
    expect(
      createHistoryPage([createPaymentOperation()], {
        nextHref: "https://horizon-testnet.stellar.org/payments?cursor=1001",
      })._links.next?.href
    ).toContain("cursor=1001");
  });

  it("models not-found, rate-limit, and transaction result-code errors", () => {
    expect(createHorizonError(404).response.status).toBe(404);
    expect(createHorizonError(429).response.data.title).toBe("Rate Limit Exceeded");
    expect(
      createResultCodeError("tx_failed", ["op_no_trust_line"]).response.data.extras
        ?.result_codes
    ).toEqual({
      transaction: "tx_failed",
      operations: ["op_no_trust_line"],
    });
  });
});

describe("mock Horizon client scenarios", () => {
  it("serves account, fee, and multi-page history responses from one preset", async () => {
    const client = createMockHorizonClient({
      ...horizonScenarios.multiAssetAccount,
      ...horizonScenarios.paginatedHistory,
    });
    const account = await client.accounts().accountId(HORIZON_FIXTURE_ACCOUNT).call();
    const firstPage = await client
      .payments()
      .forAccount(HORIZON_FIXTURE_ACCOUNT)
      .limit(20)
      .order("desc")
      .call();
    const secondPage = await client
      .payments()
      .forAccount(HORIZON_FIXTURE_ACCOUNT)
      .limit(20)
      .order("desc")
      .cursor(firstPage.records[0].paging_token)
      .call();

    expect(account.balances).toHaveLength(3);
    expect(firstPage.records).toHaveLength(1);
    expect(firstPage._links.next?.href).toContain("cursor=2001");
    expect(secondPage.records[0].paging_token).toBe("1999");
    await expect(client.feeStats()).resolves.toMatchObject({
      last_ledger_base_fee: "100",
    });
  });

  it("rejects account reads with the configured Horizon status", async () => {
    const client = createMockHorizonClient(horizonScenarios.unfundedAccount);
    await expect(
      client.accounts().accountId(HORIZON_FIXTURE_ACCOUNT).call()
    ).rejects.toMatchObject({ response: { status: 404 } });

    await expect(
      createMockHorizonClient(horizonScenarios.failingHorizon)
        .accounts()
        .accountId(HORIZON_FIXTURE_ACCOUNT)
        .call()
    ).rejects.toMatchObject({ response: { status: 503 } });

    await expect(
      createMockHorizonClient(horizonScenarios.rateLimited)
        .accounts()
        .accountId(HORIZON_FIXTURE_ACCOUNT)
        .call()
    ).rejects.toMatchObject({ response: { status: 429 } });
  });

  it("rejects submissions with the preset result codes", async () => {
    await expect(
      createMockHorizonClient(horizonScenarios.resultCodeFailure).submitTransaction({})
    ).rejects.toMatchObject({
      response: {
        status: 400,
        data: {
          extras: {
            result_codes: {
              transaction: "tx_failed",
              operations: ["op_no_trust_line"],
            },
          },
        },
      },
    });
  });

  it("delays responses only when the slow preset is explicitly selected", async () => {
    const started = Date.now();
    await createMockHorizonClient(horizonScenarios.slowResponse)
      .accounts()
      .accountId(HORIZON_FIXTURE_ACCOUNT)
      .call();
    expect(Date.now() - started).toBeGreaterThanOrEqual(90);
  });
});
