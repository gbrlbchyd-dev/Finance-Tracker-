import type { MeResponse } from "@finance-tracker/shared";
import { LogOut } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AuthScreen } from "@/components/auth/auth-screen";
import { TwoFactorPanel } from "@/components/auth/two-factor-panel";
import { Button } from "@/components/ui/button";
import { ApiClientError, fetchMe, logoutAccount } from "@/lib/api";
import {
  applyThemePreference,
  getStoredTheme,
  subscribeToThemeStorage,
  type ThemePreference,
} from "@/lib/theme";

type SessionState =
  | { kind: "loading"; isSlow: boolean }
  | { kind: "signed_out" }
  | { kind: "signed_in"; session: MeResponse };

const THEME_OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function App() {
  const [sessionState, setSessionState] = useState<SessionState>({
    kind: "loading",
    isSlow: false,
  });
  const [theme, setTheme] = useState<ThemePreference>(() => getStoredTheme());
  const [signingOut, setSigningOut] = useState(false);

  const checkSession = useCallback((signal?: AbortSignal) => {
    setSessionState({ kind: "loading", isSlow: false });
    fetchMe({
      signal,
      onSlowServer: () => {
        setSessionState((prev) =>
          prev.kind === "loading" ? { kind: "loading", isSlow: true } : prev,
        );
      },
    })
      .then((session) => {
        if (!signal?.aborted) {
          setSessionState({ kind: "signed_in", session });
        }
      })
      .catch((error: unknown) => {
        if (signal?.aborted) return;
        if (error instanceof ApiClientError && error.status === 401) {
          setSessionState({ kind: "signed_out" });
          return;
        }
        setSessionState({ kind: "signed_out" });
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    checkSession(controller.signal);
    return () => controller.abort();
  }, [checkSession]);

  useEffect(() => {
    return subscribeToThemeStorage((next) => setTheme(next));
  }, []);

  const handleThemeChange = (next: ThemePreference): void => {
    setTheme(next);
    applyThemePreference(next);
  };

  const handleSignOut = async (): Promise<void> => {
    setSigningOut(true);
    try {
      await logoutAccount();
    } finally {
      setSigningOut(false);
      setSessionState({ kind: "signed_out" });
    }
  };

  const handleTotpUpdated = (totpEnabled: boolean): void => {
    setSessionState((prev) =>
      prev.kind === "signed_in"
        ? {
            kind: "signed_in",
            session: {
              ...prev.session,
              user: { ...prev.session.user, totpEnabled },
            },
          }
        : prev,
    );
  };

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-5 py-6 sm:px-8 sm:py-10">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
          <div>
            <p className="text-sm font-semibold tracking-tight text-foreground">
              Finance Tracker
            </p>
            <p className="text-xs text-muted-foreground">Safe-to-Spend ledger</p>
          </div>

          <div className="flex items-center gap-2">
            <details className="relative">
              <summary className="motion-crisp inline-flex min-h-11 cursor-pointer list-none items-center rounded-md border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-muted">
                Appearance
              </summary>
              <fieldset className="mt-2 flex flex-wrap gap-1 border-t border-border pt-2 sm:absolute sm:right-0 sm:z-10 sm:mt-1 sm:w-56 sm:rounded-md sm:border sm:bg-surface sm:p-2">
                <legend className="sr-only">Color theme</legend>
                {THEME_OPTIONS.map((option) => {
                  const active = theme === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleThemeChange(option.value)}
                      className={
                        active
                          ? "motion-crisp min-h-11 flex-1 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
                          : "motion-crisp min-h-11 flex-1 rounded-md px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                      }
                    >
                      {option.label}
                    </button>
                  );
                })}
              </fieldset>
            </details>

            {sessionState.kind === "signed_in" && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleSignOut}
                disabled={signingOut}
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Sign out
              </Button>
            )}
          </div>
        </header>

        <main className="flex flex-1 flex-col justify-center py-10">
          {sessionState.kind === "loading" && (
            <div className="mx-auto w-full max-w-md space-y-2 border-t border-b py-6" aria-live="polite">
              <p className="text-sm font-medium text-foreground">
                {sessionState.isSlow
                  ? "Waking up server… this takes a few seconds on first load."
                  : "Checking your session…"}
              </p>
              <p className="text-xs text-muted-foreground">
                Render free-tier instances sleep after inactivity.
              </p>
            </div>
          )}

          {sessionState.kind === "signed_out" && (
            <AuthScreen
              onAuthenticated={(session) =>
                setSessionState({ kind: "signed_in", session })
              }
            />
          )}

          {sessionState.kind === "signed_in" && (
            <div className="space-y-8">
              <section aria-labelledby="welcome-heading" className="space-y-3">
                <p className="tabular-mono text-xs text-muted-foreground">
                  {sessionState.session.user.email}
                </p>
                <h1
                  id="welcome-heading"
                  className="text-3xl font-semibold tracking-tight"
                >
                  {sessionState.session.needsOnboarding
                    ? "You're signed in. Setup comes next."
                    : "Welcome back."}
                </h1>
                <p className="max-w-[60ch] text-sm text-muted-foreground">
                  {sessionState.session.needsOnboarding
                    ? "Your account is active without blocking you behind mandatory 2FA. The 3-step setup flow (currency, payday, first wallet, optional bill) arrives in Slice 2.5."
                    : "Your Safe-to-Spend dashboard arrives in upcoming slices."}
                </p>
              </section>

              <TwoFactorPanel
                user={sessionState.session.user}
                onUserUpdated={handleTotpUpdated}
              />
            </div>
          )}
        </main>

        <footer className="border-t pt-4 text-xs text-muted-foreground">
          <p>Slice 2 authentication · HttpOnly cookie sessions · Optional TOTP 2FA</p>
        </footer>
      </div>
    </div>
  );
}
