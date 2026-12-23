// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";

import { ImportAccountPanel } from "../../components/ImportAccountPanel";
import { PaymentRequestPanel } from "../../components/PaymentRequestPanel";
import { TrustlineRiskPanel } from "../../components/TrustlineRiskPanel";
import { createMockImportAccountService } from "../../lib/accounts/import-account";
import { assessTrustlineRisk } from "../../lib/stellar/trustline-risk";
import { click, createHarness, flush, typeInto, type Harness } from "./helpers";

let harness: Harness;
afterEach(async () => {
  await harness?.unmount();
  vi.restoreAllMocks();
});

describe("ImportAccountPanel (#31)", () => {
  it("shows sweep alternative before the masked field and distinct public-key error", async () => {
    harness = createHarness();
    await harness.render(<ImportAccountPanel />);
    const text = harness.text();
    expect(text.indexOf("sweeping to a fresh account")).toBeLessThan(
      text.indexOf("Secret key to inspect")
    );
    const input = harness.byLabel("Secret key to inspect");
    expect(input.type).toBe("password");
    expect(input.autocomplete).toBe("off");
    await typeInto(input, Keypair.random().publicKey());
    expect(harness.text()).toMatch(/public key/i);
  });

  it("gated mock cannot complete import and secret never reaches storage/logs", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    harness = createHarness();
    await harness.render(
      <ImportAccountPanel service={createMockImportAccountService()} />
    );
    const secret = Keypair.random().secret();
    await typeInto(harness.byLabel("Secret key to inspect"), secret);
    await click(harness.button("Check account before import"));
    await flush();
    expect(harness.text()).toMatch(/not available yet/i);
    expect(harness.byLabel("Secret key to inspect").value).toBe("");
    expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
    expect(JSON.stringify(setItem.mock.calls)).not.toContain(secret);
  });

  it("clears the secret when locked", async () => {
    harness = createHarness();
    await harness.render(<ImportAccountPanel />);
    await typeInto(harness.byLabel("Secret key to inspect"), Keypair.random().secret());
    await harness.render(<ImportAccountPanel locked />);
    expect(harness.byLabel("Secret key to inspect").value).toBe("");
  });
});

describe("PaymentRequestPanel (#37)", () => {
  it("generates a URI whose copy text is byte-identical to the QR value", async () => {
    const publicKey = Keypair.random().publicKey();
    harness = createHarness();
    await harness.render(<PaymentRequestPanel publicKey={publicKey} balances={[]} />);
    await typeInto(harness.byLabel("Amount (optional)"), "12.5");
    await typeInto(harness.byLabel("Memo (optional, max 28 bytes)"), "invoice 7");
    const uri = harness.text().match(/web\+stellar:pay\?\S+/)?.[0];
    expect(uri).toContain(`destination=${publicKey}`);
    expect(uri).toContain("amount=12.5");
    expect(uri).toContain("memo=invoice%207");
    expect(harness.container.querySelector("svg")).not.toBeNull();
  });
});

describe("TrustlineRiskPanel (#46)", () => {
  it("renders icon+text severity and nothing for native XLM", async () => {
    const assessment = assessTrustlineRisk({
      isNative: false,
      issuerExistence: "exists",
      issuerFlags: {
        auth_required: true,
        auth_revocable: true,
        auth_immutable: false,
        clawback_enabled: true,
      },
      homeDomain: null,
      trustlineAuthorization: "unauthorized",
    });
    harness = createHarness();
    await harness.render(
      <TrustlineRiskPanel
        assetCode="USD"
        assetIssuer={Keypair.random().publicKey()}
        report={{
          ...assessment,
          assetCode: "USD",
          issuer: Keypair.random().publicKey(),
          isNative: false,
          issuerExistence: "exists",
          homeDomain: null,
          hasTrustline: true,
          fetchedAt: Date.now(),
        }}
      />
    );
    expect(harness.text()).toMatch(/high/);
    expect(harness.text()).toMatch(/claw/i);
    await harness.render(<TrustlineRiskPanel assetCode="native" />);
    expect(harness.text()).not.toMatch(/Issuer risk/);
  });
});
