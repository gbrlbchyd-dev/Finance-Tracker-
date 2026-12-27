import type {
  MeResponse,
  OnboardingCompleteResponse,
} from "@finance-tracker/shared";
import { LogOut, ShieldCheck, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AuthScreen } from "@/components/auth/auth-screen";
import { TwoFactorPanel } from "@/components/auth/two-factor-panel";
import { OnboardingFlow } from "@/components/onboarding/onboarding-flow";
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

function getBannerStorageKey(userId: string): string {
  return `ft-dismiss-2fa-banner:${userId}`;
}

function isBannerDismissed(userId: string): boolean {
  try {
    return window.localStorage.getItem(getBannerStorageKey(userId)) === "1";
  } catch {
    return false;
  }
}

function persistBannerDismissed(userId: string): void {
  try {
    window.localStorage.setItem(getBannerStorageKey(userId), "1");
  } catch {
    // Ignore storage write errors in restricted privacy contexts.
  }
}

export function App() {
  const [sessionState, setSessionState] = useState<SessionState>({
    kind: "loading",
    isSlow: false,
  });
  const [theme, setTheme] = useState<ThemePreference>(() => getStoredTheme());
  const [signingOut, setSigningOut] = useState(false);
  const [justOnboarded, setJustOnboarded] =
    useState<OnboardingCompleteResponse | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [twoFactorOpen, setTwoFactorOpen] = useState(false);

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
          setBannerDismissed(isBannerDismissed(session.user.id));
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
      setJustOnboarded(null);
      setTwoFactorOpen(false);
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

  const handleOnboardingComplete = (
    result: OnboardingCompleteResponse,
  ): void => {
    setJustOnboarded(result);
    setBannerDismissed(isBannerDismissed(result.user.id));
    setSessionState({
      kind: "signed_in",
      session: {
        user: result.user,
        needsOnboarding: false,
      },
    });
  };

  const handleDismissBanner = (userId: string): void => {
    setBannerDismissed(true);
    persistBannerDismissed(userId);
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
            <div
              className="mx-auto w-full max-w-md space-y-2 border-t border-b py-6"
              aria-live="polite"
            >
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
              onAuthenticated={(session) => {
                setBannerDismissed(isBannerDismissed(session.user.id));
                setSessionState({ kind: "signed_in", session });
              }}
            />
          )}

          {sessionState.kind === "signed_in" &&
            sessionState.session.needsOnboarding && (
              <OnboardingFlow
                initialCurrency={sessionState.session.user.defaultCurrency}
                onCompleted={handleOnboardingComplete}
              />
            )}

          {sessionState.kind === "signed_in" &&
            !sessionState.session.needsOnboarding && (
              <div className="space-y-8">
                {!sessionState.session.user.totpEnabled && !bannerDismissed && (
                  <aside
                    aria-label="Security recommendation"
                    className="flex flex-wrap items-start justify-between gap-4 border-l-2 border-primary bg-surface py-3 pr-3 pl-4"
                  >
                    <div className="flex items-start gap-3">
                      <ShieldCheck
                        className="mt-0.5 h-5 w-5 shrink-0 text-primary-text"
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-foreground">
                          Add extra protection with optional 2FA
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Turn on an authenticator app whenever you are ready.
                          You can skip this for now.
                        </p>
                        <div className="pt-1">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setTwoFactorOpen(true)}
                          >
                            Set up 2FA
                          </Button>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="Dismiss two-factor recommendation"
                      onClick={() =>
                        handleDismissBanner(sessionState.session.user.id)
                      }
                      className="motion-crisp inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </aside>
                )}

                <section aria-labelledby="welcome-heading" className="space-y-4">
                  <p className="tabular-mono text-xs text-muted-foreground">
                    {sessionState.session.user.email}
                  </p>
                  <h1
                    id="welcome-heading"
                    className="text-3xl font-semibold tracking-tight"
                  >
                    {justOnboarded
                      ? "You're all set."
                      : "Welcome back."}
                  </h1>
                  <p className="max-w-[60ch] text-sm text-muted-foreground">
                    {justOnboarded
                      ? `Saved ${justOnboarded.account.name}${
                          justOnboarded.recurringBill
                            ? ` and ${justOnboarded.recurringBill.name}`
                            : ""
                        }. Accounts, paired transfers, and your full Safe-to-Spend dashboard arrive next.`
                      : "Your accounts, paired transfers, and Safe-to-Spend dashboard arrive in upcoming slices."}
                  </p>

                  <dl className="divide-y divide-border border-t border-b">
                    <div className="flex items-baseline justify-between gap-4 py-3">
                      <dt className="text-sm text-muted-foreground">
                        Base currency
                      </dt>
                      <dd className="tabular-mono text-sm font-medium text-foreground">
                        {sessionState.session.user.defaultCurrency}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-4 py-3">
                      <dt className="text-sm text-muted-foreground">
                        Next payday
                      </dt>
                      <dd className="tabular-mono text-sm font-medium text-foreground">
                        {sessionState.session.user.payCycleNextDate ?? "Not set"}
                      </dd>
                    </div>
                  </dl>
                </section>

                <TwoFactorPanel
                  user={sessionState.session.user}
                  onUserUpdated={handleTotpUpdated}
                  open={twoFactorOpen}
                  onToggle={setTwoFactorOpen}
                />
              </div>
            )}
        </main>

        <footer className="border-t pt-4 text-xs text-muted-foreground">
          <p>
            Slice 2.5 onboarding · Encrypted in transit · No bank credentials
            required
          </p>
        </footer>
      </div>
    </div>
  );
}
