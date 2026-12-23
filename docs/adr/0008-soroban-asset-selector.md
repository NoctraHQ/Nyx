# ADR 0008 — Soroban-ready asset selector (display-only prototype)

- **Status:** proposed
- **Date:** 2026-12-23
- **Deciders:** maintainer (approves) · @Adeyemi7-11 (proposes)
- **Issue:** #62 _(note: ADR 0002 was already claimed by #55; next free number 0007 is used per `docs/adr/README.md`)_
- **Supersedes:** —
- **Superseded by:** —

## Context

Nyx Backlog #13 asks how wrapped/Soroban assets could appear alongside classic Stellar assets in a send dropdown without breaking classic trustline semantics. Classic assets (`code + issuer` or `native`) and Soroban contract tokens (`C…` address) differ across identity, balance queries, transfer operations, reserve rules, and spoofing risks.

This ADR compares classic assets, Stellar Asset Contracts (SAC), and pure Soroban tokens (SEP-41), and defines a safe, display-only boundary using the existing `lib/soroban/assets.ts` watchlist model.

## Comparison

| Dimension               | Classic Asset (Horizon)                                     | Stellar Asset Contract (SAC)                                      | Pure Soroban Token (SEP-41)                 |
| ----------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------- |
| **Identity**            | `native` or `(asset_code, G… issuer)`                       | Deterministic `C…` derived from classic `(code, issuer, network)` | Contract ID `C…` only (no issuer)           |
| **Balance source**      | Horizon `GET /accounts/{id}`                                | Horizon (classic balance) or RPC `balance(address)` simulation    | Soroban RPC `balance(address)` simulation   |
| **Precision**           | Fixed 7 decimals (stroops)                                  | 7 decimals (matches classic)                                      | Arbitrary `decimals()` (0–18+)              |
| **Trustline / reserve** | 0.5 XLM subentry reserve per trustline                      | Shares classic trustline & reserve                                | No trustline; no XLM subentry reserve       |
| **Transfer semantics**  | Classic `Payment` operation                                 | Classic `Payment` or `transfer` contract call                     | `InvokeHostFunction` (`transfer`)           |
| **Spoofing risk**       | Impersonation possible by code, mitigated by showing issuer | Tied to canonical classic `(code, issuer)`                        | Symbol/name are self-reported and untrusted |

## Decision

1. **Discriminated identity (`kind`):** Keep contract assets unmistakably distinct from classic assets via `ContractAssetRef` (`{ kind: "soroban-contract", contractId }`, `lib/soroban/assets.ts`). Contract ID (`C…`) is always the identity — self-reported `symbol`/`name` metadata is never trusted as identity.
2. **Display-only, opt-in watchlist (default off):** Nyx endorses no Soroban token by default. Users explicitly watch `C…` addresses stored per network in `localStorage` (`nyx.soroban.watchlist.v1`, capped at 200 entries).
3. **Zero send-path changes:** Classic send/receive/trustline/history flows stay byte-for-byte unchanged. Any future selector entry for a Soroban asset must be clearly marked _not yet sendable_ behind a maintainer-approved feature flag (default off), with no transaction building added here.
4. **Deduplication rule:** When a SAC's `contractId` maps to a classic asset already present in the account's Horizon balances on the same network, the unified selector should collapse it under the classic entry (preserving trustline/reserve display) and tag it with its derived SAC `contractId`. Pure Soroban tokens never merge with classic assets even if their self-reported `symbol` matches.
5. **Precision rule:** Store and render raw `bigint`/decimal-string amounts using the token's declared `decimals`. Never coerce non-7-decimal token balances through 7-decimal stroop helpers (`toStroops` / `stroopsToAmount`).

## Alternatives considered

- **Treat Soroban tokens as pseudo-classic `{ code, issuer: contractId }`:** rejected. Breaks trustline/reserve expectations, misleads users on impersonated symbols, and risks passing a `C…` address into classic payment builders.
- **Enable Soroban token transfers in `SendForm` now:** rejected. Out of scope and requires maintainer-owned transaction building, auth-entry signing, and fee/TTL review.
- **Fetch an external token list:** rejected. Adds a third-party trust root and CSP/network change without maintainer approval.

## Consequences

**Good:** classic flows have zero regressions; contract identity cannot be spoofed by symbol; deduplication and precision invariants are explicit before any transfer feature is designed.
**Bad:** users cannot send pure Soroban tokens from Nyx yet; watching a contract requires pasting its `C…` address.
**Deferred:** unified dropdown UI flag rollout, SAC derivation helper integration in `SendForm`, and actual SEP-41 `transfer` transaction building (maintainer-only).

## Security and privacy impact

- Key material or signing: not touched.
- Leaves the device: nothing new; watchlist stays local in `localStorage`.
- Stored locally: `nyx.soroban.watchlist.v1` (contract IDs, network, timestamp only; strict key allowlist rejects unknown/secret-shaped fields).
- New third-party trust: none.
- Mainnet: watchlist is scoped per network; testnet/mainnet entries never mix.

## Maintainer-only boundaries

None modified. Sending Soroban assets, `InvokeHostFunction` transaction building, auth-entry signing, CSP updates, and adding production/mainnet RPC endpoints remain maintainer-only.
