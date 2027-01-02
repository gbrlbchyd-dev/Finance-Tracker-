import {
  BRAND,
  advanceDueDateByOneMonth,
  type Account,
  type BudgetsListResponse,
  type CashflowSummary,
  type Category,
  type CurrencyCashflowSummary,
  type DashboardSummaryResponse,
  type MeResponse,
  type OnboardingCompleteResponse,
  type RecurringBill,
  type Transaction,
} from "@finance-tracker/shared";
import {
  ArrowLeftRight,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  PieChart,
  Plus,
  ShieldCheck,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AuthScreen,
  type AuthMode,
  type ServerConnectionStatus,
} from "@/components/auth/auth-screen";
import { TwoFactorPanel } from "@/components/auth/two-factor-panel";
import { PaymarginLogo } from "@/components/brand/brand-mark";
import { BudgetsSection } from "@/components/budgets/budgets-section";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import {
  LandingMobileBar,
  LandingPage,
} from "@/components/landing/landing-page";
import { AccountsView } from "@/components/ledger/accounts-view";
import { QuickAddSheet } from "@/components/ledger/quick-add-sheet";
import type { EntryMode } from "@/components/ledger/transaction-entry-form";
import {
  TransactionsView,
  type TypeFilter,
} from "@/components/ledger/transactions-view";
import { OnboardingFlow } from "@/components/onboarding/onboarding-flow";
import { DataExportPanel } from "@/components/security/data-export-panel";
import { ProfilePreferencesPanel } from "@/components/security/profile-preferences-panel";
import { SessionsActivityPanel } from "@/components/security/sessions-activity-panel";
import { AppFooter, LandingFooter } from "@/components/layout/footers";
import { Button } from "@/components/ui/button";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { InlineNotice } from "@/components/ui/inline-notice";
import { AccountMenu } from "@/components/ui/account-menu";
import {
  ThemePreferenceSelector,
  ThemeToggleButton,
} from "@/components/ui/theme-toggle";
import {
  ApiClientError,
  createTransaction,
  fetchAuthProviders,
  fetchDashboardSummary,
  fetchMe,
  generateIdempotencyKey,
  listAccounts,
  listBudgets,
  listCategories,
  listRecurringBills,
  listTransactions,
  logoutAccount,
  updateProfile,
  warmUpServer,
} from "@/lib/api";
import { getLocalDateIso, getLocalMonthIso } from "@/lib/date";
import {
  MOTION_TOAST_EXIT_MS,
  runViewTransition,
  useAnimatedPresence,
} from "@/lib/motion";
import {
  buildPathForAppTab,
  buildPathForUnauthView,
  parseAppTabFromPath,
  parseUnauthViewFromPath,
  type AppTab,
} from "@/lib/routing";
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

type ActiveTab = AppTab;
type UnauthView = "landing" | "auth";

const TAB_HEADING_IDS: Record<ActiveTab, string> = {
  overview: "safe-to-spend-heading",
  transactions: "transactions-heading",
  accounts: "accounts-heading",
  budgets: "budgets-heading",
  security: "security-heading",
};

const NAV_ITEMS: ReadonlyArray<{
  id: ActiveTab;
  label: string;
  shortLabel: string;
  Icon: LucideIcon;
}> = [
  { id: "overview", label: "Overview", shortLabel: "Overview", Icon: LayoutDashboard },
  {
    id: "transactions",
    label: "Transactions",
    shortLabel: "Transactions",
    Icon: ArrowLeftRight,
  },
  { id: "accounts", label: "Accounts", shortLabel: "Accounts", Icon: Wallet },
  { id: "budgets", label: "Budgets", shortLabel: "Budgets", Icon: PieChart },
  { id: "security", label: "Security", shortLabel: "Security", Icon: ShieldCheck },
];

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  google_disabled: "Google sign-in is not turned on yet. Please use email and password.",
  google_cancelled: "Google sign-in was cancelled. No changes were made.",
  google_state_invalid: "That sign-in attempt expired or was invalid. Please try again.",
  google_email_unverified: "Please verify your email address with Google before signing in.",
  google_conflict:
    "This email is already linked to a different Google account. Sign in with the original account.",
  google_email_exists:
    "An account with this email already exists. Sign in with your password instead.",
  google_failed: "We could not finish signing in with Google. Please try again.",
};

const EMPTY_SUMMARY: CashflowSummary = {
  incomeMinor: 0,
  expenseMinor: 0,
  adjustmentMinor: 0,
  netCashflowMinor: 0,
};

const SIDEBAR_STORAGE_KEY = "pm-sidebar-collapsed";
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

function clearBannerDismissed(userId: string): void {
  try {
    window.localStorage.removeItem(getBannerStorageKey(userId));
  } catch {
    // Ignore storage errors in restricted privacy contexts.
  }
}

function getStoredSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function persistSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // Ignore storage write errors in restricted privacy contexts.
  }
}

function getCurrentPathname(): string {
  return typeof window === "undefined" ? "/" : window.location.pathname;
}

function syncUrl(path: string, replace = false): void {
  if (typeof window === "undefined" || window.location.pathname === path) {
    return;
  }
  if (replace) {
    window.history.replaceState({}, "", path);
  } else {
    window.history.pushState({}, "", path);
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
  const [activeTab, setActiveTab] = useState<ActiveTab>(() =>
    parseAppTabFromPath(getCurrentPathname()),
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    getStoredSidebarCollapsed(),
  );
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [toast, setToast] = useState<{
    id: number;
    text: string;
    undoTx?: Transaction;
  } | null>(null);
  const [toastPaused, setToastPaused] = useState(false);
  const lastToastRef = useRef<{ text: string; undoTx?: Transaction }>({ text: "" });
  const lastToastIdRef = useRef<number | null>(null);
  const toastRemainingMsRef = useRef(0);
  const toastStartedAtRef = useRef(0);
  const toastSeqRef = useRef(0);
  const toastPresence = useAnimatedPresence(Boolean(toast), MOTION_TOAST_EXIT_MS);
  if (toast) {
    lastToastRef.current = { text: toast.text, undoTx: toast.undoTx };
  }
  const quickAddTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [unauthView, setUnauthView] = useState<UnauthView>(() =>
    parseUnauthViewFromPath(getCurrentPathname()) === "landing" ? "landing" : "auth",
  );
  const [authMode, setAuthMode] = useState<AuthMode>(() => {
    const parsed = parseUnauthViewFromPath(getCurrentPathname());
    return parsed === "landing" ? "login" : parsed;
  });
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [passwordResetEnabled, setPasswordResetEnabled] = useState(false);
  const [initialResetToken, setInitialResetToken] = useState<string | null>(null);
  const [initialGoogleMfa, setInitialGoogleMfa] = useState(false);
  const [initialAuthError, setInitialAuthError] = useState<string | null>(null);
  const [initialAuthNotice, setInitialAuthNotice] = useState<string | null>(null);
  const [deleteDialogFromReauth, setDeleteDialogFromReauth] = useState(false);
  const [reauthReady, setReauthReady] = useState(false);
  const [serverStatus, setServerStatus] = useState<ServerConnectionStatus>("idle");
  const [serverError, setServerError] = useState<string | null>(null);
  const [twoFactorOpen, setTwoFactorOpen] = useState(false);
  const warmupAbortRef = useRef<AbortController | null>(null);

  // Ledger & module-filtered state
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [transactionsTotalCount, setTransactionsTotalCount] = useState(0);
  const [transactionsHasMore, setTransactionsHasMore] = useState(false);
  const [loadingMoreTransactions, setLoadingMoreTransactions] = useState(false);
  const [summary, setSummary] = useState<CashflowSummary>(EMPTY_SUMMARY);
  const [summariesByCurrency, setSummariesByCurrency] = useState<
    CurrencyCashflowSummary[]
  >([]);
  const [recurringBills, setRecurringBills] = useState<RecurringBill[]>([]);
  const [budgetsData, setBudgetsData] = useState<BudgetsListResponse | null>(
    null,
  );
  // Overview state pinned to current month and unfiltered across accounts
  const [overviewSummary, setOverviewSummary] =
    useState<DashboardSummaryResponse | null>(null);
  const [overviewBudgets, setOverviewBudgets] =
    useState<BudgetsListResponse | null>(null);
  const [recentTransactions, setRecentTransactions] = useState<Transaction[]>([]);

  const [month, setMonth] = useState<string>(() => getCurrentMonthIso());
  const [filterAccountId, setFilterAccountId] = useState("");
  const [filterType, setFilterType] = useState<TypeFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const loadLedger = useCallback(
    async (
      targetMonth: string,
      targetAccountId: string,
      targetType: TypeFilter = "all",
      targetQuery: string = "",
    ) => {
      const requestSeq = (loadSeqRef.current += 1);
      setLedgerLoading(true);
      setLedgerError(null);
      try {
        const currentMonth = getCurrentMonthIso();
        const effectiveMonth = targetMonth || currentMonth;
        const asOf = getLocalDateIso();
        const isCurrentMonth = effectiveMonth === currentMonth;
        const apiType = targetType === "all" ? undefined : targetType;
        const apiQuery = targetQuery.trim() || undefined;

        const [
          accRes,
          catRes,
          txRes,
          dashRes,
          billsRes,
          budgetsRes,
          overviewTxRes,
          overviewBudgetsRes,
        ] = await Promise.all([
          listAccounts(),
          listCategories(),
          listTransactions({
            month: effectiveMonth,
            accountId: targetAccountId || undefined,
            type: apiType,
            q: apiQuery,
          }),
          fetchDashboardSummary({
            month: currentMonth,
            asOf,
          }),
          listRecurringBills(),
          listBudgets(effectiveMonth),
          isCurrentMonth && !targetAccountId && !apiType && !apiQuery
            ? Promise.resolve(null)
            : listTransactions({ month: currentMonth }),
          isCurrentMonth
            ? Promise.resolve(null)
            : listBudgets(currentMonth),
        ]);

        if (requestSeq !== loadSeqRef.current) {
          return;
        }

        setAccounts(accRes.accounts);
        setCategories(catRes.categories);
        setRecurringBills(billsRes.bills);
        setOverviewSummary(dashRes);
        setOverviewBudgets(overviewBudgetsRes ?? budgetsRes);
        setRecentTransactions((overviewTxRes ?? txRes).transactions);
        setBudgetsData(budgetsRes);

        const hasStaleAccountFilter =
          Boolean(targetAccountId) &&
          !accRes.accounts.some((acc) => acc.id === targetAccountId);
        if (hasStaleAccountFilter) {
          setFilterAccountId("");
          if (isCurrentMonth && !apiType && !apiQuery && overviewTxRes) {
            setTransactions(overviewTxRes.transactions);
            setTransactionsTotalCount(overviewTxRes.totalCount);
            setTransactionsHasMore(overviewTxRes.hasMore);
            setSummary(overviewTxRes.summary);
            setSummariesByCurrency(overviewTxRes.summariesByCurrency ?? []);
          } else {
            const unfilteredRes = await listTransactions({
              month: effectiveMonth,
              type: apiType,
              q: apiQuery,
            });
            if (requestSeq !== loadSeqRef.current) {
              return;
            }
            setTransactions(unfilteredRes.transactions);
            setTransactionsTotalCount(unfilteredRes.totalCount);
            setTransactionsHasMore(unfilteredRes.hasMore);
            setSummary(unfilteredRes.summary);
            setSummariesByCurrency(unfilteredRes.summariesByCurrency ?? []);
          }
        } else {
          setTransactions(txRes.transactions);
          setTransactionsTotalCount(txRes.totalCount);
          setTransactionsHasMore(txRes.hasMore);
          setSummary(txRes.summary);
          setSummariesByCurrency(txRes.summariesByCurrency ?? []);
        }
      } catch (err) {
        if (requestSeq !== loadSeqRef.current) {
          return;
        }
        setLedgerError(
          err instanceof ApiClientError
            ? err.message
            : "Could not load your finances right now.",
        );
      } finally {
        if (requestSeq === loadSeqRef.current) {
          setLedgerLoading(false);
        }
      }
    },
    [],
  );

  const loadMoreTransactions = useCallback(async () => {
    if (loadingMoreTransactions || !transactionsHasMore) {
      return;
    }
    const requestSeq = loadSeqRef.current;
    const effectiveMonth = month || getCurrentMonthIso();
    setLoadingMoreTransactions(true);
    setLedgerError(null);
    try {
      const nextPage = await listTransactions({
        month: effectiveMonth,
        accountId: filterAccountId || undefined,
        type: filterType === "all" ? undefined : filterType,
        q: debouncedSearchQuery.trim() || undefined,
        offset: transactions.length,
      });
      if (requestSeq !== loadSeqRef.current) {
        return;
      }
      setTransactions((prev) => {
        const seen = new Set(prev.map((tx) => tx.id));
        const fresh = nextPage.transactions.filter((tx) => !seen.has(tx.id));
        return [...prev, ...fresh];
      });
      setTransactionsTotalCount(nextPage.totalCount);
      setTransactionsHasMore(nextPage.hasMore);
      setSummary(nextPage.summary);
      setSummariesByCurrency(nextPage.summariesByCurrency ?? []);
    } catch (err) {
      if (requestSeq !== loadSeqRef.current) {
        return;
      }
      setLedgerError(
        err instanceof ApiClientError
          ? err.message
          : "Could not load older transactions right now.",
      );
    } finally {
      setLoadingMoreTransactions(false);
    }
  }, [
    debouncedSearchQuery,
    filterAccountId,
    filterType,
    loadingMoreTransactions,
    month,
    transactions.length,
    transactionsHasMore,
  ]);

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

  const sessionStateRef = useRef(sessionState);
  sessionStateRef.current = sessionState;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authParam = params.get("auth");
    const authErrorParam = params.get("auth_error");
    const reauthParam = params.get("reauth");
    const reauthErrorParam = params.get("reauth_error");
    const initialPathView = parseUnauthViewFromPath(window.location.pathname);

    if (initialPathView === "reset-password") {
      const hashRaw = window.location.hash.startsWith("#")
        ? window.location.hash.slice(1)
        : window.location.hash;
      const hashParams = new URLSearchParams(hashRaw);
      const token = hashParams.get("token")?.trim() || params.get("token")?.trim() || null;
      setInitialResetToken(token);
      setAuthMode("reset-password");
      setUnauthView("auth");
      window.history.replaceState({}, "", buildPathForUnauthView("reset-password"));
    } else if (reauthParam === "delete_ready") {
      setActiveTab("security");
      setDeleteDialogFromReauth(true);
      setReauthReady(true);
      window.history.replaceState({}, "", buildPathForAppTab("security"));
    } else if (reauthErrorParam) {
      setActiveTab("security");
      setDeleteDialogFromReauth(true);
      setReauthReady(false);
      setLedgerError("Could not confirm your Google account. Please sign in with the matching account.");
      window.history.replaceState({}, "", buildPathForAppTab("security"));
    } else if (authParam === "google_mfa") {
      setInitialGoogleMfa(true);
      setAuthMode("login");
      setUnauthView("auth");
      window.history.replaceState({}, "", buildPathForUnauthView("login"));
    } else if (authErrorParam) {
      setInitialAuthError(
        OAUTH_ERROR_MESSAGES[authErrorParam] ??
          "We could not finish signing in with Google. Please try again.",
      );
      setAuthMode("login");
      setUnauthView("auth");
      window.history.replaceState({}, "", buildPathForUnauthView("login"));
    }

    const controller = new AbortController();
    fetchAuthProviders({ signal: controller.signal })
      .then((providers) => {
        if (!controller.signal.aborted) {
          setGoogleEnabled(providers.google);
          setPasswordResetEnabled(providers.passwordReset);
        }
      })
      .catch(() => undefined);
    checkSession(controller.signal);

    const onPopState = (): void => {
      const pathname = getCurrentPathname();
      const current = sessionStateRef.current;
      if (current.kind === "signed_in" && !current.session.needsOnboarding) {
        setActiveTab(parseAppTabFromPath(pathname));
      } else if (current.kind === "signed_out") {
        const nextUnauth = parseUnauthViewFromPath(pathname);
        if (nextUnauth === "landing") {
          setUnauthView("landing");
        } else {
          setAuthMode(nextUnauth);
          setUnauthView("auth");
        }
      }
    };
    window.addEventListener("popstate", onPopState);

    return () => {
      controller.abort();
      warmupAbortRef.current?.abort();
      window.removeEventListener("popstate", onPopState);
    };
  }, [checkSession]);

  useEffect(() => {
    return subscribeToThemeStorage((next) => setTheme(next));
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const onboardedUserId =
    sessionState.kind === "signed_in" && !sessionState.session.needsOnboarding
      ? sessionState.session.user.id
      : null;

  useEffect(() => {
    if (onboardedUserId) {
      void loadLedger(month, filterAccountId, filterType, debouncedSearchQuery);
    }
  }, [
    onboardedUserId,
    month,
    filterAccountId,
    filterType,
    debouncedSearchQuery,
    loadLedger,
  ]);

  const handleThemeChange = (next: ThemePreference): void => {
    setTheme(next);
    applyThemePreference(next);
  };

  const handleToggleSidebar = (): void => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      persistSidebarCollapsed(next);
      return next;
    });
  };

  const openAuth = (mode: AuthMode): void => {
    setInitialGoogleMfa(false);
    setInitialAuthError(null);
    setInitialAuthNotice(null);
    if (mode !== "reset-password") {
      setInitialResetToken(null);
    }
    syncUrl(buildPathForUnauthView(mode));
    runViewTransition(() => {
      setAuthMode(mode);
      setUnauthView("auth");
    }, "auth-heading");
  };

  const openLanding = (): void => {
    setInitialGoogleMfa(false);
    setInitialAuthError(null);
    setInitialAuthNotice(null);
    setInitialResetToken(null);
    syncUrl(buildPathForUnauthView("landing"));
    runViewTransition(() => {
      setUnauthView("landing");
    }, "landing-heading");
  };

  const switchTab = (tab: ActiveTab): void => {
    if (tab === activeTab) {
      return;
    }
    syncUrl(buildPathForAppTab(tab));
    runViewTransition(() => {
      setActiveTab(tab);
    }, TAB_HEADING_IDS[tab]);
  };

  const openAddTransaction = (): void => {
    setQuickAddOpen(true);
  };

  useEffect(() => {
    if (!toast) {
      lastToastIdRef.current = null;
      setToastPaused(false);
      return;
    }
    if (lastToastIdRef.current !== toast.id) {
      lastToastIdRef.current = toast.id;
      toastRemainingMsRef.current = toast.undoTx ? 6_000 : 3_200;
      setToastPaused(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!toast || toastPaused) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }
    const toastId = toast.id;
    let timer: number | undefined;

    const startTimer = (): void => {
      if (timer !== undefined) window.clearTimeout(timer);
      const delay = Math.max(0, toastRemainingMsRef.current);
      toastStartedAtRef.current = Date.now();
      timer = window.setTimeout(() => {
        setToast((prev) => (prev?.id === toastId ? null : prev));
      }, delay);
    };

    const pauseTimer = (): void => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
        toastRemainingMsRef.current = Math.max(
          0,
          toastRemainingMsRef.current - (Date.now() - toastStartedAtRef.current),
        );
      }
    };

    const handleVisibilityChange = (): void => {
      if (document.visibilityState === "hidden") {
        pauseTimer();
      } else {
        startTimer();
      }
    };

    startTimer();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      pauseTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [toast, toastPaused]);

  const handleQuickAddSaved = async (savedMode: EntryMode): Promise<void> => {
    setQuickAddOpen(false);
    const message =
      savedMode === "transfer"
        ? "Transfer recorded."
        : savedMode === "income"
          ? "Income saved."
          : savedMode === "expense"
            ? "Expense saved."
            : "Adjustment saved.";
    setToast({ id: (toastSeqRef.current += 1), text: message });
    await loadLedger(month, filterAccountId, filterType, debouncedSearchQuery);
  };

  const handleTransactionDeleted = (deletedTx: Transaction): void => {
    const canUndo =
      deletedTx.type === "expense" ||
      deletedTx.type === "income" ||
      deletedTx.type === "adjustment";
    setToast({
      id: (toastSeqRef.current += 1),
      text: canUndo ? "Entry deleted." : "Transfer deleted.",
      undoTx: canUndo ? deletedTx : undefined,
    });
  };

  const handleUndoDelete = async (deletedTx: Transaction): Promise<void> => {
    if (
      deletedTx.type !== "expense" &&
      deletedTx.type !== "income" &&
      deletedTx.type !== "adjustment"
    ) {
      return;
    }
    setToast(null);
    setLedgerError(null);
    try {
      await createTransaction(
        {
          accountId: deletedTx.accountId,
          categoryId: deletedTx.categoryId,
          type: deletedTx.type,
          amountMinor: deletedTx.amountMinor,
          occurredOn: deletedTx.occurredOn,
          note: deletedTx.note,
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      setToast({ id: (toastSeqRef.current += 1), text: "Entry restored." });
      await loadLedger(month, filterAccountId, filterType, debouncedSearchQuery);
    } catch (err) {
      setLedgerError(
        err instanceof ApiClientError
          ? err.message
          : "Could not restore deleted entry.",
      );
    }
  };

  const handleAdvancePayday = async (): Promise<void> => {
    if (sessionState.kind !== "signed_in") {
      return;
    }
    const currentPayday = sessionState.session.user.payCycleNextDate;
    if (!currentPayday) {
      return;
    }
    const today = getLocalDateIso();
    const dueDay = Number(currentPayday.split("-")[2]) || 1;
    let nextDate = currentPayday;
    let safety = 0;
    while (nextDate <= today && safety < 240) {
      nextDate = advanceDueDateByOneMonth(nextDate, dueDay);
      safety += 1;
    }
    if (nextDate <= today) {
      nextDate = advanceDueDateByOneMonth(today, dueDay);
    }
    setLedgerError(null);
    try {
      const updated = await updateProfile({ payCycleNextDate: nextDate });
      setSessionState({ kind: "signed_in", session: updated });
      setToast({
        id: (toastSeqRef.current += 1),
        text: `Payday moved to ${nextDate}.`,
      });
      await loadLedger(month, filterAccountId, filterType, debouncedSearchQuery);
    } catch (err) {
      setLedgerError(
        err instanceof ApiClientError
          ? err.message
          : "Could not advance your payday date.",
      );
    }
  };

  const inspectAccount = (accountId: string): void => {
    setFilterAccountId(accountId);
    switchTab("transactions");
  };

  const resetSessionToSignedOut = (): void => {
    const signedInUserId =
      sessionStateRef.current.kind === "signed_in"
        ? sessionStateRef.current.session.user.id
        : null;
    if (signedInUserId) {
      clearBannerDismissed(signedInUserId);
    }
    setQuickAddOpen(false);
    setToast(null);
    setAccounts([]);
    setCategories([]);
    setTransactions([]);
    setTransactionsTotalCount(0);
    setTransactionsHasMore(false);
    setLoadingMoreTransactions(false);
    setSummary(EMPTY_SUMMARY);
    setSummariesByCurrency([]);
    setRecurringBills([]);
    setBudgetsData(null);
    setOverviewSummary(null);
    setOverviewBudgets(null);
    setRecentTransactions([]);
    setTwoFactorOpen(false);
    setDeleteDialogFromReauth(false);
    setReauthReady(false);
    setInitialResetToken(null);
    setFilterAccountId("");
    setFilterType("all");
    setSearchQuery("");
    setDebouncedSearchQuery("");
    setActiveTab("overview");
    setAuthMode("login");
    setInitialGoogleMfa(false);
    setInitialAuthError(null);
    setUnauthView("landing");
    syncUrl("/", true);
    runViewTransition(() => {
      setSessionState({ kind: "signed_out" });
    }, "landing-heading");
  };

  const handleSignOut = async (): Promise<void> => {
    setSigningOut(true);
    try {
      await logoutAccount();
    } finally {
      setSigningOut(false);
      resetSessionToSignedOut();
    }
  };

  const handleAccountDeleted = (): void => {
    resetSessionToSignedOut();
  };

  const handleTotpUpdated = (
    totpEnabled: boolean,
    unusedRecoveryCodesCount?: number,
  ): void => {
    setSessionState((prev) =>
      prev.kind === "signed_in"
        ? {
            kind: "signed_in",
            session: {
              ...prev.session,
              user: {
                ...prev.session.user,
                totpEnabled,
                ...(unusedRecoveryCodesCount !== undefined
                  ? { unusedRecoveryCodesCount }
                  : {}),
              },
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
    syncUrl("/", true);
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

  // Authenticated, onboarded workspace shell (collapsible desktop rail + mobile bottom bar)
  if (sessionState.kind === "signed_in" && !sessionState.session.needsOnboarding) {
    const { user } = sessionState.session;
    const paydayText = user.payCycleNextDate
      ? `Next payday ${user.payCycleNextDate}`
      : "Payday date not set";

    return (
      <div className="min-h-dvh bg-background text-foreground lg:grid lg:grid-cols-[auto_1fr]">
        {/* Desktop collapsible left navigation rail */}
        <aside
          aria-label="Workspace sidebar"
          className={`motion-crisp sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-surface lg:flex ${
            sidebarCollapsed ? "w-[72px]" : "w-60"
          }`}
        >
          <div
            className={`flex h-16 items-center border-b border-border ${
              sidebarCollapsed ? "justify-center px-2" : "px-5"
            }`}
          >
            <button
              type="button"
              onClick={() => switchTab("overview")}
              title={BRAND.name}
              className="motion-crisp inline-flex min-h-11 items-center rounded-md text-foreground hover:opacity-85 motion-safe:active:scale-[0.98]"
            >
              <PaymarginLogo variant={sidebarCollapsed ? "compact" : "full"} />
              <span className="sr-only">{BRAND.name} — Overview</span>
            </button>
          </div>

          <nav aria-label="Primary" className="flex-1 space-y-1 p-3">
            {NAV_ITEMS.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  title={sidebarCollapsed ? label : undefined}
                  onClick={() => switchTab(id)}
                  className={`motion-crisp flex min-h-11 w-full items-center gap-3 rounded-md text-sm motion-safe:active:scale-[0.98] ${
                    sidebarCollapsed ? "justify-center px-2" : "border-l-2 px-3"
                  } ${
                    active
                      ? "border-primary bg-primary-wash font-medium text-foreground"
                      : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? "text-primary-text" : "text-muted-foreground"
                    }`}
                    strokeWidth={ICON_STROKE_WIDTH}
                    aria-hidden="true"
                  />
                  {!sidebarCollapsed ? (
                    <span className="truncate">{label}</span>
                  ) : (
                    <span className="sr-only">{label}</span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="border-t border-border p-3">
            <button
              type="button"
              aria-expanded={!sidebarCollapsed}
              onClick={handleToggleSidebar}
              title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              className={`motion-crisp flex min-h-11 w-full items-center gap-2.5 rounded-md text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground motion-safe:active:scale-[0.98] ${
                sidebarCollapsed ? "justify-center px-2" : "px-3"
              }`}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen
                  className="h-4 w-4 shrink-0"
                  strokeWidth={ICON_STROKE_WIDTH}
                  aria-hidden="true"
                />
              ) : (
                <PanelLeftClose
                  className="h-4 w-4 shrink-0"
                  strokeWidth={ICON_STROKE_WIDTH}
                  aria-hidden="true"
                />
              )}
              {!sidebarCollapsed ? (
                <span>Collapse sidebar</span>
              ) : (
                <span className="sr-only">Expand sidebar</span>
              )}
            </button>
          </div>
        </aside>

        {/* Main workspace column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="app-header sticky top-0 z-20 border-b border-border bg-background/95 backdrop-blur-sm">
            <div className="mx-auto flex min-h-16 w-full max-w-6xl items-center justify-between gap-2 px-4 py-2 sm:px-6 lg:px-8">
              <div className="flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  onClick={() => switchTab("overview")}
                  className="inline-flex min-h-11 min-w-11 shrink-0 touch-manipulation items-center rounded-md pr-1 text-foreground lg:hidden"
                >
                  <PaymarginLogo variant="full" className="block h-6 w-[106px] shrink-0 sm:h-7 sm:w-[123px]" />
                  <span className="sr-only">{BRAND.name} — Overview</span>
                </button>
                <div className="hidden items-center gap-3 text-xs text-muted-foreground lg:flex">
                  <span className="tabular-mono rounded-md border border-border bg-surface px-2.5 py-1 text-foreground">
                    {paydayText}
                  </span>
                  <span className="tabular-mono">{user.defaultCurrency}</span>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {activeTab !== "overview" && activeTab !== "transactions" && (
                  <div className="hidden lg:block">
                    <Button
                      type="button"
                      size="sm"
                      onClick={openAddTransaction}
                    >
                      <Plus className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
                      <span>Add transaction</span>
                    </Button>
                  </div>
                )}

                <AccountMenu
                  email={user.email}
                  defaultCurrency={user.defaultCurrency}
                  theme={theme}
                  routeKey={activeTab}
                  isSecurityActive={activeTab === "security"}
                  signingOut={signingOut}
                  onThemeChange={handleThemeChange}
                  onOpenSecurity={() => switchTab("security")}
                  onSignOut={handleSignOut}
                />
              </div>
            </div>
          </header>

          <main className="main-stage mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-28 sm:px-6 lg:px-8 lg:py-8 lg:pb-10">
            <div className="space-y-6">
              {!user.totpEnabled && !bannerDismissed && (
                <aside
                  aria-label="Security recommendation"
                  className="flex flex-wrap items-start justify-between gap-4 rounded-r-md border-l-2 border-primary bg-primary-wash py-3 pr-3 pl-4"
                >
                  <div className="flex items-start gap-3">
                    <ShieldCheck
                      className="mt-0.5 h-5 w-5 shrink-0 text-primary-text"
                      strokeWidth={ICON_STROKE_WIDTH}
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
                    onClick={() => handleDismissBanner(user.id)}
                    className="motion-crisp inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground motion-safe:active:scale-[0.98]"
                  >
                    <X className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
                  </button>
                </aside>
              )}

              {ledgerError && (
                <InlineNotice tone="error">{ledgerError}</InlineNotice>
              )}

              {activeTab === "overview" && (
                <DashboardView
                  summary={overviewSummary}
                  allBills={recurringBills}
                  budgetsData={overviewBudgets}
                  categories={categories}
                  recentTransactions={recentTransactions}
                  loading={ledgerLoading}
                  onRefresh={() =>
                    loadLedger(month, filterAccountId, filterType, debouncedSearchQuery)
                  }
                  onGoToTransactions={openAddTransaction}
                  onViewAllTransactions={() => switchTab("transactions")}
                  onGoToAccounts={() => switchTab("accounts")}
                  onGoToBudgets={() => switchTab("budgets")}
                  onGoToSecurity={() => switchTab("security")}
                  onAdvancePayday={handleAdvancePayday}
                  onInspectAccount={inspectAccount}
                />
              )}

              {activeTab === "transactions" && (
                <TransactionsView
                  defaultCurrency={user.defaultCurrency}
                  month={month}
                  filterAccountId={filterAccountId}
                  filterType={filterType}
                  searchQuery={searchQuery}
                  accounts={accounts}
                  categories={categories}
                  transactions={transactions}
                  summary={summary}
                  summariesByCurrency={summariesByCurrency}
                  totalCount={transactionsTotalCount}
                  hasMore={transactionsHasMore}
                  loading={ledgerLoading}
                  loadingMore={loadingMoreTransactions}
                  onMonthChange={setMonth}
                  onFilterAccountChange={setFilterAccountId}
                  onFilterTypeChange={setFilterType}
                  onSearchQueryChange={setSearchQuery}
                  onDeleted={handleTransactionDeleted}
                  onLoadMore={loadMoreTransactions}
                  onGoToAccounts={() => switchTab("accounts")}
                  onRefresh={() =>
                    loadLedger(month, filterAccountId, filterType, debouncedSearchQuery)
                  }
                />
              )}

              {activeTab === "accounts" && (
                <AccountsView
                  defaultCurrency={user.defaultCurrency}
                  accounts={accounts}
                  categories={categories}
                  loading={ledgerLoading}
                  onInspectAccount={inspectAccount}
                  onRefresh={() =>
                    loadLedger(month, filterAccountId, filterType, debouncedSearchQuery)
                  }
                />
              )}

              {activeTab === "budgets" && (
                <BudgetsSection
                  month={month}
                  onMonthChange={setMonth}
                  defaultCurrency={user.defaultCurrency}
                  categories={categories}
                  budgetsData={budgetsData}
                  loading={ledgerLoading}
                  onRefresh={() =>
                    loadLedger(month, filterAccountId, filterType, debouncedSearchQuery)
                  }
                  onGoToAccounts={() => switchTab("accounts")}
                />
              )}

              {activeTab === "security" && (
                <div className="max-w-3xl space-y-6">
                  <div className="space-y-1">
                    <h1
                      id="security-heading"
                      tabIndex={-1}
                      className="text-2xl font-semibold tracking-tight focus:outline-none"
                    >
                      Security & preferences
                    </h1>
                    <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                      <span>{user.email}</span>
                      <span className="tabular-mono">{user.defaultCurrency}</span>
                      <span className="tabular-mono">
                        Next payday {user.payCycleNextDate ?? "not set"}
                      </span>
                    </p>
                  </div>
                  <ProfilePreferencesPanel
                    user={user}
                    accountsCount={accounts.length}
                    billsCount={recurringBills.length}
                    initialDeleteDialogOpen={deleteDialogFromReauth}
                    reauthReady={reauthReady}
                    onSessionUpdated={async (updatedSession) => {
                      setSessionState({
                        kind: "signed_in",
                        session: updatedSession,
                      });
                      await loadLedger(
                        month,
                        filterAccountId,
                        filterType,
                        debouncedSearchQuery,
                      );
                    }}
                    onAccountDeleted={handleAccountDeleted}
                  />
                  <ThemePreferenceSelector
                    theme={theme}
                    onChange={handleThemeChange}
                  />
                  <TwoFactorPanel
                    user={user}
                    onUserUpdated={handleTotpUpdated}
                    open={twoFactorOpen}
                    onToggle={setTwoFactorOpen}
                  />
                  <SessionsActivityPanel />
                  <DataExportPanel
                    onRestored={() =>
                      loadLedger(month, filterAccountId, filterType, debouncedSearchQuery)
                    }
                  />
                </div>
              )}
            </div>
          </main>

          <AppFooter
            isAuthenticated
            onOpenSecuritySettings={() => switchTab("security")}
          />
        </div>

        {/* Mobile bottom navigation bar (Fitts's Law: >= 44px touch targets) */}
        <nav
          aria-label="Mobile navigation"
          className="app-bottom-nav safe-bottom-bar fixed inset-x-0 bottom-0 z-30 border-t border-border/80 bg-surface/95 backdrop-blur-sm lg:hidden"
        >
          <div className="grid grid-cols-5 items-stretch gap-0.5">
            {NAV_ITEMS.filter(
              (item) => item.id === "overview" || item.id === "transactions",
            ).map(({ id, shortLabel, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => switchTab(id)}
                  className={`flex min-h-11 min-w-0 touch-manipulation flex-col items-center justify-center gap-1 rounded-lg px-0.5 py-1.5 text-[11px] leading-tight tracking-tight ${
                    active
                      ? "font-semibold text-primary-text"
                      : "nav-hover-text font-medium text-muted-foreground"
                  }`}
                >
                  <span
                    className={`motion-transform inline-flex h-7 w-11 items-center justify-center rounded-full motion-safe:active:scale-[0.96] ${
                      active ? "bg-primary-wash text-primary-text" : "bg-transparent"
                    }`}
                  >
                    <Icon
                      className="h-5 w-5 shrink-0"
                      strokeWidth={active ? 2.25 : ICON_STROKE_WIDTH}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="max-w-full truncate">{shortLabel}</span>
                </button>
              );
            })}

            <button
              ref={quickAddTriggerRef}
              type="button"
              aria-label="Add transaction"
              aria-haspopup="dialog"
              aria-expanded={quickAddOpen}
              onClick={() => setQuickAddOpen(true)}
              className="flex min-h-11 min-w-0 touch-manipulation flex-col items-center justify-center gap-1 rounded-lg px-0.5 py-1.5 text-[11px] leading-tight font-medium tracking-tight text-foreground"
            >
              <span className="motion-transform inline-flex h-7 w-11 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs motion-safe:active:scale-[0.96]">
                <Plus
                  className="h-5 w-5 shrink-0"
                  strokeWidth={2.25}
                  aria-hidden="true"
                />
              </span>
              <span className="max-w-full truncate">Add</span>
            </button>

            {NAV_ITEMS.filter(
              (item) => item.id === "accounts" || item.id === "budgets",
            ).map(({ id, shortLabel, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => switchTab(id)}
                  className={`flex min-h-11 min-w-0 touch-manipulation flex-col items-center justify-center gap-1 rounded-lg px-0.5 py-1.5 text-[11px] leading-tight tracking-tight ${
                    active
                      ? "font-semibold text-primary-text"
                      : "nav-hover-text font-medium text-muted-foreground"
                  }`}
                >
                  <span
                    className={`motion-transform inline-flex h-7 w-11 items-center justify-center rounded-full motion-safe:active:scale-[0.96] ${
                      active ? "bg-primary-wash text-primary-text" : "bg-transparent"
                    }`}
                  >
                    <Icon
                      className="h-5 w-5 shrink-0"
                      strokeWidth={active ? 2.25 : ICON_STROKE_WIDTH}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="max-w-full truncate">{shortLabel}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <QuickAddSheet
          open={quickAddOpen}
          defaultCurrency={user.defaultCurrency}
          accounts={accounts}
          categories={categories}
          initialAccountId={filterAccountId}
          returnFocusRef={quickAddTriggerRef}
          onClose={() => setQuickAddOpen(false)}
          onSaved={handleQuickAddSaved}
          onGoToAccounts={() => switchTab("accounts")}
        />

        {toastPresence.mounted && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] z-40 flex justify-center px-4 lg:bottom-6"
          >
            <div
              data-state={toastPresence.dataState}
              onMouseEnter={() => setToastPaused(true)}
              onMouseLeave={() => setToastPaused(false)}
              onFocus={() => setToastPaused(true)}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setToastPaused(false);
                }
              }}
              className="motion-toast pointer-events-auto flex items-center gap-3 rounded-lg border border-border bg-foreground px-4 py-1.5 text-sm font-medium text-background shadow-md"
            >
              <span className="py-1">{lastToastRef.current.text}</span>
              {lastToastRef.current.undoTx && (
                <button
                  type="button"
                  onClick={() => {
                    const target = lastToastRef.current.undoTx;
                    if (target) {
                      void handleUndoDelete(target);
                    }
                  }}
                  className="motion-crisp inline-flex min-h-11 items-center rounded px-2 text-sm font-semibold underline underline-offset-4 hover:opacity-85 motion-safe:active:scale-[0.98]"
                >
                  Undo
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // Unauthenticated, loading, and onboarding shell
  const isLanding = sessionState.kind === "signed_out" && unauthView === "landing";

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div
        className={`mx-auto flex min-h-dvh w-full flex-col px-4 py-5 sm:px-8 sm:py-8 ${
          isLanding ? "max-w-5xl" : "max-w-2xl"
        }`}
      >
        <header className="flex items-center justify-between gap-2 border-b border-border pb-4">
          <button
            type="button"
            onClick={() => {
              if (sessionState.kind !== "signed_in") {
                openLanding();
              }
            }}
            className="inline-flex min-h-11 min-w-11 shrink-0 touch-manipulation items-center rounded-md pr-2 text-foreground"
          >
            <PaymarginLogo variant="full" className="block h-6 w-[106px] shrink-0 sm:h-7 sm:w-[123px]" />
            <span className="sr-only">{BRAND.name}</span>
          </button>

          <div className="flex shrink-0 items-center gap-4">
            {isLanding && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => openAuth("login")}
              >
                Sign in
              </Button>
            )}

            <ThemeToggleButton theme={theme} onChange={handleThemeChange} />

            {sessionState.kind === "signed_in" && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleSignOut}
                disabled={signingOut}
                className="text-muted-foreground hover:text-foreground"
              >
                {signingOut ? "Signing out…" : "Sign out"}
              </Button>
            )}
          </div>
        </header>

        <main className="main-stage flex flex-1 flex-col py-8">
          {sessionState.kind === "loading" && (
            <div
              className="mx-auto my-auto w-full max-w-md space-y-3 border-t border-b border-border py-6"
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
                      syncUrl("/", true);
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

          {isLanding && (
            <LandingPage
              serverStatus={serverStatus}
              serverError={serverError}
              onRetryServer={() => runWarmUp()}
              onGetStarted={() => openAuth("register")}
            />
          )}

          {sessionState.kind === "signed_out" && unauthView === "auth" && (
            <div className="my-auto">
              <AuthScreen
                initialMode={authMode}
                googleEnabled={googleEnabled}
                passwordResetEnabled={passwordResetEnabled}
                initialResetToken={initialResetToken}
                initialNotice={initialAuthNotice}
                initialGoogleMfa={initialGoogleMfa}
                initialError={initialAuthError}
                serverStatus={serverStatus}
                serverError={serverError}
                onRetryServer={() => runWarmUp()}
                onBackToLanding={openLanding}
                onModeChange={(nextMode, nextNotice) => {
                  setAuthMode(nextMode);
                  setInitialAuthNotice(nextNotice ?? null);
                  if (nextMode !== "reset-password") {
                    setInitialResetToken(null);
                  }
                  syncUrl(buildPathForUnauthView(nextMode));
                }}
                onAuthenticated={(session) => {
                  setServerStatus("ready");
                  setServerError(null);
                  setInitialGoogleMfa(false);
                  setInitialAuthError(null);
                  setInitialAuthNotice(null);
                  setBannerDismissed(isBannerDismissed(session.user.id));
                  syncUrl(
                    session.needsOnboarding ? "/" : buildPathForAppTab(activeTab),
                    true,
                  );
                  runViewTransition(() => {
                    setSessionState({ kind: "signed_in", session });
                  }, session.needsOnboarding ? "onboarding-heading" : TAB_HEADING_IDS[activeTab]);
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
        </main>

        {isLanding ? (
          <>
            <LandingFooter
              onOpenSignIn={() => openAuth("login")}
              onOpenCreateAccount={() => openAuth("register")}
            />
            <LandingMobileBar onGetStarted={() => openAuth("register")} />
          </>
        ) : (
          <AppFooter withBottomNavClearance={false} />
        )}
      </div>
    </div>
  );
}
