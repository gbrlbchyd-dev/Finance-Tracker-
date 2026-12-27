import type {
  Account,
  BudgetsListResponse,
  CashflowSummary,
  Category,
  DashboardSummaryResponse,
  MeResponse,
  OnboardingCompleteResponse,
  RecurringBill,
  Transaction,
} from "@finance-tracker/shared";
import { LogOut, ShieldCheck, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AuthScreen } from "@/components/auth/auth-screen";
import { TwoFactorPanel } from "@/components/auth/two-factor-panel";
import { BudgetsSection } from "@/components/budgets/budgets-section";
import { DashboardView } from "@/components/dashboard/dashboard-view";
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
} from "@/lib/api";
import { getLocalDateIso, getLocalMonthIso } from "@/lib/date";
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
  const [twoFactorOpen, setTwoFactorOpen] = useState(false);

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
      .catch(() => {
        if (!signal?.aborted) {
          setSessionState({ kind: "signed_out" });
        }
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

        <main className="flex flex-1 flex-col py-8">
          {sessionState.kind === "loading" && (
            <div
              className="mx-auto my-auto w-full max-w-md space-y-2 border-t border-b py-6"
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
            <div className="my-auto">
              <AuthScreen
                onAuthenticated={(session) => {
                  setBannerDismissed(isBannerDismissed(session.user.id));
                  setSessionState({ kind: "signed_in", session });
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
                        </p>
                        <div className="pt-1">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setActiveTab("security");
                              setTwoFactorOpen(true);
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
                  className="grid grid-cols-4 border-b border-border"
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
                        aria-current={active ? "page" : undefined}
                        onClick={() => setActiveTab(tab.id)}
                        className={
                          active
                            ? "motion-crisp min-h-11 border-b-2 border-primary pb-2 text-sm font-medium text-foreground"
                            : "motion-crisp min-h-11 border-b-2 border-transparent pb-2 text-sm font-medium text-muted-foreground hover:text-foreground"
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
                      onGoToTransactions={() => setActiveTab("transactions")}
                      onGoToAccounts={() => setActiveTab("accounts")}
                    />
                    <BudgetsSection
                      month={month}
                      defaultCurrency={sessionState.session.user.defaultCurrency}
                      categories={categories}
                      budgetsData={budgetsData}
                      loading={ledgerLoading}
                      onRefresh={() => loadLedger(month, filterAccountId)}
                      onGoToAccounts={() => setActiveTab("accounts")}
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
                    onGoToAccounts={() => setActiveTab("accounts")}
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
                      <h1 className="text-2xl font-semibold tracking-tight">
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
            Safe-to-Spend · Recurring bills · Budgets · Portable backups
          </p>
        </footer>
      </div>
    </div>
  );
}
