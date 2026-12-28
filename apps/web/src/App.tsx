import {
  BRAND,
  type Account,
  type BudgetsListResponse,
  type CashflowSummary,
  type Category,
  type DashboardSummaryResponse,
  type MeResponse,
  type OnboardingCompleteResponse,
  type RecurringBill,
  type Transaction,
} from "@finance-tracker/shared";
import { LogOut, ShieldCheck, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AuthScreen,
  type AuthMode,
  type ServerConnectionStatus,
} from "@/components/auth/auth-screen";
import { TwoFactorPanel } from "@/components/auth/two-factor-panel";
import { BrandMark } from "@/components/brand/brand-mark";
import { BudgetsSection } from "@/components/budgets/budgets-section";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { LandingPage } from "@/components/landing/landing-page";
import { AccountsView } from "@/components/ledger/accounts-view";
import { TransactionsView } from "@/components/ledger/transactions-view";
import { OnboardingFlow } from "@/components/onboarding/onboarding-flow";
import { DataExportPanel } from "@/components/security/data-export-panel";
import { ProfilePreferencesPanel } from "@/components/security/profile-preferences-panel";
import { Button } from "@/components/ui/button";
import {
  ApiClientError,
  fetchDashboardSummary,
  fetchMe,
  listAccounts,
  listBudgets,
  listCategories,
  listRecurringBills,
  listTransactions,
  logoutAccount,
  warmUpServer,
} from "@/lib/api";
import { getLocalDateIso, getLocalMonthIso } from "@/lib/date";
import { runViewTransition } from "@/lib/motion";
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

type ActiveTab = "overview" | "transactions" | "accounts" | "security";
type UnauthView = "landing" | "auth";

const TAB_HEADING_IDS: Record<ActiveTab, string> = {
  overview: "safe-to-spend-heading",
  transactions: "transactions-heading",
  accounts: "accounts-heading",
  security: "security-heading",
};

const THEME_OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const EMPTY_SUMMARY: CashflowSummary = {
  incomeMinor: 0,
  expenseMinor: 0,
  adjustmentMinor: 0,
  netCashflowMinor: 0,
};

const getCurrentMonthIso = getLocalMonthIso;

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
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");
  const [unauthView, setUnauthView] = useState<UnauthView>("landing");
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [serverStatus, setServerStatus] = useState<ServerConnectionStatus>("idle");
  const [serverError, setServerError] = useState<string | null>(null);
  const [twoFactorOpen, setTwoFactorOpen] = useState(false);
  const warmupAbortRef = useRef<AbortController | null>(null);

  // Ledger & dashboard state
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [summary, setSummary] = useState<CashflowSummary>(EMPTY_SUMMARY);
  const [dashboardSummary, setDashboardSummary] =
    useState<DashboardSummaryResponse | null>(null);
  const [recurringBills, setRecurringBills] = useState<RecurringBill[]>([]);
  const [budgetsData, setBudgetsData] = useState<BudgetsListResponse | null>(
    null,
  );
  const [month, setMonth] = useState<string>(() => getCurrentMonthIso());
  const [filterAccountId, setFilterAccountId] = useState("");
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  const loadLedger = useCallback(
    async (targetMonth: string, targetAccountId: string) => {
      setLedgerLoading(true);
      setLedgerError(null);
      try {
        const asOf = getLocalDateIso();
        const [accRes, catRes, txRes, dashRes, billsRes, budgetsRes] =
          await Promise.all([
            listAccounts(),
            listCategories(),
            listTransactions({
              month: targetMonth || undefined,
              accountId: targetAccountId || undefined,
            }),
            fetchDashboardSummary({
              month: targetMonth || undefined,
              asOf,
            }),
            listRecurringBills(),
            listBudgets(targetMonth || getCurrentMonthIso()),
          ]);
        setAccounts(accRes.accounts);
        setCategories(catRes.categories);
        setTransactions(txRes.transactions);
        setSummary(txRes.summary);
        setDashboardSummary(dashRes);
        setRecurringBills(billsRes.bills);
        setBudgetsData(budgetsRes);
      } catch (err) {
        setLedgerError(
          err instanceof ApiClientError
            ? err.message
            : "Could not load your finances right now.",
        );
      } finally {
        setLedgerLoading(false);
      }
    },
    [],
  );

  const runWarmUp = useCallback((externalSignal?: AbortSignal) => {
    warmupAbortRef.current?.abort();
    const controller = new AbortController();
    warmupAbortRef.current = controller;
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

    setServerStatus("warming");
    setServerError(null);

    warmUpServer({ signal: controller.signal })
      .then(() => {
        if (!controller.signal.aborted) {
          setServerStatus("ready");
          setServerError(null);
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setServerStatus("error");
        setServerError(
          error instanceof ApiClientError
            ? error.message
            : "Could not connect to the API server. Please try again.",
        );
      })
      .finally(() => {
        externalSignal?.removeEventListener("abort", onExternalAbort);
      });
  }, []);

  const checkSession = useCallback(
    (signal?: AbortSignal) => {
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
            setServerStatus("ready");
            setServerError(null);
            setBannerDismissed(isBannerDismissed(session.user.id));
            setSessionState({ kind: "signed_in", session });
          }
        })
        .catch((error: unknown) => {
          if (signal?.aborted) {
            return;
          }
          if (error instanceof ApiClientError && error.status === 401) {
            setServerStatus("ready");
            setServerError(null);
            setSessionState({ kind: "signed_out" });
            return;
          }
          if (
            error instanceof ApiClientError &&
            (error.code === "API_PROXY_MISCONFIGURED" ||
              error.code === "NETWORK_ERROR" ||
              error.code === "INVALID_RESPONSE")
          ) {
            setServerStatus("error");
            setServerError(error.message);
            setSessionState({ kind: "signed_out" });
            return;
          }
          setSessionState({ kind: "signed_out" });
          runWarmUp(signal);
        });
    },
    [runWarmUp],
  );

  useEffect(() => {
    const controller = new AbortController();
    checkSession(controller.signal);
    return () => {
      controller.abort();
      warmupAbortRef.current?.abort();
    };
  }, [checkSession]);

  useEffect(() => {
    return subscribeToThemeStorage((next) => setTheme(next));
  }, []);

  const onboardedUserId =
    sessionState.kind === "signed_in" && !sessionState.session.needsOnboarding
      ? sessionState.session.user.id
      : null;

  useEffect(() => {
    if (onboardedUserId) {
      void loadLedger(month, filterAccountId);
    }
  }, [onboardedUserId, month, filterAccountId, loadLedger]);

  const handleThemeChange = (next: ThemePreference): void => {
    setTheme(next);
    applyThemePreference(next);
  };

  const openAuth = (mode: AuthMode): void => {
    runViewTransition(() => {
      setAuthMode(mode);
      setUnauthView("auth");
    }, "auth-heading");
  };

  const openLanding = (): void => {
    runViewTransition(() => {
      setUnauthView("landing");
    }, "landing-heading");
  };

  const switchTab = (tab: ActiveTab): void => {
    if (tab === activeTab) {
      return;
    }
    runViewTransition(() => {
      setActiveTab(tab);
    }, TAB_HEADING_IDS[tab]);
  };

  const handleSignOut = async (): Promise<void> => {
    setSigningOut(true);
    try {
      await logoutAccount();
    } finally {
      setSigningOut(false);
      setAccounts([]);
      setCategories([]);
      setTransactions([]);
      setSummary(EMPTY_SUMMARY);
      setDashboardSummary(null);
      setRecurringBills([]);
      setBudgetsData(null);
      setTwoFactorOpen(false);
      setActiveTab("overview");
      setAuthMode("login");
      setUnauthView("landing");
      runViewTransition(() => {
        setSessionState({ kind: "signed_out" });
      }, "landing-heading");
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
    setBannerDismissed(isBannerDismissed(result.user.id));
    setActiveTab("overview");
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
          <button
            type="button"
            onClick={() => {
              if (sessionState.kind === "signed_in") {
                if (!sessionState.session.needsOnboarding) {
                  switchTab("overview");
                }
              } else {
                openLanding();
              }
            }}
            className="motion-crisp inline-flex min-h-11 items-center gap-2.5 rounded-md pr-2 text-left hover:opacity-85"
          >
            <BrandMark className="h-7 w-7 shrink-0 text-foreground" />
            <span>
              <span className="block text-sm font-semibold tracking-tight text-foreground">
                {BRAND.name}
              </span>
              <span className="block text-xs text-muted-foreground">
                {BRAND.tagline}
              </span>
            </span>
          </button>

          <div className="flex items-center gap-2">
            {sessionState.kind === "signed_out" && unauthView === "landing" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => openAuth("login")}
              >
                Sign in
              </Button>
            )}

            <details className="relative">
              <summary className="motion-crisp inline-flex min-h-11 cursor-pointer list-none items-center rounded-md border border-border-control bg-surface px-3 text-sm font-medium text-foreground hover:bg-muted">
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

        <main className="main-stage flex flex-1 flex-col py-8">
          {sessionState.kind === "loading" && (
            <div
              className="mx-auto my-auto w-full max-w-md space-y-3 border-t border-b py-6"
              aria-live="polite"
            >
              <p className="text-sm font-medium text-foreground">
                {sessionState.isSlow
                  ? "Waking up server… this takes a few seconds on first load."
                  : "Checking your session…"}
              </p>
              <div className="wake-rail" aria-hidden="true" />
              <p className="text-xs text-muted-foreground">
                Render free-tier instances sleep after inactivity.
              </p>
              {sessionState.isSlow && (
                <div className="pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setServerStatus("warming");
                      setUnauthView("landing");
                      runViewTransition(() => {
                        setSessionState({ kind: "signed_out" });
                      }, "landing-heading");
                    }}
                  >
                    Browse overview while waking up
                  </Button>
                </div>
              )}
            </div>
          )}

          {sessionState.kind === "signed_out" && unauthView === "landing" && (
            <LandingPage
              serverStatus={serverStatus}
              serverError={serverError}
              onRetryServer={() => runWarmUp()}
              onGetStarted={() => openAuth("register")}
              onSignIn={() => openAuth("login")}
            />
          )}

          {sessionState.kind === "signed_out" && unauthView === "auth" && (
            <div className="my-auto">
              <AuthScreen
                initialMode={authMode}
                serverStatus={serverStatus}
                serverError={serverError}
                onRetryServer={() => runWarmUp()}
                onBackToLanding={openLanding}
                onAuthenticated={(session) => {
                  setServerStatus("ready");
                  setServerError(null);
                  setBannerDismissed(isBannerDismissed(session.user.id));
                  runViewTransition(() => {
                    setSessionState({ kind: "signed_in", session });
                  }, session.needsOnboarding ? "onboarding-heading" : "safe-to-spend-heading");
                }}
              />
            </div>
          )}

          {sessionState.kind === "signed_in" &&
            sessionState.session.needsOnboarding && (
              <div className="my-auto">
                <OnboardingFlow
                  initialCurrency={sessionState.session.user.defaultCurrency}
                  onCompleted={handleOnboardingComplete}
                />
              </div>
            )}

          {sessionState.kind === "signed_in" &&
            !sessionState.session.needsOnboarding && (
              <div className="space-y-6">
                {!sessionState.session.user.totpEnabled && !bannerDismissed && (
                  <aside
                    aria-label="Security recommendation"
                    className="flex flex-wrap items-start justify-between gap-4 border-l-2 border-primary bg-primary-wash py-3 pr-3 pl-4"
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
                        </p>
                        <div className="pt-1">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setTwoFactorOpen(true);
                              switchTab("security");
                            }}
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

                <nav
                  aria-label="Primary"
                  className="nav-tabs grid grid-cols-4 border-b border-border"
                >
                  {(
                    [
                      { id: "overview", label: "Overview" },
                      { id: "transactions", label: "Transactions" },
                      { id: "accounts", label: "Accounts" },
                      { id: "security", label: "Security" },
                    ] as const
                  ).map((tab) => {
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        data-active={active ? "true" : undefined}
                        aria-current={active ? "page" : undefined}
                        onClick={() => switchTab(tab.id)}
                        className={
                          active
                            ? "motion-crisp min-h-11 pb-2 text-sm font-medium text-foreground"
                            : "motion-crisp min-h-11 pb-2 text-sm font-medium text-muted-foreground hover:text-foreground"
                        }
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </nav>

                {ledgerError && (
                  <p
                    role="alert"
                    className="border-l-2 border-destructive pl-3 text-sm text-destructive"
                  >
                    {ledgerError}
                  </p>
                )}

                {activeTab === "overview" && (
                  <div className="space-y-8 pb-24 sm:pb-0">
                    <DashboardView
                      summary={dashboardSummary}
                      allBills={recurringBills}
                      loading={ledgerLoading}
                      onRefresh={() => loadLedger(month, filterAccountId)}
                      onGoToTransactions={() => switchTab("transactions")}
                      onGoToAccounts={() => switchTab("accounts")}
                    />
                    <BudgetsSection
                      month={month}
                      defaultCurrency={sessionState.session.user.defaultCurrency}
                      categories={categories}
                      budgetsData={budgetsData}
                      loading={ledgerLoading}
                      onRefresh={() => loadLedger(month, filterAccountId)}
                      onGoToAccounts={() => switchTab("accounts")}
                    />
                  </div>
                )}

                {activeTab === "transactions" && (
                  <TransactionsView
                    defaultCurrency={sessionState.session.user.defaultCurrency}
                    month={month}
                    filterAccountId={filterAccountId}
                    accounts={accounts}
                    categories={categories}
                    transactions={transactions}
                    summary={summary}
                    loading={ledgerLoading}
                    onMonthChange={setMonth}
                    onFilterAccountChange={setFilterAccountId}
                    onGoToAccounts={() => switchTab("accounts")}
                    onRefresh={() => loadLedger(month, filterAccountId)}
                  />
                )}

                {activeTab === "accounts" && (
                  <AccountsView
                    defaultCurrency={sessionState.session.user.defaultCurrency}
                    accounts={accounts}
                    categories={categories}
                    loading={ledgerLoading}
                    onRefresh={() => loadLedger(month, filterAccountId)}
                  />
                )}

                {activeTab === "security" && (
                  <div className="space-y-6">
                    <div className="space-y-1">
                      <h1
                        id="security-heading"
                        tabIndex={-1}
                        className="text-2xl font-semibold tracking-tight focus:outline-none"
                      >
                        Security & preferences
                      </h1>
                      <p className="tabular-mono text-xs text-muted-foreground">
                        {sessionState.session.user.email} ·{" "}
                        {sessionState.session.user.defaultCurrency} · Next payday{" "}
                        {sessionState.session.user.payCycleNextDate ?? "not set"}
                      </p>
                    </div>
                    <ProfilePreferencesPanel
                      user={sessionState.session.user}
                      onSessionUpdated={async (updatedSession) => {
                        setSessionState({
                          kind: "signed_in",
                          session: updatedSession,
                        });
                        await loadLedger(month, filterAccountId);
                      }}
                    />
                    <TwoFactorPanel
                      user={sessionState.session.user}
                      onUserUpdated={handleTotpUpdated}
                      open={twoFactorOpen}
                      onToggle={setTwoFactorOpen}
                    />
                    <DataExportPanel />
                  </div>
                )}
              </div>
            )}
        </main>

        <footer className="border-t pt-4 text-xs text-muted-foreground">
          <p>
            {BRAND.name} · Safe-to-Spend · Recurring bills · Budgets · Portable backups
          </p>
        </footer>
      </div>
    </div>
  );
}
