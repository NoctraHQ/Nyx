# Compromise and password-rotation runbook

This runbook is for a user who thinks their wallet, password, or device may
be compromised, and for the maintainer answering that report. It is a calm
checklist, not a diagnosis. Start with the first action in the matching
scenario; details follow after.

> **The one rule that matters:** a password protects the copy of your key
> stored in one browser. It does not change the Stellar account. If the
> secret key itself may be known, create a fresh wallet and move your assets
> there. Re-encrypting the same key with a new password does not help.

Nyx can only read or change data in this browser. It has no server, no
support console, and no password reset. Never paste a secret key or password
into a support message, email, chat, or third-party "recovery" site.

## Quick decision table

| What happened                                   | Is the secret key possibly known?                                                                                                                         | Action                                                                                                                                 |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Password typed on a clone / lookalike site      | **Yes** — treat the key as exposed (the clone may also have captured keystore data from that origin only if you used it there; the secret is the account) | **Create a fresh wallet on a clean device and migrate assets now.**                                                                    |
| Device stolen, wallet was locked                | Maybe (offline attack on the stored blob)                                                                                                                 | If the password was strong and unique, change password after locking/removing the old device; otherwise migrate. When unsure, migrate. |
| Device stolen, wallet was unlocked              | **Yes** — assume the session or key can be used                                                                                                           | **Create a fresh wallet on a clean device and migrate assets now.**                                                                    |
| Malware suspected on this device                | **Yes** — assume the password and unlocked key were observable                                                                                            | **Create a fresh wallet on a clean device and migrate assets now.**                                                                    |
| Backup of the secret key found by a third party | **Yes** — a backup is the key itself                                                                                                                      | **Create a fresh wallet on a clean device and migrate assets now.**                                                                    |
| Unexplained outgoing payment in history         | **Yes** — someone signed with the key or an unlocked session                                                                                              | **Create a fresh wallet on a clean device and migrate assets now.**                                                                    |
| Precautionary, nothing observed                 | No                                                                                                                                                        | Lock/log out on shared devices, verify backup, keep the password unique. No migration needed.                                          |

Useful references: [recovery guide](recovery.md), [security FAQ](security-faq.md),
[security design](security.md), and the in-app **Verify site** help on
`/status`.

## Step 0 — First 5 minutes (any scenario where the key may be exposed)

1. **Do not** log out or clear browser data on the suspect device yet. The
   encrypted blob and history there may help you understand what happened,
   and logging out erases the blob.
2. Move to a **different, clean device or a fresh browser profile**. Open
   Nyx from the address you know (a bookmark or typed URL), not from a link.
3. Create a **fresh wallet** in Nyx on that clean device. Write down the new
   secret key once and store it offline.
4. Send the **full available balance** of each asset to the new account.
   Check the destination address on the review screen; consider a small
   test payment first if the account holds valuable or unusual assets.
5. Treat the old secret key and old password as burned. Do not reuse the old
   password anywhere.

Why moving funds is first: an attacker who has the key or an unlocked
session can send a payment at any time. Changing the password only changes
how the local copy is encrypted; it does not stop the attacker's copy.

## Scenario 1 — Password entered on a clone or lookalike site

The clone received whatever you typed. If you only entered the password
there, it did not have your local browser's keystore, but it may have seen
the password you use to protect it (and possibly the same password
elsewhere). If you also typed or pasted a secret key, or imported a wallet
on the clone, treat the key as directly exposed.

**Immediate action:** create a fresh wallet from a clean device and migrate
all assets. This applies whether you typed only a password or also a secret
key, because a clone is not the Nyx origin and you cannot trust what it
stored. Do not reuse the password.

Details:

- If the same password protects other accounts (email, other wallets, other
  sites), change it there too.
- Do not try to "log in" to the clone again to delete data.
- If funds are still on the old account and the network is testnet, they
  have no real value; still practise the full migration so the habit is
  correct.
- Report the clone through GitHub private vulnerability reporting (link on
  `/status` under Verify site). Include the lookalike address and a
  screenshot. Never include your password or secret key.

## Scenario 2 — Device stolen or lost while the wallet was locked

The thief has the browser profile and the encrypted keystore, not the
unlocked key. Recovery depends on whether your password can resist an
offline guessing attack. Nyx uses AES-256-GCM with PBKDF2-SHA256 at 600,000
iterations and a random salt (`lib/wallet/keystore.ts`), so a long, unique,
non-dictionary password is hard to crack; a short or reused password is not.

**Immediate action:** if the password was strong and unique to Nyx, open the
wallet on a clean device using your secret key backup, import it with a new
password, then migrate funds to a fresh account only if you judge the
password guessable or you see unexpected activity. If you are unsure, or
the password was weak or reused, create a fresh wallet and migrate now.
Do **not** log out on the stolen device; you cannot reach it anyway, and
clearing its storage remotely is not possible from Nyx.

Details:

- Changing the password alone is enough only when the key itself is not
  exposed **and** the old blob on the stolen device cannot be decrypted.
  Because you cannot verify that remotely, migration is the safe choice.
- If the device had other wallets or apps, treat those separately.
- On testnet, funds have no value; on a future mainnet build, migrate first
  and worry about the old device later.

## Scenario 3 — Device stolen or lost while the wallet was unlocked

The unlocked key lives in browser memory and can sign transactions while
the session is open (up to the 5-minute inactivity auto-lock, or until tab
close). A thief with the device during that window has the same power as
you.

**Immediate action:** create a fresh wallet on a clean device and migrate
all assets now. Changing the password does not help because the attacker may
already have the key or a valid session.

Details:

- Locking the old device remotely is not possible from Nyx. If the device
  is still with you, press **Lock** immediately, then follow Scenario 2.
- After migrating, stop using the old account. Do not send more funds to it.

## Scenario 4 — Malware or a hostile browser extension suspected

Malware or an extension with page access can observe the password while you
type, read the unlocked key from page memory, and alter a transaction before
you sign it. Nyx cannot defend inside a compromised browser
([threat model](threat-model.md) lists this as out of scope).

**Immediate action:** use a different, clean device to create a fresh wallet
and migrate all assets now. Do not type your password or secret key on the
suspect device again.

Details:

- After migrating, remove the suspect extension, run a malware scan, and
  reinstall the browser if needed.
- Treat any password typed on that device as exposed; change it on other
  services where it was used.
- Do not import the old secret key into the new device; that would bring the
  exposed key along.

## Scenario 5 — Secret-key backup found by a third party

A written backup or exported file is the raw key. Whoever finds it can move
funds without needing your password or device.

**Immediate action:** create a fresh wallet on a clean device and migrate
all assets now. The old key is burned; changing the password on the old
wallet does not change the account.

Details:

- Move the backup to a safe place only after migration completes, or destroy
  the old copy once the account is empty.
- If you later need to keep the old account for records, label it clearly as
  retired and never fund it again.
- Check the old account history for any payments you did not make.

## Scenario 6 — Unexplained outgoing payment in activity

An outgoing payment you did not make means someone signed with your key or
used an unlocked session. History rows in `components/HistoryList.tsx` show
direction, asset, amount, counterparty, time, and transaction hash; open the
explorer link to confirm on-chain details.

**Immediate action:** create a fresh wallet on a clean device and migrate
any remaining assets now. Do not wait to find the cause first.

Details:

- Record the transaction hash and time for your own report. It is public
  data; never include a secret key or password in a report.
- Check whether you left the wallet unlocked on a shared device, or entered
  the password on a suspicious site.
- If there are more funds arriving later, do not send them to the old
  account.
- On testnet, this may be a test run or a scripted transaction; still treat
  the key as exposed if you did not make it.

## Migrating assets and trustlines

Migration means: new wallet on a clean device, send everything, then retire
the old account.

- **Native XLM:** leave the old account's minimum reserve until the last
  send. Nyx computes spendable balance as total minus reserve
  (`lib/stellar/reserves.ts`, `lib/stellar/validation.ts`). Sending the
  spendable amount leaves the old account funded at reserve or above.
- **Issued assets with trustlines:** send the full asset balance to the new
  account **after** adding the same trustline (same asset code and issuer)
  on the new account. Without the trustline, the send fails and the assets
  stay on the old account. Adding a trustline increases the new account's
  reserve requirement by 0.5 XLM per trustline on Stellar.
- **Assets you cannot move:** some issuer or anchor assets may restrict
  transfers, have a lockup, or require the issuer to act. Check the issuer's
  terms. Do not assume migration can move every asset; confirm the new
  account can receive it with a small amount first.
- **Unfunded account:** an account with no XLM or below reserve cannot send
  assets and may not exist on the ledger. If the old account is unfunded,
  there is nothing to migrate; create the fresh wallet and fund it on
  testnet with Friendbot.
- **After migration:** verify balances on the new account, verify the new
  secret-key backup, and log out of the old wallet on devices you control.
  Logging out deletes only the local encrypted blob; it does not delete the
  old account on-chain or change its key. On the compromised device, do not
  log out until you no longer need its history.
- **Retiring a trustline:** remove trustlines only after the old account
  holds a zero balance for that asset; removal refunds the reserve. If the
  account still holds unsellable assets, keep the trustline or leave the
  dust; do not remove it early.

## Testnet-specific notes

- Nyx currently targets Stellar testnet, where funds have no real value.
  Practise the full workflow anyway; the steps are the same on mainnet.
- Testnet Friendbot can fund a fresh account. Testnet resets wipe accounts
  and history; do not rely on testnet history as evidence.
- A testnet compromise still deserves a report if it came from a clone or a
  Nyx bug, because the same issue would affect mainnet.
- Do not import an account that holds real mainnet assets into a testnet
  build; the network banner warns about this on `/create` and `/unlock`.

## Proposed in-app links (specification only, not implemented here)

These surfaces should link to this runbook in a later, maintainer-approved
change. This PR does not edit any app code.

| Surface                                    | Current reference            | Proposed link                                                                                                    |
| ------------------------------------------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `/unlock` help ("Forgot password" area)    | `app/unlock/page.tsx`        | "Think someone else has your key or password? Read the compromise runbook" linking to this document              |
| `/create` setup screen                     | `app/create/page.tsx`        | Same link in the safety copy; keep the one-time backup warning prominent                                         |
| `/status` Verify site help                 | `components/VerifySite.tsx`  | Link after the clone steps for the detailed decision tree                                                        |
| Activity anomaly (unexpected outgoing row) | `components/HistoryList.tsx` | A small help link on failed/unexpected outgoing rows, or a note in the activity header, linking to this document |
| `/status` local data / security activity   | `app/status/page.tsx`        | Read-only link in the security activity section                                                                  |

Link target should be the repository docs URL (same pattern as
`RECOVERY_GUIDE_URL` in `app/create/page.tsx` and `app/unlock/page.tsx`),
not a third-party site.

## What Nyx cannot do

- Recover a forgotten password or decrypt a damaged blob
  ([recovery guide](recovery.md)).
- Rotate the Stellar key of an existing account. A Stellar account's key can
  only be changed by the account's own signed `setOptions` transaction; Nyx
  does not implement key rotation or multi-signer recovery. That is why
  migration to a fresh account is the response to key exposure.
- Freeze, reverse, or recall a payment. Contact the recipient or issuer only
  through channels you already trust; Nyx support cannot reverse a
  transaction.
- Lock a stolen device or erase its browser storage remotely.

## Appendix — Requirements for a future password-rotation feature

**Future maintainer work only.** This appendix is requirements, not code.
`lib/wallet/keystore.ts`, `lib/wallet/session.ts`, and signing are
maintainer-only (ADR 0001); implementing rotation needs maintainer review and
new tests. No rotation feature exists today.

If a password-rotation feature is built, it must:

1. **Re-encrypt with a fresh envelope:** generate a new random salt and IV,
   derive a new key from the new password at the current iteration count,
   encrypt the same secret key, and replace the stored blob only after the
   new envelope is verified by a successful decrypt in memory.
2. **Be atomic and fail-safe:** a failure during derivation or save must
   leave the old valid envelope intact. Quota or storage errors must not
   delete the old blob.
3. **Require the old password (or an unlocked session) and explicit user
   confirmation:** never rotate silently, and never accept a new password
   shorter than `MIN_PASSWORD_LENGTH`.
4. **Invalidate old copies locally:** after a successful save, delete only
   the old `nyx.keystore.v1` blob; there are no other local copies to remove.
   Old browser profiles, backups, and copied blobs cannot be invalidated —
   the UI and docs must state that rotation does **not** stop someone who
   already has the secret key, and does not protect a stolen copy of the old
   blob against offline guessing with the old password.
5. **Preserve session handling:** keep or re-open the unlocked session with
   the same in-memory key, reset the inactivity timer, and clear all
   password fields and sensitive state after success. Lock/clear the
   session if rotation fails in a way that could leave inconsistent state.
6. **Keep the generic error guarantee:** failure messages for wrong old
   password and tampered data must stay indistinguishable; logs and
   telemetry must never contain the old or new password, secret key, salt,
   or derived key.
7. **Not be treated as key rotation:** the UI copy must say that rotation
   changes only the local password, and must link to this runbook for
   compromise cases that need migration.
8. **Ship with tests:** keystore tests for re-encryption, failure rollback,
   wrong old password, and tampered old blob; session tests for lock state;
   and checklist updates in `docs/testing-checklist.md`.
