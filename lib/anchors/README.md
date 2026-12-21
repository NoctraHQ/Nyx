# Anchors

This directory holds Stellar anchor integration: fiat deposit and
withdrawal through anchors speaking **SEP-6** (API-driven) and **SEP-24**
(interactive customer approval), plus **SEP-10** authentication (a challenge
transaction signed by the unlocked local session) and **SEP-12** (KYC data
exchange) where an anchor requires it. Nyx stays a client only — it never
holds fiat, custodies funds, or runs an anchor.

Module layout (see [docs/roadmap.md](../../docs/roadmap.md) phase 3):

```
anchors/
  toml.ts       stellar.toml discovery and parsing (SEP-1, implemented)
  registry.ts   allowlisted anchors, supported assets, endpoints (planned)
  auth.ts       SEP-10 challenge building (signing via lib/wallet/session.ts)
  sep24.ts      interactive flow: URL construction, callback handling
  sep6.ts       API flow: customer/transaction endpoints (planned)
  status.ts     polled transaction status (≥10s interval rule applies, planned)
```

**`toml.ts` (issue #54)** fetches `/.well-known/stellar.toml` only for https
origins on a reviewed allowlist — never a user-typed URL — with bounded
size, timeout (covering slow-drip bodies), and manually validated
redirects. It parses the SEP-1 subset Nyx needs (network passphrase,
SEP-6/24/38 and web-auth endpoints, signing key, `[[CURRENCIES]]`) with a
hand-written bounded parser, rejects passphrase mismatches, non-https
endpoints, and duplicate keys/currencies, and returns a typed `AnchorToml`
or a discriminated error — never a partial-trust object. Endpoints
advertised on a different origin than the toml are surfaced as warnings,
not silently trusted. The shipped allowlist is empty until a maintainer
reviews an entry, so discovery fails closed by default; choosing anchor
partners is a maintainer decision. Production CSP `connect-src` already
allows `https:`, so the fetch needs no CSP change.

**SEP-12 KYC is a design gate, not implemented.** Before any client code,
read [ADR 0005 — SEP-12 KYC privacy and data minimisation](../../docs/adr/0005-sep12-kyc-privacy.md).
It classifies every SEP-12 field category as collect-transiently or
never-touch and states the storage, logging, export, and support-bundle
invariants. SEP-24 hosted KYC is the proposed option; no KYC field value may
be stored by Nyx.

Rules this module must keep:

- Secret keys stay confined to `lib/wallet/` — signing goes through the
  session exactly like the wallet flows do today.
- Anchor base URLs come from a reviewed allowlist, not user input.
- Anchor status is advisory; anything that moved value on-chain is verified
  against Horizon before shown as complete.

Discovery (`toml.ts`) is not wired into the app yet; later SEP-6/24/38
clients consume its validated model instead of trusting remote TOML ad
hoc. If you want to help design the anchor layer, open a discussion
referencing phase 3 of the roadmap.
