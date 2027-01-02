import type {
  AuthenticatedUser,
  TotpSetupResponse,
} from "@finance-tracker/shared";
import { Check, ChevronDown, Copy } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { InlineNotice } from "@/components/ui/inline-notice";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import {
  ApiClientError,
  disableTwoFactor,
  regenerateRecoveryCodes,
  startTwoFactorSetup,
  verifyTwoFactorSetup,
} from "@/lib/api";
import { useTransientConfirm } from "@/lib/motion";

export interface TwoFactorPanelProps {
  user: AuthenticatedUser;
  onUserUpdated: (totpEnabled: boolean, unusedRecoveryCodesCount?: number) => void;
  open?: boolean;
  onToggle?: (open: boolean) => void;
}

export function TwoFactorPanel({
  user,
  onUserUpdated,
  open,
  onToggle,
}: TwoFactorPanelProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [setupData, setSetupData] = useState<TotpSetupResponse | null>(null);
  const [setupPassword, setSetupPassword] = useState("");
  const [showSetupPassword, setShowSetupPassword] = useState(false);
  const [verifyCode, setVerifyCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const [regenOpen, setRegenOpen] = useState(false);
  const [regenPassword, setRegenPassword] = useState("");
  const [showRegenPassword, setShowRegenPassword] = useState(false);
  const [regenCode, setRegenCode] = useState("");

  const [disablePassword, setDisablePassword] = useState("");
  const [showDisablePassword, setShowDisablePassword] = useState(false);
  const [disableCode, setDisableCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<
    | "setupPassword"
    | "verify"
    | "regenPassword"
    | "regenCode"
    | "disablePassword"
    | "disableCode"
    | null
  >(null);
  const verifyInputRef = useRef<HTMLInputElement | null>(null);
  const copyConfirm = useTransientConfirm<"secret" | "recovery">();

  const isOpen = open ?? internalOpen;

  useEffect(() => {
    if (setupData && isOpen) {
      const frame = requestAnimationFrame(() => verifyInputRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
  }, [setupData, isOpen]);

  const handleCopy = async (kind: "secret" | "recovery", text: string): Promise<void> => {
    setError(null);
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      setError("Copy is unavailable in this browser. Select the text manually.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      copyConfirm.trigger(kind);
    } catch {
      setError("Could not copy automatically. Select the text manually.");
    }
  };

  const handleDisclosureToggle = (): void => {
    const next = !isOpen;
    if (open === undefined) {
      setInternalOpen(next);
    }
    onToggle?.(next);
  };

  const handleStartSetup = async (event?: FormEvent<HTMLFormElement>): Promise<void> => {
    event?.preventDefault();
    setError(null);
    setErrorField(null);
    setMessage(null);
    if (user.hasPassword && !setupPassword) {
      setError("Enter your current password to set up two-factor authentication.");
      setErrorField("setupPassword");
      requestAnimationFrame(() =>
        document.getElementById("setup-password")?.focus(),
      );
      return;
    }
    setBusy(true);
    setRecoveryCodes(null);
    try {
      const data = await startTwoFactorSetup(
        user.hasPassword ? { password: setupPassword } : {},
      );
      setSetupData(data);
      setSetupPassword("");
      setShowSetupPassword(false);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not start two-factor setup.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setErrorField(null);
    setMessage(null);
    const trimmed = verifyCode.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setError("Enter the 6-digit code from your authenticator app.");
      setErrorField("verify");
      requestAnimationFrame(() => verifyInputRef.current?.focus());
      return;
    }
    setBusy(true);
    try {
      const result = await verifyTwoFactorSetup({ code: trimmed });
      setRecoveryCodes(result.recoveryCodes ?? null);
      setSetupData(null);
      setVerifyCode("");
      onUserUpdated(true, result.recoveryCodes?.length ?? 8);
      setMessage(
        "Two-factor authentication is now on and other sessions were signed out. Save your recovery codes somewhere safe.",
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Verification failed.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateCodes = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setError(null);
    setErrorField(null);
    setMessage(null);
    if (user.hasPassword && !regenPassword) {
      setError("Enter your current password to regenerate recovery codes.");
      setErrorField("regenPassword");
      requestAnimationFrame(() =>
        document.getElementById("regen-password")?.focus(),
      );
      return;
    }
    const trimmed = regenCode.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setError("Enter a fresh 6-digit code from your authenticator app.");
      setErrorField("regenCode");
      requestAnimationFrame(() =>
        document.getElementById("regen-totp-code")?.focus(),
      );
      return;
    }
    setBusy(true);
    try {
      const result = await regenerateRecoveryCodes({
        ...(user.hasPassword ? { password: regenPassword } : {}),
        totpCode: trimmed,
      });
      setRecoveryCodes(result.recoveryCodes);
      setRegenPassword("");
      setShowRegenPassword(false);
      setRegenCode("");
      setRegenOpen(false);
      onUserUpdated(true, result.recoveryCodes.length);
      setMessage(
        "New recovery codes created. Your previous codes no longer work.",
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not regenerate recovery codes.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setErrorField(null);
    setMessage(null);
    if (user.hasPassword && !disablePassword) {
      setError("Enter your current password to turn off two-factor authentication.");
      setErrorField("disablePassword");
      requestAnimationFrame(() =>
        document.getElementById("disable-password")?.focus(),
      );
      return;
    }
    const trimmed = disableCode.trim();
    if (!trimmed) {
      setError("Enter a 6-digit authenticator code or an unused recovery code.");
      setErrorField("disableCode");
      requestAnimationFrame(() =>
        document.getElementById("disable-mfa-code")?.focus(),
      );
      return;
    }
    setBusy(true);
    try {
      const isTotp = /^\d{6}$/.test(trimmed);
      await disableTwoFactor({
        ...(user.hasPassword ? { password: disablePassword } : {}),
        ...(isTotp ? { totpCode: trimmed } : { recoveryCode: trimmed }),
      });
      setDisablePassword("");
      setShowDisablePassword(false);
      setDisableCode("");
      setRecoveryCodes(null);
      setRegenOpen(false);
      onUserUpdated(false, 0);
      setMessage("Two-factor authentication has been turned off and other sessions were signed out.");
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not turn off two-factor authentication.",
      );
    } finally {
      setBusy(false);
    }
  };

  const remainingCodes = user.unusedRecoveryCodesCount;

  return (
    <section
      aria-labelledby="two-factor-heading"
      className="border-t border-b border-border py-2"
    >
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls="two-factor-panel-content"
        onClick={handleDisclosureToggle}
        className="motion-crisp flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-md py-2 text-left text-foreground hover:bg-muted/60 motion-safe:active:scale-[0.98] sm:px-2"
      >
        <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <span
            id="two-factor-heading"
            className="text-sm font-medium text-foreground"
          >
            Two-factor authentication (optional)
          </span>
          <span
            className={
              user.totpEnabled
                ? "tabular-mono inline-flex items-center rounded border border-primary/40 bg-primary-wash px-1.5 py-0.5 text-xs font-medium text-primary-text"
                : "tabular-mono inline-flex items-center rounded border border-border bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
            }
          >
            {user.totpEnabled ? "Enabled" : "Off"}
          </span>
        </span>

        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border-control bg-surface px-2.5 py-1 text-xs font-medium text-foreground">
          <span>{user.totpEnabled ? "Manage" : "Set up"}</span>
          <ChevronDown
            className={`motion-chevron h-3.5 w-3.5 shrink-0 text-muted-foreground ${
              isOpen ? "rotate-180" : ""
            }`}
            strokeWidth={ICON_STROKE_WIDTH}
            aria-hidden="true"
          />
        </span>
      </button>

      {isOpen && (
        <div
          id="two-factor-panel-content"
          className="reveal-discrete mt-2 space-y-4 border-t border-border pt-4 pb-2"
        >
          {message && (
            <InlineNotice tone="info">
              <p>{message}</p>
            </InlineNotice>
          )}
          {error && (
            <InlineNotice id="two-factor-error" tone="error">
              {error}
            </InlineNotice>
          )}

          {recoveryCodes && (
            <div className="space-y-2 border-l-2 border-primary pl-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  One-time recovery codes (shown only once)
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleCopy("recovery", recoveryCodes.join("\n"))}
                >
                  <span className="motion-icon-swap h-3.5 w-3.5" aria-hidden="true">
                    <span
                      className="motion-icon-layer"
                      data-active={copyConfirm.activeKey === "recovery" ? "false" : "true"}
                    >
                      <Copy className="h-3.5 w-3.5" strokeWidth={ICON_STROKE_WIDTH} />
                    </span>
                    <span
                      className="motion-icon-layer text-primary-text"
                      data-active={copyConfirm.activeKey === "recovery" ? "true" : "false"}
                    >
                      <Check className="h-3.5 w-3.5" strokeWidth={2.25} />
                    </span>
                  </span>
                  {copyConfirm.activeKey === "recovery" ? "Copied" : "Copy codes"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Store these in a password manager. Each code works once if you lose
                access to your authenticator app.
              </p>
              <ul className="tabular-mono grid grid-cols-1 gap-1.5 pt-1 text-sm sm:grid-cols-2">
                {recoveryCodes.map((code) => (
                  <li key={code} className="rounded border border-border bg-surface px-2.5 py-1.5">
                    {code}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!user.totpEnabled && !setupData && (
            <form onSubmit={handleStartSetup} noValidate className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Add an extra sign-in check using any TOTP authenticator app (Google
                Authenticator, 1Password, Authy, or Bitwarden).
              </p>
              {user.hasPassword && (
                <div className="max-w-sm space-y-1.5">
                  <label htmlFor="setup-password" className="block text-sm font-medium">
                    Current password
                  </label>
                  <PasswordInput
                    id="setup-password"
                    autoComplete="current-password"
                    visible={showSetupPassword}
                    onVisibleChange={setShowSetupPassword}
                    aria-invalid={errorField === "setupPassword" || undefined}
                    aria-describedby={
                      errorField === "setupPassword" && error
                        ? "two-factor-error"
                        : undefined
                    }
                    value={setupPassword}
                    onChange={(e) => {
                      setSetupPassword(e.target.value);
                      if (errorField === "setupPassword") {
                        setErrorField(null);
                        setError(null);
                      }
                    }}
                    required
                  />
                </div>
              )}
              <Button type="submit" variant="outline" disabled={busy}>
                {busy ? "Preparing…" : "Set up authenticator app"}
              </Button>
            </form>
          )}

          {!user.totpEnabled && setupData && (
            <form onSubmit={handleVerify} noValidate className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">1. Add this key to your app</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleCopy("secret", setupData.secret)}
                  >
                    <span className="motion-icon-swap h-3.5 w-3.5" aria-hidden="true">
                      <span
                        className="motion-icon-layer"
                        data-active={copyConfirm.activeKey === "secret" ? "false" : "true"}
                      >
                        <Copy className="h-3.5 w-3.5" strokeWidth={ICON_STROKE_WIDTH} />
                      </span>
                      <span
                        className="motion-icon-layer text-primary-text"
                        data-active={copyConfirm.activeKey === "secret" ? "true" : "false"}
                      >
                        <Check className="h-3.5 w-3.5" strokeWidth={2.25} />
                      </span>
                    </span>
                    {copyConfirm.activeKey === "secret" ? "Copied" : "Copy key"}
                  </Button>
                </div>
                <p className="tabular-mono break-all rounded-md border border-border bg-surface px-3 py-2 text-sm select-all">
                  {setupData.secret}
                </p>
                <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span>Account: {setupData.accountName}</span>
                  <span>Issuer: {setupData.issuer}</span>
                </p>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="setup-totp-code" className="block text-sm font-medium">
                  2. Confirm with the 6-digit code
                </label>
                <Input
                  ref={verifyInputRef}
                  id="setup-totp-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={6}
                  aria-invalid={errorField === "verify" || undefined}
                  aria-describedby={
                    errorField === "verify" && error ? "two-factor-error" : undefined
                  }
                  required
                  value={verifyCode}
                  onChange={(e) => {
                    setVerifyCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                    if (errorField === "verify") {
                      setErrorField(null);
                      setError(null);
                    }
                  }}
                  className="tabular-mono tracking-widest"
                  placeholder="000000"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy}>
                  Verify and enable 2FA
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setSetupData(null);
                    setErrorField(null);
                    setError(null);
                  }}
                  disabled={busy}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}

          {user.totpEnabled && (
            <div className="space-y-5">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-foreground">
                      Recovery codes
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {remainingCodes !== undefined ? (
                        <>
                          <span className="tabular-mono font-medium text-foreground">
                            {remainingCodes}
                          </span>{" "}
                          unused {remainingCodes === 1 ? "code" : "codes"} remaining.
                        </>
                      ) : (
                        "Generate a fresh set of 8 codes if you misplaced your backup copy."
                      )}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setRegenOpen((prev) => !prev);
                      setError(null);
                      setErrorField(null);
                    }}
                  >
                    {regenOpen ? "Cancel" : "Regenerate codes"}
                  </Button>
                </div>

                {remainingCodes !== undefined && remainingCodes <= 2 && (
                  <InlineNotice tone="warning" size="compact">
                    You have {remainingCodes} recovery {remainingCodes === 1 ? "code" : "codes"} left. Regenerate a new set to avoid getting locked out.
                  </InlineNotice>
                )}

                {regenOpen && (
                  <form
                    onSubmit={handleRegenerateCodes}
                    noValidate
                    className="reveal-discrete space-y-3 border-t border-b border-border py-3"
                  >
                    <p className="text-xs text-muted-foreground">
                      Regenerating immediately invalidates all previously issued recovery codes.
                    </p>
                    {user.hasPassword && (
                      <div className="space-y-1.5">
                        <label htmlFor="regen-password" className="block text-sm font-medium">
                          Current password
                        </label>
                        <PasswordInput
                          id="regen-password"
                          autoComplete="current-password"
                          visible={showRegenPassword}
                          onVisibleChange={setShowRegenPassword}
                          aria-invalid={errorField === "regenPassword" || undefined}
                          aria-describedby={
                            errorField === "regenPassword" && error
                              ? "two-factor-error"
                              : undefined
                          }
                          value={regenPassword}
                          onChange={(e) => {
                            setRegenPassword(e.target.value);
                            if (errorField === "regenPassword") {
                              setErrorField(null);
                              setError(null);
                            }
                          }}
                          required
                        />
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <label htmlFor="regen-totp-code" className="block text-sm font-medium">
                        6-digit authenticator code
                      </label>
                      <Input
                        id="regen-totp-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        aria-invalid={errorField === "regenCode" || undefined}
                        aria-describedby={
                          errorField === "regenCode" && error
                            ? "two-factor-error"
                            : undefined
                        }
                        className="tabular-mono tracking-widest"
                        placeholder="000000"
                        value={regenCode}
                        onChange={(e) => {
                          setRegenCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                          if (errorField === "regenCode") {
                            setErrorField(null);
                            setError(null);
                          }
                        }}
                        required
                      />
                    </div>
                    <Button type="submit" size="sm" disabled={busy}>
                      {busy ? "Generating…" : "Replace recovery codes"}
                    </Button>
                  </form>
                )}
              </div>

              <form onSubmit={handleDisable} noValidate className="space-y-4 border-t border-border pt-4">
                <p className="text-sm text-muted-foreground">
                  {user.hasPassword
                    ? "Enter your current password and either a 6-digit authenticator code or an unused recovery code to turn off two-factor authentication."
                    : "Enter a 6-digit authenticator code or an unused recovery code to turn off two-factor authentication."}
                </p>
                {user.hasPassword && (
                  <div className="space-y-1.5">
                    <label htmlFor="disable-password" className="block text-sm font-medium">
                      Current password
                    </label>
                    <PasswordInput
                      id="disable-password"
                      autoComplete="current-password"
                      visible={showDisablePassword}
                      onVisibleChange={setShowDisablePassword}
                      aria-invalid={errorField === "disablePassword" || undefined}
                      aria-describedby={
                        errorField === "disablePassword" && error
                          ? "two-factor-error"
                          : undefined
                      }
                      required
                      value={disablePassword}
                      onChange={(e) => {
                        setDisablePassword(e.target.value);
                        if (errorField === "disablePassword") {
                          setErrorField(null);
                          setError(null);
                        }
                      }}
                    />
                  </div>
                )}
                <div className="space-y-1.5">
                  <label htmlFor="disable-mfa-code" className="block text-sm font-medium">
                    6-digit code or recovery code
                  </label>
                  <Input
                    id="disable-mfa-code"
                    type="text"
                    autoComplete="one-time-code"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-invalid={errorField === "disableCode" || undefined}
                    aria-describedby={
                      errorField === "disableCode" && error ? "two-factor-error" : undefined
                    }
                    required
                    value={disableCode}
                    onChange={(e) => {
                      setDisableCode(e.target.value);
                      if (errorField === "disableCode") {
                        setErrorField(null);
                        setError(null);
                      }
                    }}
                    className="tabular-mono tracking-wider"
                  />
                </div>
                <Button variant="outline" type="submit" disabled={busy}>
                  Turn off two-factor authentication
                </Button>
              </form>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
