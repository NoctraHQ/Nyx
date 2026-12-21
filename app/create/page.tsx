"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { VerifySiteNotice } from "../../components/VerifySite";
import { Button } from "../../components/ui/Button";
import { Card, CardTitle } from "../../components/ui/Card";
import { Input } from "../../components/ui/Input";
import { FormErrorSummary } from "../../components/ui/FormErrorSummary";
import { PasswordInput } from "../../components/ui/PasswordInput";
import { CopyButton } from "../../components/ui/CopyButton";
import { useSensitiveField } from "../../components/useSensitiveField";
import {
  CreateFlowProgress,
  type CreateStage,
} from "../../components/CreateFlowProgress";
import { useLeaveGuard } from "../../components/useLeaveGuard";
import { useWallet } from "../../components/WalletProvider";
import { createWallet, finalizeWallet, isValidSecretKey } from "../../lib/wallet/wallet";
import { MIN_PASSWORD_LENGTH } from "../../lib/wallet/keystore";
import { estimatePasswordStrength } from "../../lib/wallet/password-strength";
import { friendlyErrorMessage } from "../../lib/errors";
import { recordBackupConfirmed } from "../../lib/wallet/security-log";

/**
 * The recovery guide lives in the repository docs; the app does not serve
 * docs itself, so help copy links to it on GitHub (external-link pattern
 * matches the explorer links elsewhere in the app).
 */
const RECOVERY_GUIDE_URL = "https://github.com/NoctraHQ/Nyx/blob/main/docs/recovery.md";

/** Which step of the setup flow the user is on. */
type Stage = CreateStage;

const LEAVE_MESSAGE =
  "Your secret key is shown only once and will not be shown again. " +
  "If you leave now without saving it, you may lose access to this wallet. Leave anyway?";

/**
 * Wallet setup: create a brand-new keypair (with a one-time secret key
 * display and explicit backup confirmation) or import an existing secret
 * key, then set the password that encrypts it. The secret key lives in this
 * component's state only until `finalizeWallet` encrypts it; it is never
 * logged, placed in the URL, or stored in plain text.
 */
export default function CreateWalletPage() {
  const router = useRouter();
  const { walletStatus, friendlyError } = useWallet();

  const [stage, setStage] = useState<Stage>("choice");
  const [mode, setMode] = useState<"create" | "import">("create");
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [secretKey, setSecretKey] = useState<string | null>(null);
  const [importValue, setImportValue] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [confirmedBackup, setConfirmedBackup] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [replaceAcknowledged, setReplaceAcknowledged] = useState(false);

  // Armed only while the one-time secret is on screen and not yet confirmed
  // as saved; disarms on confirmation and never runs on any other step.
  useLeaveGuard(
    stage === "backup" && secretKey !== null && !confirmedBackup,
    LEAVE_MESSAGE
  );
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [submitCount, setSubmitCount] = useState(0);
  const errorSummaryRef = useRef<HTMLDivElement>(null);

  const clearSensitive = useCallback(() => {
    setPassword("");
    setConfirmPassword("");
    setImportValue("");
    setSecretKey(null);
    setConfirmedBackup(false);
    // The backup step requires the secret key to render. Return to a valid
    // setup screen instead of leaving the user on an empty conditional step.
    setPublicKey(null);
    setStage("choice");
    setMode("create");
    setError(null);
    setImportError(null);
  }, []);
  useSensitiveField(clearSensitive);

  const storageUnavailable = walletStatus === "unavailable";
  const replacing =
    walletStatus === "locked" ||
    walletStatus === "unlocked" ||
    walletStatus === "damaged";
  const canStart =
    !storageUnavailable &&
    walletStatus !== "checking" &&
    (!replacing || replaceAcknowledged);

  const strength = useMemo(
    () => estimatePasswordStrength(password, { publicKey }),
    [password, publicKey]
  );
  const passwordReady =
    password.length >= MIN_PASSWORD_LENGTH && confirmPassword === password;

  const startCreate = () => {
    if (!canStart) return;
    setError(null);
    const created = createWallet();
    setMode("create");
    setPublicKey(created.publicKey);
    setSecretKey(created.secretKey);
    setStage("backup");
  };

  const startImport = () => {
    if (!canStart) return;
    setError(null);
    setImportError(null);
    setMode("import");
    setPublicKey(null);
    setSecretKey(null);
    setStage("password");
  };

  const continueFromBackup = () => {
    if (!confirmedBackup || !secretKey) return;
    // Records the confirmation tick only — not proof the backup is
    // correct (Nyx has no re-entry verification surface). See #25.
    recordBackupConfirmed();
    setError(null);
    setStage("password");
  };

  const fieldErrors: { fieldId: string; message: string }[] = [];
  if (submitAttempted && mode === "import" && !isValidSecretKey(importValue.trim())) {
    fieldErrors.push({ fieldId: "create-secret-key", message: "Enter a valid Stellar secret key (starts with S, 56 characters)." });
  }
  if (submitAttempted && password.length < MIN_PASSWORD_LENGTH) {
    fieldErrors.push({ fieldId: "create-password", message: `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.` });
  }
  if (submitAttempted && confirmPassword !== password) {
    fieldErrors.push({ fieldId: "create-confirm-password", message: "The two passwords do not match." });
  } else if (submitAttempted && confirmPassword.length < MIN_PASSWORD_LENGTH) {
    fieldErrors.push({ fieldId: "create-confirm-password", message: `Confirm your password (at least ${MIN_PASSWORD_LENGTH} characters).` });
  }

  useEffect(() => {
    if (submitCount > 0 && fieldErrors.length > 0) {
      errorSummaryRef.current?.focus();
    }
    // Focus only on a fresh submit attempt, never while typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submitCount]);

  const submit = async () => {
    setSubmitAttempted(true);
    setSubmitCount((c) => c + 1);
    const secret = mode === "create" ? secretKey : importValue.trim();
    if (!secret || !isValidSecretKey(secret)) {
      if (mode === "import") {
        setImportError(
          "That is not a valid Stellar secret key (starts with S, 56 characters)."
        );
      } else {
        setError("The generated key was lost. Start over to create a new wallet.");
      }
      setTimeout(() => errorSummaryRef.current?.focus(), 0);
      return;
    }
    if (!passwordReady) {
      setError(
        confirmPassword !== password
          ? "The two passwords do not match."
          : `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`
      );
      setTimeout(() => errorSummaryRef.current?.focus(), 0);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await finalizeWallet(secret, password);
      // Scrub the plaintext key and password from this component's state.
      setSecretKey(null);
      setImportValue("");
      setPassword("");
      setConfirmPassword("");
      setStage("done");
      router.replace("/");
    } catch (e) {
      console.error(friendlyErrorMessage(e));
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  if (storageUnavailable) {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-5">
        <VerifySiteNotice variant="create" />
        <Card>
          <CardTitle>Wallet storage is unavailable</CardTitle>
          <p className="text-sm text-ink dark:text-ink-dark">
            This browser is blocking site storage, so Nyx cannot read or safely create or
            import a wallet. This is different from having no wallet: allow site storage
            for this origin, or leave private browsing, then reload.
          </p>
          <div className="mt-4">
            <Button onClick={() => window.location.reload()}>Reload</Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      <CreateFlowProgress mode={mode} stage={stage} />
      <VerifySiteNotice variant="create" />
      {replacing && stage === "choice" && (
        <div className="rounded-xl border border-danger/30 bg-danger/5 p-4 text-sm text-ink dark:text-ink-dark">
          {walletStatus === "damaged"
            ? "This browser holds wallet data that Nyx cannot read in this build. If a newer version of Nyx saved it, open the newer build instead of replacing it."
            : "This browser already holds a wallet."}{" "}
          Creating or importing a new one
          <span className="font-medium"> replaces and erases it</span> — make sure the
          current wallet&apos;s secret key is backed up first.{" "}
          <button
            type="button"
            className="font-medium text-blush-500 hover:text-blush-600"
            onClick={() => router.replace("/unlock")}
          >
            {walletStatus === "damaged" ? "Go to recovery →" : "Go to unlock →"}
          </button>
          <label className="mt-3 flex items-start gap-2 text-sm text-ink dark:text-ink-dark">
            <input
              type="checkbox"
              checked={replaceAcknowledged}
              onChange={(e) => setReplaceAcknowledged(e.target.checked)}
              className="mt-0.5 accent-blush-500"
            />
            I understand this replaces the existing stored data, and I have my secret key
            backup saved somewhere safe.
          </label>
        </div>
      )}

      {stage === "choice" && (
        <Card>
          <CardTitle>Set up your wallet</CardTitle>
          <p className="text-sm text-dim dark:text-dim-dark">
            Nyx generates its own keys and stores them encrypted with a password you
            choose. No browser extension is involved.
          </p>
          <p className="mt-2 text-sm text-dim dark:text-dim-dark">
            There is no Nyx account and no password reset. Your password only unlocks the
            copy stored in this browser; your secret key backup (starts with S, 56
            characters) is the only way to restore the wallet on another device or after a
            forgotten password.{" "}
            <a
              href={RECOVERY_GUIDE_URL}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-blush-500 hover:text-blush-600"
            >
              Read the recovery guide →
            </a>
          </p>
          <div className="mt-4 flex flex-col gap-3">
            <Button onClick={startCreate} disabled={!canStart}>
              Create a new wallet
            </Button>
            <Button variant="secondary" onClick={startImport} disabled={!canStart}>
              Import an existing secret key
            </Button>
          </div>
        </Card>
      )}

      {stage === "backup" && publicKey && secretKey && (
        <Card>
          <CardTitle>Your new wallet — write this down now</CardTitle>
          <p className="text-sm text-ink dark:text-ink-dark">
            This is the <span className="font-medium">only time</span> Nyx will show your
            secret key — it cannot be shown or exported again later, even while the wallet
            is unlocked. Anyone with this key controls the account. Keep the backup
            somewhere safe and separate from this device: without it, a forgotten
            password, a lost device, or cleared browser data means the funds cannot be
            recovered.
          </p>
          <ReadOnlyField label="Public key (share to receive funds)" value={publicKey} copyable />
          <div className="mt-3">
            <ReadOnlyField
              label="Secret key (never share, never lose)"
              value={secretKey}
              danger
            />
          </div>
          <label htmlFor="create-backup-confirmed" className="mt-4 flex items-start gap-2 text-sm text-ink dark:text-ink-dark">
            <input
              id="create-backup-confirmed"
              type="checkbox"
              checked={confirmedBackup}
              onChange={(e) => setConfirmedBackup(e.target.checked)}
              className="mt-0.5 accent-blush-500"
            />
            I&apos;ve saved my secret key somewhere safe.
          </label>
          <div className="mt-4">
            <Button onClick={continueFromBackup} disabled={!confirmedBackup}>
              Continue
            </Button>
          </div>
        </Card>
      )}

      {stage === "password" && (
        <Card>
          <CardTitle>
            {mode === "create" ? "Choose your password" : "Import and protect your key"}
          </CardTitle>
          {mode === "import" && (
            <p className="mb-4 text-sm text-dim dark:text-dim-dark">
              Importing restores the account this secret key controls and replaces any
              wallet stored in this browser. Choose a password for this browser&apos;s
              copy — it does not need to match any password used elsewhere.
            </p>
          )}
          {mode === "import" && (
            <div className="mb-4">
              <Input
                id="create-secret-key"
                label="Secret key"
                required
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="S…"
                value={importValue}
                onChange={(e) => setImportValue(e.target.value)}
                error={importError ?? (submitAttempted && !isValidSecretKey(importValue.trim()) ? "Enter a valid Stellar secret key (starts with S, 56 characters)." : undefined)}
                hint="Starts with S, 56 characters. Nyx asks for it only here when you choose import; it is encrypted immediately and never stored in plain text. Support will never ask for it."
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          )}
          <form
            className="flex flex-col gap-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <FormErrorSummary ref={errorSummaryRef} errors={fieldErrors} />
            <div>
              <PasswordInput
                id="create-password"
                label="Password"
                required
                error={submitAttempted && password.length < MIN_PASSWORD_LENGTH ? `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.` : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                hint={`Nyx asks for this password to encrypt your wallet in this browser, and cannot reset it for you. Support will never ask for it or your secret key. At least ${MIN_PASSWORD_LENGTH} characters. If you forget it, only your secret key backup can restore access, with a new password.`}
                autoComplete="new-password"
              />
              <StrengthMeter
                score={strength.score}
                label={strength.label}
                suggestions={strength.suggestions}
              />
            </div>
            <PasswordInput
              id="create-confirm-password"
              label="Confirm password"
              required
              hint="Type it again to catch typos. Nyx support will never ask for your password or secret key."
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              error={
                confirmPassword.length > 0 && confirmPassword !== password
                  ? "The two passwords do not match."
                  : submitAttempted && confirmPassword.length < MIN_PASSWORD_LENGTH
                    ? `Confirm your password (at least ${MIN_PASSWORD_LENGTH} characters).`
                    : undefined
              }
              autoComplete="new-password"
            />
            {error && <p className="text-sm text-danger dark:text-danger-dark">{error}</p>}
            <div className="flex gap-3">
              {mode === "import" && (
                <Button type="button" variant="secondary" onClick={() => setStage("choice")}>
                  Back
                </Button>
              )}
              <Button type="submit" disabled={busy}>
                {busy
                  ? "Encrypting your wallet…"
                  : mode === "import"
                    ? "Import wallet"
                    : "Create wallet"}
              </Button>
            </div>
            <p className="text-xs text-dim dark:text-dim-dark">
              Encryption runs in your browser (AES-GCM, 600,000 key-derivation steps),
              which takes a second or two.
            </p>
          </form>
        </Card>
      )}

      {stage === "done" && (
        <Card>
          <CardTitle>Wallet ready</CardTitle>
          <p className="text-sm text-dim dark:text-dim-dark" role="status">
            Your wallet is encrypted and saved. Taking you to your dashboard…
          </p>
        </Card>
      )}
    </div>
  );
}

/**
 * Monospace, selectable display for key material. Only public values get a
 * copy button (issue #22): the secret key is never offered for copying,
 * because clipboard managers and sync services silently retain it. Write
 * the secret down instead.
 */
function ReadOnlyField({
  label,
  value,
  danger = false,
  copyable = false,
}: {
  label: string;
  value: string;
  danger?: boolean;
  copyable?: boolean;
}) {
  return (
    <div className="mt-4">
      <p className="text-sm font-medium text-ink dark:text-ink-dark">{label}</p>
      <div className="mt-1 flex items-center gap-2">
        <code
          className={`flex-1 break-all rounded-xl border bg-blush-50 p-3 font-mono text-xs ${
            danger ? "border-danger/40 text-danger dark:text-danger-dark" : "border-blush-200 text-ink dark:text-ink-dark"
          }`}
        >
          {value}
        </code>
        {copyable && (
          <CopyButton value={value} label="Copy" copiedLabel="Copied" variant="ghost" />
        )}
      </div>
      {danger && (
        <p className="mt-1 text-xs text-dim dark:text-dim-dark">
          No copy button on purpose: clipboard managers and sync services can
          retain copied secrets. Write this key down somewhere safe instead.
        </p>
      )}
    </div>
  );
}

function StrengthMeter({
  score,
  label,
  suggestions,
}: {
  score: number;
  label: string;
  suggestions: string[];
}) {
  const tone =
    label === "Weak" ? "bg-danger" : label === "Fair" ? "bg-blush-500" : "bg-success";
  return (
    <div aria-live="polite" className={score === 0 ? "sr-only" : "mt-2"}>
      {score > 0 && (
        <>
          <div className="flex items-center gap-2">
            <div className="flex h-1.5 flex-1 gap-1" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((step) => (
                <div
                  key={step}
                  className={`flex-1 rounded-full ${step <= score ? tone : "bg-blush-200"}`}
                />
              ))}
            </div>
            <span className="text-xs font-medium text-dim dark:text-dim-dark">Strength: {label}</span>
          </div>
          {suggestions.length > 0 && (
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs text-dim dark:text-dim-dark">
              {suggestions.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
