import {
  formatMinor,
  type BudgetsListResponse,
  type Category,
  type DashboardSummaryResponse,
  type MonthlyCashflowPoint,
  type RecurringBill,
  type Transaction,
} from "@finance-tracker/shared";
import { ArrowRight, Plus } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { HatchedLimitBar, PaydayMarginGauge } from "@/components/ui/data-viz";
import {
  ACCOUNT_TYPE_ICONS,
  ICON_STROKE_WIDTH,
  TRANSACTION_TYPE_ICONS,
} from "@/components/ui/icons";
import { InlineNotice } from "@/components/ui/inline-notice";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { DashboardSkeleton } from "@/components/ui/skeleton";
import { scrollIntoViewCalm } from "@/lib/motion";
import { RecurringBillsSection } from "./recurring-bills-section";

type ChartMetricFilter = "all" | "income" | "expense";

function formatShortMonth(isoMonth: string): string {
  const [yearNum, monthNum] = isoMonth.split("-").map(Number);
  const date = new Date(Date.UTC(yearNum ?? 2026, (monthNum ?? 1) - 1, 1));
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    timeZone: "UTC",
  }).format(date);
}

function formatPaydayLabel(
  payCycleNextDate: string | null,
  daysUntilPayday: number | null,
): string {
  if (!payCycleNextDate || daysUntilPayday === null) {
    return "No payday date set";
  }
  if (daysUntilPayday < 0) {
    const past = Math.abs(daysUntilPayday);
    return `Payday ${payCycleNextDate} (${past}d ago)`;
  }
  if (daysUntilPayday === 0) {
    return `Payday is today (${payCycleNextDate})`;
  }
  if (daysUntilPayday === 1) {
    return `1 day until payday (${payCycleNextDate})`;
  }
  return `${daysUntilPayday} days until payday (${payCycleNextDate})`;
}

function InteractiveCashflowChart({
  history,
  currency,
}: {
  history: MonthlyCashflowPoint[];
  currency: string;
}) {
  const [metric, setMetric] = useState<ChartMetricFilter>("all");
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  const defaultIndex = Math.max(0, history.length - 1);
  const activeIndex =
    selectedIndex !== null && selectedIndex < history.length
      ? selectedIndex
      : defaultIndex;
  const activePoint = history[activeIndex];

  const maxVal = history.reduce((max, point) => {
    const inc = metric === "expense" ? 0 : point.incomeMinor;
    const exp = metric === "income" ? 0 : point.expenseMinor;
    return Math.max(max, inc, exp);
  }, 0);

  const chartGroupLabel =
    maxVal === 0
      ? "No income or expenses recorded in the last 6 months."
      : `6-month cashflow in ${currency}`;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      setSelectedIndex(null);
    }
  };

  return (
    <div className="space-y-4 border-t border-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2
            id="cashflow-chart-heading"
            className="text-base font-semibold tracking-tight text-foreground"
          >
            Cashflow ({currency})
          </h2>
          <p className="text-xs text-muted-foreground">
            Last 6 months, transfers excluded. Select a month to inspect.
          </p>
        </div>

        <SegmentedControl
          ariaLabel="Filter cashflow series"
          value={metric}
          options={[
            { value: "all", label: "All" },
            { value: "income", label: "Income" },
            { value: "expense", label: "Expenses" },
          ]}
          onChange={setMetric}
          className="w-full sm:inline-grid sm:w-auto"
          buttonClassName="px-3"
        />
      </div>

      {maxVal === 0 ? (
        <p className="border-t border-b border-border py-5 text-xs text-muted-foreground">
          Add an income or expense transaction in {currency} to see your 6-month cashflow rhythm.
        </p>
      ) : (
        <div className="space-y-4">
          <div className="-mx-1 overflow-x-auto px-1">
            <div
              role="group"
              aria-label={chartGroupLabel}
              onKeyDown={handleKeyDown}
              className="grid min-w-[280px] grid-cols-6 items-end gap-2 border-b border-border px-1 pt-2 pb-2"
            >
            {history.map((point, index) => {
              const showIncome = metric !== "expense";
              const showExpense = metric !== "income";
              const incomePct =
                showIncome && point.incomeMinor > 0
                  ? Math.max(6, Math.round((point.incomeMinor / maxVal) * 100))
                  : 0;
              const expensePct =
                showExpense && point.expenseMinor > 0
                  ? Math.max(6, Math.round((point.expenseMinor / maxVal) * 100))
                  : 0;
              const isSelected = index === activeIndex;
              const monthLabel = formatShortMonth(point.month);
              const adjustmentPart =
                point.adjustmentMinor !== 0
                  ? `, adjustments ${formatMinor(point.adjustmentMinor, currency)}`
                  : "";
              const barAriaLabel = `${monthLabel}: income ${formatMinor(point.incomeMinor, currency)}, expenses ${formatMinor(point.expenseMinor, currency)}${adjustmentPart}, net ${formatMinor(point.netCashflowMinor, currency)}`;

              return (
                <button
                  key={point.month}
                  type="button"
                  aria-label={barAriaLabel}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedIndex(index)}
                  className={`motion-crisp flex min-h-11 flex-col items-center justify-end gap-2 rounded-md px-1 pt-2 pb-1 motion-safe:active:scale-[0.98] ${
                    isSelected ? "bg-muted/75" : "hover:bg-muted/40"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="flex h-32 w-full max-w-12 items-end justify-center gap-1"
                  >
                    {showIncome && (
                      <span
                        className={`h-full overflow-hidden rounded-t-[3px] ${
                          showExpense ? "w-1/2" : "w-3/4"
                        }`}
                      >
                        <span
                          className={`motion-data block h-full w-full rounded-t-[3px] ${
                            isSelected ? "bar-hatched-primary" : "bg-primary/45"
                          }`}
                          style={{ transform: `translateY(${100 - incomePct}%)` }}
                        />
                      </span>
                    )}
                    {showExpense && (
                      <span
                        className={`h-full overflow-hidden rounded-t-[3px] ${
                          showIncome ? "w-1/2" : "w-3/4"
                        }`}
                      >
                        <span
                          className={`motion-data block h-full w-full rounded-t-[3px] ${
                            isSelected ? "bar-hatched-warning" : "bg-warning/45"
                          }`}
                          style={{ transform: `translateY(${100 - expensePct}%)` }}
                        />
                      </span>
                    )}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`tabular-mono text-xs ${
                      isSelected
                        ? "font-semibold text-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    {monthLabel}
                  </span>
                </button>
              );
            })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {activePoint && (
              <dl
                aria-live="polite"
                className={`grid flex-1 grid-cols-1 gap-3 text-sm sm:gap-4 ${
                  activePoint.adjustmentMinor !== 0
                    ? "sm:grid-cols-4"
                    : "sm:grid-cols-3"
                }`}
              >
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {formatShortMonth(activePoint.month)} income
                  </dt>
                  <dd className="tabular-mono mt-0.5 font-medium text-foreground">
                    {formatMinor(activePoint.incomeMinor, currency)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {formatShortMonth(activePoint.month)} expenses
                  </dt>
                  <dd className="tabular-mono mt-0.5 font-medium text-foreground">
                    {formatMinor(activePoint.expenseMinor, currency)}
                  </dd>
                </div>
                {activePoint.adjustmentMinor !== 0 && (
                  <div>
                    <dt className="text-xs text-muted-foreground">Adjustments</dt>
                    <dd className="tabular-mono mt-0.5 font-medium text-foreground">
                      {activePoint.adjustmentMinor > 0 ? "+" : ""}
                      {formatMinor(activePoint.adjustmentMinor, currency)}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-xs text-muted-foreground">Net</dt>
                  <dd
                    className={
                      activePoint.netCashflowMinor < 0
                        ? "tabular-mono mt-0.5 font-medium text-destructive"
                        : "tabular-mono mt-0.5 font-medium text-primary-text"
                    }
                  >
                    {formatMinor(activePoint.netCashflowMinor, currency)}
                  </dd>
                </div>
              </dl>
            )}

            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              {metric !== "expense" && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-[2px] bg-primary"
                    aria-hidden="true"
                  />
                  Income
                </span>
              )}
              {metric !== "income" && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-[2px] bg-warning"
                    aria-hidden="true"
                  />
                  Expenses
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export interface DashboardViewProps {
  summary: DashboardSummaryResponse | null;
  allBills: RecurringBill[];
  budgetsData: BudgetsListResponse | null;
  categories?: Category[];
  recentTransactions: Transaction[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onGoToTransactions: () => void;
  onViewAllTransactions: () => void;
  onGoToAccounts: () => void;
  onGoToBudgets: () => void;
  onGoToSecurity?: () => void;
  onAdvancePayday?: () => Promise<void>;
  onInspectAccount: (accountId: string) => void;
}

export function DashboardView({
  summary,
  allBills,
  budgetsData,
  categories = [],
  recentTransactions,
  loading,
  onRefresh,
  onGoToTransactions,
  onViewAllTransactions,
  onGoToAccounts,
  onGoToBudgets,
  onGoToSecurity,
  onAdvancePayday,
  onInspectAccount,
}: DashboardViewProps) {
  const hadSkeletonRef = useRef(!summary && loading);
  const [revealAfterSkeleton, setRevealAfterSkeleton] = useState(false);

  useEffect(() => {
    if (!summary && loading) {
      hadSkeletonRef.current = true;
    } else if (summary && hadSkeletonRef.current) {
      hadSkeletonRef.current = false;
      setRevealAfterSkeleton(true);
    }
  }, [summary, loading]);

  const scrollToBills = (): void => {
    const el = document.getElementById("upcoming-bills");
    scrollIntoViewCalm(el, "start");
  };

  if (!summary) {
    if (loading) {
      return <DashboardSkeleton label="Calculating Safe-to-Spend…" />;
    }
    return (
      <div className="space-y-2 rounded-lg border border-border bg-surface p-6" aria-live="polite">
        <p className="text-sm font-medium text-foreground">
          Overview is unavailable right now.
        </p>
        <p className="text-xs text-muted-foreground">
          Refresh the page or check your connection and try again.
        </p>
      </div>
    );
  }

  const { safeToSpend, currency } = summary;
  const isNegative = safeToSpend.safeToSpendMinor < 0;
  const isPaydayOverdue =
    summary.daysUntilPayday !== null && summary.daysUntilPayday < 0;
  const safeMarginPct =
    safeToSpend.liquidBalanceMinor > 0
      ? Math.round(
          (safeToSpend.safeToSpendMinor / safeToSpend.liquidBalanceMinor) * 100,
        )
      : 0;

  const latestCashflow =
    summary.cashflowHistory[summary.cashflowHistory.length - 1];
  const hasBudgets = Boolean(budgetsData && budgetsData.budgets.length > 0);
  const totalBudgetSpent = budgetsData?.totalSpentMinor ?? 0;
  const totalBudgetLimit = budgetsData?.totalLimitMinor ?? 0;
  const budgetUtilPct =
    totalBudgetLimit > 0
      ? Math.round((totalBudgetSpent / totalBudgetLimit) * 100)
      : 0;
  const budgetTone: "calm" | "warn" | "over" =
    totalBudgetSpent > totalBudgetLimit
      ? "over"
      : budgetUtilPct >= 80
        ? "warn"
        : "calm";
  const budgetRemaining = totalBudgetLimit - totalBudgetSpent;
  const budgetCurrency = budgetsData?.currency ?? currency;
  const recentFive = recentTransactions.slice(0, 5);

  return (
    <div
      className={`grid grid-cols-1 gap-6 lg:grid-cols-12${
        revealAfterSkeleton ? " motion-content-fade" : ""
      }`}
    >
      {/* Upper Row Left (8 cols): Safe-to-Spend Hero + Interactive Cashflow Chart */}
      <section
        aria-labelledby="safe-to-spend-heading"
        className="panel-container space-y-6 rounded-lg border border-border bg-surface p-5 sm:p-6 lg:col-span-8"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h1
              id="safe-to-spend-heading"
              tabIndex={-1}
              className="text-sm font-medium text-muted-foreground focus:outline-none"
            >
              Safe to spend
            </h1>
            <p
              className={
                isNegative
                  ? "tabular-mono text-4xl font-semibold tracking-tight text-destructive sm:text-5xl"
                  : "tabular-mono text-4xl font-semibold tracking-tight text-foreground sm:text-5xl"
              }
            >
              {formatMinor(safeToSpend.safeToSpendMinor, currency)}
            </p>
            {isPaydayOverdue ? (
              <InlineNotice tone="warning" size="compact" className="space-y-2 py-0.5">
                <p className="font-medium text-warning">
                  Payday date passed ({summary.payCycleNextDate}). Bills due after it aren&apos;t reserved yet.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {onAdvancePayday && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void onAdvancePayday()}
                    >
                      Advance payday
                    </Button>
                  )}
                  {onGoToSecurity && (
                    <button
                      type="button"
                      onClick={onGoToSecurity}
                      className="motion-crisp inline-flex min-h-11 items-center px-2 text-xs font-medium text-primary-text underline-offset-4 hover:underline motion-safe:active:scale-[0.98]"
                    >
                      Edit date
                    </button>
                  )}
                </div>
              </InlineNotice>
            ) : (
              <p className="tabular-mono text-xs text-muted-foreground">
                {formatPaydayLabel(summary.payCycleNextDate, summary.daysUntilPayday)}
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={onGoToTransactions}>
              <Plus className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
              Add transaction
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={scrollToBills}>
              Pay bill
            </Button>
          </div>
        </div>

        {isNegative && (
          <InlineNotice tone="error">
            Upcoming bills due before payday exceed your liquid balance.
          </InlineNotice>
        )}

        <InteractiveCashflowChart
          history={summary.cashflowHistory}
          currency={currency}
        />
      </section>

      {/* Upper Row Right (4 cols): Payday Margin Gauge + Stacked KPI Rail */}
      <aside
        aria-label="Key balance metrics"
        className="panel-container flex flex-col justify-between gap-5 rounded-lg border border-border bg-surface p-5 sm:p-6 lg:col-span-4"
      >
        <div className="space-y-3">
          <h2 className="text-sm font-medium text-foreground">Payday margin</h2>
          <PaydayMarginGauge
            marginPct={safeMarginPct}
            isNegative={isNegative}
            isEmpty={safeToSpend.liquidBalanceMinor === 0 && !isNegative}
            subtitle={
              safeToSpend.liquidBalanceMinor < 0
                ? "Liquid balance is negative. Margin unavailable."
                : safeToSpend.liquidBalanceMinor === 0
                  ? "Add a liquid balance to calculate margin"
                  : "of liquid balance unreserved"
            }
            ariaLabel={
              safeToSpend.liquidBalanceMinor < 0
                ? "Payday margin unavailable because liquid balance is negative"
                : safeToSpend.liquidBalanceMinor === 0 && !isNegative
                  ? "Payday margin unavailable until a liquid balance is added"
                  : `Payday margin ${isNegative ? 0 : Math.max(0, Math.min(100, safeMarginPct))} percent of liquid balance unreserved`
            }
          />
        </div>

        <dl className="divide-y divide-border border-t border-border text-sm">
          <div className="flex items-baseline justify-between gap-3 py-3">
            <dt className="text-xs text-muted-foreground">Liquid balance</dt>
            <dd className="tabular-mono font-semibold text-foreground">
              {formatMinor(safeToSpend.liquidBalanceMinor, currency)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 py-3">
            <dt className="text-xs text-muted-foreground">
              Reserved bills ({safeToSpend.dueBillsCount})
            </dt>
            <dd className="tabular-mono font-semibold text-foreground">
              {safeToSpend.reservedBillsMinor > 0
                ? formatMinor(-safeToSpend.reservedBillsMinor, currency)
                : formatMinor(0, currency)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 pt-3">
            <dt className="text-xs text-muted-foreground">
              {latestCashflow
                ? `${formatShortMonth(latestCashflow.month)} net cashflow`
                : "Monthly net"}
            </dt>
            <dd
              className={`tabular-mono font-semibold ${
                (latestCashflow?.netCashflowMinor ?? 0) < 0
                  ? "text-destructive"
                  : "text-primary-text"
              }`}
            >
              {formatMinor(latestCashflow?.netCashflowMinor ?? 0, currency)}
            </dd>
          </div>
        </dl>

        {summary.excludedLiquidCurrencies.length > 0 && (
          <p className="border-t border-border pt-3 text-xs text-muted-foreground">
            Other liquid currencies:{" "}
            <span className="tabular-mono text-foreground">
              {summary.excludedLiquidCurrencies
                .map((item) =>
                  formatMinor(item.balanceMinor, item.currency, { showCode: true }),
                )
                .join(", ")}
            </span>
          </p>
        )}
      </aside>

      {/* Lower Left (7 cols): Monthly Limit + Recurring Bills */}
      <div className="space-y-6 lg:col-span-7">
        <section
          aria-labelledby="overview-budget-heading"
          className="panel-container space-y-4 rounded-lg border border-border bg-surface p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2
                id="overview-budget-heading"
                className="text-base font-semibold tracking-tight text-foreground"
              >
                Monthly spending limit
              </h2>
              <p className="tabular-mono flex gap-x-2 text-xs text-muted-foreground">
                <span>{summary.month}</span>
                <span>{budgetCurrency}</span>
              </p>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={onGoToBudgets}>
              {hasBudgets ? "Manage budgets" : "Set a budget"}
              <ArrowRight className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
            </Button>
          </div>

          {hasBudgets ? (
            <HatchedLimitBar
              spentMinor={totalBudgetSpent}
              limitMinor={totalBudgetLimit}
              utilizationPct={budgetUtilPct}
              tone={budgetTone}
              ariaLabel={`Monthly spending ${budgetUtilPct} percent of combined budget limits`}
              leftLabel={`${formatMinor(totalBudgetSpent, budgetCurrency)} spent`}
              rightLabel={
                budgetRemaining < 0
                  ? `${formatMinor(Math.abs(budgetRemaining), budgetCurrency)} over ${formatMinor(totalBudgetLimit, budgetCurrency)}`
                  : `${formatMinor(budgetRemaining, budgetCurrency)} left of ${formatMinor(totalBudgetLimit, budgetCurrency)}`
              }
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              Add a monthly budget to track spending limits here.
            </p>
          )}
        </section>

        <div className="panel-container rounded-lg border border-border bg-surface p-5 sm:p-6">
          <RecurringBillsSection
            currency={currency}
            asOfDate={summary.asOfDate}
            accounts={summary.accounts}
            categories={categories}
            upcomingBills={summary.upcomingBills}
            allBills={allBills}
            recentTransactions={recentTransactions}
            loading={loading}
            onRefresh={onRefresh}
          />
        </div>
      </div>

      {/* Lower Right (5 cols): Clickable Wallets + Recent Activity */}
      <div className="space-y-6 lg:col-span-5">
        <section
          aria-labelledby="accounts-strip-heading"
          className="panel-container space-y-3 rounded-lg border border-border bg-surface p-5 sm:p-6"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="accounts-strip-heading"
              className="text-base font-semibold tracking-tight text-foreground"
            >
              Wallets &amp; accounts
            </h2>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onGoToAccounts}
            >
              Manage
              <ArrowRight className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
            </Button>
          </div>

          {summary.accounts.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <p className="text-xs text-muted-foreground">
                Add a wallet or bank account to track your liquid balance.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onGoToAccounts}
              >
                Add account
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {summary.accounts.map((acc) => {
                const AccountIcon = ACCOUNT_TYPE_ICONS[acc.type];
                return (
                  <li key={acc.id}>
                    <button
                      type="button"
                      onClick={() => onInspectAccount(acc.id)}
                      className="motion-crisp flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-1 py-2.5 text-left text-sm hover:bg-muted/50 motion-safe:active:scale-[0.98]"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <AccountIcon
                          className="h-4 w-4 shrink-0 text-muted-foreground"
                          strokeWidth={ICON_STROKE_WIDTH}
                          aria-hidden="true"
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-foreground">
                            {acc.name}
                          </span>
                          <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                            <span className="tabular-mono">{acc.currency}</span>
                            {!acc.isLiquid && <span>Excluded</span>}
                          </span>
                        </span>
                      </span>
                      <span className="tabular-mono shrink-0 font-medium text-foreground">
                        {formatMinor(
                          acc.currentBalanceMinor,
                          acc.currency,
                          summary.excludedLiquidCurrencies.length > 0 ||
                            acc.currency !== currency
                            ? { showCode: true }
                            : undefined,
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section
          aria-labelledby="recent-activity-heading"
          className="panel-container space-y-3 rounded-lg border border-border bg-surface p-5 sm:p-6"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="recent-activity-heading"
              className="text-base font-semibold tracking-tight text-foreground"
            >
              Recent activity
            </h2>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onViewAllTransactions}
            >
              All entries
              <ArrowRight className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
            </Button>
          </div>

          {recentFive.length === 0 ? (
            <p className="border-t border-border pt-4 text-xs text-muted-foreground">
              No entries for {summary.month}.
            </p>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {recentFive.map((tx) => {
                const EntryIcon = TRANSACTION_TYPE_ICONS[tx.type];
                const signedAmount =
                  tx.type === "expense" || tx.type === "transfer_out"
                    ? -tx.amountMinor
                    : tx.amountMinor;
                const label =
                  tx.note ||
                  (tx.type === "transfer_out"
                    ? "Transfer out"
                    : tx.type === "transfer_in"
                      ? "Transfer in"
                      : tx.categoryName || tx.type);

                return (
                  <li
                    key={tx.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-sm"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <EntryIcon
                        className="h-4 w-4 shrink-0 text-muted-foreground"
                        strokeWidth={ICON_STROKE_WIDTH}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">
                          {label}
                        </p>
                        <p className="tabular-mono flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                          <span>{tx.occurredOn}</span>
                          <span>{tx.accountName}</span>
                        </p>
                      </div>
                    </div>
                    <p
                      className={`tabular-mono shrink-0 text-xs font-semibold ${
                        tx.type === "income"
                          ? "text-primary-text"
                          : tx.type === "expense"
                            ? "text-foreground"
                            : "text-muted-foreground"
                      }`}
                    >
                      {signedAmount > 0 ? "+" : ""}
                      {formatMinor(
                        signedAmount,
                        tx.accountCurrency,
                        summary.excludedLiquidCurrencies.length > 0 ||
                          tx.accountCurrency !== currency
                          ? { showCode: true }
                          : undefined,
                      )}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
