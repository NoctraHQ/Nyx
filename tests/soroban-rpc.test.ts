import { describe, expect, it, vi } from "vitest";
import {
  Account,
  Address,
  StrKey,
  nativeToScVal,
  xdr,
  type rpc,
} from "@stellar/stellar-sdk";

import * as sorobanRpc from "../lib/soroban/rpc";

const SOURCE = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
const OTHER = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));
const CONTRACT_ID = StrKey.encodeContract(new Uint8Array(32).fill(9));

function makeSuccessResponse(options: {
  latestLedger?: number;
  minResourceFee?: string;
  retval?: xdr.ScVal;
  readOnly?: xdr.LedgerKey[];
  readWrite?: xdr.LedgerKey[];
  auth?: xdr.SorobanAuthorizationEntry[];
  restore?: boolean;
}): rpc.Api.SimulateTransactionSuccessResponse {
  const footprint = new xdr.LedgerFootprint({
    readOnly: options.readOnly ?? [],
    readWrite: options.readWrite ?? [],
  });
  const txData = new xdr.SorobanTransactionData({
    ext: xdr.SorobanTransactionDataExt.v0(),
    resources: new xdr.SorobanResources({
      footprint,
      instructions: 1000,
      diskReadBytes: 0,
      writeBytes: 0,
    }),
    resourceFee: xdr.Int64.fromString(options.minResourceFee ?? "12000"),
  });

  const base = {
    id: "sim-1",
    latestLedger: options.latestLedger ?? 1000,
    events: [],
    minResourceFee: options.minResourceFee ?? "12000",
    transactionData: {
      build: () => txData,
    } as unknown as rpc.Api.SimulateTransactionSuccessResponse["transactionData"],
    result: {
      retval: options.retval ?? nativeToScVal(42n, { type: "i128" }),
      auth: options.auth ?? [],
    },
    _parsed: true,
  };
  if (options.restore) {
    return {
      ...base,
      restorePreamble: {
        minResourceFee: "5000",
        transactionData: base.transactionData,
      },
    } as unknown as rpc.Api.SimulateTransactionRestoreResponse;
  }
  return base as unknown as rpc.Api.SimulateTransactionSuccessResponse;
}

describe("Read-only Soroban RPC client (#63)", () => {
  it("exposes no signing or transaction submission exports", () => {
    const names = Object.keys(sorobanRpc).map((k) => k.toLowerCase());
    expect(names.some((n) => n.includes("sign"))).toBe(false);
    expect(names.some((n) => n.includes("submit"))).toBe(false);
    expect(names.some((n) => n.includes("sendtransaction"))).toBe(false);
    expect(names.some((n) => n.includes("secret"))).toBe(false);
  });

  it("uses the public testnet RPC endpoint and builds unsigned transactions", () => {
    expect(sorobanRpc.sorobanRpcUrl()).toBe("https://soroban-testnet.stellar.org");
    const tx = sorobanRpc.buildSimulationTransaction({
      source: SOURCE,
      contractId: CONTRACT_ID,
      functionName: "balance",
      args: [{ type: "address", value: SOURCE }],
      sequence: "1",
    });
    expect(tx.signatures).toHaveLength(0);
  });

  it("validates params before hitting the network", async () => {
    const client: sorobanRpc.SimulationRpcClient = {
      getAccount: vi.fn(),
      simulateTransaction: vi.fn(),
      getLedgerEntries: vi.fn(),
    };
    await expect(
      sorobanRpc.simulateContractCall(
        { source: "BAD", contractId: CONTRACT_ID, functionName: "balance", args: [] },
        client
      )
    ).rejects.toThrow(sorobanRpc.SimulationError);
    expect(client.getAccount).not.toHaveBeenCalled();

    await expect(
      sorobanRpc.simulateContractCall(
        { source: SOURCE, contractId: SOURCE, functionName: "balance", args: [] },
        client
      )
    ).rejects.toThrow(/valid contract id/i);

    await expect(
      sorobanRpc.simulateContractCall(
        { source: SOURCE, contractId: CONTRACT_ID, functionName: "bad-name!", args: [] },
        client
      )
    ).rejects.toThrow(/Function names/i);
  });

  it("decodes simulation return value, footprint TTL, fees, and restore warnings", async () => {
    const key = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: Address.fromString(CONTRACT_ID).toScAddress(),
        key: nativeToScVal("Balance", { type: "symbol" }),
        durability: xdr.ContractDataDurability.persistent,
      })
    );
    const response = makeSuccessResponse({
      latestLedger: 500,
      minResourceFee: "250000",
      retval: nativeToScVal(12345n, { type: "i128" }),
      readOnly: [key],
      restore: true,
    });

    const client: sorobanRpc.SimulationRpcClient = {
      getAccount: vi.fn(async () => new Account(SOURCE, "10")),
      simulateTransaction: vi.fn(async () => response),
      getLedgerEntries: vi.fn(
        async () =>
          ({
            latestLedger: 500,
            entries: [{ key, liveUntilLedgerSeq: 550 }],
          }) as unknown as rpc.Api.GetLedgerEntriesResponse
      ),
    };

    const preview = await sorobanRpc.simulateContractCall(
      { source: SOURCE, contractId: CONTRACT_ID, functionName: "balance", args: [] },
      client
    );
    expect(preview.latestLedger).toBe(500);
    expect(preview.result?.display).toContain("12345");
    expect(preview.resourceFeeStroops).toBe("250000");
    expect(preview.resourceFeeXlm).toBe("0.025");
    expect(preview.restoreNeeded).toBe(true);
    expect(preview.footprint.readOnly[0].ledgersRemaining).toBe(50);
    expect(preview.warnings.some((w) => w.includes("archived/expired"))).toBe(true);
    expect(preview.warnings.some((w) => w.includes("100 ledgers"))).toBe(true);
  });

  it("skips footprint TTL lookup when includeFootprintTtl is false and maps failures safely", async () => {
    const getLedgerEntries = vi.fn();
    const okClient: sorobanRpc.SimulationRpcClient = {
      getAccount: vi.fn(async () => new Account(SOURCE, "10")),
      simulateTransaction: vi.fn(async () => makeSuccessResponse({})),
      getLedgerEntries,
    };
    await sorobanRpc.simulateContractCall(
      { source: SOURCE, contractId: CONTRACT_ID, functionName: "balance", args: [] },
      okClient,
      { includeFootprintTtl: false }
    );
    expect(getLedgerEntries).not.toHaveBeenCalled();

    const secretLike = `S${"A".repeat(55)}`;
    const errClient: sorobanRpc.SimulationRpcClient = {
      getAccount: vi.fn(async () => new Account(SOURCE, "10")),
      simulateTransaction: vi.fn(
        async () =>
          ({
            id: "err-1",
            latestLedger: 500,
            error: `HostError with ${secretLike} ${"x".repeat(600)}`,
          }) as unknown as rpc.Api.SimulateTransactionErrorResponse
      ),
      getLedgerEntries,
    };
    await expect(
      sorobanRpc.simulateContractCall(
        { source: SOURCE, contractId: CONTRACT_ID, functionName: "balance", args: [] },
        errClient
      )
    ).rejects.toThrow(/The contract call would fail:/i);

    const authEntry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: Address.fromString(OTHER).toScAddress(),
          nonce: xdr.Int64.fromString("1"),
          signatureExpirationLedger: 999,
          signature: xdr.ScVal.scvVoid(),
        })
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(CONTRACT_ID).toScAddress(),
            functionName: "transfer",
            args: [],
          })
        ),
        subInvocations: [],
      }),
    });
    const decodedAuth = sorobanRpc.describeAuthEntry(authEntry, SOURCE);
    expect(decodedAuth.needsOtherAccount).toBe(true);
    expect(decodedAuth.explanation).toContain("different account");
  });

  it("aborts simulation on RPC network passphrase mismatch and fetches latest ledger", async () => {
    const mismatchClient: sorobanRpc.SimulationRpcClient = {
      getAccount: vi.fn(async () => new Account(SOURCE, "10")),
      simulateTransaction: vi.fn(),
      getLedgerEntries: vi.fn(),
      getNetwork: vi.fn(async () => ({
        passphrase: "Public Global Stellar Network ; September 2015",
      })),
      getLatestLedger: vi.fn(async () => ({
        id: "abc",
        protocolVersion: 22,
        sequence: 999,
      })),
    };

    await expect(
      sorobanRpc.simulateContractCall(
        { source: SOURCE, contractId: CONTRACT_ID, functionName: "balance", args: [] },
        mismatchClient
      )
    ).rejects.toThrow(/passphrase mismatch/i);
    expect(mismatchClient.getAccount).not.toHaveBeenCalled();
    expect(mismatchClient.simulateTransaction).not.toHaveBeenCalled();

    const latest = await sorobanRpc.fetchLatestLedger(mismatchClient);
    expect(latest.sequence).toBe(999);
  });
});
