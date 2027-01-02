import {
  formatMinor,
  getAmountInputMode,
  getCurrencyMinorUnits,
  minorToPlainDecimal,
  parseToMinor,
  type Budget,
  type BudgetsListResponse,
  type Category,
} from "@finance-tracker/shared";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  HatchedLimitBar,
  SegmentedShareBar,
  type ShareSegmentTone,
} from "@/components/ui/data-viz";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { BudgetsSkeleton } from "@/components/ui/skeleton";
import {
  ApiClientError,
  createBudget,
  createCategory,
  deleteBudget,
  updateBudget,
} from "@/lib/api";
import { getMonthSelectOptions } from "@/lib/date";
import { MOTION_ROW_EXIT_MS } from "@/lib/motion";

const STARTER_CATEGORIES: ReadonlyArray<{
  name: string;
  kind: "expense" | "income";
}> = [
  { name: "Food & Groceries", kind: "expense" },
  { name: "Bills & Utilities", kind: "expense" },
  { name: "Transport", kind: "expense" },
  { name: "Salary", kind: "income" },
];

const SHARE_TONES: ReadonlyArray<ShareSegmentTone> = [
  "primary",
  "warning",
  "destructive",
  "primary-soft",
  "muted",
];

const HATCHED_TONE_CLASSES: Record<"calm" | "warn" | "over", string> = {
  calm: "bar-hatched-primary",
  warn: "bar-hatched-warning",
  over: "bar-hatched-destructive",
};

export interface BudgetsSectionProps {
  month: string;
  onMonthChange?: (month: string) => void;
  defaultCurrency: string;
  categories: Category[];
  budgetsData: BudgetsListResponse | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onGoToAccounts: () => void;
}

export function BudgetsSection({
  month,
  onMonthChange,
  defaultCurrency,
  categories,
  budgetsData,
  loading,
  onRefresh,
  onGoToAccounts,
}: BudgetsSectionProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [limitInput, setLimitInput] = useState("");
  const [limitInvalid, setLimitInvalid] = useState(false);
  const [rollover, setRollover] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLimit, setEditLimit] = useState("");
  const [editRollover, setEditRollover] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editLimitInvalid, setEditLimitInvalid] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [exitingIds, setExitingIds] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const exitTimersRef = useRef<Map<string, number>>(new Map());
  const currency = budgetsData?.currency ?? defaultCurrency;
  const budgets = budgetsData?.budgets ?? [];
  const hadSkeletonRef = useRef(loading && budgets.length === 0);
  const [revealAfterSkeleton, setRevealAfterSkeleton] = useState(false);

  useEffect(() => {
    const timers = exitTimersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (loading && budgets.length === 0) {
      hadSkeletonRef.current = true;
    } else if (!loading && hadSkeletonRef.current) {
      hadSkeletonRef.current = false;
      setRevealAfterSkeleton(true);
    }
  }, [loading, budgets.length]);

  const primaryBudgets = budgets.filter((b) => b.currency === currency);
  const foreignBudgetsByCurrency = new Map<
    string,
    { limitMinor: number; spentMinor: number; count: number }
  >();
  for (const b of budgets) {
    if (b.currency === currency) continue;
    const entry = foreignBudgetsByCurrency.get(b.currency) ?? {
      limitMinor: 0,
      spentMinor: 0,
      count: 0,
    };
    entry.limitMinor += b.effectiveLimitMinor;
    entry.spentMinor += b.spentMinor;
    entry.count += 1;
    foreignBudgetsByCurrency.set(b.currency, entry);
  }
  const foreignCurrencyTotals = [...foreignBudgetsByCurrency.entries()].sort(
    ([a], [b]) => a.localeCompare(b),
  );
  const hasForeignBudgets = foreignCurrencyTotals.length > 0;
  const budgetedCategoryIds = new Set(budgets.map((b) => b.categoryId));
  const expenseCategories = categories.filter((c) => c.kind === "expense");
  const availableCategories = expenseCategories.filter(
    (c) => !budgetedCategoryIds.has(c.id),
  );

  const totalSpent = budgetsData?.totalSpentMinor ?? 0;
  const totalLimit = budgetsData?.totalLimitMinor ?? 0;
  const overallUtilPct =
    totalLimit > 0 ? Math.round((totalSpent / totalLimit) * 100) : 0;
  const overallTone: "calm" | "warn" | "over" =
    totalSpent > totalLimit ? "over" : overallUtilPct >= 80 ? "warn" : "calm";
  const overallRemaining = totalLimit - totalSpent;

  const breakdownBaseTotal = totalSpent > 0 ? totalSpent : totalLimit;
  const breakdownSorted = [...primaryBudgets].sort((a, b) => {
    const aVal = totalSpent > 0 ? a.spentMinor : a.effectiveLimitMinor;
    const bVal = totalSpent > 0 ? b.spentMinor : b.effectiveLimitMinor;
    return bVal - aVal;
  });
  const topBreakdown = breakdownSorted.slice(0, 4);
  const overflowItems = breakdownSorted.slice(4);
  const breakdownSegments = topBreakdown.map((item, idx) => {
    const valueMinor = totalSpent > 0 ? item.spentMinor : item.effectiveLimitMinor;
    return {
      id: item.id,
      label: item.categoryName,
      valueMinor,
      sharePct:
        breakdownBaseTotal > 0
          ? Math.round((valueMinor / breakdownBaseTotal) * 100)
          : 0,
      tone: SHARE_TONES[idx] ?? "muted",
    };
  });
  if (overflowItems.length > 0) {
    const otherMinor = overflowItems.reduce(
      (sum, item) =>
        sum + (totalSpent > 0 ? item.spentMinor : item.effectiveLimitMinor),
      0,
    );
    breakdownSegments.push({
      id: "other-budgets",
      label: `Other (${overflowItems.length})`,
      valueMinor: otherMinor,
      sharePct:
        breakdownBaseTotal > 0
          ? Math.round((otherMinor / breakdownBaseTotal) * 100)
          : 0,
      tone: "muted",
    });
  }

  const startEdit = (budget: Budget): void => {
    setError(null);
    setEditError(null);
    setEditLimitInvalid(false);
    setNotice(null);
    setConfirmDeleteId(null);
    setEditingId(budget.id);
    setEditLimit(minorToPlainDecimal(budget.limitMinor, budget.currency));
    setEditRollover(budget.rollover);
  };

  const handleCreate = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setError(null);
    setLimitInvalid(false);
    setNotice(null);

    const targetCategoryId = categoryId || availableCategories[0]?.id || "";
    if (!targetCategoryId) {
      setError("Create an expense category first in Accounts.");
      return;
    }
    const minor = parseToMinor(limitInput, currency);
    if (minor === null || minor <= 0) {
      const decimals = getCurrencyMinorUnits(currency);
      setError(
        minor === null
          ? `Enter a valid limit with up to ${decimals} decimal place${decimals === 1 ? "" : "s"}.`
          : "Enter a monthly limit greater than zero.",
      );
      setLimitInvalid(true);
      requestAnimationFrame(() => document.getElementById("budget-limit")?.focus());
      return;
    }

    setBusy(true);
    try {
      const res = await createBudget({
        categoryId: targetCategoryId,
        currency,
        month,
        limitMinor: minor,
        rollover,
      });
      setCategoryId("");
      setLimitInput("");
      setLimitInvalid(false);
      setRollover(false);
      setShowAddForm(false);
      setNotice(`Added ${month} budget for "${res.budget.categoryName}".`);
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Could not save budget.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async (budget: Budget): Promise<void> => {
    setError(null);
    setEditError(null);
    setEditLimitInvalid(false);
    setNotice(null);

    const minor = parseToMinor(editLimit, budget.currency);
    if (minor === null || minor <= 0) {
      const decimals = getCurrencyMinorUnits(budget.currency);
      setEditError(
        minor === null
          ? `Enter a valid limit with up to ${decimals} decimal place${decimals === 1 ? "" : "s"}.`
          : "Enter a monthly limit greater than zero.",
      );
      setEditLimitInvalid(true);
      requestAnimationFrame(() =>
        document.getElementById(`edit-budget-${budget.id}`)?.focus(),
      );
      return;
    }

    setBusy(true);
    try {
      await updateBudget(budget.id, {
        limitMinor: minor,
        rollover: editRollover,
      });
      setEditingId(null);
      setEditError(null);
      setEditLimitInvalid(false);
      setNotice(`Updated "${budget.categoryName}" budget.`);
      await onRefresh();
    } catch (err) {
      setEditError(
        err instanceof ApiClientError
          ? err.message
          : "Could not update budget.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (budget: Budget): Promise<void> => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await deleteBudget(budget.id);
      setConfirmDeleteId(null);
      setEditingId((prev) => (prev === budget.id ? null : prev));
      setExitingIds((prev) => {
        const next = new Set(prev);
        next.add(budget.id);
        return next;
      });
      const existingTimer = exitTimersRef.current.get(budget.id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }
      const timerId = window.setTimeout(() => {
        exitTimersRef.current.delete(budget.id);
        setExitingIds((prev) => {
          const next = new Set(prev);
          next.delete(budget.id);
          return next;
        });
        setNotice(`Removed "${budget.categoryName}" budget.`);
        void onRefresh();
      }, MOTION_ROW_EXIT_MS);
      exitTimersRef.current.set(budget.id, timerId);
    } catch (err) {
      setExitingIds((prev) => {
        if (!prev.has(budget.id)) return prev;
        const next = new Set(prev);
        next.delete(budget.id);
        return next;
      });
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not delete budget.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAddStarterCategories = async (): Promise<void> => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      for (const preset of STARTER_CATEGORIES) {
        const exists = categories.some(
          (c) =>
            c.kind === preset.kind &&
            c.name.toLowerCase() === preset.name.toLowerCase(),
        );
        if (!exists) {
          await createCategory(preset);
        }
      }
      setNotice("Added starter categories (Food & Groceries, Bills & Utilities, Transport, Salary).");
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not add starter categories.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="budgets-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1
            id="budgets-heading"
            tabIndex={-1}
            className="text-2xl font-semibold tracking-tight text-foreground focus:outline-none"
          >
            Monthly budgets
          </h1>
          <p className="tabular-mono flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            <span>{month}</span>
            <span>
              {budgetsData && primaryBudgets.length > 0
                ? `${formatMinor(budgetsData.totalSpentMinor, currency, hasForeignBudgets ? { showCode: true } : undefined)} of ${formatMinor(budgetsData.totalLimitMinor, currency, hasForeignBudgets ? { showCode: true } : undefined)} spent`
                : `Limits in ${currency}`}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          {onMonthChange && (
            <div className="min-w-[11rem] space-y-1">
              <span
                id="budget-filter-month-label"
                className="block text-xs text-muted-foreground"
              >
                Month
              </span>
              <Select
                id="budget-filter-month"
                labelId="budget-filter-month-label"
                sheetTitle="Select month"
                value={month}
                options={getMonthSelectOptions(month)}
                onChange={onMonthChange}
              />
            </div>
          )}

          {availableCategories.length > 0 ? (
            <Button
              type="button"
              variant={showAddForm ? "outline" : "primary"}
              size="sm"
              onClick={() => {
                setError(null);
                setLimitInvalid(false);
                if (!categoryId) {
                  setCategoryId(availableCategories[0]?.id ?? "");
                }
                setShowAddForm((prev) => !prev);
              }}
            >
              <Plus className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
              {showAddForm ? "Close" : "Add budget"}
            </Button>
          ) : expenseCategories.length === 0 ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => void handleAddStarterCategories()}
              >
                Add starter categories
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onGoToAccounts}
              >
                Create custom category
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      {/* 2-column summary dashboard: Hatched limit bar + Cost breakdown */}
      {budgetsData && primaryBudgets.length > 0 && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="panel-container space-y-4 rounded-lg border border-border bg-surface p-5">
            <div className="space-y-0.5">
              <h2 className="text-sm font-medium text-foreground">
                Overall monthly limit
              </h2>
              <p className="tabular-mono text-2xl font-semibold text-foreground">
                {overallUtilPct}%
              </p>
            </div>
            <HatchedLimitBar
              spentMinor={totalSpent}
              limitMinor={totalLimit}
              utilizationPct={overallUtilPct}
              tone={overallTone}
              ariaLabel={`Combined monthly budget utilization ${overallUtilPct} percent`}
              leftLabel={`${formatMinor(totalSpent, currency, hasForeignBudgets ? { showCode: true } : undefined)} spent`}
              rightLabel={
                overallRemaining < 0
                  ? `${formatMinor(Math.abs(overallRemaining), currency, hasForeignBudgets ? { showCode: true } : undefined)} over ${formatMinor(totalLimit, currency, hasForeignBudgets ? { showCode: true } : undefined)}`
                  : `${formatMinor(overallRemaining, currency, hasForeignBudgets ? { showCode: true } : undefined)} left of ${formatMinor(totalLimit, currency, hasForeignBudgets ? { showCode: true } : undefined)}`
              }
            />
          </div>

          <div className="panel-container space-y-4 rounded-lg border border-border bg-surface p-5">
            <div className="space-y-0.5">
              <h2 className="text-sm font-medium text-foreground">
                {totalSpent > 0 ? "Category spending share" : "Planned allocation share"}
              </h2>
              <p className="text-xs text-muted-foreground">
                {totalSpent > 0
                  ? `Share of ${formatMinor(totalSpent, currency, hasForeignBudgets ? { showCode: true } : undefined)} spent across ${primaryBudgets.length} ${primaryBudgets.length === 1 ? "category" : "categories"}`
                  : `Share of ${formatMinor(totalLimit, currency, hasForeignBudgets ? { showCode: true } : undefined)} budgeted (no spend logged yet)`}
                {hasForeignBudgets ? ` (${currency} budgets only)` : ""}
              </p>
            </div>
            <SegmentedShareBar
              currency={currency}
              segments={breakdownSegments}
              ariaLabel={`Category breakdown across ${primaryBudgets.length} ${currency} budgets`}
            />
          </div>
        </div>
      )}

      {hasForeignBudgets && (
        <div
          aria-label="Other currency budget totals"
          className="rounded-lg border border-border bg-surface px-5 py-4"
        >
          <p className="text-xs font-medium text-muted-foreground">
            Tracked separately (not combined with {currency} totals)
          </p>
          <dl className="mt-2.5 divide-y divide-border">
            {foreignCurrencyTotals.map(([foreignCurrency, totals]) => {
              const remaining = totals.limitMinor - totals.spentMinor;
              const isOver = remaining < 0;
              return (
                <div
                  key={foreignCurrency}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0"
                >
                  <dt className="text-sm font-medium text-foreground">
                    <span>{foreignCurrency}</span>{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({totals.count} {totals.count === 1 ? "budget" : "budgets"})
                    </span>
                  </dt>
                  <dd className="tabular-mono flex flex-wrap items-baseline gap-x-3 text-xs text-muted-foreground">
                    <span>
                      {formatMinor(totals.spentMinor, foreignCurrency, { showCode: true })} of{" "}
                      {formatMinor(totals.limitMinor, foreignCurrency, { showCode: true })} spent
                    </span>
                    <span className={isOver ? "font-medium text-destructive" : "text-foreground"}>
                      {isOver
                        ? `${formatMinor(Math.abs(remaining), foreignCurrency, { showCode: true })} over`
                        : `${formatMinor(remaining, foreignCurrency, { showCode: true })} left`}
                    </span>
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
      )}

      {error && (
        <p
          id="budgets-error"
          role="alert"
          className="border-l-2 border-destructive pl-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      {notice && (
        <p
          role="status"
          className="border-l-2 border-primary pl-3 text-sm text-foreground"
        >
          {notice}
        </p>
      )}

      {showAddForm && (
        <form
          onSubmit={handleCreate}
          noValidate
          className="reveal-discrete space-y-4 rounded-lg border border-border bg-surface p-5"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <span
                id="budget-category-label"
                className="block text-sm font-medium text-foreground"
              >
                Expense category
              </span>
              <Select
                id="budget-category"
                labelId="budget-category-label"
                sheetTitle="Select expense category"
                value={categoryId || availableCategories[0]?.id || ""}
                options={availableCategories.map((cat) => ({
                  value: cat.id,
                  label: cat.name,
                }))}
                onChange={setCategoryId}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="budget-limit"
                className="block text-sm font-medium text-foreground"
              >
                Monthly limit ({currency})
              </label>
              <Input
                id="budget-limit"
                type="text"
                inputMode={getAmountInputMode(currency, false)}
                aria-invalid={limitInvalid || undefined}
                aria-describedby={limitInvalid && error ? "budgets-error" : undefined}
                placeholder={
                  getCurrencyMinorUnits(currency) === 0 ? "15000" : "5000.00"
                }
                className="tabular-mono"
                value={limitInput}
                onChange={(e) => {
                  setLimitInput(e.target.value);
                  if (limitInvalid) {
                    setLimitInvalid(false);
                    setError(null);
                  }
                }}
                required
              />
            </div>
          </div>

          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-xs text-foreground">
            <input
              type="checkbox"
              checked={rollover}
              onChange={(e) => setRollover(e.target.checked)}
              className="h-4 w-4 accent-primary"
            />
            <span>Carry over unspent balance from the previous month only</span>
          </label>

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setShowAddForm(false);
                setLimitInvalid(false);
                setError(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save budget"}
            </Button>
          </div>
        </form>
      )}

      {loading && budgets.length === 0 ? (
        <BudgetsSkeleton />
      ) : budgets.length === 0 ? (
        <div className="space-y-1 rounded-lg border border-border bg-surface p-6">
          <p className="text-sm font-medium text-foreground">
            No budgets set for {month}
          </p>
          <p className="text-xs text-muted-foreground">
            {expenseCategories.length === 0
              ? "Add starter categories above (or create a custom category in Accounts), then set a monthly spending target."
              : "Set a monthly limit on any expense category to track progress here."}
          </p>
        </div>
      ) : (
        <ul
          className={`divide-y divide-border rounded-lg border border-border bg-surface px-5${
            revealAfterSkeleton ? " motion-content-fade" : ""
          }`}
        >
          {budgets.map((budget) => {
            const isOver = budget.remainingMinor < 0;
            const isNear = !isOver && budget.utilizationPct >= 80;
            const tone: "calm" | "warn" | "over" = isOver
              ? "over"
              : isNear
                ? "warn"
                : "calm";
            const clampedPct = Math.min(100, Math.max(0, Math.round(budget.utilizationPct)));
            const isEditing = editingId === budget.id;
            const isConfirmingDelete = confirmDeleteId === budget.id;
            const showBudgetCode = hasForeignBudgets || budget.currency !== currency;
            const moneyOpts = showBudgetCode ? { showCode: true } : undefined;

            return (
              <li
                key={budget.id}
                data-exiting={exitingIds.has(budget.id) ? "true" : undefined}
                className="motion-row-exit space-y-2.5 py-4"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-x-2 font-medium text-foreground">
                      <span>{budget.categoryName}</span>
                      {budget.currency !== currency && (
                        <span className="tabular-mono text-xs font-normal text-muted-foreground">
                          Tracked separately in {budget.currency}
                        </span>
                      )}
                      {budget.rollover && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                          Rollover
                        </span>
                      )}
                    </p>
                    <p className="tabular-mono text-xs text-muted-foreground">
                      {formatMinor(budget.spentMinor, budget.currency, moneyOpts)} of{" "}
                      {formatMinor(budget.effectiveLimitMinor, budget.currency, moneyOpts)}
                      {budget.carryoverMinor > 0
                        ? ` (+${formatMinor(budget.carryoverMinor, budget.currency, moneyOpts)} carried over)`
                        : ""}
                    </p>
                  </div>

                  <p
                    className={`tabular-mono flex items-baseline gap-x-2 text-sm font-medium ${
                      isOver
                        ? "text-destructive"
                        : isNear
                          ? "text-warning"
                          : "text-foreground"
                    }`}
                  >
                    <span>
                      {isOver
                        ? `${formatMinor(Math.abs(budget.remainingMinor), budget.currency, moneyOpts)} over`
                        : `${formatMinor(budget.remainingMinor, budget.currency, moneyOpts)} left`}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {budget.utilizationPct}%
                    </span>
                  </p>
                </div>

                <div
                  role="progressbar"
                  aria-valuenow={Math.max(0, Math.round(budget.utilizationPct))}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${budget.categoryName} budget utilization ${budget.utilizationPct} percent`}
                  className="h-2 w-full overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className={`motion-data h-full w-full rounded-full ${HATCHED_TONE_CLASSES[tone]}`}
                    style={{ transform: `translateX(${clampedPct - 100}%)` }}
                  />
                </div>

                {!isEditing ? (
                  <div className="flex flex-wrap items-center justify-end gap-1">
                    {isConfirmingDelete ? (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          className="border-destructive text-destructive"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleDelete(budget)}
                        >
                          Confirm delete
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => startEdit(budget)}
                        >
                          <Pencil className="h-3.5 w-3.5" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          aria-label={`Delete ${budget.categoryName} budget`}
                          onClick={() => setConfirmDeleteId(budget.id)}
                        >
                          <Trash2
                            className="h-3.5 w-3.5 text-muted-foreground"
                            strokeWidth={ICON_STROKE_WIDTH}
                            aria-hidden="true"
                          />
                        </Button>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="reveal-discrete space-y-3 border-l-2 border-primary bg-background p-3">
                    {editError && (
                      <p
                        id={`edit-budget-error-${budget.id}`}
                        role="alert"
                        className="border-l-2 border-destructive pl-3 text-xs text-destructive"
                      >
                        {editError}
                      </p>
                    )}
                    <div className="space-y-1">
                      <label
                        htmlFor={`edit-budget-${budget.id}`}
                        className="block text-xs font-medium text-foreground"
                      >
                        Base monthly limit ({budget.currency})
                      </label>
                      <Input
                        id={`edit-budget-${budget.id}`}
                        type="text"
                        inputMode={getAmountInputMode(budget.currency, false)}
                        aria-invalid={editLimitInvalid || undefined}
                        aria-describedby={
                          editLimitInvalid && editError
                            ? `edit-budget-error-${budget.id}`
                            : undefined
                        }
                        className="tabular-mono"
                        value={editLimit}
                        onChange={(e) => {
                          setEditLimit(e.target.value);
                          if (editLimitInvalid) {
                            setEditLimitInvalid(false);
                            setEditError(null);
                          }
                        }}
                      />
                    </div>
                    <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-xs text-foreground">
                      <input
                        type="checkbox"
                        checked={editRollover}
                        onChange={(e) => setEditRollover(e.target.checked)}
                        className="h-4 w-4 accent-primary"
                      />
                      <span>Carry over unspent positive balance</span>
                    </label>
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setEditingId(null);
                          setEditError(null);
                          setEditLimitInvalid(false);
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleSaveEdit(budget)}
                      >
                        {busy ? "Saving…" : "Save changes"}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
