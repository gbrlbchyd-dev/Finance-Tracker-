import {
  formatMinor,
  type DashboardSummaryResponse,
  type MonthlyCashflowPoint,
  type RecurringBill,
} from "@finance-tracker/shared";
import { ArrowRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ACCOUNT_TYPE_ICONS, ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { RecurringBillsSection } from "./recurring-bills-section";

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
    return `Payday ${payCycleNextDate} (${past}d ago — update in Security)`;
  }
  if (daysUntilPayday === 0) {
    return `Payday is today (${payCycleNextDate})`;
  }
  if (daysUntilPayday === 1) {
    return `1 day until payday (${payCycleNextDate})`;
  }
  return `${daysUntilPayday} days until payday (${payCycleNextDate})`;
}

function CashflowChart({
  history,
  currency,
}: {
  history: MonthlyCashflowPoint[];
  currency: string;
}) {
  const maxVal = history.reduce(
    (max, point) => Math.max(max, point.incomeMinor, point.expenseMinor),
    0,
  );
  const current = history[history.length - 1];

  const chartSummaryText =
    maxVal === 0
      ? "No income or expenses recorded in the last 6 months."
      : history
          .map(
            (p) =>
              `${formatShortMonth(p.month)}: income ${formatMinor(p.incomeMinor, currency)}, expenses ${formatMinor(p.expenseMinor, currency)}`,
          )
          .join("; ");

  return (
    <section
      aria-labelledby="cashflow-chart-heading"
      className="space-y-4 border-t border-border pt-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="space-y-1">
          <h2
            id="cashflow-chart-heading"
            className="text-lg font-semibold tracking-tight text-foreground"
          >
            Cashflow ({currency})
          </h2>
          <p className="text-xs text-muted-foreground">
            Last 6 months · Paired transfers excluded
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-[2px] bg-primary"
              aria-hidden="true"
            />
            Income
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-[2px] bg-warning"
              aria-hidden="true"
            />
            Expenses
          </span>
        </div>
      </div>

      {maxVal === 0 ? (
        <p className="border-t border-b border-border py-5 text-xs text-muted-foreground">
          Add an income or expense transaction in {currency} to see your 6-month cashflow rhythm.
        </p>
      ) : (
        <div className="space-y-4">
          <div
            role="img"
            aria-label={chartSummaryText}
            className="grid grid-cols-6 items-end gap-3 border-b border-border pt-2 pb-2"
          >
            {history.map((point, index) => {
              const incomePct =
                point.incomeMinor > 0
                  ? Math.max(4, Math.round((point.incomeMinor / maxVal) * 100))
                  : 0;
              const expensePct =
                point.expenseMinor > 0
                  ? Math.max(4, Math.round((point.expenseMinor / maxVal) * 100))
                  : 0;
              const isCurrent = current?.month === point.month;
              const delayMs = `${index * 25}ms`;

              return (
                <div
                  key={point.month}
                  className="flex flex-col items-center gap-2"
                >
                  <div className="flex h-28 w-full max-w-12 items-end justify-center gap-1">
                    <div
                      className="motion-crisp bar-rise w-1/2 rounded-t-[2px] bg-primary"
                      style={{ height: `${incomePct}%`, animationDelay: delayMs }}
                      title={`${point.month} income: ${formatMinor(point.incomeMinor, currency)}`}
                    />
                    <div
                      className="motion-crisp bar-rise w-1/2 rounded-t-[2px] bg-warning"
                      style={{ height: `${expensePct}%`, animationDelay: delayMs }}
                      title={`${point.month} expenses: ${formatMinor(point.expenseMinor, currency)}`}
                    />
                  </div>
                  <span
                    className={
                      isCurrent
                        ? "tabular-mono text-xs font-semibold text-foreground"
                        : "tabular-mono text-xs text-muted-foreground"
                    }
                  >
                    {formatShortMonth(point.month)}
                  </span>
                </div>
              );
            })}
          </div>

          {current && (
            <dl className="grid grid-cols-3 gap-4 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">
                  {formatShortMonth(current.month)} income
                </dt>
                <dd className="tabular-mono mt-0.5 font-medium text-foreground">
                  {formatMinor(current.incomeMinor, currency)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {formatShortMonth(current.month)} expenses
                </dt>
                <dd className="tabular-mono mt-0.5 font-medium text-foreground">
                  {formatMinor(current.expenseMinor, currency)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Net</dt>
                <dd
                  className={
                    current.netCashflowMinor < 0
                      ? "tabular-mono mt-0.5 font-medium text-destructive"
                      : "tabular-mono mt-0.5 font-medium text-foreground"
                  }
                >
                  {formatMinor(current.netCashflowMinor, currency)}
                </dd>
              </div>
            </dl>
          )}
        </div>
      )}
    </section>
  );
}

export interface DashboardViewProps {
  summary: DashboardSummaryResponse | null;
  allBills: RecurringBill[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onGoToTransactions: () => void;
  onGoToAccounts: () => void;
}

export function DashboardView({
  summary,
  allBills,
  loading,
  onRefresh,
  onGoToTransactions,
  onGoToAccounts,
}: DashboardViewProps) {
  const scrollToBills = (): void => {
    const el = document.getElementById("upcoming-bills");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  if (!summary) {
    return (
      <div className="space-y-4 py-4" aria-live="polite">
        <div className="h-5 w-28 rounded bg-muted" />
        <div className="h-12 w-56 rounded bg-muted" />
        <p className="text-xs text-muted-foreground">
          {loading
            ? "Calculating Safe-to-Spend…"
            : "Overview is unavailable right now."}
        </p>
      </div>
    );
  }

  const { safeToSpend, currency } = summary;
  const isNegative = safeToSpend.safeToSpendMinor < 0;

  return (
    <div className="space-y-8">
      {/* Safe-to-Spend editorial hero */}
      <section aria-labelledby="safe-to-spend-heading" className="space-y-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h1
              id="safe-to-spend-heading"
              tabIndex={-1}
              className="text-sm font-medium text-muted-foreground focus:outline-none"
            >
              Safe to spend
            </h1>
            <p className="tabular-mono text-xs text-muted-foreground">
              {formatPaydayLabel(summary.payCycleNextDate, summary.daysUntilPayday)}
            </p>
          </div>

          <p
            className={
              isNegative
                ? "tabular-mono text-4xl font-semibold tracking-tight text-destructive sm:text-5xl"
                : "tabular-mono text-4xl font-semibold tracking-tight text-foreground sm:text-5xl"
            }
          >
            {formatMinor(safeToSpend.safeToSpendMinor, currency)}
          </p>

          {isNegative && (
            <p className="border-l-2 border-destructive pl-3 text-sm text-destructive">
              Upcoming bills due before payday exceed your liquid balance.
            </p>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-4 border-t border-border pt-4 sm:gap-8">
          <div>
            <dt className="text-xs text-muted-foreground">Liquid balance</dt>
            <dd className="tabular-mono mt-0.5 text-base font-medium text-foreground">
              {formatMinor(safeToSpend.liquidBalanceMinor, currency)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">
              Reserved bills ({safeToSpend.dueBillsCount})
            </dt>
            <dd className="tabular-mono mt-0.5 text-base font-medium text-foreground">
              −{formatMinor(safeToSpend.reservedBillsMinor, currency)}
            </dd>
          </div>
        </dl>

        {summary.excludedLiquidCurrencies.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Other liquid balances not converted into {currency}:{" "}
            <span className="tabular-mono text-foreground">
              {summary.excludedLiquidCurrencies
                .map((item) => formatMinor(item.balanceMinor, item.currency))
                .join(" · ")}
            </span>
          </p>
        )}

        {/* Desktop quick actions */}
        <div className="hidden flex-wrap gap-2 pt-1 sm:flex">
          <Button type="button" onClick={onGoToTransactions}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add transaction
          </Button>
          <Button type="button" variant="outline" onClick={scrollToBills}>
            Pay bill
          </Button>
        </div>
      </section>

      {/* Upcoming bills & installments */}
      <RecurringBillsSection
        currency={currency}
        asOfDate={summary.asOfDate}
        accounts={summary.accounts}
        upcomingBills={summary.upcomingBills}
        allBills={allBills}
        loading={loading}
        onRefresh={onRefresh}
      />

      {/* Compact account balance strip */}
      <section
        aria-labelledby="accounts-strip-heading"
        className="space-y-3 border-t border-border pt-6"
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="accounts-strip-heading"
            className="text-lg font-semibold tracking-tight text-foreground"
          >
            Accounts
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onGoToAccounts}
          >
            Manage
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        {summary.accounts.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-b border-border py-4">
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
          <ul className="divide-y divide-border border-t border-b border-border">
            {summary.accounts.map((acc) => {
              const AccountIcon = ACCOUNT_TYPE_ICONS[acc.type];
              return (
                <li
                  key={acc.id}
                  className="flex items-center justify-between gap-3 py-3 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AccountIcon
                      className="h-4 w-4 shrink-0 text-muted-foreground"
                      strokeWidth={ICON_STROKE_WIDTH}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">
                        {acc.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {acc.currency}
                        {acc.isLiquid ? "" : " · Excluded from Safe-to-Spend"}
                      </p>
                    </div>
                  </div>
                  <p className="tabular-mono shrink-0 font-medium text-foreground">
                    {formatMinor(acc.currentBalanceMinor, acc.currency)}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Single clean cashflow breakdown chart */}
      <CashflowChart history={summary.cashflowHistory} currency={currency} />

      {/* Mobile-first bottom-reachable quick actions (Fitts's Law: >= 44px touch targets) */}
      <div
        role="region"
        aria-label="Quick actions"
        className="fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t border-border bg-background/95 px-4 py-3 backdrop-blur-sm sm:hidden"
      >
        <Button
          type="button"
          className="flex-1"
          onClick={onGoToTransactions}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add transaction
        </Button>
        <Button
          type="button"
          variant="outline"
          className="flex-1"
          onClick={scrollToBills}
        >
          Pay bill
        </Button>
      </div>
    </div>
  );
}
