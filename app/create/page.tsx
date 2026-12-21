"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "../../components/ui/Button";
import { Card, CardTitle } from "../../components/ui/Card";
import { Input } from "../../components/ui/Input";
import { PasswordInput } from "../../components/ui/PasswordInput";
import { useSensitiveField } from "../../components/useSensitiveField";
import { useLocale } from "../../components/LocaleProvider";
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
type Stage = "choice" | "backup" | "password";

/**
 * Wallet setup: create a brand-new keypair (with a one-time secret key
 * display and explicit backup confirmation) or import an existing secret
 * key, then set the password that encrypts it. The secret key lives in this
 * component's state only until `finalizeWallet` encrypts it; it is never
 * logged, placed in the URL, or stored in plain text.
 */
export default function CreateWalletPage() {
  const router = useRouter();
  const { t, dir } = useLocale();
  const { walletStatus, friendlyError } = useWallet();
  const arrow = dir === "rtl" ? "←" : "→";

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

  const replacing = walletStatus === "locked" || walletStatus === "unlocked";

  const strength = useMemo(
    () => estimatePasswordStrength(password, { publicKey }),
    [password, publicKey]
  );
  const passwordReady =
    password.length >= MIN_PASSWORD_LENGTH && confirmPassword === password;

  const startCreate = () => {
    setError(null);
    const created = createWallet();
    setMode("create");
    setPublicKey(created.publicKey);
    setSecretKey(created.secretKey);
    setStage("backup");
  };

  const startImport = () => {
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

  const submit = async () => {
    const secret = mode === "create" ? secretKey : importValue.trim();
    if (!secret || !isValidSecretKey(secret)) {
      if (mode === "import") {
        setImportError(t("create.invalidSecretKey"));
      } else {
        setError(t("create.lostGeneratedKey"));
      }
      return;
    }
    if (!passwordReady) {
      setError(
        confirmPassword !== password
          ? t("create.passwordMismatch")
          : t("create.passwordTooShort", { minLength: MIN_PASSWORD_LENGTH })
      );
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
      router.replace("/");
    } catch (e) {
      console.error(friendlyErrorMessage(e));
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      {replacing && stage === "choice" && (
        <div className="rounded-xl border border-danger/30 bg-danger/5 p-4 text-sm text-ink">
          {t("create.replacingWarning")}{" "}
          <button
            type="button"
            className="font-medium text-blush-500 hover:text-blush-600"
            onClick={() => router.replace("/unlock")}
          >
            {t("create.goToUnlock")} {arrow}
          </button>
        </div>
      )}

      {stage === "choice" && (
        <Card>
          <CardTitle>{t("create.title")}</CardTitle>
          <p className="text-sm text-dim">{t("create.intro")}</p>
          <p className="mt-2 text-sm text-dim">
            {t("create.noRecovery")}{" "}
            <a
              href={RECOVERY_GUIDE_URL}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-blush-500 hover:text-blush-600"
            >
              {t("create.recoveryGuide")} {arrow}
            </a>
          </p>
          <div className="mt-4 flex flex-col gap-3">
            <Button onClick={startCreate}>{t("create.createButton")}</Button>
            <Button variant="secondary" onClick={startImport}>
              {t("create.importButton")}
            </Button>
          </div>
        </Card>
      )}

      {stage === "backup" && publicKey && secretKey && (
        <Card>
          <CardTitle>{t("create.backupTitle")}</CardTitle>
          <p className="text-sm text-ink">{t("create.backupWarning")}</p>
          <ReadOnlyField
            label={t("create.publicKeyLabel")}
            value={publicKey}
            copyLabel={t("create.copy")}
            copiedLabel={t("create.copied")}
          />
          <div className="mt-3">
            <ReadOnlyField
              label={t("create.secretKeyLabel")}
              value={secretKey}
              copyLabel={t("create.copy")}
              copiedLabel={t("create.copied")}
              danger
            />
          </div>
          <label className="mt-4 flex items-start gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={confirmedBackup}
              onChange={(e) => setConfirmedBackup(e.target.checked)}
              className="mt-0.5 accent-blush-500"
            />
            {t("create.backupConfirmCheckbox")}
          </label>
          <div className="mt-4">
            <Button onClick={continueFromBackup} disabled={!confirmedBackup}>
              {t("create.continue")}
            </Button>
          </div>
        </Card>
      )}

      {stage === "password" && (
        <Card>
          <CardTitle>
            {mode === "create"
              ? t("create.passwordTitleCreate")
              : t("create.passwordTitleImport")}
          </CardTitle>
          {mode === "import" && (
            <p className="mb-4 text-sm text-dim">{t("create.importIntro")}</p>
          )}
          {mode === "import" && (
            <div className="mb-4">
              <Input
                label={t("create.secretKeyFieldLabel")}
                placeholder="S…"
                dir="ltr"
                value={importValue}
                onChange={(e) => setImportValue(e.target.value)}
                error={importError ?? undefined}
                hint={t("create.secretKeyHint")}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          )}
          <div className="flex flex-col gap-4">
            <div>
              <PasswordInput
                label={t("create.passwordLabel")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                hint={t("create.passwordHint", { minLength: MIN_PASSWORD_LENGTH })}
                autoComplete="new-password"
              />
              <StrengthMeter
                score={strength.score}
                label={strength.label}
                strengthText={t("create.strengthLabel", { label: strength.label })}
                suggestions={strength.suggestions}
              />
            </div>
            <PasswordInput
              label={t("create.confirmPasswordLabel")}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              error={
                confirmPassword.length > 0 && confirmPassword !== password
                  ? t("create.passwordMismatch")
                  : undefined
              }
              autoComplete="new-password"
            />
            {error && <p className="text-sm text-danger">{error}</p>}
            <div className="flex gap-3">
              {mode === "import" && (
                <Button variant="secondary" onClick={() => setStage("choice")}>
                  {t("create.back")}
                </Button>
              )}
              <Button onClick={() => void submit()} disabled={busy || !passwordReady}>
                {busy
                  ? t("create.encrypting")
                  : mode === "import"
                    ? t("create.submitImport")
                    : t("create.submitCreate")}
              </Button>
            </div>
            <p className="text-xs text-dim">{t("create.encryptionNote")}</p>
          </div>
        </Card>
      )}
    </div>
  );
}

/** Monospace, selectable display for key material with a copy button. */
function ReadOnlyField({
  label,
  value,
  copyLabel,
  copiedLabel,
  danger = false,
}: {
  label: string;
  value: string;
  copyLabel: string;
  copiedLabel: string;
  danger?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => setCopied(false));
  };
  return (
    <div className="mt-4">
      <p className="text-sm font-medium text-ink">{label}</p>
      <div className="mt-1 flex items-center gap-2">
        <code
          dir="ltr"
          className={`flex-1 break-all rounded-xl border bg-blush-50 p-3 font-mono text-xs ${
            danger ? "border-danger/40 text-danger" : "border-blush-200 text-ink"
          }`}
        >
          {value}
        </code>
        <Button variant="ghost" onClick={copy}>
          {copied ? copiedLabel : copyLabel}
        </Button>
      </div>
    </div>
  );
}

function StrengthMeter({
  score,
  label,
  strengthText,
  suggestions,
}: {
  score: number;
  label: string;
  strengthText: string;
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
            <span className="text-xs font-medium text-dim">{strengthText}</span>
          </div>
          {suggestions.length > 0 && (
            <ul className="mt-1.5 list-disc space-y-0.5 ps-4 text-xs text-dim">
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
