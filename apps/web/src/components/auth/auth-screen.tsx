import { ArrowLeft, Eye, EyeOff } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import {
  ApiClientError,
  completeGoogleMfa,
  getGoogleAuthStartUrl,
  loginAccount,
  registerAccount,
} from "@/lib/api";
import type { MeResponse } from "@finance-tracker/shared";

export type AuthMode = "login" | "register";
export type ServerConnectionStatus = "idle" | "warming" | "ready" | "error";

export interface AuthScreenProps {
  initialMode?: AuthMode;
  googleEnabled?: boolean;
  initialGoogleMfa?: boolean;
  initialError?: string | null;
  serverStatus?: ServerConnectionStatus;
  serverError?: string | null;
  onRetryServer?: () => void;
  onBackToLanding?: () => void;
  onAuthenticated: (session: MeResponse) => void;
}

function GoogleMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4 shrink-0"
      aria-hidden="true"
    >
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

export function AuthScreen({
  initialMode = "login",
  googleEnabled = false,
  initialGoogleMfa = false,
  initialError = null,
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
  const [googleMfaMode, setGoogleMfaMode] = useState(initialGoogleMfa);
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");

  const [touchedEmail, setTouchedEmail] = useState(false);
  const [touchedPassword, setTouchedPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [isSlow, setIsSlow] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialError);
  const [errorRequestId, setErrorRequestId] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setMfaRequired(false);
    setGoogleMfaMode(initialGoogleMfa);
    setErrorMessage(initialError);
    setErrorRequestId(null);
  }, [initialMode, initialGoogleMfa, initialError]);

  const inMfaStep = mfaRequired || googleMfaMode;

  useEffect(() => {
    if (!inMfaStep) {
      return;
    }
    const targetId = useRecoveryCode ? "recovery-code" : "mfa-code";
    document.getElementById(targetId)?.focus();
  }, [inMfaStep, useRecoveryCode]);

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
    setGoogleMfaMode(false);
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

    if (googleMfaMode) {
      setSubmitting(true);
      setIsSlow(false);
      try {
        const session = await completeGoogleMfa(
          useRecoveryCode
            ? { recoveryCode: recoveryCode.trim() }
            : { totpCode: totpCode.trim() },
          { onSlowServer: () => setIsSlow(true) },
        );
        onAuthenticated(session);
      } catch (error) {
        if (error instanceof ApiClientError) {
          setErrorMessage(error.message);
          setErrorRequestId(error.requestId ?? null);
        } else {
          setErrorMessage(
            "Could not reach the server. Please check your connection and try again.",
          );
        }
      } finally {
        setSubmitting(false);
        setIsSlow(false);
      }
      return;
    }

    setTouchedEmail(true);
    setTouchedPassword(true);

    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      document.getElementById("auth-email")?.focus();
      return;
    }
    if (mode === "register" && password.length < 10) {
      document.getElementById("auth-password")?.focus();
      return;
    }
    if (mode === "login" && password.length === 0) {
      document.getElementById("auth-password")?.focus();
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
            className="motion-crisp inline-flex min-h-11 items-center gap-1.5 rounded-md pr-2 text-sm font-medium text-muted-foreground hover:text-foreground motion-safe:active:scale-[0.98]"
          >
            <ArrowLeft
              className="h-4 w-4"
              strokeWidth={ICON_STROKE_WIDTH}
              aria-hidden="true"
            />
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
          {inMfaStep
            ? "Two-factor check"
            : mode === "login"
              ? "Sign in"
              : "Create your account"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {inMfaStep
            ? "Enter the 6-digit code from your authenticator app or a recovery code."
            : mode === "login"
              ? "See what is left to spend safely before payday."
              : "No bank logins required. You can turn on extra protection later."}
        </p>
      </div>

      {serverStatus === "warming" && !submitting && (
        <div
          aria-live="polite"
          className="reveal-discrete space-y-2 border-t border-border pt-3 text-xs text-muted-foreground"
        >
          <p>Waking up server… this takes a few seconds on first load.</p>
          <div className="wake-rail" aria-hidden="true" />
        </div>
      )}

      {serverStatus === "error" && !submitting && (
        <div
          role="status"
          className="reveal-discrete space-y-2 border-l-2 border-warning pl-3 text-sm text-foreground"
        >
          <p className="font-medium">Connection check paused</p>
          <p className="text-xs text-muted-foreground">
            {serverError ??
              "The server did not respond yet. Check your internet connection or try again."}
          </p>
          {onRetryServer && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetryServer}
            >
              Try again
            </Button>
          )}
        </div>
      )}

      {!inMfaStep && (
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
                ? "motion-crisp min-h-11 border-b-2 border-primary pb-2 text-sm font-medium text-foreground motion-safe:active:scale-[0.98]"
                : "motion-crisp min-h-11 border-b-2 border-transparent pb-2 text-sm font-medium text-muted-foreground hover:text-foreground motion-safe:active:scale-[0.98]"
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
                ? "motion-crisp min-h-11 border-b-2 border-primary pb-2 text-sm font-medium text-foreground motion-safe:active:scale-[0.98]"
                : "motion-crisp min-h-11 border-b-2 border-transparent pb-2 text-sm font-medium text-muted-foreground hover:text-foreground motion-safe:active:scale-[0.98]"
            }
          >
            Create account
          </button>
        </div>
      )}

      {!inMfaStep && googleEnabled && (
        <div className="space-y-4">
          <a
            href={getGoogleAuthStartUrl()}
            className="motion-crisp inline-flex min-h-11 w-full items-center justify-center gap-2.5 rounded-md border border-border-control bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-muted motion-safe:active:scale-[0.98]"
          >
            <GoogleMark />
            <span>Continue with Google</span>
          </a>

          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" aria-hidden="true" />
            <span>or continue with email</span>
            <span className="h-px flex-1 bg-border" aria-hidden="true" />
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        {!inMfaStep ? (
          <div key="creds" className="reveal-discrete space-y-5">
            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="block text-sm font-medium">
                Email address
              </label>
              <Input
                id="auth-email"
                name="email"
                type="email"
                required
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => {
                  if (email.trim().length > 0) {
                    setTouchedEmail(true);
                  }
                }}
                aria-invalid={emailError ? "true" : undefined}
                aria-describedby={emailError ? "auth-email-error" : undefined}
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
                  onBlur={() => {
                    if (password.length > 0) {
                      setTouchedPassword(true);
                    }
                  }}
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
                  aria-controls="auth-password"
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="motion-crisp absolute right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground hover:text-foreground motion-safe:active:scale-[0.98]"
                >
                  {showPassword ? (
                    <EyeOff
                      className="h-4 w-4"
                      strokeWidth={ICON_STROKE_WIDTH}
                      aria-hidden="true"
                    />
                  ) : (
                    <Eye
                      className="h-4 w-4"
                      strokeWidth={ICON_STROKE_WIDTH}
                      aria-hidden="true"
                    />
                  )}
                </button>
              </div>
              {passwordError && (
                <p id="auth-password-error" className="text-sm text-destructive">
                  {passwordError}
                </p>
              )}
            </div>
          </div>
        ) : (
          <div key="mfa" className="reveal-discrete space-y-4">
            {!useRecoveryCode ? (
              <div key="totp" className="reveal-discrete space-y-1.5">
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
                  aria-invalid={errorMessage ? "true" : undefined}
                  aria-describedby={
                    errorMessage
                      ? "mfa-code-hint auth-form-error"
                      : "mfa-code-hint"
                  }
                  className="tabular-mono tracking-widest"
                  placeholder="000000"
                />
              </div>
            ) : (
              <div key="recovery" className="reveal-discrete space-y-1.5">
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
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="done"
                  required
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                  aria-invalid={errorMessage ? "true" : undefined}
                  aria-describedby={
                    errorMessage
                      ? "recovery-code-hint auth-form-error"
                      : "recovery-code-hint"
                  }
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
                className="motion-crisp min-h-11 rounded-md text-primary-text underline underline-offset-4 hover:opacity-80 motion-safe:active:scale-[0.98]"
              >
                {useRecoveryCode
                  ? "Use authenticator app code"
                  : "Use a recovery code instead"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMfaRequired(false);
                  setGoogleMfaMode(false);
                  setTotpCode("");
                  setRecoveryCode("");
                  setErrorMessage(null);
                  setErrorRequestId(null);
                }}
                className="motion-crisp min-h-11 rounded-md px-2 text-muted-foreground hover:text-foreground motion-safe:active:scale-[0.98]"
              >
                Back
              </button>
            </div>
          </div>
        )}

        {errorMessage && (
          <div
            id="auth-form-error"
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
              : inMfaStep
                ? "Verifying…"
                : mode === "login"
                  ? "Signing in…"
                  : "Creating account…"
            : inMfaStep
              ? "Verify and sign in"
              : mode === "login"
                ? "Sign in"
                : "Create account"}
        </Button>
      </form>

      <p className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-4 text-xs text-muted-foreground">
        <span>Encrypted in transit</span>
        <span>No ads or tracking scripts</span>
      </p>
    </section>
  );
}
