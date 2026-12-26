# Test-quality audit (issue #88)

Audit of the `env`, `keystore`, `payments`, `retry`, `session` and `validation`
suites (plus `storage`, which the coverage run flagged), done by reading each
module's uncovered statements and branches and then the tests around them. The
measured baseline and the threshold proposal are in
[`docs/testing-checklist.md`](./testing-checklist.md) section 30.

Method: a V8 coverage run over the whole suite, the exact uncovered lines and
branches per critical file, then asking of each gap "is there a behaviour a
user or the wallet's safety depends on that no test would notice breaking?".
High line coverage was not treated as evidence of good tests: most gaps were
in error paths the happy-path tests never reach.

Severity: **High** = a safety, funds or trust behaviour could regress unnoticed;
**Medium** = a user-visible message or guard could regress; **Low** = defensive
or cosmetic.

## Fixed in this change

| #   | Sev    | Module                   | Gap                                                                                                                                                                                                          | Test added                                                    |
| --- | ------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| A1  | High   | `payments`               | `fetchBaseFee` (the fee shown before a payment is confirmed) never ran, including its fallback when Horizon omits the field                                                                                  | `tests/payments-audit.test.ts`                                |
| A2  | High   | `payments`               | `fetchHistoryPage` says enrichment is best effort, but no test failed a transaction lookup. A regression could blank the whole history list. Legacy `result_code` and a non-string fee were also untested    | `tests/payments-audit.test.ts`                                |
| A3  | High   | `keystore`               | Only a wrong password was tested. Tampered ciphertext, undecodable base64 and a wrong IV length never ran, so the claim that every crypto failure raises the same generic `WalletPasswordError` was unpinned | `tests/keystore.test.ts`                                      |
| A4  | Medium | `payments`               | The two user-facing messages for `tx_no_source_account` and `op_underfunded`; the invalid-source guard in `buildSendTransaction`; `parseAsset` with a missing issuer and with padded input                   | `tests/payments-audit.test.ts`                                |
| A5  | Medium | `validation`             | `isValidWatchOnlyPublicKey`, which gates watch-only import (a secret key must never be accepted there), had no test at all                                                                                   | `tests/audit-critical-gaps.test.ts`                           |
| A6  | Medium | `session`                | The tab-close handler that locks the wallet (`beforeunload`) never ran; `startSessionWatchers` had no test for the server-render no-op or for being called twice                                             | `tests/session.test.ts`                                       |
| A7  | Low    | `validation`, `keystore` | The validators' `catch` blocks (the SDK decoder throwing) and `toStroops` with an empty whole or fraction part                                                                                               | `tests/audit-critical-gaps.test.ts`, `tests/keystore.test.ts` |

All new tests are offline and deterministic (fixed inputs, mocked Horizon, no
timers or network). The keystore and session tests live in the existing
`keystore.test.ts` and `session.test.ts` because the module-boundary test only
lets those files import the wallet internals. No source file was changed.

A7 uses a spy on the Stellar SDK's decoder to force the throw. That is a small
amount of mocking by design: the property under test is "never throws", which
cannot be reached with real input.

## Left open (follow-ups)

| #   | Sev    | Module        | Gap                                                                                                                                                                                                     | Why not fixed here                                                                                                                    |
| --- | ------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Medium | `storage`     | Branch coverage is 82.6%, the lowest of any critical file. The uncovered branches are in the corrupt-data and migration handling (the parse-failure and wrong-shape paths in the read and list helpers) | Needs a careful fixture per branch to avoid padding; sized as its own issue. The threshold proposal uses 80% for this file until then |
| F2  | Medium | `components/` | 59% statements. Several wallet-facing components have no behaviour test                                                                                                                                 | Out of this issue's critical-module scope; propose a per-component issue list from the coverage report                                |
| F3  | Low    | `validation`  | In `toStroops`, `padded                                                                                                                                                                                 |                                                                                                                                       | "0"` is unreachable (the fraction is padded to 7 characters, so it is never empty) | Dead code in a maintainer-reviewed file; flagging rather than editing |
| F4  | Low    | `session`     | `monotonicNow` falls back to `Date.now()` when `performance` is missing, which does not happen under Node or any supported browser                                                                      | Reachable only by deleting a global; low value                                                                                        |
| F5  | Low    | repo          | `vitest.config.ts` reports only `lib/**/*.ts` and excludes `lib/anchors` and `lib/bills`, so a plain run hides `components/` and two tested modules                                                     | A config change; needs maintainer approval (see the proposal)                                                                         |

## Other checks

- **Snapshot brittleness:** none of the audited suites (or any test file) use
  snapshots.
- **Over-mocking:** among the audited suites only `payments` uses a module
  mock (Horizon, so the suite stays offline); `keystore` has one spy. No
  suite mocks the module under test.
- **Branch assertions:** the new error-path tests assert the exact message or
  error class, not only that something threw, so a regression that swaps one
  error for another fails.
- **Coverage gaming:** no `c8 ignore` comments, no excluded files beyond `*.d.ts`
  declaration files, and no test whose only assertion is that a function ran.
