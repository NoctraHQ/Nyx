# Browser self-custody threat model

This document describes who Nyx defends against, which assets it protects,
where trust boundaries sit, and what risk remains after the existing
mitigations. It is the companion to [docs/security.md](security.md) and
[ADR 0001](adr/0001-self-custody-keys.md), which describe mechanisms rather
than adversaries. Every mitigation below cites a file or behaviour that
exists in this repository today. Anything that does not exist yet is marked
as a **gap** and listed in the residual-risk register, not described as a
control.

> Status: proposed for maintainer review. Nyx holds keys in the browser and
> has not had a professional security review. It remains testnet-only until
> one has happened (see [docs/security.md](security.md)).

## Scope

In scope: the browser app in `app/`, `components/`, and `lib/`, the
`lib/wallet/` keystore/session modules (read-only reference), the
`lib/stellar/` Horizon and RPC clients, the localStorage-backed stores, and
the deployment headers in `next.config.mjs` (read-only reference). Routes
covered by the inventory include `/create`, `/unlock`, `/send`, `/receive`,
`/trustlines`, and `/status`; the remaining routes in
[`lib/route-gate.ts`](../lib/route-gate.ts) share the same boundaries.

Out of scope for this document: Stellar network consensus, Horizon server
integrity, the hosting provider's infrastructure, and a fully compromised
device or browser (see "Out-of-scope adversaries").

## Assets

| Asset                                 | Where it exists                                                                                         | Why it matters                                            | Owner module / reference                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Encrypted keystore envelope           | `localStorage["nyx.keystore.v1"]`                                                                       | Offline theft plus a weak password yields the secret key  | `lib/wallet/storage.ts`, `lib/wallet/keystore.ts`                               |
| Decrypted secret key                  | Memory only: `session.ts` module variable; briefly in `/create` component state before `finalizeWallet` | Anyone holding it can sign transfers                      | `lib/wallet/session.ts`, `app/create/page.tsx`                                  |
| Wallet password                       | Component state on `/unlock` and `/create` only until submit                                            | Decrypts the envelope; it is not the key                  | `app/unlock/page.tsx`, `app/create/page.tsx`                                    |
| Unlocked session / signing capability | Module memory while unlocked; `signTransactionXdr`                                                      | Signs transactions without re-entering the password       | `lib/wallet/session.ts`, `lib/wallet/wallet.ts`                                 |
| Public address and balances           | UI, Horizon responses, optional local stores                                                            | Privacy (linkability), not key loss                       | `lib/stellar/client.ts`, `lib/stellar/account.ts`, `components/BalanceList.tsx` |
| Transaction draft and review data     | React state; send draft in localStorage                                                                 | Tampering or leaking a draft before signing               | `components/SendForm.tsx`, `lib/stellar/draft.ts`                               |
| Clipboard contents                    | Browser clipboard via `lib/clipboard.ts`                                                                | Address substitution or accidental secret copy            | `lib/clipboard.ts`, `components/ui/CopyButton.tsx`                              |
| Local non-secret stores               | History notes, contacts, tracked transactions, drafts, preferences, security log                        | Plaintext on this device if shared; possible privacy leak | `lib/data/local-data.ts` and the modules listed in `docs/security.md`           |
| Backup verification state             | `nyx.backup-verification.v1`                                                                            | Misleading confidence if tampered                         | `lib/backup-verification.ts`, `components/BackupVerification.tsx`               |
| Outbound requests                     | Horizon, Soroban RPC, Friendbot, federation/toml domains, allowlisted anchor                            | Reveal addresses, assets, and metadata to observers       | `lib/stellar/config.ts`, `lib/stellar/client.ts`, `lib/stellar/federation.ts`   |
| Build and static assets               | Next.js chunks, CSS, self-hosted fonts, `/icons/*`                                                      | Compromise lets injected code run with unlock access      | `next.config.mjs`, `app/layout.tsx`                                             |

## Trust boundaries

| Boundary                                         | What crosses it                                                | Trust assumption                                                                                                  | Reference                                                                      |
| ------------------------------------------------ | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| User input → React state                         | Password, secret key on import/create, addresses, memos, notes | React escaping; sensitive fields are cleared on hide/pagehide/lock                                                | `components/useSensitiveField.ts`, `lib/errors.ts`                             |
| React app → localStorage                         | Encrypted envelope and non-secret preferences                  | Any script on the origin can read and write it; integrity of the envelope is enforced by AES-GCM and shape checks | `lib/wallet/storage.ts`, `lib/wallet/keystore.ts`                              |
| Locked state → unlock page                       | Stored public key only                                         | No decryption before a password is supplied; generic failure message                                              | `app/unlock/page.tsx`, `lib/wallet/keystore.ts`                                |
| Session memory → signer                          | Unsigned XDR, network passphrase                               | Only `session.ts` signs, after explicit UI confirmation; XDR is re-parsed against the configured passphrase       | `lib/wallet/session.ts`, `components/SendForm.tsx`                             |
| App origin → Horizon / RPC                       | Public keys, queries, signed XDR                               | Horizon learns account data and IP; it never receives the secret or password                                      | `lib/stellar/client.ts`, `lib/stellar/payments.ts`                             |
| App origin → federation / `stellar.toml` domains | Typed `name*domain` and asset home domains                     | The domain owner controls answers; HTTPS and strict response validation reduce spoofing                           | `lib/stellar/federation.ts`, `lib/stellar/asset-metadata.ts`                   |
| App origin → allowlisted anchor                  | SEP-10 signed challenge, SEP-24 interactive popup              | Only the reviewed allowlist (`testanchor.stellar.org`) is enabled; callback must match origin and opened popup    | `lib/anchors/sep24.ts`, `lib/anchors/auth.ts`                                  |
| Browser document → outside links                 | Explorer, Friendbot, GitHub docs                               | Only HTTPS allowlisted origins via `ExternalLink`; opens with `noopener noreferrer`                               | `components/ui/ExternalLink.tsx`, `lib/stellar/config.ts`                      |
| Build pipeline → runtime                         | Pinned dependencies, Next.js chunks, CSP headers               | Exact versions and lockfile are trusted at build; runtime script integrity relies on CSP and review               | `package.json`, `package-lock.json`, `next.config.mjs`, `docs/supply-chain.md` |

## STRIDE by boundary

### Browser app origin (routes, components, chunks)

- **Spoofing:** a clone site copies the UI; no in-page badge is treated as
  proof. Origin awareness and anti-phishing copy live in
  `components/VerifySite.tsx` and `components/NetworkBanner.tsx`.
- **Tampering:** an XSS or malicious chunk can change the review screen or
  call the signer. React escapes output and no component uses
  `dangerouslySetInnerHTML`; `app/layout.tsx` injects three fixed inline
  theme/locale scripts. CSP still allows `'unsafe-inline'` scripts (gap).
- **Repudiation:** the local security log records some actions without
  account data (`lib/wallet/security-log.ts`), but it is not an audit trail.
- **Information disclosure:** unlocked session memory and the password field
  are reachable by any script in the page; `useSensitiveField` clears fields
  on hide/pagehide/lock, and CSP narrows injection paths.
- **Denial of service:** blocked or full localStorage shows typed recovery
  states instead of a crash (`lib/wallet/storage.ts`, `app/unlock/page.tsx`).
- **Elevation of privilege:** the session signer is the highest privilege;
  it is gated by lock state and explicit confirmation, not by a separate
  origin.

### localStorage

- **Tampering:** AES-GCM authentication makes any ciphertext change fail;
  changing salt or IV derives the wrong key or IV so decryption fails.
  `storage.ts` validates the envelope shape and refuses future versions.
  Gaps: `publicKey` is not bound to the ciphertext, and `iterations` has no
  upper bound (see residual-risk register).
- **Information disclosure:** only encrypted ciphertext and public values are
  stored; the data panel on `/status` lists names and sizes only
  (`lib/data/local-data.ts`, `app/status/page.tsx`).
- **Denial of service:** truncation, wrong shape, quota, and private mode map
  to `KeystoreCorruptedError` or `StorageUnavailableError` and a recovery UI.

### Horizon, RPC, federation, and anchor boundaries

- **Spoofing:** federation answers are bound to the typed domain, validated
  as Stellar addresses, and require confirmation; anchors are allowlisted
  (`lib/stellar/federation.ts`, `lib/anchors/sep24.ts`).
- **Tampering:** a lying Horizon or RPC can change displayed balances,
  history, or simulation results; signed transactions are still constrained
  by what the user confirms and by network consensus.
- **Information disclosure:** Horizon and RPC see the public address and
  query metadata; federation/toml requests reveal the typed domain to that
  host. `docs/privacy.md` lists the request inventory.
- **Denial of service:** read retries are bounded (`lib/stellar/retry.ts`);
  submissions are never retried.

### Clipboard and external links

- **Tampering / spoofing:** receive and send show an address fingerprint so a
  swapped clipboard address is easier to spot; `ExternalLink` rejects
  non-allowlisted or credential-bearing URLs.
- **Information disclosure:** `copyText` refuses secret-shaped payloads and
  auto-clear is best-effort only; OS clipboard managers are outside app
  control.

## Abuse-case register

Each case names what an attacker can do, what happens if it succeeds, the
mitigation that exists today, and what risk remains.

| #   | Abuse case                                             | Attacker capability                                                                       | Impact                                                                                                            | Mitigation in the code today                                                                                                                                                                                                                                                         | Residual risk                                                                                                                                              |
| --- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | XSS on the Nyx origin                                  | Inject script into a Nyx page (e.g. a future DOM sink or a compromised inline script)     | Steal the password while typed, read the unlocked session, or trigger a signing request                           | React escaping; no `dangerouslySetInnerHTML` in components (three fixed scripts in `app/layout.tsx`); CSP `script-src 'self'`; generic unlock error; field clearing on hide/lock (`useSensitiveField`)                                                                               | High: CSP allows `'unsafe-inline'` scripts until nonce/hash work in ADR 0007 lands; injected script runs with full page access                             |
| 2   | Compromised dependency or chunk at build time          | Publish or tamper with an npm package or build artifact                                   | Same as XSS, with higher reach                                                                                    | Exact-pinned versions and committed lockfile; `npm audit` advisory step; review tiers in `docs/supply-chain.md`; no remote scripts or third-party analytics                                                                                                                          | Medium-high: transitive packages, no runtime subresource integrity for chunks, audit is advisory-only                                                      |
| 3   | Malicious browser extension with page access           | Extension content script reads DOM, storage, or injects code                              | Read encrypted blob, observe password or unlocked key, alter requests                                             | None inside the app can stop an extension with page access; sensitive fields clear on hide; CSP partially constrains injected page script                                                                                                                                            | High; treated as out of scope (user must trust installed extensions)                                                                                       |
| 4   | Offline cracking of a stolen keystore                  | Read `nyx.keystore.v1` from a copied profile or backup                                    | Recover the secret key from the password                                                                          | AES-256-GCM with PBKDF2-SHA256 at 600,000 iterations and a random salt/IV (`lib/wallet/keystore.ts`); 12-character minimum and local strength estimator (`lib/wallet/password-strength.ts`)                                                                                          | Medium-high: a weak or reused password falls quickly; no hardware protection                                                                               |
| 5   | localStorage envelope tampering                        | Write arbitrary values to `nyx.keystore.v1`                                               | Bit-flip, truncation, wrong shape, or version skew could corrupt unlock; must not yield a key                     | GCM auth tag makes ciphertext changes fail as `WalletPasswordError`, and changed salt/IV derive the wrong key/IV; `storage.ts` shape/version checks, `inspectStoredWallet`, non-destructive recovery UI                                                                              | Low for confidentiality/integrity; medium for availability (data loss/DoS). Gaps: unauthenticated `publicKey` field and unbounded `iterations` (see below) |
| 6   | Swapping envelope fields between wallets               | Have two valid blobs or write localStorage while unlocked                                 | Try to make wallet A's ciphertext appear under wallet B's address                                                 | Salt/IV/ciphertext changes fail GCM authentication; `decryptSecretKey` checks the envelope version; storage checks field shapes                                                                                                                                                      | Medium: `publicKey` is outside the authenticated ciphertext and is not checked against the decrypted key (gap)                                             |
| 7   | Clipboard snooping or substitution                     | Read or write the clipboard through an OS tool, extension, or malicious page              | Redirect a pasted destination to the attacker, or retain copied addresses; secrets must never reach the clipboard | No copy button for the secret key; `copyText` refuses secret-shaped payloads; best-effort 60-second clear; address fingerprints on receive/send; `ExternalLink`-only explorer links                                                                                                  | Low-medium: public address is public; OS clipboard history and sync are outside app control; manual secret selection remains possible                      |
| 8   | Shared or public computer with persistent localStorage | Use the browser profile after the owner leaves                                            | Read the stored wallet, brute-force it, or use a left-open unlocked session                                       | Encrypted blob, 5-minute inactivity auto-lock, explicit Lock/Log out, lock clears session memory, `/status` local-data panel lists stored keys, logout deletes the blob                                                                                                              | Medium: a weak password or a forgotten unlocked tab still exposes funds; browser profile theft is not preventable                                          |
| 9   | Lookalike site or cloned PWA (phishing)                | Copy Nyx UI on another origin                                                             | User types the password or secret key on the attacker origin                                                      | Origin shown in the network banner and unlock/create notices; `/status` verify-site help; password-manager origin binding advice; no in-page badge claims authenticity (`components/VerifySite.tsx`)                                                                                 | Medium-high: a pixel-perfect clone still works; only browser chrome and user habits help                                                                   |
| 10  | Shoulder-surfing or screenshot during secret display   | Observe the screen during `/create` or backup verification                                | Copy the one-time secret key                                                                                      | Secret shown once in masked/one-time flow; backup confirmation required; `useLeaveGuard` warns on leave; fields clear on page hide; no copy button (`app/create/page.tsx`)                                                                                                           | Medium: cameras and screen capture are outside app control; backup requires the key to be visible once                                                     |
| 11  | Transaction tampering between review and sign          | Co-resident script or malicious extension changes the unsigned XDR in memory after review | Sign a transaction the user did not review                                                                        | Unsigned XDR is built once and reviewed from the same values; signing re-parses XDR against `stellarConfig.networkPassphrase`; 30-second build timeout (`lib/wallet/session.ts`, `components/SendForm.tsx`)                                                                          | High if XSS/extension is present, because in-page state can be altered; without that, low                                                                  |
| 12  | Wrong-network or replay signing                        | Present an XDR built for another network or an old sequence                               | Signature on an unintended network or stale transaction                                                           | `signTransactionXdr` parses under the configured passphrase and checks sequence/fee/time bounds via the built transaction; short timeout; explicit confirmation                                                                                                                      | Low                                                                                                                                                        |
| 13  | Secret key pasted into a normal field                  | Trick or accident pastes `S...` into destination, memo, notes, or federation input        | Key stored in state, notes, logs, or sent to a server                                                             | `classifyDestinationInput` clears secret-shaped destination input before state; `copyText` rejects secret-shaped text; `redactSensitive` scrubs logs/errors; federation rejects secret-shaped input                                                                                  | Low-medium: other free-text fields and imported/exported files are not all guarded by the same classifier                                                  |
| 14  | Federation or asset-metadata spoofing                  | Control a `name*domain` domain or asset home domain                                       | Resolve a name to the attacker's account, or show a fake asset home page                                          | Domain validation; HTTPS-only fetches with manual redirect checks; strict answer validation; confirmation with full address and fresh re-resolution on review; asset search shows full code+issuer and copycat warnings (`lib/stellar/federation.ts`, `lib/stellar/asset-search.ts`) | Medium: a compromised genuine domain controls its answers; a user can still confirm a wrong issuer                                                         |
| 15  | Malicious anchor or reverse tabnabbing                 | Compromise an allowlisted anchor or a popup it opens                                      | Steal an opener navigation or trick a SEP-10 signature                                                            | Single reviewed allowlist (`testanchor.stellar.org`, testnet only); exact-origin popup check; strict callback source/origin check; SEP-10 challenge validation before signing; documented `noopener` exception for this anchor only (`lib/anchors/sep24.ts`, `lib/anchors/auth.ts`)  | Low for testnet; any future anchor needs its own review                                                                                                    |
| 16  | Lying Horizon / RPC or TLS interception                | Operate or intercept the read endpoint                                                    | Show false balances, history, or simulation results; collect queries                                              | HTTPS with HSTS; reads use bounded retries/timeouts; transaction outcomes are verifiable through explorer links; signed submission is checked by the network                                                                                                                         | Medium for display integrity: Nyx trusts Horizon/RPC for reads; confidentiality of queries is metadata-level                                               |
| 17  | Malicious dApp request                                 | Send crafted postMessage requests or links to a dApp API                                  | Trick a signature or leak account connection                                                                      | Prototype is not wired to any signer; grants are in-memory only; review-before-approve contract (`lib/dapp/`, ADR 0006)                                                                                                                                                              | None today (not live); medium until the signer seam is reviewed before shipping                                                                            |
| 18  | Sensitive data in logs, diagnostics, or exports        | Read console output, downloaded diagnostics, receipts, or summary JSON                    | Learn secrets, balances, or addresses                                                                             | `friendlyErrorMessage`/`redactSensitive` scrub logs and errors; diagnostics omit secrets and keystore data and make the public key opt-in; account summary/receipts contain only stated public fields (`lib/errors.ts`, `lib/diagnostics.ts`, `lib/account-summary.ts`)              | Low-medium: redaction is code-based and could miss a new error shape; exported public data is shareable by design                                          |
| 19  | Storage quota, eviction, or private mode               | Fill storage, clear site data, or use a restricted browser context                        | Wallet becomes unreadable or disappears locally                                                                   | Typed storage errors and distinct recovery states; non-destructive inspection; browser persistence request on `/status`; secret-key backup is the recovery path (`lib/storage-health.ts`, `app/unlock/page.tsx`)                                                                     | Medium: local data loss is possible; funds remain on-chain                                                                                                 |
| 20  | Coerced user, evil maid, or compromised OS             | Force the user, control the device, or observe hardware                                   | Unlock or take the key                                                                                            | No duress feature; trust assumption is a clean device/browser                                                                                                                                                                                                                        | High but explicitly out of scope                                                                                                                           |

## Out-of-scope adversaries

The maintainer must sign off on this list. Nyx does **not** defend against:

- A fully compromised operating system, firmware, or browser binary
  (including a hardware keylogger or a malicious browser build).
- A user who is coerced or physically forced to unlock or hand over a
  backup.
- A malicious browser extension or password manager that already has page
  or clipboard access.
- Someone who has already obtained the plaintext secret key or the password
  plus the stored blob.
- A compromised hosting provider or a compromised build machine that serves
  modified Nyx code.
- Stellar network consensus failures or malicious validators.
- Third-party anchor, federation, or asset issuers acting within the
  permissions they were given.

These are stated limits, not hidden gaps. Controls for them would require a
new trust anchor (hardware wallet, backend, or browser guarantee) and are
not claimed.

## Residual-risk register

Likelihood and impact are qualitative (low / medium / high) for testnet use;
mainnet value would raise the impact of every key-related row. None of these
follow-ups is implemented in this document's PR.

| Risk                                                      | Likelihood | Impact | Current mitigation (cited)                                                                                                   | Gap                                                                                                                          | Proposed follow-up                                                                                                                                          | Complexity |
| --------------------------------------------------------- | ---------- | ------ | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| XSS reaches unlocked session or password                  | Medium     | High   | React escaping; no component `dangerouslySetInnerHTML`; CSP `script-src 'self'`; generic unlock error; field clearing        | `script-src` still needs `'unsafe-inline'` for prerendered inline scripts                                                    | Implement the report-only → enforce CSP rollout in [ADR 0007](adr/0007-content-security-policy.md)                                                          | High       |
| Federation makes `connect-src` broad                      | Medium     | Medium | `lib/stellar/federation.ts` validates domains, HTTPS, redirects, and answers; confirmation and re-resolution                 | CSP `connect-src` includes `https:` so a post-XSS script can reach arbitrary HTTPS origins                                   | Decide federation CSP policy in ADR 0007 (per-route exception or design change)                                                                             | Medium     |
| Envelope `publicKey` is not bound to ciphertext           | Low        | Medium | Shape validation in `lib/wallet/storage.ts`; GCM protects salt/IV/ciphertext; `decryptSecretKey` validates the decrypted key | An attacker who can write localStorage can swap `publicKey` between valid blobs; UI identity can disagree with decrypted key | Maintainer issue: bind `publicKey` inside authenticated data or verify the decrypted key's derived public key against the stored field                      | Medium     |
| Unbounded `iterations` in stored envelope                 | Low        | Medium | `inspectStoredWallet` shape validation rejects non-positive/non-integer values; PBKDF2 uses the stored count                 | A crafted positive huge iteration count can make unlock hang/DoS; low counts below 600,000 are accepted                      | Maintainer issue: enforce min/max iteration bounds in `storage.ts` / `keystore.ts` (tests in issue #17 matrix pin current behaviour)                        | Medium     |
| Weak password + stolen blob                               | Medium     | High   | PBKDF2 600k, 12-char minimum, strength estimator, password strength UI copy                                                  | No password recovery/rotation; users can reuse passwords; no hardware-backed key                                             | Password-rotation requirements in [compromise runbook](compromise-runbook.md) appendix; WebAuthn wrapping tracked in `docs/security.md` Open considerations | High       |
| Password compromise vs secret-key compromise response     | Medium     | High   | Security FAQ and compromised-device steps in `docs/security.md`; `/status` anti-phishing help                                | No single calm decision tree for all compromise scenarios                                                                    | [docs/compromise-runbook.md](compromise-runbook.md) (this PR, docs only); link surfaces proposed there                                                      | Medium     |
| Secret key exposure through free-text fields or UI pastes | Low        | High   | Destination paste guard clears secret-shaped input; clipboard helper refuses secrets; error redaction                        | No secret-shaped guard on every free-text field (notes, memo, labels)                                                        | Follow-up issue: reuse `classifyDestinationInput`-style classifier on free-text inputs; keep UI-only guard design                                           | Medium     |
| Compromised dependency                                    | Medium     | High   | Exact pins, lockfile, advisory audit, review tiers, CI                                                                       | Audit is advisory; transitive packages; no chunk SRI                                                                         | Track in `docs/supply-chain.md`; re-lock audit gate after Next major upgrade                                                                                | Medium     |
| Malicious browser extension                               | Medium     | High   | Sensitive-field clearing on hide; CSP; no secret copy control                                                                | Extensions with page access can read state or inject script                                                                  | Out of scope; state in user-facing trust notes; no app-level control                                                                                        | —          |
| Local data loss (quota/eviction/private mode)             | Medium     | Medium | Recovery states, non-destructive inspection, persistence request, backup verification                                        | No guarantee against eviction or user clearing site data                                                                     | Document remains in `docs/recovery.md`; consider export/import of encrypted backup in ADR 0004                                                              | Medium     |
| Phishing clone / lookalike PWA                            | Medium     | High   | Origin display, notices, `/status` help, no authenticity badge, password manager advice                                      | No technical way to stop a clone rendering; user habit is the control                                                        | Keep copy reviewed in `docs/testing-checklist.md` §31; consider stronger onboarding bookmark prompt as follow-up                                            | Low        |
| Read-only data from Horizon/RPC can mislead               | Low        | Medium | HTTPS/HSTS, bounded retries, explorer links, network checks                                                                  | No independent chain verification for displayed balances/history                                                             | State clearly in privacy/UI docs; future light verification is out of scope                                                                                 | High       |
| Unlocked session on unattended device                     | Medium     | High   | 5-minute inactivity auto-lock, explicit Lock/Log out, lock clears memory and stops polling (`docs/auto-lock.md`)             | User can extend activity or leave a tab open; no OS-level lock integration                                                   | Keep auto-lock warning and lock-state tests green; document shared-device steps in runbook                                                                  | Low        |

## Plain-language summary

This section is written to be linked from the unlock and create screens
later. It is not shown in the app today.

- Nyx keeps your key in this browser, encrypted with your password. Anyone
  who gets both your saved browser data and your password can take your
  funds. Use a long password that you do not reuse.
- Nyx can stop mistakes and casual attacks. It cannot stop malware, a
  hostile browser extension, or someone who controls your whole device.
- If a site looks like Nyx but has a different address, close it. Check the
  address bar and open Nyx from your own bookmark.
- Nyx will never ask for your secret key in a message, email, or support
  chat, and it has no password reset. Save your secret key backup offline.
- If you think your password or secret key was exposed, act first: move
  assets to a fresh wallet from a clean device. Changing the password does
  not protect a key that may already be known. See the
  [compromise runbook](compromise-runbook.md).
- Nyx currently runs on Stellar testnet, where funds have no real value.
  Testnet use does not prove mainnet safety.

## Review and maintenance

- Re-check this document when a route, storage key, network endpoint, or
  security header changes.
- Any mitigation claim must point to a file that exists; add a test or
  checklist item to `docs/testing-checklist.md` when a control is
  behavioural.
- The out-of-scope adversary list needs maintainer sign-off before this
  document is treated as accepted.
