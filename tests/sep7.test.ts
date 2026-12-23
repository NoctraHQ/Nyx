import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  Account,
  Asset,
  Keypair,
  Memo,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

import {
  SEP7_MAX_MSG_LENGTH,
  SEP7_MAX_URI_LENGTH,
  isSep7Uri,
  parseSep7Uri,
  sep7TxToSigningRequest,
} from "../lib/dapp/sep7";
import { inspectSep7TransactionXdr } from "../lib/stellar/sep7-review";
import { Sep7Review } from "../components/Sep7Review";

const DEST = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(5));
const ISSUER = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(6));
const VALID_XDR = "AAAAAgAAAA==";

describe("SEP-7 parser and review UI (#65)", () => {
  it("parses valid web+stellar:tx and :pay URIs with warnings for unverified claims", () => {
    const txUri =
      `web+stellar:tx?xdr=${encodeURIComponent(VALID_XDR)}` +
      `&network_passphrase=${encodeURIComponent(Networks.TESTNET)}` +
      `&callback=${encodeURIComponent("url:https://dapp.example.test/cb")}` +
      `&origin_domain=dapp.example.test&signature=AAAA&msg=Approve+test&extra=1`;

    expect(isSep7Uri(txUri)).toBe(true);
    const txParsed = parseSep7Uri(txUri);
    expect(txParsed.ok).toBe(true);
    if (!txParsed.ok) return;
    expect(txParsed.request.kind).toBe("tx");
    expect(txParsed.request.originDomain).toBe("dapp.example.test");
    expect(txParsed.request.hasUnverifiedSignature).toBe(true);
    expect(txParsed.warnings.some((w) => w.includes("origin_domain is unverified"))).toBe(
      true
    );
    expect(txParsed.warnings.some((w) => w.includes("signature was present"))).toBe(true);
    expect(
      txParsed.warnings.some((w) => w.includes("Unknown SEP-7 parameter ignored: extra"))
    ).toBe(true);

    const payUri =
      `web+stellar:pay?destination=${DEST}&amount=12.5` +
      `&asset_code=USDC&asset_issuer=${ISSUER}&memo=invoice-1&memo_type=MEMO_TEXT`;
    const payParsed = parseSep7Uri(payUri);
    expect(payParsed.ok).toBe(true);
    if (!payParsed.ok || payParsed.request.kind !== "pay") return;
    expect(payParsed.request.destination).toBe(DEST);
    expect(payParsed.request.amount).toBe("12.5");
    expect(payParsed.request.assetCode).toBe("USDC");
    expect(payParsed.request.memo).toBe("invoice-1");
  });

  it("rejects malformed, duplicate, oversized, and insecure callback URIs", () => {
    expect(parseSep7Uri("").ok).toBe(false);
    expect(parseSep7Uri("https://example.com").ok).toBe(false);
    expect(parseSep7Uri(`web+stellar:tx?xdr=${"A".repeat(SEP7_MAX_URI_LENGTH)}`).ok).toBe(
      false
    );
    expect(parseSep7Uri(`web+stellar:tx?xdr=${VALID_XDR}&xdr=${VALID_XDR}`).ok).toBe(
      false
    );
    expect(
      parseSep7Uri(
        `web+stellar:tx?xdr=${VALID_XDR}&callback=url:http://evil.example.test/cb`
      ).ok
    ).toBe(false);
    expect(
      parseSep7Uri(
        `web+stellar:tx?xdr=${VALID_XDR}&callback=url:https://user:pass@evil.example.test/cb`
      ).ok
    ).toBe(false);
    expect(
      parseSep7Uri(
        `web+stellar:tx?xdr=${VALID_XDR}&msg=${"a".repeat(SEP7_MAX_MSG_LENGTH + 1)}`
      ).ok
    ).toBe(false);
    expect(parseSep7Uri(`web+stellar:pay?destination=${DEST}&asset_code=USDC`).ok).toBe(
      false
    );
    expect(parseSep7Uri(`web+stellar:pay?destination=INVALID`).ok).toBe(false);
  });

  it("refuses to adapt pay links or tx links without explicit network_passphrase", () => {
    const noPass = parseSep7Uri(`web+stellar:tx?xdr=${encodeURIComponent(VALID_XDR)}`);
    expect(noPass.ok).toBe(true);
    if (noPass.ok) {
      expect(noPass.warnings.some((w) => w.includes("No network_passphrase"))).toBe(true);
      expect(
        sep7TxToSigningRequest(noPass.request, { id: "1", expiresAt: 1000 })
      ).toBeNull();
    }

    const withPass = parseSep7Uri(
      `web+stellar:tx?xdr=${encodeURIComponent(VALID_XDR)}&network_passphrase=${encodeURIComponent(
        Networks.TESTNET
      )}`
    );
    expect(withPass.ok).toBe(true);
    if (withPass.ok) {
      const req = sep7TxToSigningRequest(withPass.request, {
        id: "req-1",
        expiresAt: 9999,
        account: DEST,
      });
      expect(req?.method).toBe("signTransaction");
      expect(req?.origin).toBeNull();
      if (req?.method === "signTransaction") {
        expect(req.params.networkPassphrase).toBe(Networks.TESTNET);
      }
    }

    const pay = parseSep7Uri(`web+stellar:pay?destination=${DEST}`);
    if (pay.ok) {
      expect(
        sep7TxToSigningRequest(pay.request, { id: "2", expiresAt: 1000 })
      ).toBeNull();
    }
  });

  it("renders unverified origin warning, network mismatch block, and disabled signing by default", () => {
    const parsed = parseSep7Uri(
      `web+stellar:tx?xdr=${encodeURIComponent(VALID_XDR)}` +
        `&network_passphrase=${encodeURIComponent(Networks.PUBLIC)}` +
        `&origin_domain=spoof.example.test&signature=AAAA`
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const html = renderToStaticMarkup(
      createElement(Sep7Review, {
        request: parsed.request,
        warnings: parsed.warnings,
        expectedNetworkPassphrase: Networks.TESTNET,
      })
    );
    expect(html).toContain("Unverified (signature not checked)");
    expect(html).toContain("spoof.example.test");
    expect(html).toContain("Network passphrase mismatch");
    expect(html).toContain("Signing disabled");
    expect(html).toContain("disabled");
  });

  it("decodes dangerous operations, high fees, expired timebounds, and pubkey mismatch", () => {
    const src = Keypair.random().publicKey();
    const tx = new TransactionBuilder(new Account(src, "1"), {
      fee: "2000000", // 0.2 XLM -> high fee warning
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({ destination: DEST, asset: Asset.native(), amount: "5" })
      )
      .addOperation(Operation.accountMerge({ destination: DEST }))
      .addOperation(Operation.setOptions({ masterWeight: 0, lowThreshold: 2 }))
      .addMemo(Memo.text("danger-test"))
      .setTimeout(1) // expired
      .build();

    const decoded = inspectSep7TransactionXdr(
      tx.toXDR(),
      Networks.TESTNET,
      2_000_000_000
    );
    expect(decoded.status).toBe("decoded");
    expect(decoded.feeXlm).toBe("0.6"); // 0.2 XLM base fee * 3 operations
    expect(decoded.timebounds?.expired).toBe(true);
    expect(
      decoded.operations.some((op) => op.type === "accountMerge" && op.dangerous)
    ).toBe(true);
    expect(
      decoded.operations.some((op) => op.type === "setOptions" && op.dangerous)
    ).toBe(true);
    expect(decoded.warnings.some((w) => w.includes("High fee"))).toBe(true);
    expect(decoded.warnings.some((w) => w.includes("accountMerge"))).toBe(true);
    expect(decoded.warnings.some((w) => w.includes("setOptions"))).toBe(true);

    const bad = inspectSep7TransactionXdr("AAAA", Networks.TESTNET);
    expect(bad.status).toBe("unreviewable");

    const parsed = parseSep7Uri(
      `web+stellar:tx?xdr=${encodeURIComponent(tx.toXDR())}` +
        `&network_passphrase=${encodeURIComponent(Networks.TESTNET)}` +
        `&pubkey=${ISSUER}`
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const html = renderToStaticMarkup(
      createElement(Sep7Review, {
        request: parsed.request,
        decodedTx: decoded,
        expectedNetworkPassphrase: Networks.TESTNET,
        connectedAccount: DEST,
        signingEnabled: true,
      })
    );
    expect(html).toContain("Account mismatch");
    expect(html).toContain("Merge account into");
    expect(html).toContain("High fee warning");
  });
});
