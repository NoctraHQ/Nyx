# Manual testing checklist and regression matrix (testnet)

For reproducible account states and explorer checks, see the
[testnet QA data cookbook](qa-cookbook.md). Recipe links are included below;
cases requiring controlled fixtures are called out in the cookbook.

A walkthrough to run against Stellar testnet before each release. You need a
browser with the Nyx dev server running (`npm run dev`) — no extensions.
Nyx is self-custody: it creates its own keys, encrypts them with a password
you choose, and signs locally.

## 0. Onboarding checklist (fresh account)

Automated step-logic coverage is in `tests/onboarding-checklist.test.ts`
(`deriveOnboardingSteps` and `allStepsDone` — 27 cases covering all
step-status combinations, error/unknown paths, and auto-hide logic). The
manual pass below checks the rendered component and localStorage behaviour,
which the pure-logic tests do not cover.

- [ ] **Fresh wallet, unfunded:** create a wallet (step 1 below), land on
      the dashboard. The "Get started with Nyx" card appears above the
      balance card. Step 1 ("Fund your account") shows the pending icon and
      the "Fund with Friendbot (testnet)" link. Steps 2 and 3 also show
      pending icons.
- [ ] **Fund via Friendbot:** click the Friendbot link. After the page
      refreshes, step 1 ticks off (strikethrough label, success icon) and
      the Friendbot link disappears from that step. Steps 2 and 3 remain
      pending.
- [ ] **Account-data loading state:** hard-reload while the account data is
      loading — all three step icons show "…" (unknown) and no action links
      appear, so a slow load never reads as "done".
- [ ] **Add a trustline:** navigate to Trustlines and add any test asset.
      Return to the dashboard. Step 2 ticks off. Step 3 remains pending.
      The reserve note ("Stellar locks 0.5 XLM per trustline") is gone once
      step 2 is done.
- [ ] **Send or receive a payment:** complete one payment (send or receive).
      Return to the dashboard. Step 3 ticks off. With all three done, the
      checklist disappears entirely (auto-hidden).
- [ ] **History fetch failure:** block the Horizon host in DevTools →
      Network while on the dashboard. Step 3 shows "…" (unknown), not
      "pending" or "done" — a failed fetch never reads as a completed step.
      Unblock and refresh; step 3 resolves correctly.
- [ ] **Dismiss before completion:** with at least one step still pending,
      click **Dismiss**. The checklist disappears. A "Show setup guide ↓"
      link takes its place. Click it — the checklist reappears.
- [ ] **Persist across reload:** dismiss the checklist, then reload the
      page. The dismissed state survives — the checklist stays hidden and
      "Show setup guide ↓" is visible. Check DevTools → Application →
      localStorage: `nyx.onboarding.v1.dismissed` = `"true"`. Delete the
      key and reload — the checklist reappears.
- [ ] **Corrupted stored state:** set `nyx.onboarding.v1.dismissed` to any
      non-`"true"` string in localStorage, then reload — the checklist is
      shown (safe default).
- [ ] **Locked wallet:** lock the wallet (or reload, which locks the
      session). The checklist does not appear while the wallet is locked.
      Unlock → checklist reappears if not all steps done.
- [ ] **Keyboard / screen-reader:** tab through the checklist — Dismiss
      button, step action links, and Show setup guide are all reachable and
      have visible focus rings. Each action link announces its destination
      clearly (no "click here" text). The step list has `role="list"` and
      `aria-label="Onboarding steps"`.
- [ ] **Account re-merge/unfund edge case:** if an account is merged or
      otherwise drops below the minimum reserve after completing steps, the
      checklist re-appears on next dashboard load with the funded step back
      to pending.
The release procedure that uses this checklist is
[docs/release.md](release.md). Run the manual steps below and record results
in the release PR. Automated coverage is listed in `tests/` and `e2e/` (see
[docs/e2e-playwright.md](e2e-playwright.md)).

## Regression matrix

This matrix maps core flows across browsers/devices/viewports and wallet
states. Keep it small and honest: a cell is `A` (automated), `M` (manual
testnet only), or `G` (known gap — no coverage). A cell marked `A` still needs
a manual spot-check when the release touches that area.

Legend:

- **A (automated):** covered by Vitest unit/component tests and/or the
  Chromium Playwright suite (`e2e/`, 1280×800).
- **M (manual):** run the matching numbered section below on testnet.
- **G (known gap):** not covered yet; listed under "Known gaps".

Wallet states:

- **New** — no wallet stored (redirects to `/create`).
- **Unfunded** — wallet created, account does not exist on-chain yet.
- **Funded** — wallet unlocked, account has testnet XLM/trustlines.
- **Locked** — wallet stored, session locked (redirects to `/unlock`).

Viewport/browser targets (kept to four so the matrix stays maintainable):

1. **Desktop Chromium** — 1280×800, current stable (automated suite target).
2. **Desktop Firefox** — 1280×800, current stable (manual).
3. **Mobile Chromium** — 390×844, current stable (manual).
4. **Mobile WebKit (iOS Safari equivalent)** — 390×844, current stable
   (manual; use desktop WebKit/Playwright or a real iOS device).

### Desktop Chromium — 1280×800

| Flow (checklist section)                                | New | Unfunded | Funded | Locked |
| ------------------------------------------------------- | --- | -------- | ------ | ------ |
| Create / import wallet (§1, §8)                         | A   | A        | A      | M      |
| Lock / unlock / auto-lock (§2)                          | A   | A        | A      | A      |
| Balance dashboard / Friendbot funding (§1)              | A   | A        | A      | M      |
| Send XLM + negative validation (§3, §4)                 | A   | A        | A      | M      |
| Receive address + QR + copy (§6)                        | M   | A        | A      | M      |
| Trustlines add / send / remove (§5)                     | M   | A        | A      | M      |
| History + pagination (§7)                               | A   | A        | A      | M      |
| Log out + backup round-trip (§8)                        | A   | A        | A      | M      |
| Status page + build info (§11)                          | M   | M        | M      | M      |
| Environment guard / network config (§9, §10)            | G   | G        | G      | G      |
| Asset search / StreamPay / anchors/federation (§13–§17) | M   | M        | M      | M      |

### Desktop Firefox — 1280×800

| Flow (checklist section)                                | New | Unfunded | Funded | Locked |
| ------------------------------------------------------- | --- | -------- | ------ | ------ |
| Create / import wallet (§1, §8)                         | M   | M        | M      | M      |
| Lock / unlock / auto-lock (§2)                          | M   | M        | M      | M      |
| Balance dashboard / Friendbot funding (§1)              | M   | M        | M      | M      |
| Send XLM + negative validation (§3, §4)                 | M   | M        | M      | M      |
| Receive address + QR + copy (§6)                        | M   | M        | M      | M      |
| Trustlines add / send / remove (§5)                     | M   | M        | M      | M      |
| History + pagination (§7)                               | M   | M        | M      | M      |
| Log out + backup round-trip (§8)                        | M   | M        | M      | M      |
| Status page + build info (§11)                          | M   | M        | M      | M      |
| Environment guard / network config (§9, §10)            | G   | G        | G      | G      |
| Asset search / StreamPay / anchors/federation (§13–§17) | M   | M        | M      | M      |

### Mobile Chromium — 390×844

| Flow (checklist section)                                | New | Unfunded | Funded | Locked |
| ------------------------------------------------------- | --- | -------- | ------ | ------ |
| Create / import wallet (§1, §8)                         | M   | M        | M      | M      |
| Lock / unlock / auto-lock (§2)                          | M   | M        | M      | M      |
| Balance dashboard / Friendbot funding (§1)              | M   | M        | M      | M      |
| Send XLM + negative validation (§3, §4)                 | M   | M        | M      | M      |
| Receive address + QR + copy (§6)                        | M   | M        | M      | M      |
| Trustlines add / send / remove (§5)                     | M   | M        | M      | M      |
| History + pagination (§7)                               | M   | M        | M      | M      |
| Log out + backup round-trip (§8)                        | M   | M        | M      | M      |
| Status page + build info (§11)                          | M   | M        | M      | M      |
| Environment guard / network config (§9, §10)            | G   | G        | G      | G      |
| Asset search / StreamPay / anchors/federation (§13–§17) | M   | M        | M      | M      |

### Mobile WebKit — 390×844

| Flow (checklist section)                                | New | Unfunded | Funded | Locked |
| ------------------------------------------------------- | --- | -------- | ------ | ------ |
| Create / import wallet (§1, §8)                         | M   | M        | M      | M      |
| Lock / unlock / auto-lock (§2)                          | M   | M        | M      | M      |
| Balance dashboard / Friendbot funding (§1)              | M   | M        | M      | M      |
| Send XLM + negative validation (§3, §4)                 | M   | M        | M      | M      |
| Receive address + QR + copy (§6)                        | M   | M        | M      | M      |
| Trustlines add / send / remove (§5)                     | M   | M        | M      | M      |
| History + pagination (§7)                               | M   | M        | M      | M      |
| Log out + backup round-trip (§8)                        | M   | M        | M      | M      |
| Status page + build info (§11)                          | M   | M        | M      | M      |
| Environment guard / network config (§9, §10)            | G   | G        | G      | G      |
| Asset search / StreamPay / anchors/federation (§13–§17) | M   | M        | M      | M      |

### Known gaps and links to coverage work

- **Cross-browser automation:** the Playwright suite is Chromium-only at a
  fixed 1280×800 viewport (`playwright.config.ts`; see
  `docs/e2e-playwright.md`). Firefox, mobile Chromium, and mobile WebKit are
  manual. Adding browser projects is a maintainer decision (CI/deploy config).
- **Component tests:** only `tests/logout-confirm.test.tsx` renders a
  component (jsdom). Most UI behaviour is verified through Playwright; deeper
  component coverage is tracked in the contributor backlog.
- **Coverage reporting:** Vitest coverage is configured in `vitest.config.ts`
  but not gated in CI. Enforcing a threshold is a CI/maintainer change.
- **Environment guard / mainnet switch (§9, §10):** `lib/env.ts` unit tests
  cover validation, but the built app's failure message and mainnet config
  switch are manual and not automated end to end.
- **Testnet resets:** a Stellar testnet reset deletes balances/accounts and
  trustlines. Re-fund throwaway accounts with Friendbot and re-add test
  trustlines before running manual sections; record the reset in the release
  PR.

## 1. Create a wallet and fund it

Data: [unfunded account](qa-cookbook.md#recipe-1-unfunded-account) and
[Friendbot-funded account](qa-cookbook.md#recipe-2-friendbot-funded-account).

- [ ] Open the dashboard with no wallet stored → you are redirected to
      **/create**.
- [ ] **Create a new wallet** → the screen shows the public key and the
      secret key exactly once, with the backup warning.
- [ ] The **Continue** button stays disabled until "I've saved my secret
      key" is ticked. Save the key somewhere safe for step 9.
- [ ] Choose a password: short (<12 char) input is rejected; the strength
      meter responds with a label and actionable suggestions (e.g. `"Password123!"`
      is rated Weak, while a long passphrase is rated Strong); mismatched
      confirmation blocks the button.
- [ ] **Create wallet** shows "Encrypting your wallet…" for a second or
      two, then lands on the dashboard with the address in the header.
- [ ] The dashboard shows the unfunded empty state with a
      **Fund this account with Friendbot** button. Click it once: it asks
      Friendbot in-app, waits for the balance, and the balance appears
      (~10,000 XLM) with no manual reload. Double-clicking does not send
      a second request.
- [ ] Click it again on the funded account path (or fund twice): the
      already-funded message shows, different from the rate-limited and
      unreachable messages. Locking mid-wait stops the polling.
- [ ] Check DevTools → Application → localStorage: only `nyx.keystore.v1`
      and `nyx.security-log.v1` (the non-sensitive activity record, see
      §22) exist, and neither JSON contains an `S…` secret key, the
      password, an address, or an amount.

## 2. Lock and unlock

- [ ] Click **Lock** → immediately routed to **/unlock**, which shows the
      stored account's short address.
- [ ] Wrong password → generic "Could not unlock this wallet with that
      password." message; no detail about why.
- [ ] Password fields on `/create` and `/unlock`: **Show/Hide** toggle
      reveals and masks input without submitting; keyboard focus moving between
      the password field and toggle keeps it revealed, but leaving the whole
      component hides it. The field auto-hides after the timeout, disables
      mobile autocapitalization/autocorrect/spellcheck, and announces Caps Lock.
- [ ] Correct password → back on the dashboard, balances reload.
- [ ] Reload the page (F5) → routed to /unlock again (the key is
      memory-only).
- [ ] Leave the tab idle for 5+ minutes → auto-lock routes to /unlock.

## 3. Send XLM between two accounts

Data: [funded accounts and multi-page payments](qa-cookbook.md#recipe-6-multi-page-payment-history).

- [ ] Open a second browser profile (or log out and import a second key —
      see step 9) and fund it too.
- [ ] In Nyx: Send → destination = account 2's `G…` address, asset = XLM,
      amount = `25`, memo = `hello nyx` → **Review payment**.
- [ ] Confirm the review screen shows the right destination, amount, memo,
      and a fee of ~0.0000100 XLM. Nothing is signed until you confirm.
- [ ] **Confirm and send** → success screen shows a tx hash and a working
      explorer link.
- [ ] Dashboard activity lists the sent payment in deep neutral with the
      memo; account 2 shows it received in muted green.
- [ ] Available XLM reflects the reserve note (1 XLM base + 0.5 per
      trustline).

## 4. Negative send checks

- [ ] Destination `g…lowercase` or wrong length → inline validation error,
      button blocked.
- [ ] Amount `1.12345678` (8 decimals) or `0` or `-3` → inline error.
- [ ] Amount above spendable balance → error names the spendable amount.
- [ ] Memo of 29+ characters → byte-length error.
- [ ] Lock the wallet (5-minute idle) while the send form is open → routed
      to /unlock; after unlocking, nothing was signed and the form is
      intact.

## 4a. Destination paste guard

Automated unit coverage is in `tests/validation.test.ts`
(`classifyDestinationInput` describe block). The manual pass below checks
the rendered form, which the unit suite does not cover.

- [ ] Paste a valid G… address with **surrounding whitespace or a trailing
      newline** (copy from a chat app that wraps): the address lands
      trimmed, no warning appears, the field works normally.
- [ ] Paste a **secret key** (S… 56 chars — use the throwaway key created
      in step 1): the field clears immediately, the secret **does not
      appear anywhere in the page** (input, label, hint, error, console),
      and a warning reads _"That looks like a secret key — never share it.
      If you pasted it anywhere public, move your funds to a new wallet
      immediately."_ The form cannot be submitted while the field is empty.
- [ ] Paste a secret key with **surrounding whitespace**: same as above —
      field clears, warning shows, nothing echoed.
- [ ] Paste a **corrupted-checksum S… 56-char string** (flip the last
      character of a real secret): still detected as secret-shaped, field
      clears, same warning.
- [ ] Paste a **muxed M… address** (obtain one from a Stellar SDK call in
      the browser console): field clears, warning says "Muxed (M…)
      addresses are not supported as destinations."
- [ ] Paste an address split **across two lines** (insert a newline in the
      middle): field clears, warning says "contains spaces or line
      breaks."
- [ ] **Type** a valid address character-by-character (or use browser
      autofill): no warnings appear, submission proceeds normally.
- [ ] Check DevTools → Application → React component state (or React
      DevTools): no S… value should ever appear in `destination` state,
      even for a fraction of a second during a secret paste.

## 5. Add a trustline and a custom asset

Data: [custom-asset trustline](qa-cookbook.md#recipe-3-custom-asset-trustline-with-a-balance),
[trustline-blocked payment](qa-cookbook.md#recipe-4-trustline-blocked-payment),
and [failed payment](qa-cookbook.md#recipe-5-failed-payment).

- [ ] Trustlines page → add a code like `TEST` with an issuer you control
      (create a throwaway asset account with Nyx in another profile +
      Friendbot and issue to it, or use a known test asset issuer).
- [ ] Confirm the trustline appears in the list with balance 0 and a
      working **Remove** (zero balance) flow.
- [ ] From the issuer account, send some `TEST` to your main account.
- [ ] Back in Nyx: balance row for `TEST` appears after refresh; Send's
      asset dropdown now offers it, with the issuer shown.
- [ ] Send `TEST` to account 2 **before** it trusts the asset → the network
      rejects; Nyx shows the specific "recipient must add a trustline
      first" message (not a raw XDR error).
- [ ] Account 2 adds the trustline, receive works, history updates.

## 6. Receive

- [ ] Receive page: public key matches the header and the one shown at
      creation; copy button gives "Copied!"; QR scans into a Stellar app as
      the same key.
- [ ] Send to that address from account 2 → arrives, activity shows the
      received row in green.

## 7. History and pagination

Data: [multi-page payment history](qa-cookbook.md#recipe-6-multi-page-payment-history).

- [ ] With >20 payments, **Load more** appends older rows without
      duplicates and eventually stops.
- [ ] Each row links to the right transaction in the explorer.

## 8. Log out and import (backup round-trip)

- [ ] Click **Log out** → confirmation dialog names the account, warns
      the wallet will be deleted from this browser, explains Lock keeps
      the stored wallet, and the danger button stays disabled until the
      acknowledgement is ticked. Cancel, Esc, and clicking the backdrop
      each close it without logging out, and focus returns to **Log out**.
- [ ] Open **Log out**, tick the acknowledgement, then let auto-lock fire
      (or lock from another tab) → after unlocking, the dialog is closed,
      not reopened pre-ticked. Opening **Log out** again starts unticked
      with the danger button disabled.
- [ ] Confirm → routed to /create and localStorage no longer has
      `nyx.keystore.v1`.
- [ ] **Import an existing secret key** with the key saved in step 1 and a
      new password → the same address reappears with its balances intact.
- [ ] Import with a malformed key (wrong prefix/length) → inline error,
      nothing stored.

## 9. Environment guard

- [ ] Set `NEXT_PUBLIC_STELLAR_NETWORK=devnet` in `.env.local`, restart →
      app fails immediately with the "Supported networks: testnet, mainnet"
      message.

## 10. Mainnet switch (config only)

- [ ] Set `NEXT_PUBLIC_STELLAR_NETWORK=mainnet`, rebuild; Horizon URL,
      passphrase, and explorer links all follow (no Friendbot link on
      mainnet). The stored keystore blob is network-independent — the same
      wallet unlocks on either network.

## 11. Content Security Policy

- [ ] With a production build (`npm run build && npm start`), check
      DevTools → Network → document response headers: the
      `Content-Security-Policy` header is present and the app works with it
      (no console CSP violations on any page).
- [ ] Also confirm `Strict-Transport-Security`, `X-Content-Type-Options`,
      `Referrer-Policy`, `Permissions-Policy`, and `Cross-Origin-Opener-Policy`
      on the published deploy document.

## 12. Property / fuzz validation suite (automated)

`tests/validation.fuzz.test.ts` asserts invariants over ~20k seeded,
generated inputs (no fuzzing dependency; a mulberry32 PRNG drives the
corpora). CI runs the fixed default seed; the seed is printed on every run
and any failure replays exactly with
`NYX_FUZZ_SEED=<n> npm test -- tests/validation.fuzz.test.ts`.
Runtime budget: the fuzz file itself stays under ~2s (measured ~1.2s);
if a new invariant pushes it past that, cut case counts, not coverage.
No test builds or submits a real transaction.

Invariants under test:

- **Amounts** round-trip exactly at 7-decimal precision
  (`stroopsToAmount` ∘ `toStroops` is the identity up to int64-max
  stroops, `922337203685.4775807`); zero is representable but not a valid
  payment amount.
- **Malformed amounts are rejected, never coerced**: negative, plus sign,
  exponent notation, thousand separators, excess precision, Unicode/fullwidth
  digits, and generated junk mutations of valid amounts.
- **Exact arithmetic**: `compareAmounts` is antisymmetric and agrees with
  stroop order; `subtractAmounts` floors at zero; `isAmountWithinBalance`
  never allows more than the spendable balance.
- **Addresses** validate checksum and format: random ed25519 keys pass,
  flipped-checksum, secret (`S…`), muxed (`M…`), and lowercase strkeys fail.
  Validation checks format only — a valid-but-unfunded destination is an
  existence question for Horizon, not the validator.
- **Memos** are limited in UTF-8 bytes (28), not characters, including
  multibyte, null-byte, and RTL-override input.
- **Trustline asset codes** validate iff 1–12 ASCII alphanumerics;
  lowercase is a distinct asset, never normalised.

Known gap pinned by the suite: `isValidAmount` has no upper bound, so
amounts above int64-max stroops pass validation and only fail inside the
SDK operation builder. Proposed for maintainer review.


## 13. Sensitive-field clearing

- [ ] On **/unlock**, enter a password and switch to another tab; returning
      shows an empty password field. Repeat with a page hide/navigation.
- [ ] On **/create** import flow, enter a secret key and password, then hide
      the tab; both sensitive inputs are cleared when the page is restored.
- [ ] On the new-wallet backup step, hide the tab; the one-time secret key
      is removed and the page returns to the wallet setup choice screen
      (never a blank backup step). A new key must be generated to continue.
- [ ] Initial wallet-status hydration from `checking` to `locked` does
      not clear browser/password-manager autofill. A later real transition
      from `unlocked` to `locked`, or wallet logout, clears sensitive state.
- [ ] Clearing sensitive values does not submit a form or erase unrelated
      UI state.
## 13. StreamPay companion (read-only stream viewer)

Requires a deployment configured with `NEXT_PUBLIC_STREAMPAY_CONTRACT_ID`
(and optionally `NEXT_PUBLIC_STREAMPAY_APP_URL`) on testnet, plus a known
testnet StreamPay stream paying the Nyx account. Record the stream id,
contract id, and ledger time used when this walkthrough is run.

- [ ] Streams tab → panel is labelled **Read-only**; no button implies a
      claim can be submitted from Nyx.
- [ ] Enter the known stream id → sender, recipient, asset code with the
      issuer in full, total, streamed-so-far, already claimed,
      claimable-now, start/end, and phase all render; amounts show exactly
      7 decimal places and an "as of ledger time" line is stated.
- [ ] Wait a minute without touching anything → figures do not tick.
      **Refresh** re-reads and the as-of ledger time advances.
- [ ] Claim-readiness checklist: recipient, trustline, and claimable each
      show pass/blocked accurately for the connected account.
- [ ] Look up a stream paying a **different** recipient → recipient check
      blocks and nothing suggests the connected account can claim it.
- [ ] Stream in an asset with no trustline → trustline check blocks and
      links to the trustlines page; same code from a different issuer
      still blocks, with both issuers shown in full.
- [ ] Malformed id (`abc`, `4.2`, empty) → inline error, no lookup.
      Unknown numeric id → "no stream exists" error, not zeroes.
- [ ] Claim deep-link (when `NEXT_PUBLIC_STREAMPAY_APP_URL` is set) opens
      the stream in StreamPay; Nyx itself signs and submits nothing.
- [ ] With the contract id unset, the panel explains it is not configured;
      on a mainnet build it explains the companion is testnet-only.

## 14. Federated addresses (SEP-0002)

Automated coverage is `tests/federation.test.ts` (mocked fetch/toml
fixtures: success, cache expiry, and every rejection class — wrong-domain
toml, bad checksum, oversized memo, redirect to http, homograph domain,
muxed account, id/hash memo). The resolver was also smoke-tested live
against real domains during development: a name the domain does not know
maps to the "doesn't know the name" message, a domain with no federation
endpoint maps to the "doesn't offer federation lookups" message, and a
homograph domain is rejected before any fetch. A known-account resolution
plus testnet payment still needs the manual run below — it requires a real
federated account whose owner can confirm receipt and memo.

- [ ] Send → destination = a known testnet federated address
      (`name*domain`) → after a short pause the confirmation panel shows
      the full resolved `G…` account, the domain, and any required memo.
- [ ] **Review payment** stays blocked until the confirmation checkbox is
      ticked; editing the destination clears the confirmation.
- [ ] If the federation answer carries a memo, the memo field shows it
      locked with the explanation, and the review screen repeats it as
      required/locked. The payment lands with that memo attached.
- [ ] Destination with a lookalike domain (non-ASCII letter) → rejected
      with the lookalike warning, no lookup sent.
- [ ] Destination `name*example.com:8443` (port) or with credentials →
      invalid-domain error, never treated as a raw address.
- [ ] Unknown name at a real federation domain → "doesn't know the name"
      message; domain without federation → "doesn't offer federation
      lookups" message.
- [ ] Confirm a resolution, wait over a minute on the review screen, then
      confirm → the lookup is re-checked before signing; if the answer
      changed, submission blocks and demands re-confirmation.

## 15. Asset search (issue #51)

Automated coverage is `tests/asset-search.test.ts` (mocked Horizon: ranking,
copycat grouping, confusables, secret rejection, pagination, truncation,
priority-lookup gating/failures/skips, home-domain rejection, outage
fallback, abort). The manual pass below is for the rendered UI, which the
unit suite does not cover. Use DevTools → Network to confirm where requests
go; asset search must only ever call the configured Horizon `/assets`.

- [ ] Search a code with copycats (e.g. a popular code on testnet): every
      result shows the **full** issuer, a copycat warning, trustline count
      (or "unknown"), and home domain labelled **"Self-declared home domain
      (unverified)"** — or "Home domain unknown (none self-declared)".
      Nothing is labelled official/verified anywhere.
- [ ] An issuer you already have a trustline to is labelled **"Already
      trusted"** (never "Pinned by you") and **still shows the copycat
      warning** when other issuers share the code.
- [ ] Case sensitivity: searching `usdc` and `USDC` are different searches;
      case variants in results stay distinct rows and are warned about,
      never merged into the exact-case asset.
- [ ] `CODE:ISSUER` with the exact issuer resolves to that one asset;
      the same code with a different (valid) issuer says not-found and
      names the code/issuer checked; a raw `G…` issuer lists only that
      issuer's assets.
- [ ] Paste a secret-shaped string (`S…`, and `USDC:S…`): immediate warning,
      **no network request** in DevTools, and the secret never appears in
      the page, console, or any URL.
- [ ] Paste a code with a lookalike character (e.g. `USD` + Cyrillic `С`):
      rejected with the lookalike message, not converted to `USDC`, no
      request sent.
- [ ] Selecting a result does not fill the add-trustline form: first a
      confirmation panel naming the exact full issuer appears, **Use this
      asset** stays disabled until the "I confirm the issuer is exactly…"
      checkbox is ticked, and only then are code+issuer filled in. Changing
      the search text clears the selection/confirmation.
- [ ] Rapid typing / editing mid-search: stale results for the previous
      query never flash or linger; "Searching…" shows while in flight.
- [ ] Truncation honesty: search a code with more matches than the cap
      (or throttle Horizon) → a notice says more matches exist and to paste
      `CODE:ISSUER`; the list never silently ends. If a pinned/already-
      trusted issuer could not be checked directly (lookup limit or
      failure), the notice says so and that one may be missing.
- [ ] Horizon outage (DevTools offline / block the Horizon host): visible
      "discovery unavailable" notice with curated-only results (none as
      shipped) — not a silent empty list and not stale results presented
      as current.
- [ ] A result whose declared home domain contains spoofing characters
      (bidi/zero-width/space — needs a crafted fixture or unit test, see
      `tests/asset-search.test.ts`) shows the domain as unknown, never a
      cleaned-up version of it.

## 16. Trustline limits dashboard (issue #53)

- [ ] Headroom = limit − balance − buying liabilities; selling liabilities
      reduce "Available to send", not headroom. Near-limit (≥90%), full,
      over-limit, zero-limit (closed), unlimited, and unauthorised /
      maintain-liabilities-only states read correctly in text (not colour
      alone), with sort/filter behaving and counts matching the rows.
- [ ] Freshness label **ticks**: leave the page open untouched — "Updated
      just now" becomes "Updated 1 minute ago", then keeps counting
      minutes, without any interaction or refetch.
- [ ] Lock, log out, or force a refresh error (block Horizon, then
      refresh): the previous fetch time does not survive — after unlocking
      again the label reflects only the new fetch, and a failed refresh
      never leaves stale data labelled fresh.

## 17. Anchors (SEP-24) and E2E harness

- [ ] Anchors page on testnet shows Stellar's practice test anchor
      labelled testnet-only / no real cash (SRT only), and offers no way
      to add an anchor by typing a domain; on mainnet it shows the honest
      unconfigured state. (Adding an anchor is a maintainer-reviewed code
      change; see docs/security.md, including the deliberate `noopener`
      exception scoped to the testanchor.stellar.org origin.)
- [ ] With the practice test anchor: deposit/withdraw launch,
      leaving-Nyx interstitial, callback tx-id persists across reload,
      and a callback from a different origin/window is ignored.
- [ ] Playwright harness: see docs/e2e-playwright.md — `@playwright/test`
      1.66.0 exact-pinned (maintainer-approved, Chromium only, no CI
      change in this PR); suite passes 3× locally with failure artefacts.


## 18. Orderbook viewer (issue #48, read-only)

Automated: `tests/orderbook.test.ts` (normal/empty/one-sided/large/
repeating-decimal fixtures, exact spread, reciprocal swap). Live Horizon
comparison recorded 2026-12-18 during development (public testnet,
read-only API, not a UI pass): XLM/USDC
(`GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) best bid
0.1080000, best ask 0.1188000 — the parser reproduces these rationals
exactly from the recorded fixture shape.

- [ ] Market tab → pick a held/trusted pair → bids/asks match Horizon
      `/order_book` for the same pair; full issuers shown; pair in URL
      survives reload/share.
- [ ] Swap pair direction → prices invert; empty/one-sided pair shows the
      explicit state, not zeroes; stale label appears after 30s hidden.
- [ ] Polling pauses while tab hidden or wallet locked.

## 19. Swap quote explorer (issue #49, read-only)

Automated: `tests/paths.test.ts` (multi-hop, no-path, trustline,
untrusted-only, pool-share exclusion, boundary, slippage bounds). Live
Horizon comparison recorded 2026-12-18 (read-only API): strict-send
10 XLM → USDC (issuer above) returned destination 22.2679888 with an
empty path — note this routes through pool liquidity and need not match
the orderbook mid-price; the UI displays Horizon's amounts verbatim.

- [ ] Swap quotes tab → quote a liquid pair; hop-by-hop path, rate, and
      expiry countdown show; expiry requotes; editing inputs discards the
      old quote visibly; no execution button exists.
- [ ] Destination without trustline, no-path pair, and unaffordable
      strict-receive each show their distinct state.

## 20. Balance breakdown (issue #52)

Data: [reserve figures and trustline reserve](qa-cookbook.md#reserve-figures-used-below).

Automated: `tests/reserves.test.ts` (subentry mixes, liabilities,
exactly-at-minimum, sponsorship, base-reserve change, clamping).

- [ ] Dashboard → available vs total per asset; expand "Why isn't it all
      available?" → components reconcile to the total; estimated label
      appears only when the ledger read fails (block Horizon to check).
- [ ] Send form shows available-to-send context; amount above available
      is blocked naming the available amount.

## 21. Component test suite (issue #86)

`tests/components/` runs on existing tooling only — vitest + jsdom +
ReactDOM `act`, already in devDependencies. **No new devDependency was
added**; Testing Library would need recorded maintainer approval first
(the issue's approval gate). Queries are by role/label/text via
`tests/components/helpers.tsx`, never by CSS class or snapshot, so
blush-token changes cannot break selectors. Wallet/Horizon are mocked at
the component boundary; no real seeds; offline and deterministic (no
sleeps — microtask flushes and explicit promise resolution).

Coverage: SendForm validation/submit-disabled/announced errors/
exactly-once confirm + available context; BalanceList
native/issued/zero/loading/empty/error + breakdown; HistoryList
loading/empty/error/rows/pagination/async-after-unmount; WalletGate
checking/locked/none/unlocked/public-path, auto-lock transition with no
protected flash.

Verified during development: deliberately breaking a validation rule
(memo limit 28 → 2800 bytes) made the SendForm memo test fail; reverted.

Adding a component test: create `tests/components/<name>.test.tsx` with
`// @vitest-environment jsdom` on line 1, mock `WalletProvider` (and any
Horizon module) with `vi.mock` + a mutable state object, render via
`createHarness()`, and assert on roles/labels/text.

## 22. Security activity log, shared device (issue #25)

Automated: `tests/security-log.test.ts` (allowlist/hostile fields,
unknown types, rotation count+byte bounds, corruption, quota/private
mode swallowed, clear, subscriptions) and
`tests/components/security-activity.test.tsx` (locked gate, empty /
corrupted / list states, clear flow). The manual pass below is the
shared-device story those suites cannot tell: one browser profile,
two people in sequence.

- [ ] Person A creates/unlocks a wallet, locks it, unlocks again, and
      downloads the account summary from **Status**. The **Security
      activity** card lists those events in plain language, newest
      first, with device-clock times, and no address, amount, password,
      or secret anywhere in the list or in `nyx.security-log.v1`
      (DevTools → Application → localStorage).
- [ ] Person A locks the wallet and hands the device over. Person B,
      without the password, cannot see the activity: the status page
      routes to /unlock, and nothing on the locked screens shows
      entries, counts, or when the wallet was last used. (Known limit,
      stated in docs/security.md: B could still read the raw
      localStorage value in DevTools — it contains only event types
      and times.)
- [ ] Person A unlocks, clicks **Clear security activity**, and reads
      the confirmation: it says clearing removes this browser's copy
      only, cannot remove screenshots/copies/backups, and new activity
      is recorded again. Cancel keeps the entries; **Confirm clear**
      empties the list and removes `nyx.security-log.v1`.
- [ ] Person A uses the wallet again (lock/unlock) → new entries
      appear; the cleared history does not come back.
- [ ] Person A logs out (backup acknowledgement ticked) → both
      `nyx.keystore.v1` and `nyx.security-log.v1` are gone. Person B
      creates their own wallet on the same profile and opens Status:
      the activity list shows only B's own setup event, none of A's
      usage pattern.
- [ ] Corruption check: with the wallet unlocked, edit
      `nyx.security-log.v1` in DevTools to `{damaged`, reload Status →
      the card says some activity could not be read (not a silent empty
      list), and clearing removes the damaged value.
- [ ] Clock honesty: the card states times come from this device's
      clock and the record is a reminder, not proof — changing the
      device clock and unlocking produces an entry at the new (wrong)
      time rather than anything server-verified.
- [ ] Failed-unlock counting: a wrong-password attempt appears in
      the list after unlocking, and unlock behaviour is identical
      either way — no lockout or delay after repeated failures.

## 23. Issuer metadata via stellar.toml (issue #45)

Automated: `tests/asset-metadata.test.ts` (exact code+issuer matching,
same-code/different-issuer and duplicate-entry rejection, malformed and
oversized TOML, http/cross-host/opaque redirects, http and cross-domain
images, script/bidi/huge fields, TTL cache, stale-on-error, domain
change invalidation — all with mocked fetch and clock). The manual pass
below is the live testnet check those fixtures cannot do.

- [ ] On testnet, hold/trust an asset whose issuer sets a home domain
      publishing a `stellar.toml` with a matching `[[CURRENCIES]]` entry
      (name/desc/image) and `[DOCUMENTATION]` org fields. Dashboard and
      Trustlines rows first render bare (code+issuer), then gain the
      name, description, organisation, and 32×32 logo, labelled
      "Issuer-declared via \<domain\> — unverified". Balances and
      trustline actions are usable before the metadata arrives.
- [ ] An asset whose issuer has no home domain, an unreachable domain, or
      a domain without `/.well-known/stellar.toml` (check the Network
      tab) stays bare with no error, spinner, or layout breakage.
- [ ] Same code, different issuer (e.g. a self-issued copycat of the
      asset above with no home domain): the copycat row shows **no**
      borrowed name/logo, and both rows keep their full issuers visible.
- [ ] Network tab: the only metadata requests are
      `GET https://<home-domain>/.well-known/stellar.toml` (no cookies,
      no `Referer`) and the logo from the same registrable domain;
      reloading within the hour re-reads the issuer account but does not
      refetch the TOML.
- [ ] Stale label: after metadata has loaded, block the home domain in
      DevTools (Network → request blocking), wait out or force cache
      expiry (reload after 1 hour, or temporarily lower
      `ASSET_METADATA_TTL_MS` in a dev build), and reload — the row shows
      the cached metadata labelled "cached copy, refresh failed
      (stale)", not fresh-looking metadata and not an error.

## 24. Account lifecycle states (issue #35)

- [ ] Create a fresh wallet, unlock unfunded — dashboard shows
      "Account not funded yet", minimum starting balance (estimated
      label where applicable), address, Friendbot button; Receive shows
      the same warning above the QR and links to the dashboard faucet.
- [ ] Fund via Friendbot — balance appears after refresh/polling; if
      Horizon lags, Refresh recovers without re-funding.
- [ ] Send XLM down to exactly the minimum balance — dashboard shows
      "exactly at the minimum balance", 0 available, no error.
- [ ] Try adding a trustline with less than one base reserve
      available — Trustlines explains the reserve shortfall and
      blocks/warns; top up and retry succeeds.
- [ ] Hold a non-zero issued balance — its trustline explains why it
      cannot be removed yet; clear to zero, removal succeeds and the
      reserve drops.
- [ ] Send to a never-funded G-address — the error explains the
      destination must first be created with the starting minimum, with
      no raw Horizon code standing alone.
- [ ] Merge/close the account from another client while the dashboard
      is open, then Refresh — dashboard/history show "Account no
      longer found" with lag/wrong-network ambiguity, prior history
      labelled stale, and funding again is warned as creating a fresh
      account.

## 25. Display preferences (issue #147)

- [ ] Dashboard and Status show the Display card. Pick Large text and
      Compact density, reload: both choices stick on dashboard, send,
      receive, trustlines, unlock, and history, with no flash of the
      default size on reload.
- [ ] Large text + Comfortable at 320px wide: no horizontal scroll,
      addresses wrap with copy still reachable, primary actions reachable.
      Repeat with browser zoom at 200% and a long asset code.
- [ ] Compact density: buttons, inputs, and radio rows stay at least
      44px tall; Tab through dashboard and send at the largest setting
      and confirm the focus ring is always visible.
- [ ] Corrupt `nyx.display-preferences.v1` in localStorage (bad JSON,
      then a wrong version): reload falls back to default text and
      comfortable density. Clearing site data resets the same way and
      never changes lock/session state.
- [ ] Lock the wallet with Large text set: unlock screen uses the large
      text and shows no wallet content beyond the stored account hint.

## 26. Saved memo templates (issue #108)

- [ ] Save a named memo and verify it appears in the local-only template picker.
- [ ] Apply a template and verify the memo remains editable and is revalidated at review.
- [ ] Confirm 28 UTF-8 bytes are accepted and 29 bytes are rejected, including multibyte characters and emoji.
- [ ] Confirm empty memos, duplicate names and system-like names are rejected.
- [ ] Confirm corrupted storage and old over-limit templates are ignored safely.
- [ ] Confirm storage quota failures show a user-visible error.
- [ ] Delete a saved template and verify it is removed from local storage.
## 26. Dashboard accessibility audit (WCAG 2.2 AA, issue #75 / backlog #14)

Scope: dashboard screen (`app/page.tsx`, `app/layout.tsx`, `app/globals.css`,
`Header`, `BalanceList`, `HistoryList`, `HistoryDetail`, `NetworkBanner`,
`WalletGate`, `Button`, `Badge`). Routes outside the dashboard remain a
separate follow-up audit.

### Audit method

- Static semantic, ARIA, heading, landmark, and keyboard-interaction review
  across all dashboard components.
- Relative luminance contrast calculations (WCAG 2.2 §1.4.3, normal text ≥
  4.5:1) against the blush palette in `tailwind.config.ts`.
- Reflow/target-size inspection at 320px/360px and 200% zoom, plus
  reduced-motion and forced-colors media query verification.
- Note on automated tooling: no automated checker (`axe-core` / `vitest-axe`)
  was added because adding a new dependency requires maintainer approval first.

### Measured contrast ratios (before → after)

| Token / pairing                                                                               | Before               | After     | AA (4.5:1) |
| --------------------------------------------------------------------------------------------- | -------------------- | --------- | ---------- |
| Primary button (`white` on `blush-500` → `blush-600` `#C24B5B`)                               | 3.55:1 (fail)        | 4.60:1    | Pass       |
| Secondary button & blush badge (`blush-600` → `blush-700` `#A63B49` on `blush-100` `#FBE9EC`) | 3.91:1 (fail)        | 5.24:1    | Pass       |
| Inline links/actions on white (`blush-500` → `blush-700` `#A63B49` on `#FFFFFF`)              | 3.55:1 (fail)        | 6.15:1    | Pass       |
| Received amount & success badge (`#3E8E63` → `#2E744F` on `#FFFFFF`)                          | 4.10:1 (fail)        | 5.56:1    | Pass       |
| `dim` (`#7A6568`) on `#FFFFFF` / `blush-50` / `blush-100`                                     | 5.65 / 5.45 / 4.84:1 | unchanged | Pass       |
| `ink` (`#2B1F21`) on `#FFFFFF` / `blush-50` / `blush-100`                                     | >13:1                | unchanged | Pass       |
| `danger` (`#B3261E`) on `#FFFFFF`                                                             | 6.25:1               | unchanged | Pass       |

### Remediations landed

- Added a keyboard-accessible **Skip to main content** link (`app/layout.tsx`)
  targeting `#main-content`.
- Added a screen-reader `<h1>Wallet dashboard</h1>` in `app/page.tsx` so the
  dashboard heading hierarchy is `h1 → h2 → h3`.
- Added distinct `aria-label`s to desktop (`Primary navigation`) and mobile
  (`Mobile navigation`) `<nav>` landmarks and `aria-current="page"` on active
  tabs in `Header.tsx`; named `NetworkBanner` as `role="region"`.
- Added non-color text badges (`Received`, `Sent`, `Failed`, `Self`,
  `Indirect`) to every history row so meaning never relies on colour alone.
- Added `role="status" aria-live="polite"` announcements for dashboard refresh,
  copy actions, and pagination; `role="alert"` for error banners.
- Added `@media (prefers-reduced-motion: reduce)` and
  `@media (forced-colors: active)` rules in `app/globals.css`.

### Known issues / follow-ups

- Full-app accessibility audit beyond the dashboard (`/send`, `/receive`,
  `/trustlines`, `/swap`, `/contracts`, `/anchors`) is tracked separately.
- Automated `axe-core` / Playwright accessibility regression checks should be
  proposed in an issue for maintainer dependency approval.

### Manual verification checklist

- [ ] Press Tab from the top of the page → **Skip to main content** becomes
      visible and moves focus to `<main>` when activated.
- [ ] Tab through Header, NetworkBanner, BalanceList, Refresh, HistoryList
      (Details, Copy receipt, Load more / Retry) → logical order, always-visible
      focus ring, no keyboard traps.
- [ ] Screen reader (VoiceOver / NVDA) announces balances, direction badges,
      copy/refresh outcomes, and error alerts.
- [ ] Resize to 320px / 200% zoom → no horizontal overflow, controls remain
      reachable and ≥44px tall.
## 27. Accessibility: reduced motion, forced colors, focus (issue #143)

Automated coverage: `tests/anchor-ledger.test.ts` and
`tests/soroban-events.test.ts` cover the new data logic, not the CSS. The
checks below are the visual/manual pass every future UI PR must run.
Emulate both media features in DevTools → Rendering before starting.

- [ ] **Reduced motion** (`prefers-reduced-motion: reduce`): no transition or
      animation runs. Loading and status changes stay visible as text (for
      example "Encrypting your wallet…", "Reading events…", "Checking
      metadata…"); nothing important is conveyed by motion alone.
- [ ] **Forced colors** (`forced-colors: active`): buttons keep a visible
      border in system colours and primary/secondary/danger/ghost styles stay
      distinguishable; disabled controls read as disabled text.
- [ ] Forced colors: inputs keep an edge; an invalid input uses a thicker
      dashed edge and its `role="alert"` text; disabled inputs read grey.
- [ ] Forced colors: badge tones stay distinguishable by border style
      (double = success, dashed = danger, dotted = neutral), never by
      background colour alone.
- [ ] Forced colors: cards keep an edge without their shadow; the current
      navigation tab (`aria-current="page"`) shows an outline and underline.
- [ ] **Keyboard focus**: Tab through every page. Every button, link, input,
      select, textarea, and dialog control shows the standard
      `--nyx-focus-ring` outline with the light halo. A mouse click on the
      same controls does **not** show the ring.
- [ ] Focus ring is visible on `blush-500` primary buttons (the halo keeps it
      off the button fill) and on links inside blush-100 surfaces.
- [ ] **320px width / 200% zoom**: scoped primitives (Button, Input, Card,
      Badge, Dialog and the two new panels) cause no horizontal page scroll
      and no clipped text; long contract ids, hashes, and base64 values wrap.
- [ ] Dialog: Esc, backdrop, and focus cycling still work with reduced motion
      and forced colors on.

## 26. Scan-to-pay QR camera input (mobile)

Automated coverage is `tests/scan-payload.test.ts` (strict payload parser),
`tests/qr-scanner.test.ts` (mocked `BarcodeDetector` / `getUserMedia` stream
lifecycle), and `e2e/send.spec.ts` (rendered Send form + scanner modal). Run
the manual pass below on a mobile browser (HTTPS or `localhost`):

- [ ] At 320px mobile width on `/send`: the **Scan QR** button is clearly
      labelled, wraps cleanly without horizontal overflow, and does not
      request camera permission until tapped.
- [ ] Supported browser (e.g. Android Chrome): tap **Scan QR**, grant camera
      permission, and scan the QR on `/receive` → scanner closes, camera
      indicator turns off immediately, the destination field is pre-filled
      with the `G…` address (still editable), and the form does **not**
      auto-submit or skip **Review payment**.
- [ ] Scan a secret key (`S…`), URL (`https://…`), or `web+stellar:` QR →
      plain explanation shown, destination stays untouched, and the scanned
      payload is never echoed back in full.
- [ ] Deny camera permission (or test while camera is busy in another app) →
      clear error message shown, and pasting into **Destination address**
      continues to work normally.
- [ ] Unsupported browser (e.g. desktop Firefox / iOS Safari without
      `BarcodeDetector`) → no dead **Scan QR** button; honest message tells
      the user to paste the address instead.
- [ ] Standalone PWA mode (installed to home screen): camera opens inline
      (`playsInline`) and stops cleanly on close/success.
## 26. Anchor receipt (issue #127)

- [ ] Generate a receipt from a local anchor record and confirm that it contains the anchor, transaction ID, direction, asset, amount, status history, network, and available transaction hash.
- [ ] Confirm account addresses are truncated and memo contents never appear in text or JSON output.
- [ ] Confirm secret-key-shaped and JWT-shaped values cause receipt generation to be rejected.
- [ ] Confirm a missing transaction hash does not produce an explorer link.
- [ ] Confirm testnet receipts clearly state they have no monetary value.
- [ ] Confirm clipboard failure presents selectable text for manual copying.
## 26. Price history (issue #117)

- [ ] Load a trusted asset's Horizon trade aggregations for hourly and
      daily resolutions; the most recent buckets show, not the oldest.
- [ ] Confirm the chart and OHLC table use the same buckets and values.
- [ ] Confirm missing buckets show "No trades" and chart gaps, never
      interpolated prices, and a long no-trade gap does not freeze the tab.
- [ ] Confirm decimal values retain up to seven places without
      floating-point rounding.
- [ ] On testnet, confirm the testnet market-data disclaimer remains
      visible while loading and after data loads; on mainnet it does not
      claim the prices are testnet prices.
- [ ] Change asset and resolution and verify the previous request is
      cancelled, new data is fetched, and previous data is marked stale
      while loading and after a fetch error.
## 26. Payment receipt (issue #112)

- [ ] Complete a testnet payment and verify the receipt matches the confirmed review values: destination, asset and issuer, amount, memo (when present), fee, network, hash, timestamp, and explorer link.
- [ ] For XLM, the receipt and copied summary both say `XLM`, not `native`.
- [ ] With no memo, neither the receipt card nor copied summary contains a Memo row.
- [ ] With a custom asset and a memo, the copied summary includes the same asset issuer and memo as the card.
- [ ] If clipboard access is unavailable, the page displays selectable receipt text with instructions to copy it manually.
- [ ] Long issuer and memo values wrap without causing horizontal overflow on a narrow viewport.
- [ ] Use **Send another** and verify the previous receipt is cleared.
## 18. Live incoming-payment watcher (issue #42)

Automated coverage is `tests/watcher.test.ts` (fake transport: dedupe,
backoff schedule/jitter, cursor resume, reconcile, cursor-expired fallback,
catch-up cap, pause/resume, teardown, singleton registry, Horizon transport
normalization). Run the manual steps below on testnet with two funded
throwaway accounts (account A in Nyx, account B as sender).

- [ ] Unlock account A on the dashboard. The header shows **Live** (green
      token badge) beside the network badge.
- [ ] From account B, send XLM to account A while watching. Within a few
      seconds the balance updates and the incoming row appears at the top of
      Activity with no page reload — exactly once.
- [ ] Send a rapid burst of payments from B (e.g. 5–10 in a row). Every
      payment appears once in Activity, the balance matches Horizon, and no
      duplicate rows appear.
- [ ] With DevTools → Network set to offline mid-watch, the header shows
      **Reconnecting** or **Offline** (design tokens, not color alone — text
      is present). Restore the network: it returns to **Live** and catches
      up with no missed or duplicated payments.
- [ ] Lock the wallet. No header watcher requests continue in DevTools
      (document/operation polls stop), and after unlocking no stale account
      data from the locked period is shown.
- [ ] Hide the tab (switch away) for a minute, then return. No polls run
      while hidden; on return the badge catches up and missed payments heal.
- [ ] Simulate a long sleep beyond the catch-up cap (or wait for more than
      50 operations while away): the balance shows the latest authoritative
      state and the balance area shows **"Showing latest — more than 50
      updates happened while away."** with no partial replay.
- [ ] Force an invalid cursor in localStorage
      (`nyx.watcher.cursor.v1:testnet:<G…>` → `not-a-cursor`) and reload: if
      Horizon rejects the cursor with HTTP 400/410, the watcher falls back
      visibly ("update cursor expired") and reconciles to the authoritative
      balance.
- [ ] Confirm a trustline change from another account/profile triggers a
      balance refresh (not only payments), and account merge is ignored by
      the UI without crashing.
- [ ] Navigate between Dashboard, Send, Receive, Trustlines, and back:
      DevTools shows only one watcher operation-poll loop per account+network
      (no multiplied subscriptions).
## 19. Portfolio valuation display (issue #47)

Automated coverage is `tests/valuation.test.ts` (rational/exponent price
parsing, zero/negative rejection, half-up rounding boundaries, tiny/large
balances, sum-of-rounded-rows total, partial totals, staleness, visibility
and rate-limit refresh policy, network switch, Horizon orderbook fixtures).
The manual pass below is the rendered UI against live testnet Horizon.

- [ ] Funded dashboard shows an **Indicative value** card below Balance, with
      the "Testnet DEX prices only — thin markets can be manipulated" caveat,
      Horizon orderbook source, and an "as of" time.
- [ ] XLM row shows its exact balance rounded to 7 decimals in XLM and the
      total equals the visible rows summed (no stray cent difference).
- [ ] An issued asset with no DEX orderbook against XLM shows **Unpriced**
      (not 0), is listed under "Excluded (no trustworthy price)", and the
      total is labelled **Partial total**.
- [ ] An issued asset with an orderbook quote shows a value; compare it
      against the Horizon `/order_book` mid-price in DevTools to confirm the
      displayed figure follows the source (indicative only).
- [ ] Block the Horizon host in DevTools, wait for a refresh: the last value
      is kept with a **Stale** badge and error text, never shown as live.
- [ ] Hide the tab for a couple of minutes: no `/order_book` polls run while
      hidden; returning refreshes subject to the 30s rate limit.
- [ ] Switch network (`NEXT_PUBLIC_STELLAR_NETWORK=mainnet`, rebuild): the
      valuation card says mainnet pricing has not been reviewed and shows no
      stale testnet prices. Switch back: testnet prices reload fresh.
## 18. Pending-transaction tracker (issue #44)

Automated coverage is `tests/tx-tracker.test.ts` (mocked Horizon responses for
success, failure with result codes, not-found-yet with backoff, transient
errors, full-window unknown, expiry/retention/cap, dedupe, network filtering,
and history reconciliation). Manual testnet pass below.

- [ ] Send a small testnet payment from `/send`; after success open `/status`:
      the **Submitted transactions** card lists the hash as **pending** (or
      already **confirmed** if the network finalized quickly) with amount,
      asset, and a shortened destination.
- [ ] Reload the browser immediately after submitting: the tracker entry
      survives, polling resumes, and the entry resolves to **confirmed**.
- [ ] Dashboard Activity shows the payment exactly once, linked to its hash
      (not missing while history lags, not duplicated when history catches up).
      Once history contains the hash, the tracker entry is retired and the
      status card no longer lists it.
- [ ] Deliberately submit a failing testnet payment (e.g. send a custom asset
      to an account without a trustline): the tracker resolves it to **failed**
      and shows plain-language text with a next step (for example, "The
      recipient does not have a trustline…"), with no raw XDR.
- [ ] Stop the tracker with **Dismiss** / **Stop tracking** and confirm the
      entry is gone from storage (`nyx.tx_tracker.v1` in localStorage).
- [ ] Simulate a hash that never appears (or block Horizon transaction lookups
      in DevTools): after the tracking window the entry becomes **unknown —
      check explorer** with a working **Copy hash** button, not "failed".
- [ ] Switch network config (testnet ↔ mainnet build): tracker entries for the
      other network are not listed and their hashes are never polled against
      the wrong Horizon.
- [ ] Lock the wallet while an entry is pending: polling stops (no Horizon
      requests in DevTools); unlocking resumes tracking.
- [ ] Confirm localStorage `nyx.tx_tracker.v1` contains only hash, network,
      account, destination, asset, stroops amount, timestamps, and poll state —
      no secret key, seed, password, session material, signed XDR, or builder
      output.
## 18. Resumable send drafts (issue #36)

- [ ] **Reload mid-draft**: enter destination, asset, decimal amount (e.g.
      `0.0000001`), and memo on `/send`, then reload (F5) and unlock within the
      2-minute lock grace window → `/send` opens in **editing** (never
      review/submitting), restores all fields, displays **"Restored draft —
      please re-check"**, and re-runs validation/account/asset checks before
      **Review payment** enables.
- [ ] **Lock/unlock past grace window**: fill a draft, click **Lock** (or wait
      for auto-lock), wait >2 minutes, then unlock and visit `/send` → draft is
      cleared with a non-blocking notice and no submittable tx is resurrected.
- [ ] **Network banner state & wrong-network draft**: verify `NetworkBanner`
      shows `testnet`; planting a `mainnet` draft under `nyx.send_draft.v1` and
      opening `/send` discards it with a non-blocking notice, not a crash.
- [ ] **Corrupt / expired / wrong-version draft**: plant corrupt JSON, an old
      schema version, or an expired `updatedAt` in `nyx.send_draft.v1` → `/send`
      discards it cleanly with a non-blocking notice.
- [ ] **Explicit discard & successful-send clearing**: clicking **Discard draft**
      clears fields and removes `nyx.send_draft.v1` from `localStorage`;
      completing a send clears `nyx.send_draft.v1` immediately on confirmation.
- [ ] **Multi-tab & missing trustline/destination**: editing in a second tab
      updates the first tab into **editing** with a visible notice; drafting an
      untrusted asset or an unfunded/merged destination blocks **Review payment**
      with an inline explanation.
