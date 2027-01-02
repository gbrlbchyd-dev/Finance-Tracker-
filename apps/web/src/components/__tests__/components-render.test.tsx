import type {
  Account,
  AuthenticatedUser,
  BudgetsListResponse,
  DashboardSummaryResponse,
  Transaction,
} from "@finance-tracker/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AuthScreen } from "../auth/auth-screen";
import { TwoFactorPanel } from "../auth/two-factor-panel";
import { BudgetsSection } from "../budgets/budgets-section";
import { DashboardView } from "../dashboard/dashboard-view";
import { LandingMobileBar, LandingPage } from "../landing/landing-page";
import { LandingFooter } from "../layout/footers";
import { AccountsView } from "../ledger/accounts-view";
import { QuickAddSheet } from "../ledger/quick-add-sheet";
import { TransactionEntryForm } from "../ledger/transaction-entry-form";
import { TransactionsView } from "../ledger/transactions-view";
import { OnboardingFlow } from "../onboarding/onboarding-flow";
import { DataExportPanel } from "../security/data-export-panel";
import { ProfilePreferencesPanel } from "../security/profile-preferences-panel";
import { SessionsActivityPanel } from "../security/sessions-activity-panel";
import { TrustDialogs } from "../security/trust-dialogs";
import { AccountMenu } from "../ui/account-menu";
import {
  HatchedLimitBar,
  PaydayMarginGauge,
  SegmentedShareBar,
} from "../ui/data-viz";
import { EditorialDialog } from "../ui/dialog";
import { InlineNotice } from "../ui/inline-notice";
import { PasswordInput } from "../ui/password-input";
import { SegmentedControl } from "../ui/segmented-control";
import { Select } from "../ui/select";
import { DashboardSkeleton, TransactionsSkeleton } from "../ui/skeleton";
import { ThemePreferenceSelector, ThemeToggleButton } from "../ui/theme-toggle";
import {
  ACCOUNT_TYPE_LABELS,
  HATCHED_TONE_CLASSES,
  STARTER_CATEGORIES,
} from "../../lib/ledger-constants";

function makeSummary(overrides: Partial<DashboardSummaryResponse> = {}): DashboardSummaryResponse {
  return {
    asOfDate: "2027-01-10",
    month: "2027-01",
    currency: "PHP",
    payCycleNextDate: "2027-01-05",
    daysUntilPayday: -5,
    safeToSpend: {
      liquidBalanceMinor: 500_000,
      reservedBillsMinor: 100_000,
      safeToSpendMinor: 400_000,
      dueBillsCount: 1,
    },
    excludedLiquidCurrencies: [],
    upcomingBills: [],
    accounts: [],
    cashflow: {
      month: "2027-01",
      incomeMinor: 500_000,
      expenseMinor: 100_000,
      adjustmentMinor: 0,
      netCashflowMinor: 400_000,
    },
    cashflowHistory: [
      {
        month: "2027-01",
        incomeMinor: 500_000,
        expenseMinor: 100_000,
        adjustmentMinor: 0,
        netCashflowMinor: 400_000,
      },
    ],
    ...overrides,
  };
}

describe("SSR component render smoke tests", () => {
  it("renders PaydayMarginGauge, HatchedLimitBar, and SegmentedShareBar with accessible roles", () => {
    const gaugeHtml = renderToStaticMarkup(
      createElement(PaydayMarginGauge, {
        marginPct: 62,
        isNegative: false,
        subtitle: "left before payday",
        ariaLabel: "62% left before payday",
      }),
    );
    expect(gaugeHtml).toContain('role="img"');
    expect(gaugeHtml).toContain("62%");

    const barHtml = renderToStaticMarkup(
      createElement(HatchedLimitBar, {
        spentMinor: 75_000,
        limitMinor: 100_000,
        utilizationPct: 75,
        tone: "calm",
        ariaLabel: "Food budget 75% used",
        leftLabel: "PHP 750.00 spent",
        rightLabel: "PHP 250.00 left",
      }),
    );
    expect(barHtml).toContain('role="progressbar"');
    expect(barHtml).toContain('aria-valuenow="75"');

    const shareHtml = renderToStaticMarkup(
      createElement(SegmentedShareBar, {
        currency: "PHP",
        ariaLabel: "Account balances",
        segments: [
          {
            id: "a",
            label: "GCash",
            valueMinor: 300_000,
            sharePct: 60,
            tone: "primary",
          },
          {
            id: "b",
            label: "Bank",
            valueMinor: 200_000,
            sharePct: 40,
            tone: "muted",
          },
        ],
      }),
    );
    expect(shareHtml).toContain("GCash");
    expect(shareHtml).toContain("60%");
  });

  it("renders EditorialDialog and TrustDialogs self-service deletion copy", () => {
    const dialogHtml = renderToStaticMarkup(
      createElement(EditorialDialog, {
        open: true,
        onClose: () => undefined,
        title: "Confirm action",
        description: "Review details before saving.",
        children: createElement("p", null, "Dialog content"),
      }),
    );
    expect(dialogHtml).toContain("<dialog");
    expect(dialogHtml).toContain("Confirm action");
    expect(dialogHtml).toContain("Dialog content");

    const privacyHtml = renderToStaticMarkup(
      createElement(TrustDialogs, {
        activeDialog: "privacy",
        onClose: () => undefined,
      }),
    );
    expect(privacyHtml).toContain("Security &amp; preferences");
    expect(privacyHtml).not.toContain("deployment administrator");
  });

  it("renders overdue payday warning banner with Advance payday action on DashboardView", () => {
    const html = renderToStaticMarkup(
      createElement(DashboardView, {
        summary: makeSummary(),
        allBills: [],
        budgetsData: null,
        recentTransactions: [],
        loading: false,
        onRefresh: async () => undefined,
        onGoToTransactions: () => undefined,
        onViewAllTransactions: () => undefined,
        onGoToAccounts: () => undefined,
        onGoToBudgets: () => undefined,
        onGoToSecurity: () => undefined,
        onAdvancePayday: async () => undefined,
        onInspectAccount: () => undefined,
      }),
    );
    expect(html).toContain("Payday date passed (2027-01-05)");
    expect(html).toContain("Advance payday");
    expect(html).toContain("Edit date");
    expect(html).not.toContain("Update in Security.");

    const emptyGaugeHtml = renderToStaticMarkup(
      createElement(PaydayMarginGauge, {
        marginPct: 0,
        isNegative: false,
        isEmpty: true,
        subtitle: "Add a liquid balance to calculate margin",
        ariaLabel: "Payday margin unavailable until a liquid balance is added",
      }),
    );
    expect(emptyGaugeHtml).toContain("—");
    expect(emptyGaugeHtml).not.toContain("text-destructive");

    const adjustedHtml = renderToStaticMarkup(
      createElement(DashboardView, {
        summary: makeSummary({
          cashflowHistory: [
            {
              month: "2027-01",
              incomeMinor: 500_000,
              expenseMinor: 100_000,
              adjustmentMinor: -5_000,
              netCashflowMinor: 395_000,
            },
          ],
          excludedLiquidCurrencies: [{ currency: "USD", balanceMinor: 10_000 }],
          accounts: [
            {
              id: "acc-usd",
              name: "Dollar wallet",
              type: "bank",
              currency: "USD",
              openingBalanceMinor: 10_000,
              currentBalanceMinor: 10_000,
              isLiquid: true,
              createdAt: "2027-01-01T00:00:00.000Z",
              updatedAt: "2027-01-01T00:00:00.000Z",
            },
          ],
        }),
        allBills: [],
        budgetsData: null,
        recentTransactions: [],
        loading: false,
        onRefresh: async () => undefined,
        onGoToTransactions: () => undefined,
        onViewAllTransactions: () => undefined,
        onGoToAccounts: () => undefined,
        onGoToBudgets: () => undefined,
        onGoToSecurity: () => undefined,
        onAdvancePayday: async () => undefined,
        onInspectAccount: () => undefined,
      }),
    );
    expect(adjustedHtml).toContain("Adjustments");
    expect(adjustedHtml).toContain("USD");
    expect(adjustedHtml).toContain("sm:grid-cols-4");
  });

  it("renders DataExportPanel with export and JSON backup restore controls", () => {
    const html = renderToStaticMarkup(createElement(DataExportPanel));
    expect(html).toContain("Restore from JSON backup");
    expect(html).toContain("Choose backup");
  });

  it("renders SegmentedControl, calm skeletons, and animated ThemeToggleButton under SSR", () => {
    const equalHtml = renderToStaticMarkup(
      createElement(SegmentedControl, {
        ariaLabel: "Example currency",
        value: "USD",
        options: [
          { value: "PHP", label: "PHP", mono: true },
          { value: "USD", label: "USD", mono: true },
          { value: "JPY", label: "JPY", mono: true },
        ],
        onChange: () => undefined,
      }),
    );
    expect(equalHtml).toContain("motion-pill-indicator");
    expect(equalHtml).toContain("translate3d(100%, 0, 0)");
    expect(equalHtml).toContain('aria-pressed="true"');

    const scrollHtml = renderToStaticMarkup(
      createElement(SegmentedControl, {
        layout: "scroll",
        ariaLabel: "Filter transactions by type",
        value: "expense",
        options: [
          { value: "all", label: "All" },
          { value: "expense", label: "Expenses" },
          { value: "income", label: "Income" },
        ],
        onChange: () => undefined,
      }),
    );
    expect(scrollHtml).toContain("overflow-x-auto");
    expect(scrollHtml).toContain("bg-primary text-primary-foreground");

    const dashSkelHtml = renderToStaticMarkup(
      createElement(DashboardSkeleton, { label: "Calculating Safe-to-Spend…" }),
    );
    expect(dashSkelHtml).toContain("Calculating Safe-to-Spend…");
    expect(dashSkelHtml).not.toContain("animate-pulse");

    const txSkelHtml = renderToStaticMarkup(createElement(TransactionsSkeleton));
    expect(txSkelHtml).toContain("Loading transactions…");
    expect(txSkelHtml).not.toContain("animate-pulse");

    const themeHtml = renderToStaticMarkup(
      createElement(ThemeToggleButton, {
        theme: "light",
        onChange: () => undefined,
      }),
    );
    expect(themeHtml).toContain("motion-theme-icon");
    expect(themeHtml).toContain("Switch to dark theme");
  });

  it("renders audited LandingPage, LandingMobileBar, LandingFooter, OnboardingFlow, and AuthScreen", () => {
    const landingHtml = renderToStaticMarkup(
      createElement(LandingPage, {
        serverStatus: "ready",
        serverError: null,
        onRetryServer: () => undefined,
        onGetStarted: () => undefined,
      }),
    );
    expect(landingHtml).toContain("Authenticator 2FA");
    expect(landingHtml).not.toContain("text-[11px]");
    expect(landingHtml).not.toContain("Create your account");
    expect(landingHtml).toContain("6-month example in PHP");

    const mobileBarHtml = renderToStaticMarkup(
      createElement(LandingMobileBar, { onGetStarted: () => undefined }),
    );
    expect(mobileBarHtml).toContain("Get started free");
    expect(mobileBarHtml).toContain("Try the demo");

    const footerHtml = renderToStaticMarkup(
      createElement(LandingFooter, {
        onOpenSignIn: () => undefined,
        onOpenCreateAccount: () => undefined,
      }),
    );
    expect(footerHtml).toContain("© 2027");
    expect(footerHtml).not.toContain("© 2026");
    // Privacy / Data & Security appear once each (Trust column only)
    expect(footerHtml.match(/>Privacy</g)?.length).toBe(1);
    expect(footerHtml.match(/>Data &amp; Security</g)?.length).toBe(1);

    const onboardingHtml = renderToStaticMarkup(
      createElement(OnboardingFlow, {
        initialCurrency: "PHP",
        onCompleted: () => undefined,
      }),
    );
    expect(onboardingHtml).toContain('aria-valuetext="Step 1 of 3"');
    expect(onboardingHtml).toContain("Encrypted in transit");

    const authHtml = renderToStaticMarkup(
      createElement(AuthScreen, {
        initialMode: "login",
        onAuthenticated: () => undefined,
      }),
    );
    expect(authHtml).toContain('aria-controls="auth-password"');
    expect(authHtml).toContain('autocapitalize="none"');
    expect(authHtml).toContain('spellcheck="false"');
    expect(authHtml).not.toContain("Format: you@example.com");
    expect(authHtml).not.toContain("Private sign-in");
    expect(authHtml).not.toContain('role="alert"');
  });

  it("renders PR 1 Select, QuickAddSheet, TransactionEntryForm, TransactionsView, and AccountMenu", () => {
    const accounts: Account[] = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "GCash",
        type: "e_wallet",
        currency: "PHP",
        openingBalanceMinor: 100_000,
        currentBalanceMinor: 85_000,
        isLiquid: true,
        createdAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-01T00:00:00.000Z",
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Savings",
        type: "savings",
        currency: "PHP",
        openingBalanceMinor: 500_000,
        currentBalanceMinor: 500_000,
        isLiquid: false,
        createdAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-01T00:00:00.000Z",
      },
    ];
    const tx: Transaction = {
      id: "33333333-3333-4333-8333-333333333333",
      accountId: accounts[0]!.id,
      accountName: "GCash",
      accountCurrency: "PHP",
      categoryId: null,
      categoryName: null,
      type: "expense",
      amountMinor: 15_000,
      occurredOn: "2027-01-10",
      note: "Lunch",
      transferPairId: null,
      createdAt: "2027-01-10T04:00:00.000Z",
      updatedAt: "2027-01-10T04:00:00.000Z",
    };

    const selectHtml = renderToStaticMarkup(
      createElement(Select, {
        id: "test-select",
        sheetTitle: "Choose wallet",
        value: accounts[0]!.id,
        options: accounts.map((acc) => ({
          value: acc.id,
          label: acc.name,
          meta: [acc.currency],
        })),
        onChange: () => undefined,
      }),
    );
    expect(selectHtml).toContain('role="combobox"');
    expect(selectHtml).toContain('aria-expanded="false"');
    expect(selectHtml).not.toContain("aria-controls=");
    expect(selectHtml).toContain("<dialog");
    expect(selectHtml).toContain("select-sheet-dialog");

    const sheetHtml = renderToStaticMarkup(
      createElement(QuickAddSheet, {
        open: true,
        defaultCurrency: "PHP",
        accounts,
        categories: [],
        onClose: () => undefined,
        onSaved: () => undefined,
        onGoToAccounts: () => undefined,
      }),
    );
    expect(sheetHtml).toContain("<dialog");
    expect(sheetHtml).toContain("editorial-dialog");
    expect(sheetHtml).toContain("max-h-[85dvh]");
    expect(sheetHtml).not.toContain("<select");

    const formHtml = renderToStaticMarkup(
      createElement(TransactionEntryForm, {
        variant: "inline",
        defaultCurrency: "PHP",
        accounts,
        categories: [],
        onSaved: () => undefined,
      }),
    );
    expect(formHtml).toContain('role="combobox"');
    expect(formHtml).toContain("reveal-discrete");
    expect(formHtml).not.toContain("<select");

    const txViewHtml = renderToStaticMarkup(
      createElement(TransactionsView, {
        defaultCurrency: "PHP",
        month: "2027-01",
        filterAccountId: "",
        accounts,
        categories: [],
        transactions: [tx],
        summary: {
          incomeMinor: 0,
          expenseMinor: 15_000,
          adjustmentMinor: 0,
          netCashflowMinor: -15_000,
        },
        loading: false,
        onMonthChange: () => undefined,
        onFilterAccountChange: () => undefined,
        onGoToAccounts: () => undefined,
        onRefresh: async () => undefined,
      }),
    );
    expect(txViewHtml).toContain("sticky top-[var(--app-header-offset)]");
    expect(txViewHtml).toContain("min-h-11");
    expect(txViewHtml).not.toContain("opacity-70");
    expect(txViewHtml).not.toContain("text-[11px]");
    expect(txViewHtml).not.toContain("<select");

    const menuHtml = renderToStaticMarkup(
      createElement(AccountMenu, {
        email: "demo@example.com",
        defaultCurrency: "PHP",
        theme: "system",
        routeKey: "overview",
        isSecurityActive: false,
        signingOut: false,
        onThemeChange: () => undefined,
        onOpenSecurity: () => undefined,
        onSignOut: () => undefined,
      }),
    );
    expect(menuHtml).toContain('aria-label="Account and settings menu"');
    expect(menuHtml).not.toContain("text-[11px]");
  });

  it("renders PR 2 AccountsView, BudgetsSection, ThemePreferenceSelector, ProfilePreferencesPanel, TwoFactorPanel, and TrustDialogs", () => {
    const accounts: Account[] = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "GCash",
        type: "e_wallet",
        currency: "PHP",
        openingBalanceMinor: 100_000,
        currentBalanceMinor: 100_000,
        isLiquid: true,
        createdAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-01T00:00:00.000Z",
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Dollar card",
        type: "credit",
        currency: "USD",
        openingBalanceMinor: -5_000,
        currentBalanceMinor: -5_000,
        isLiquid: false,
        createdAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-01T00:00:00.000Z",
      },
    ];

    const accountsHtml = renderToStaticMarkup(
      createElement(AccountsView, {
        defaultCurrency: "PHP",
        accounts,
        categories: [
          {
            id: "44444444-4444-4444-8444-444444444444",
            name: "Groceries",
            kind: "expense",
          },
        ],
        loading: false,
        onRefresh: async () => undefined,
      }),
    );
    expect(accountsHtml).toContain("E-wallet");
    expect(accountsHtml).toContain("Credit card");
    expect(accountsHtml).toContain("Liquidity split (PHP)");
    expect(accountsHtml).not.toContain("uppercase");
    expect(accountsHtml).toContain("PHP");
    expect(accountsHtml).toContain("USD");
    expect(accountsHtml).toContain("Edit");

    const emptyBudgetsHtml = renderToStaticMarkup(
      createElement(BudgetsSection, {
        month: "2027-01",
        defaultCurrency: "PHP",
        categories: [
          {
            id: "44444444-4444-4444-8444-444444444444",
            name: "Groceries",
            kind: "expense",
          },
        ],
        budgetsData: null,
        loading: false,
        onRefresh: async () => undefined,
        onGoToAccounts: () => undefined,
      }),
    );
    expect(emptyBudgetsHtml).not.toContain("calm");

    const budgetsData: BudgetsListResponse = {
      month: "2027-01",
      currency: "PHP",
      totalLimitMinor: 100_000,
      totalSpentMinor: 50_000,
      budgets: [
        {
          id: "55555555-5555-4555-8555-555555555555",
          categoryId: "44444444-4444-4444-8444-444444444444",
          categoryName: "Groceries",
          currency: "PHP",
          month: "2027-01",
          limitMinor: 100_000,
          rollover: true,
          spentMinor: 50_000,
          carryoverMinor: 0,
          effectiveLimitMinor: 100_000,
          remainingMinor: 50_000,
          utilizationPct: 50,
        },
      ],
    };
    const budgetsHtml = renderToStaticMarkup(
      createElement(BudgetsSection, {
        month: "2027-01",
        defaultCurrency: "PHP",
        categories: [],
        budgetsData,
        loading: false,
        onRefresh: async () => undefined,
        onGoToAccounts: () => undefined,
      }),
    );
    expect(budgetsHtml).toContain('role="progressbar"');
    expect(budgetsHtml).toContain("bar-hatched-primary");
    expect(budgetsHtml).not.toContain("<progress");
    expect(budgetsHtml).not.toContain("text-[11px]");

    const themePrefHtml = renderToStaticMarkup(
      createElement(ThemePreferenceSelector, {
        theme: "light",
        onChange: () => undefined,
      }),
    );
    expect(themePrefHtml).toContain("motion-pill-indicator");
    expect(themePrefHtml).toContain("Color theme");

    const user: AuthenticatedUser = {
      id: "66666666-6666-4666-8666-666666666666",
      email: "demo@example.com",
      defaultCurrency: "PHP",
      payCycleNextDate: "2027-01-15",
      totpEnabled: false,
      hasPassword: true,
      onboardingCompletedAt: "2027-01-01T00:00:00.000Z",
      createdAt: "2027-01-01T00:00:00.000Z",
    };

    const prefsHtml = renderToStaticMarkup(
      createElement(ProfilePreferencesPanel, {
        user,
        accountsCount: 2,
        billsCount: 0,
        onSessionUpdated: () => undefined,
      }),
    );
    expect(prefsHtml).toContain("Next check-in: Jan 15, 2027");
    expect(prefsHtml).toContain("Show current password");
    expect(prefsHtml).toContain("Show new password");

    const tfaHtml = renderToStaticMarkup(
      createElement(TwoFactorPanel, {
        user,
        open: true,
        onUserUpdated: () => undefined,
      }),
    );
    expect(tfaHtml).toContain("Set up");
    expect(tfaHtml).not.toContain("text-[11px]");

    const privacyHtml = renderToStaticMarkup(
      createElement(TrustDialogs, {
        activeDialog: "privacy",
        onClose: () => undefined,
      }),
    );
    const securityHtml = renderToStaticMarkup(
      createElement(TrustDialogs, {
        activeDialog: "security",
        onClose: () => undefined,
      }),
    );
    expect(privacyHtml).not.toContain("text-[11px]");
    expect(securityHtml).not.toContain("text-[11px]");
  });

  it("renders shared polish primitives and central ledger constants consistently", () => {
    const errorNoticeHtml = renderToStaticMarkup(
      createElement(InlineNotice, {
        tone: "error",
        size: "compact",
        reveal: true,
        children: "Enter a valid amount.",
      }),
    );
    expect(errorNoticeHtml).toContain('role="alert"');
    expect(errorNoticeHtml).toContain("border-destructive");
    expect(errorNoticeHtml).toContain("text-xs");
    expect(errorNoticeHtml).toContain("reveal-discrete");
    expect(errorNoticeHtml).toContain("Enter a valid amount.");

    const infoNoticeHtml = renderToStaticMarkup(
      createElement(InlineNotice, {
        tone: "info",
        children: "Changes saved.",
      }),
    );
    expect(infoNoticeHtml).toContain('role="status"');
    expect(infoNoticeHtml).toContain("border-primary");
    expect(infoNoticeHtml).toContain("text-sm");

    const warningNoticeHtml = renderToStaticMarkup(
      createElement(InlineNotice, {
        tone: "warning",
        children: "Payday date is in the past.",
      }),
    );
    expect(warningNoticeHtml).toContain('role="status"');
    expect(warningNoticeHtml).toContain("border-warning");

    const passwordHtml = renderToStaticMarkup(
      createElement(PasswordInput, {
        id: "test-password",
        autoComplete: "current-password",
      }),
    );
    expect(passwordHtml).toContain('id="test-password"');
    expect(passwordHtml).toContain('type="password"');
    expect(passwordHtml).toContain('aria-controls="test-password"');
    expect(passwordHtml).toContain('aria-pressed="false"');
    expect(passwordHtml).toContain('aria-label="Show password"');
    expect(passwordHtml).toContain("min-h-11 min-w-11");
    expect(passwordHtml).toContain("pr-12");

    expect(ACCOUNT_TYPE_LABELS.credit).toBe("Credit card");
    expect(STARTER_CATEGORIES).toHaveLength(4);
    expect(HATCHED_TONE_CLASSES.calm).toBe("bar-hatched-primary");
    expect(HATCHED_TONE_CLASSES.warn).toBe("bar-hatched-warning");
    expect(HATCHED_TONE_CLASSES.over).toBe("bar-hatched-destructive");
  });

  it("renders password recovery, sessions/activity, aligned trust copy, and delete backup prompt", () => {
    const loginHtml = renderToStaticMarkup(
      createElement(AuthScreen, {
        initialMode: "login",
        passwordResetEnabled: true,
        onAuthenticated: () => undefined,
      }),
    );
    expect(loginHtml).toContain("Forgot password?");

    const forgotHtml = renderToStaticMarkup(
      createElement(AuthScreen, {
        initialMode: "forgot-password",
        passwordResetEnabled: true,
        initialError: "Too many attempts. Please wait a moment and try again.",
        onAuthenticated: () => undefined,
      }),
    );
    expect(forgotHtml).toContain("Reset your password");
    expect(forgotHtml).toContain("Send reset link");
    expect(forgotHtml).toContain("Too many attempts. Please wait a moment and try again.");

    const resetHtml = renderToStaticMarkup(
      createElement(AuthScreen, {
        initialMode: "reset-password",
        initialResetToken: "t".repeat(43),
        onAuthenticated: () => undefined,
      }),
    );
    expect(resetHtml).toContain("Set a new password");
    expect(resetHtml).toContain("Confirm new password");

    const missingResetHtml = renderToStaticMarkup(
      createElement(AuthScreen, {
        initialMode: "reset-password",
        initialResetToken: null,
        onAuthenticated: () => undefined,
      }),
    );
    expect(missingResetHtml).toContain("Request a new reset link");

    const sessionsHtml = renderToStaticMarkup(
      createElement(SessionsActivityPanel, {
        initialSessions: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            deviceLabel: "Chrome on macOS",
            ipHint: "203.0.113.0/24",
            createdAt: "2027-01-01T00:00:00.000Z",
            lastSeenAt: "2027-01-02T00:00:00.000Z",
            expiresAt: "2027-01-08T00:00:00.000Z",
            isCurrent: true,
          },
          {
            id: "22222222-2222-4222-8222-222222222222",
            deviceLabel: "Safari on iPhone",
            ipHint: "198.51.100.0/24",
            createdAt: "2027-01-01T00:00:00.000Z",
            lastSeenAt: "2027-01-01T12:00:00.000Z",
            expiresAt: "2027-01-08T00:00:00.000Z",
            isCurrent: false,
          },
        ],
        initialEvents: [
          {
            id: "33333333-3333-4333-8333-333333333333",
            eventType: "password_reset_completed" as const,
            deviceLabel: "Safari on iPhone",
            ipHint: "198.51.100.0/24",
            createdAt: "2027-01-02T00:00:00.000Z",
          },
        ],
      }),
    );
    expect(sessionsHtml).toContain("Sign out other devices");
    expect(sessionsHtml).toContain("This device");
    expect(sessionsHtml).toContain("Chrome on macOS");
    expect(sessionsHtml).toContain("Password reset completed");

    const privacyHtml = renderToStaticMarkup(
      createElement(TrustDialogs, {
        activeDialog: "privacy",
        onClose: () => undefined,
      }),
    );
    expect(privacyHtml).toContain("Google Fonts");
    expect(privacyHtml).toContain("Resend");
    expect(privacyHtml).toContain("openid");
    expect(privacyHtml).toContain("email");
    expect(privacyHtml).not.toContain(">profile<");

    const securityHtml = renderToStaticMarkup(
      createElement(TrustDialogs, {
        activeDialog: "security",
        onClose: () => undefined,
      }),
    );
    expect(securityHtml).toContain("Cache-Control: no-store");
    expect(securityHtml).toContain("Resend");

    const oauthUser: AuthenticatedUser = {
      id: "77777777-7777-4777-8777-777777777777",
      email: "oauth@example.com",
      defaultCurrency: "PHP",
      payCycleNextDate: "2027-01-15",
      totpEnabled: true,
      hasPassword: false,
      unusedRecoveryCodesCount: 2,
      recentAuthAt: "2020-01-01T00:00:00.000Z",
      onboardingCompletedAt: "2027-01-01T00:00:00.000Z",
      createdAt: "2027-01-01T00:00:00.000Z",
    };
    const deleteHtml = renderToStaticMarkup(
      createElement(ProfilePreferencesPanel, {
        user: oauthUser,
        initialDeleteDialogOpen: true,
        reauthReady: false,
        onSessionUpdated: () => undefined,
        onAccountDeleted: () => undefined,
      }),
    );
    expect(deleteHtml).toContain("Download JSON backup");
    expect(deleteHtml).toContain("Re-verify with Google");

    const tfaLowHtml = renderToStaticMarkup(
      createElement(TwoFactorPanel, {
        user: oauthUser,
        open: true,
        onUserUpdated: () => undefined,
      }),
    );
    expect(tfaLowHtml).toContain("Regenerate codes");
    expect(tfaLowHtml).toContain("2 recovery codes left");
  });
});

