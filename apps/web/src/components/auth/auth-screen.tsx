import { ArrowLeft, Eye, EyeOff } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ApiClientError,
  loginAccount,
  registerAccount,
} from "@/lib/api";
import type { MeResponse } from "@finance-tracker/shared";

export type AuthMode = "login" | "register";
export type ServerConnectionStatus = "idle" | "warming" | "ready" | "error";

export interface AuthScreenProps {
  initialMode?: AuthMode;
  serverStatus?: ServerConnectionStatus;
  serverError?: string | null;
  onRetryServer?: () => void;
  onBackToLanding?: () => void;
  onAuthenticated: (session: MeResponse) => void;
}

export function AuthScreen({
  initialMode = "login",
  serverStatus = "idle",
  serverError = null,
  onRetryServer,
  onBackToLanding,
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [mfaRequired, setMfaRequired] = useState(false);
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");

  const [touchedEmail, setTouchedEmail] = useState(false);
  const [touchedPassword, setTouchedPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [isSlow, setIsSlow] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorRequestId, setErrorRequestId] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setMfaRequired(false);
    setErrorMessage(null);
    setErrorRequestId(null);
  }, [initialMode]);

  const emailError =
    touchedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ? "Enter an email address in the format you@example.com."
      : null;

  const passwordError =
    touchedPassword && mode === "register" && password.length < 10
      ? "Use at least 10 characters for your password."
      : touchedPassword && mode === "login" && password.length === 0
        ? "Enter your password."
        : null;

  const switchMode = (next: AuthMode): void => {
    setMode(next);
    setMfaRequired(false);
    setUseRecoveryCode(false);
    setTotpCode("");
    setRecoveryCode("");
    setErrorMessage(null);
    setErrorRequestId(null);
    setTouchedEmail(false);
    setTouchedPassword(false);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setErrorMessage(null);
    setErrorRequestId(null);
    setTouchedEmail(true);
    setTouchedPassword(true);

    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return;
    }
    if (mode === "register" && password.length < 10) {
      return;
    }
    if (mode === "login" && password.length === 0) {
      return;
    }

    setSubmitting(true);
    setIsSlow(false);

    try {
      if (mode === "register") {
        const session = await registerAccount(
          { email: normalizedEmail, password },
          { onSlowServer: () => setIsSlow(true) },
        );
        onAuthenticated(session);
        return;
      }

      const payload = mfaRequired
        ? useRecoveryCode
          ? {
              email: normalizedEmail,
              password,
              recoveryCode: recoveryCode.trim(),
            }
          : {
              email: normalizedEmail,
              password,
              totpCode: totpCode.trim(),
            }
        : { email: normalizedEmail, password };

      const result = await loginAccount(payload, {
        onSlowServer: () => setIsSlow(true),
      });

      if (result.status === "mfa_required") {
        setMfaRequired(true);
        setErrorMessage(null);
        setErrorRequestId(null);
        return;
      }

      onAuthenticated({
        user: result.user,
        needsOnboarding: result.needsOnboarding,
      });
    } catch (error) {
      if (error instanceof ApiClientError) {
        setErrorMessage(error.message);
        setErrorRequestId(error.requestId ?? null);
      } else {
        setErrorMessage(
          "Could not reach the server. Please check your connection and try again.",
        );
        setErrorRequestId(null);
      }
    } finally {
      setSubmitting(false);
      setIsSlow(false);
    }
  };

  return (
    <section aria-labelledby="auth-heading" className="mx-auto w-full max-w-md space-y-6">
      {onBackToLanding && (
        <div>
          <button
            type="button"
            onClick={onBackToLanding}
            className="motion-crisp inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to overview
          </button>
        </div>
      )}

      <div className="space-y-2">
        <h1
          id="auth-heading"
          tabIndex={-1}
          className="text-3xl font-semibold tracking-tight focus:outline-none"
        >
          {mfaRequired
            ? "Two-factor check"
            : mode === "login"
              ? "Sign in"
              : "Create your account"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {mfaRequired
            ? "Enter the 6-digit code from your authenticator app or a recovery code."
            : mode === "login"
              ? "See your Safe-to-Spend balance before payday."
              : "No bank credentials required. You can turn on 2FA later in settings."}
        </p>
      </div>

      {serverStatus === "warming" && !submitting && (
        <div
          aria-live="polite"
          className="space-y-2 border-t border-border pt-3 text-xs text-muted-foreground"
        >
          <p>Waking up server… this takes a few seconds on first load.</p>
          <div className="wake-rail" aria-hidden="true" />
        </div>
      )}

      {serverStatus === "error" && !submitting && (
        <div
          role="status"
          className="space-y-2 border-l-2 border-warning pl-3 text-sm text-foreground"
        >
          <p className="font-medium">API connection issue</p>
          <p className="text-xs text-muted-foreground">
            {serverError ??
              "The server did not respond to the health check. Check your connection or retry."}
          </p>
          {onRetryServer && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetryServer}
            >
              Retry check
            </Button>
          )}
        </div>
      )}

      {!mfaRequired && (
        <div
          className="grid grid-cols-2 border-b border-border"
          role="group"
          aria-label="Authentication mode"
        >
          <button
            type="button"
            aria-pressed={mode === "login"}
            onClick={() => switchMode("login")}
            className={
              mode === "login"
                ? "motion-crisp min-h-11 border-b-2 border-primary pb-2 text-sm font-medium text-foreground"
                : "motion-crisp min-h-11 border-b-2 border-transparent pb-2 text-sm font-medium text-muted-foreground hover:text-foreground"
            }
          >
            Sign in
          </button>
          <button
            type="button"
            aria-pressed={mode === "register"}
            onClick={() => switchMode("register")}
            className={
              mode === "register"
                ? "motion-crisp min-h-11 border-b-2 border-primary pb-2 text-sm font-medium text-foreground"
                : "motion-crisp min-h-11 border-b-2 border-transparent pb-2 text-sm font-medium text-muted-foreground hover:text-foreground"
            }
          >
            Create account
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        {!mfaRequired ? (
          <>
            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="block text-sm font-medium">
                Email address
              </label>
              <p id="auth-email-hint" className="text-xs text-muted-foreground">
                Format: you@example.com
              </p>
              <Input
                id="auth-email"
                name="email"
                type="email"
                required
                autoComplete="email"
                enterKeyHint="next"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => setTouchedEmail(true)}
                aria-invalid={emailError ? "true" : undefined}
                aria-describedby={
                  emailError ? "auth-email-hint auth-email-error" : "auth-email-hint"
                }
                placeholder="you@example.com"
              />
              {emailError && (
                <p id="auth-email-error" className="text-sm text-destructive">
                  {emailError}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="auth-password" className="block text-sm font-medium">
                Password
              </label>
              {mode === "register" && (
                <p id="auth-password-hint" className="text-xs text-muted-foreground">
                  Use at least 10 characters. Password managers are supported.
                </p>
              )}
              <div className="relative flex items-center">
                <Input
                  id="auth-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={mode === "register" ? 10 : 1}
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  enterKeyHint="done"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onBlur={() => setTouchedPassword(true)}
                  aria-invalid={passwordError ? "true" : undefined}
                  aria-describedby={
                    [
                      mode === "register" ? "auth-password-hint" : null,
                      passwordError ? "auth-password-error" : null,
                    ]
                      .filter(Boolean)
                      .join(" ") || undefined
                  }
                  className="pr-12"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="motion-crisp absolute right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {passwordError && (
                <p id="auth-password-error" className="text-sm text-destructive">
                  {passwordError}
                </p>
              )}
            </div>
          </>
        ) : (
          <div className="space-y-4">
            {!useRecoveryCode ? (
              <div className="space-y-1.5">
                <label htmlFor="mfa-code" className="block text-sm font-medium">
                  6-digit authenticator code
                </label>
                <p id="mfa-code-hint" className="text-xs text-muted-foreground">
                  Open your authenticator app and enter the current code.
                </p>
                <Input
                  id="mfa-code"
                  name="totpCode"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  enterKeyHint="done"
                  maxLength={6}
                  required
                  value={totpCode}
                  onChange={(e) =>
                    setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  aria-describedby="mfa-code-hint"
                  className="tabular-mono tracking-widest"
                  placeholder="000000"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <label
                  htmlFor="recovery-code"
                  className="block text-sm font-medium"
                >
                  Single-use recovery code
                </label>
                <p
                  id="recovery-code-hint"
                  className="text-xs text-muted-foreground"
                >
                  Format: XXXXX-XXXXX. Each code works once.
                </p>
                <Input
                  id="recovery-code"
                  name="recoveryCode"
                  type="text"
                  autoComplete="off"
                  enterKeyHint="done"
                  required
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                  aria-describedby="recovery-code-hint"
                  className="tabular-mono tracking-wider"
                  placeholder="ABCDE-23456"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <button
                type="button"
                onClick={() => {
                  setUseRecoveryCode((prev) => !prev);
                  setErrorMessage(null);
                  setErrorRequestId(null);
                }}
                className="min-h-11 text-primary-text underline underline-offset-4 hover:opacity-80"
              >
                {useRecoveryCode
                  ? "Use authenticator app code"
                  : "Use a recovery code instead"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMfaRequired(false);
                  setTotpCode("");
                  setRecoveryCode("");
                  setErrorMessage(null);
                  setErrorRequestId(null);
                }}
                className="min-h-11 text-muted-foreground hover:text-foreground"
              >
                Back
              </button>
            </div>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="reveal-discrete space-y-1 border-l-2 border-destructive pl-3 text-sm text-destructive"
          >
            <p>{errorMessage}</p>
            {errorRequestId && (
              <p className="tabular-mono text-xs text-muted-foreground">
                Ref: {errorRequestId}
              </p>
            )}
          </div>
        )}

        {submitting && isSlow && (
          <div
            aria-live="polite"
            className="reveal-discrete space-y-2 text-sm text-muted-foreground"
          >
            <p>Waking up server… this takes a few seconds on first load.</p>
            <div className="wake-rail" aria-hidden="true" />
          </div>
        )}

        <Button type="submit" className="w-full" disabled={submitting}>
          {submitting
            ? isSlow
              ? "Waking up server…"
              : mode === "login"
                ? "Signing in…"
                : "Creating account…"
            : mfaRequired
              ? "Verify and sign in"
              : mode === "login"
                ? "Sign in"
                : "Create account"}
        </Button>
      </form>

      <p className="border-t border-border pt-4 text-xs text-muted-foreground">
        Encrypted in transit · Sessions stored server-side · No bank credentials required
      </p>
    </section>
  );
}
