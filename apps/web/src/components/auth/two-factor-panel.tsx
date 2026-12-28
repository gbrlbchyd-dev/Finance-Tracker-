import type {
  AuthenticatedUser,
  TotpSetupResponse,
} from "@finance-tracker/shared";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ApiClientError,
  disableTwoFactor,
  startTwoFactorSetup,
  verifyTwoFactorSetup,
} from "@/lib/api";

export interface TwoFactorPanelProps {
  user: AuthenticatedUser;
  onUserUpdated: (totpEnabled: boolean) => void;
  open?: boolean;
  onToggle?: (open: boolean) => void;
}

export function TwoFactorPanel({
  user,
  onUserUpdated,
  open,
  onToggle,
}: TwoFactorPanelProps) {
  const [setupData, setSetupData] = useState<TotpSetupResponse | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleStartSetup = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    setRecoveryCodes(null);
    try {
      const data = await startTwoFactorSetup();
      setSetupData(data);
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
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await verifyTwoFactorSetup({ code: verifyCode.trim() });
      setRecoveryCodes(result.recoveryCodes ?? null);
      setSetupData(null);
      setVerifyCode("");
      onUserUpdated(true);
      setMessage(
        "Two-factor authentication is now on. Save your recovery codes somewhere safe.",
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Verification failed.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const trimmed = disableCode.trim();
      const isTotp = /^\d{6}$/.test(trimmed);
      await disableTwoFactor({
        ...(user.hasPassword ? { password: disablePassword } : {}),
        ...(isTotp ? { totpCode: trimmed } : { recoveryCode: trimmed }),
      });
      setDisablePassword("");
      setDisableCode("");
      setRecoveryCodes(null);
      onUserUpdated(false);
      setMessage("Two-factor authentication has been turned off.");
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

  return (
    <details
      className="border-t border-b border-border py-4"
      open={open}
      onToggle={(event) => {
        if (onToggle) {
          onToggle(event.currentTarget.open);
        }
      }}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-sm font-medium text-foreground">
        <span>Two-factor authentication (optional)</span>
        <span className="tabular-mono text-xs text-muted-foreground">
          {user.totpEnabled ? "enabled" : "off"}
        </span>
      </summary>

      <div className="mt-4 space-y-4 border-t border-border pt-4">
        {message && (
          <p className="text-sm text-foreground" role="status">
            {message}
          </p>
        )}
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}

        {recoveryCodes && (
          <div className="space-y-2 border-l-2 border-primary pl-3">
            <p className="text-sm font-medium">
              One-time recovery codes (shown only once)
            </p>
            <p className="text-xs text-muted-foreground">
              Store these in a password manager. Each code works once if you lose
              access to your authenticator app.
            </p>
            <ul className="tabular-mono grid grid-cols-2 gap-1.5 pt-1 text-sm">
              {recoveryCodes.map((code) => (
                <li key={code} className="rounded border border-border bg-surface px-2.5 py-1.5">
                  {code}
                </li>
              ))}
            </ul>
          </div>
        )}

        {!user.totpEnabled && !setupData && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Add an extra sign-in check using any TOTP authenticator app (Google
              Authenticator, 1Password, Authy, or Bitwarden).
            </p>
            <Button variant="outline" onClick={handleStartSetup} disabled={busy}>
              Set up authenticator app
            </Button>
          </div>
        )}

        {!user.totpEnabled && setupData && (
          <form onSubmit={handleVerify} className="space-y-4">
            <div className="space-y-1.5">
              <p className="text-sm font-medium">1. Add this key to your app</p>
              <p className="tabular-mono break-all rounded-md border border-border bg-surface px-3 py-2 text-sm select-all">
                {setupData.secret}
              </p>
              <p className="text-xs text-muted-foreground">
                Account: {setupData.accountName} · Issuer: {setupData.issuer}
              </p>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="setup-totp-code" className="block text-sm font-medium">
                2. Confirm with the 6-digit code
              </label>
              <Input
                id="setup-totp-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                value={verifyCode}
                onChange={(e) =>
                  setVerifyCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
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
                onClick={() => setSetupData(null)}
                disabled={busy}
              >
                Cancel
              </Button>
            </div>
          </form>
        )}

        {user.totpEnabled && (
          <form onSubmit={handleDisable} className="space-y-4">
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
                <Input
                  id="disable-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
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
                required
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                className="tabular-mono"
              />
            </div>
            <Button variant="outline" type="submit" disabled={busy}>
              Turn off two-factor authentication
            </Button>
          </form>
        )}
      </div>
    </details>
  );
}
