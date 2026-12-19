# Wallet recovery guide

Nyx is **self-custody** (see [ADR 0001](adr/0001-self-custody-keys.md)): there
is no Nyx account, no email address on file, and no server copy of your
wallet. Nobody — not Nyx, not a maintainer, not support — can reset your
password or restore your wallet for you. This guide explains, for each way
access can be lost, exactly what still works, what does not, and why.

## Find your situation

| #   | Your situation                                                                                          | Outcome                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 1   | [I forgot my password, but I have my secret key backup](#1-forgotten-password-with-a-secret-key-backup) | **Recoverable** — import the secret key and choose a new password.                                              |
| 2   | [I lost my device, but I have my secret key backup](#2-lost-device-with-a-secret-key-backup)            | **Recoverable** — import the secret key on the new device.                                                      |
| 3   | [My browser data was cleared or the stored wallet is damaged](#3-browser-storage-cleared-or-damaged)    | **Recoverable only with the secret key backup.** The password alone cannot help.                                |
| 4   | [I know my password and want the wallet on a new device](#4-known-password-new-device)                  | **The password alone cannot move the wallet.** You need the secret key backup, or the old device.               |
| 5   | [I lost my secret key backup, but the wallet is still unlocked](#5-lost-backup-wallet-still-unlocked)   | **Act now** — Nyx cannot show the secret key again, but you can move your funds to a new wallet while unlocked. |
| 6   | [I have neither the secret key backup nor an unlocked wallet](#6-nothing-survives)                      | **Not recoverable.** No reset exists. On testnet you can start again with a fresh wallet.                       |

If you forgot your password **and** have no secret key backup, go to
[situation 6](#6-nothing-survives) — unless the wallet is still unlocked
somewhere (another tab, browser, or device), in which case go to
[situation 5](#5-lost-backup-wallet-still-unlocked) first and do not lock it.

## The three things that are easy to confuse

- **Secret key (starts with `S`, 56 characters).** This _is_ the account.
  Anyone who has it controls the funds. Nyx shows it exactly once, when the
  wallet is created, and can never show or export it again. Your written or
  otherwise saved copy of it is your **backup**, and it is the only recovery
  path that exists.
- **Password (you choose it, at least 12 characters).** This only unlocks the
  encrypted copy of the secret key stored in _this browser on this device_
  (the `nyx.keystore.v1` entry in local storage). It is not an account
  password: it does not travel to a new device, it cannot be reset by email,
  and knowing it is useless without the encrypted copy it unlocks.
- **Public key / address (starts with `G`, 56 characters).** Safe to share;
  people send funds to it. It cannot restore access to anything.

## Before you start

- Only ever enter your secret key into Nyx's own **Import an existing secret
  key** screen. Never paste it into another website, a form, a chat, or a
  message to anyone claiming they can recover your wallet — anyone asking for
  it is trying to take the funds.
- Importing or creating a wallet in a browser **replaces and erases** the
  wallet already stored in that browser. The setup screen warns you when
  this is about to happen. The account on the network is not deleted — only
  this browser's encrypted copy is — but without that account's secret key
  backup, you will not get back into it.
- Each browser copy is independent. Importing the same secret key in two
  browsers gives you the same account in both places, and each copy can have
  its own password.

## 1. Forgotten password, with a secret key backup

**Outcome: recoverable.** The forgotten password only locked this browser's
encrypted copy. Your backup lets you make a fresh copy with a new password.

1. Open Nyx and go to the setup screen (`/create`). If you are on the unlock
   screen, use **Restore with secret key backup**.
2. Read the warning that this browser already holds a wallet and that
   continuing replaces and erases it. That is expected here: the copy being
   erased is the one you can no longer unlock.
3. Choose **Import an existing secret key**.
4. Paste your secret key (starts with `S`, 56 characters).
5. Choose a new password (at least 12 characters), confirm it, and choose
   **Import wallet**.

You are back in the same account, with the same address and balances. The
old password is gone and no longer matters.

**What will not work:** there is no "forgot password" email, reset link, or
support override. Nyx never received your password or your secret key, so
there is nothing for anyone to reset or hand back. That is the direct
consequence of self-custody ([ADR 0001](adr/0001-self-custody-keys.md)).

**Prevent it next time:** keep the secret key backup somewhere separate from
this device, and keep the password in a password manager. Either one alone
is not enough on a new device — the backup is the one that matters most.

## 2. Lost device, with a secret key backup

**Outcome: recoverable.** The account lives on the Stellar network, not on
the device. The device only held one encrypted copy of the secret key.

1. On the new device, open Nyx and go to the setup screen (`/create`).
2. Choose **Import an existing secret key**.
3. Paste your secret key (starts with `S`, 56 characters).
4. Choose a password for this device (at least 12 characters; it may be the
   same as before or different — it only protects this device's copy), and
   choose **Import wallet**.

You are back in the same account, with the same address and balances.

**One caution:** if the lost device turns up, its copy of the wallet still
exists and still unlocks with its old password. If you think someone else
could unlock it or guess that password, treat the account as exposed: create
a brand-new wallet, back up its secret key, and move your funds to it
following [situation 5](#5-lost-backup-wallet-still-unlocked).

**Prevent it next time:** store the backup separately from the device it
protects. A backup that lives only on the lost device is not a backup.

## 3. Browser storage cleared or damaged

This covers clearing site data, a browser profile being deleted, private /
incognito storage expiring, and the stored wallet data being corrupted. Nyx
keeps the encrypted wallet in one local-storage entry (`nyx.keystore.v1`)
for this site in this browser; when that entry is gone or unreadable, this
browser no longer holds a copy of your wallet.

- If the data is **damaged**, the unlock screen says "Wallet data
  unreadable". Choose **Set up a wallet**.
- If the data was **cleared**, Nyx behaves as if no wallet was ever stored
  here and sends you to the setup screen (`/create`).

**Outcome: recoverable only with the secret key backup.** From the setup
screen, choose **Import an existing secret key**, paste your secret key
(starts with `S`, 56 characters), choose a password, and choose **Import
wallet**. Importing replaces the damaged data. You are back in the same
account, with the same address and balances.

**What will not work:** your password, on its own, recovers nothing here.
The password only decrypts the stored copy; with that copy cleared or
damaged there is nothing left for it to decrypt. You may reuse the same
password for the imported copy, but that is choosing a password again, not
recovering one. If you have no secret key backup, check whether the wallet
is still unlocked in another tab, browser, or device
([situation 5](#5-lost-backup-wallet-still-unlocked)); otherwise this is
[situation 6](#6-nothing-survives).

**Prevent it next time:** before clearing site data or switching browser
profiles, confirm you hold the secret key backup. Note that **Log out**
also deletes this browser's stored copy on purpose (it asks you to confirm
you have the backup first); **Lock** keeps the copy and only clears the key
from memory.

## 4. Known password, new device

**Outcome: the password alone cannot move the wallet.** A Nyx password is
not like a website password that you type in anywhere to reach your account.
It only decrypts the encrypted copy stored in the browser where you set it.
A new device has no copy, so there is nothing for the password to unlock —
and Nyx has no server that could send you one.

What does work, in order of preference:

1. **With the secret key backup:** on the new device, go to `/create`,
   choose **Import an existing secret key**, paste the secret key (starts
   with `S`, 56 characters), and choose a password for the new device. It
   can be the same password as the old device or a different one; each
   browser copy is independent.
2. **Without the backup, but with the old device:** unlock the wallet on the
   old device with your password, then follow
   [situation 5](#5-lost-backup-wallet-still-unlocked) to move the funds to a
   new wallet whose secret key you do back up. Nyx cannot display or export
   the old secret key for you to carry across, even while unlocked.
3. **With neither:** if the old device and the backup are both gone, knowing
   the password does not change the outcome in
   [situation 6](#6-nothing-survives).

**Prevent it next time:** treat the secret key backup, not the password, as
the thing that moves your wallet between devices, and keep it somewhere you
can reach when a device is replaced.

## 5. Lost backup, wallet still unlocked

**Outcome: the secret key itself is not recoverable, but the funds are —
while the wallet stays unlocked.** Nyx shows the secret key exactly once at
creation and has no re-display or export. That is deliberate: a screen that
could reveal the key again would let anyone at an unlocked wallet take the
account permanently. What an unlocked wallet _can_ do is send, so the
recovery is to move the funds to a new wallet whose backup you keep.

**Do not** lock the wallet, log out, close the tab, or create/import a wallet
in this browser before you finish. The wallet locks itself after 5 minutes
of inactivity, and creating or importing in this browser would erase the
wallet you are trying to rescue funds from. If it does lock, unlock it again
with your password if you know it; if you cannot unlock it, this becomes
[situation 6](#6-nothing-survives).

1. Keep this wallet unlocked and open. On a **separate device or browser
   profile**, open Nyx, go to `/create`, and choose **Create a new wallet**.
2. Write down the new secret key when Nyx shows it — this is the only time
   it is shown — confirm you have saved it, and set a password for the new
   wallet.
3. On testnet, fund the new account before sending to it: on the new
   wallet's dashboard, the Balance card offers **Fund this account with
   Friendbot** while the account does not exist on the network yet. A brand
   new account must exist (be funded) before it can receive a payment.
4. If the old wallet holds assets other than XLM, add a trustline for each
   one on the new wallet first (**Trustlines** page: asset code and issuer
   address). An account cannot receive an asset it does not trust, and each
   trustline reserves 0.5 XLM.
5. Back in the old, unlocked wallet, open **Send**. Send each asset to the
   new wallet's public address (starts with `G`, 56 characters), checking
   the full address on the review screen before confirming. Send XLM last,
   so the old account still has XLM for network fees while the other assets
   move.
6. Confirm the balances arrived in the new wallet. Only then is the old
   wallet safe to abandon.

**Limits, stated plainly:** Send moves spendable balances only. The XLM held
back as the account's minimum reserve cannot be sent this way and will be
left behind in the old account; Nyx has no account-merge or close-account
flow to reclaim it. Send also does not move trustlines, offers, or positions
in other features — check those separately before abandoning the old
account.

**Prevent it next time:** back up the new wallet's secret key before funding
it, and keep the backup somewhere separate from the device.

## 6. Nothing survives

This is the situation where you have no secret key backup and no unlocked
wallet: for example, the password is forgotten and the backup is lost, or
the device and the backup are both gone. Knowing the password does not help
if no stored copy remains for it to unlock, and a stored copy does not help
if the password is forgotten.

**Outcome: not recoverable.** The funds remain on the Stellar network at
your address — anyone can see them with the public (`G…`) address — but
moving them requires signing with the secret key, and no copy of that key
exists anywhere Nyx or anyone else can reach. There is no password reset, no
recovery email, and no support process that can restore access; that is what
self-custody means ([ADR 0001](adr/0001-self-custody-keys.md)). Anyone who
claims they can recover the wallet for you, especially if they ask for money
or for a secret key, is running a scam.

**Starting again on testnet:** Nyx is testnet-only, and testnet funds have
no real value. Go to `/create`, choose **Create a new wallet**, back up the
new secret key when it is shown, set a password, then fund the new account
from the dashboard's Balance card with **Fund this account with Friendbot**.
You will have a new address; the old account and anything on it stay as they
were.

**Prevent it next time:** the secret key backup is the wallet. Keep it
somewhere safe and separate from your device before you put anything in the
account, and keep the password in a password manager.

## Appendix: how this guide was verified

Each row above was checked against the code that implements it. The
behaviours the guide relies on are covered by existing tests; the full
end-to-end walkthrough on testnet still needs a maintainer to run it with a
throwaway wallet, and this guide does not claim otherwise.

Code-verified behaviour:

- Import exists at `/create`: pasting a secret key and choosing a password
  encrypts and stores it, replacing any wallet already in that browser, with
  a warning on the setup screen (`app/create/page.tsx`,
  `finalizeWallet` in `lib/wallet/wallet.ts`).
- The secret key is shown once at creation behind an explicit backup
  confirmation; there is no re-display, export, or encrypted-backup surface
  anywhere in the app (`app/create/page.tsx`; no other screen reads key
  material).
- The only stored copy is the encrypted blob in local storage under
  `nyx.keystore.v1`; the password is never stored or transmitted
  (`lib/wallet/storage.ts`, `lib/wallet/keystore.ts`).
- Damaged stored data is detected on the unlock screen, which routes to
  `/create`; missing data also routes to `/create`
  (`app/unlock/page.tsx`, `KeystoreCorruptedError` in
  `lib/wallet/storage.ts`).
- A wrong password and a tampered blob produce one generic error; there is
  no reset path (`lib/wallet/keystore.ts`).
- **Log out** requires acknowledging the backup and deletes the stored blob;
  **Lock** only clears the in-memory session, which also auto-locks after
  5 minutes of inactivity (`components/Header.tsx`, `lib/wallet/session.ts`).
- **Send** exists for XLM and trusted assets, one asset at a time, limited
  to the spendable balance after reserves (`app/send/page.tsx`,
  `components/SendForm.tsx`, `lib/stellar/payments.ts`). A payment to an
  account that does not exist yet is rejected, which is why situation 5
  funds the new account first.
- Friendbot funding exists in-app on testnet for accounts that do not exist
  yet, and is absent on mainnet (`components/BalanceList.tsx`,
  `lib/stellar/friendbot.ts`, `lib/stellar/config.ts`).
- Trustlines can be added by asset code and issuer, reserving 0.5 XLM each
  (`components/TrustlineManager.tsx`).

Existing test coverage for those behaviours: `tests/keystore.test.ts`
(encryption, wrong password, tampering), `tests/storage.test.ts` (missing,
corrupted, and deleted stored data), `tests/session.test.ts` (lock/unlock),
`tests/logout-confirm.test.tsx` (logout confirmation), `tests/friendbot.test.ts`
(Friendbot outcomes, including no request on mainnet), and
`tests/components/send-form.test.tsx` (send form and spendable balance).

Still to verify by a maintainer on testnet (not run for this guide):

- [ ] Situation 1: forget the password on purpose, restore by import, confirm
      the same address and balances, and that the old password no longer
      unlocks anything.
- [ ] Situation 2: import the same backup in a second browser profile and
      confirm the same account appears.
- [ ] Situation 3: clear site data and, separately, corrupt the
      `nyx.keystore.v1` entry; confirm both routes land on import and restore
      the account.
- [ ] Situation 4: confirm a fresh browser offers no password-only path in.
- [ ] Situation 5: with the backup "lost", create a new wallet in a second
      profile, fund it with Friendbot, add a trustline, and move a non-XLM
      asset and then XLM; confirm what reserve XLM is left behind.
- [ ] Situation 6: create a fresh wallet and fund it with Friendbot.
