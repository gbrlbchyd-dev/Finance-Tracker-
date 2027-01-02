import {
  formatMinor,
  getAmountInputMode,
  getCurrencyMinorUnits,
  minorToPlainDecimal,
  parseToMinor,
  type Account,
  type CashflowSummary,
  type Category,
  type CurrencyCashflowSummary,
  type NonTransferTransactionType,
  type Transaction,
} from "@finance-tracker/shared";
import { ArrowDown, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TransactionEntryForm } from "@/components/ledger/transaction-entry-form";
import { Button } from "@/components/ui/button";
import {
  ICON_STROKE_WIDTH,
  TRANSACTION_TYPE_ICONS,
} from "@/components/ui/icons";
import { InlineNotice } from "@/components/ui/inline-notice";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select, type SelectOption } from "@/components/ui/select";
import { TransactionsSkeleton } from "@/components/ui/skeleton";
import {
  ApiClientError,
  deleteTransaction,
  updateTransaction,
} from "@/lib/api";
import {
  formatTransactionGroupDate,
  getMonthSelectOptions,
} from "@/lib/date";
import { ACCOUNT_TYPE_LABELS } from "@/lib/ledger-constants";
import {
  MOTION_ROW_EXIT_MS,
  MOTION_TAP_DELAY_MS,
  useExitTimer,
} from "@/lib/motion";
import {
  buildDuplicateTransactionIds,
  computeDailyLedgerTotals,
  computeLocalSummariesByCurrency,
  computeLocalSummary,
  sortTransactions,
  type TransactionSortMode,
} from "@/lib/transactions-ledger";

export type TypeFilter = "all" | "expense" | "income" | "transfer" | "adjustment";
type SortMode = TransactionSortMode;

const PAGE_SIZE = 30;

const TYPE_FILTER_OPTIONS: ReadonlyArray<{ value: TypeFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "expense", label: "Expenses" },
  { value: "income", label: "Income" },
  { value: "transfer", label: "Transfers" },
  { value: "adjustment", label: "Adjustments" },
];

const SORT_OPTIONS: ReadonlyArray<SelectOption> = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "largest", label: "Largest amount" },
];

const EDIT_TYPE_OPTIONS: ReadonlyArray<SelectOption> = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
  { value: "adjustment", label: "Adjustment" },
];

export interface TransactionsViewProps {
  defaultCurrency: string;
  month: string;
  filterAccountId: string;
  filterType?: TypeFilter;
  searchQuery?: string;
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  summary: CashflowSummary;
  summariesByCurrency?: CurrencyCashflowSummary[];
  totalCount?: number;
  hasMore?: boolean;
  loading: boolean;
  loadingMore?: boolean;
  onMonthChange: (month: string) => void;
  onFilterAccountChange: (accountId: string) => void;
  onFilterTypeChange?: (type: TypeFilter) => void;
  onSearchQueryChange?: (query: string) => void;
  onDeleted?: (deletedTx: Transaction) => void;
  onLoadMore?: () => Promise<void>;
  onGoToAccounts: () => void;
  onRefresh: () => Promise<void>;
}

export function TransactionsView({
  defaultCurrency,
  month,
  filterAccountId,
  filterType: controlledTypeFilter,
  searchQuery: controlledSearchQuery,
  accounts,
  categories,
  transactions,
  summary,
  summariesByCurrency,
  totalCount,
  hasMore = false,
  loading,
  loadingMore = false,
  onMonthChange,
  onFilterAccountChange,
  onFilterTypeChange,
  onSearchQueryChange,
  onDeleted,
  onLoadMore,
  onGoToAccounts,
  onRefresh,
}: TransactionsViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [localTypeFilter, setLocalTypeFilter] = useState<TypeFilter>("all");
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const typeFilter = controlledTypeFilter ?? localTypeFilter;
  const searchQuery = controlledSearchQuery ?? localSearchQuery;
  const serverFiltered = Boolean(onFilterTypeChange || onSearchQueryChange);
  const setTypeFilter = (next: TypeFilter): void => {
    setLocalTypeFilter(next);
    onFilterTypeChange?.(next);
  };
  const setSearchQuery = (next: string): void => {
    setLocalSearchQuery(next);
    onSearchQueryChange?.(next);
  };
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [sortAnimateKey, setSortAnimateKey] = useState(0);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [exitingTxIds, setExitingTxIds] = useState<Set<string>>(() => new Set());
  const [tappedTxId, setTappedTxId] = useState<string | null>(null);
  const [editingTxId, setEditingTxId] = useState<string | null>(null);
  const [editType, setEditType] = useState<NonTransferTransactionType>("expense");
  const [editAccountId, setEditAccountId] = useState("");
  const [editCategoryId, setEditCategoryId] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editOccurredOn, setEditOccurredOn] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [editAmountInvalid, setEditAmountInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const exitTimersRef = useRef<Map<string, number>>(new Map());
  const tapTimer = useExitTimer();
  const hadSkeletonRef = useRef(loading && transactions.length === 0);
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
    if (loading && transactions.length === 0) {
      hadSkeletonRef.current = true;
    } else if (!loading && hadSkeletonRef.current) {
      hadSkeletonRef.current = false;
      setRevealAfterSkeleton(true);
    }
  }, [loading, transactions.length]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [month, filterAccountId, typeFilter, searchQuery, sortMode]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isFiltered = typeFilter !== "all" || normalizedQuery.length > 0;
  // When server-side filtering is wired, `transactions` and `summary` already reflect
  // the full month on PostgreSQL; keep instant client fallback for standalone renders.
  const filteredTransactions = serverFiltered
    ? transactions
    : transactions.filter((tx) => {
        if (typeFilter === "transfer") {
          if (tx.type !== "transfer_in" && tx.type !== "transfer_out") return false;
        } else if (typeFilter !== "all" && tx.type !== typeFilter) {
          return false;
        }
        if (normalizedQuery.length > 0) {
          const haystack = `${tx.note ?? ""} ${tx.categoryName ?? ""} ${tx.accountName}`.toLowerCase();
          if (!haystack.includes(normalizedQuery)) return false;
        }
        return true;
      });

  const summaryCurrency =
    (filterAccountId
      ? accounts.find((a) => a.id === filterAccountId)?.currency
      : undefined) ?? defaultCurrency;
  const hasActiveFilters = isFiltered || Boolean(filterAccountId);
  const monthOptions: ReadonlyArray<SelectOption> = getMonthSelectOptions(month);
  const accountFilterOptions: ReadonlyArray<SelectOption> = [
    { value: "", label: "All accounts" },
    ...accounts.map((acc) => ({
      value: acc.id,
      label: acc.name,
      meta: [ACCOUNT_TYPE_LABELS[acc.type], acc.currency],
      note: acc.isLiquid ? undefined : "Excluded",
    })),
  ];
  const displayedSummaries: CurrencyCashflowSummary[] = (() => {
    const raw =
      serverFiltered && summariesByCurrency && summariesByCurrency.length > 0
        ? summariesByCurrency
        : !isFiltered && summariesByCurrency && summariesByCurrency.length > 0
          ? summariesByCurrency
          : computeLocalSummariesByCurrency(filteredTransactions);
    if (raw.length === 0) {
      const single =
        isFiltered && !serverFiltered
          ? computeLocalSummary(filteredTransactions, summaryCurrency)
          : summary;
      return [{ currency: summaryCurrency, ...single }];
    }
    return [...raw].sort((a, b) => {
      if (a.currency === summaryCurrency && b.currency !== summaryCurrency) return -1;
      if (b.currency === summaryCurrency && a.currency !== summaryCurrency) return 1;
      return a.currency.localeCompare(b.currency);
    });
  })();
  const otherTxCurrencies = Array.from(
    new Set([
      ...displayedSummaries
        .map((item) => item.currency)
        .filter((code) => code !== summaryCurrency),
      ...transactions
        .map((tx) => tx.accountCurrency)
        .filter((code) => code !== summaryCurrency),
    ]),
  ).sort((a, b) => a.localeCompare(b));
  const hasMixedCurrencies = !filterAccountId && otherTxCurrencies.length > 0;
  const displayedSummary: CashflowSummary =
    displayedSummaries.find((item) => item.currency === summaryCurrency) ??
    (isFiltered && !serverFiltered
      ? computeLocalSummary(filteredTransactions, summaryCurrency)
      : summary);

  const duplicateIds = buildDuplicateTransactionIds(filteredTransactions);
  const dailyTotalsByDate = computeDailyLedgerTotals(
    filteredTransactions,
    summaryCurrency,
  );
  const sortedTransactions = sortTransactions(
    filteredTransactions,
    sortMode,
    summaryCurrency,
  );

  const visibleTransactions = sortedTransactions.slice(0, visibleCount);
  const groupedByDate = new Map<string, Transaction[]>();
  for (const tx of visibleTransactions) {
    const existing = groupedByDate.get(tx.occurredOn);
    if (existing) {
      existing.push(tx);
    } else {
      groupedByDate.set(tx.occurredOn, [tx]);
    }
  }
  const dateGroups = Array.from(groupedByDate.entries()).map(
    ([date, items]) => {
      const total = dailyTotalsByDate.get(date) ?? {
        netMinor: 0,
        netByCurrency: {},
        hasCashflow: false,
        hasTransfer: false,
        hasOtherCurrency: false,
      };
      return {
        date,
        label: formatTransactionGroupDate(date),
        items,
        ...total,
      };
    },
  );

  const handleDelete = async (id: string): Promise<void> => {
    const target = transactions.find((tx) => tx.id === id);
    setBusy(true);
    setError(null);
    setEditError(null);
    setEditAmountInvalid(false);
    try {
      await deleteTransaction(id);
      setConfirmDeleteId(null);
      setEditingTxId((prev) => (prev === id ? null : prev));
      setExitingTxIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      const existingTimer = exitTimersRef.current.get(id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }
      const timerId = window.setTimeout(() => {
        exitTimersRef.current.delete(id);
        setExitingTxIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        if (target) {
          onDeleted?.(target);
        }
        void onRefresh();
      }, MOTION_ROW_EXIT_MS);
      exitTimersRef.current.set(id, timerId);
    } catch (err) {
      setExitingTxIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setEditError(
        err instanceof ApiClientError
          ? err.message
          : "Could not delete entry.",
      );
    } finally {
      setBusy(false);
    }
  };

  const openEditTx = (tx: Transaction): void => {
    setError(null);
    setEditError(null);
    setEditAmountInvalid(false);
    setConfirmDeleteId(null);
    if (editingTxId === tx.id) {
      setEditingTxId(null);
      return;
    }
    setEditingTxId(tx.id);
    if (tx.type === "income" || tx.type === "expense" || tx.type === "adjustment") {
      setEditType(tx.type);
    } else {
      setEditType("expense");
    }
    setEditAccountId(tx.accountId);
    setEditCategoryId(tx.categoryId ?? "");
    setEditAmount(minorToPlainDecimal(tx.amountMinor, tx.accountCurrency));
    setEditOccurredOn(tx.occurredOn);
    setEditNote(tx.note ?? "");
  };

  const handleMobileRowTap = (tx: Transaction): void => {
    if (busy || exitingTxIds.has(tx.id)) {
      return;
    }
    setTappedTxId(tx.id);
    tapTimer.schedule(MOTION_TAP_DELAY_MS, () => {
      setTappedTxId((prev) => (prev === tx.id ? null : prev));
      openEditTx(tx);
    });
  };

  const handleSaveEdit = async (tx: Transaction): Promise<void> => {
    setError(null);
    setEditError(null);
    setEditAmountInvalid(false);
    const isTransfer = tx.type === "transfer_in" || tx.type === "transfer_out";
    const targetCurrency = isTransfer
      ? tx.accountCurrency
      : accounts.find((a) => a.id === editAccountId)?.currency ?? tx.accountCurrency;
    const minor = parseToMinor(editAmount, targetCurrency);
    if (minor === null) {
      const decimals = getCurrencyMinorUnits(targetCurrency);
      setEditError(
        `Enter a valid amount with up to ${decimals} decimal place${decimals === 1 ? "" : "s"}.`,
      );
      setEditAmountInvalid(true);
      requestAnimationFrame(() =>
        document.getElementById(`edit-tx-amount-${tx.id}`)?.focus(),
      );
      return;
    }

    if (isTransfer && minor <= 0) {
      setEditError("Enter a transfer amount greater than zero.");
      setEditAmountInvalid(true);
      requestAnimationFrame(() =>
        document.getElementById(`edit-tx-amount-${tx.id}`)?.focus(),
      );
      return;
    }
    if (!isTransfer && (editType === "adjustment" ? minor === 0 : minor <= 0)) {
      setEditError(
        editType === "adjustment"
          ? "Enter a non-zero signed adjustment amount."
          : "Enter an amount greater than zero.",
      );
      setEditAmountInvalid(true);
      requestAnimationFrame(() =>
        document.getElementById(`edit-tx-amount-${tx.id}`)?.focus(),
      );
      return;
    }

    setBusy(true);
    try {
      await updateTransaction(
        tx.id,
        isTransfer
          ? {
              amountMinor: minor,
              occurredOn: editOccurredOn,
              note: editNote.trim() || null,
            }
          : {
              type: editType,
              accountId: editAccountId,
              categoryId:
                (editType === "income" || editType === "expense") &&
                editCategoryId
                  ? editCategoryId
                  : null,
              amountMinor: minor,
              occurredOn: editOccurredOn,
              note: editNote.trim() || null,
            },
      );
      setEditingTxId(null);
      setEditError(null);
      setEditAmountInvalid(false);
      await onRefresh();
    } catch (err) {
      setEditError(
        err instanceof ApiClientError
          ? err.message
          : "Could not update entry.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (accounts.length === 0) {
    return (
      <section className="space-y-3 rounded-lg border border-border bg-surface p-6">
        <div className="space-y-1">
          <h1
            id="transactions-heading"
            tabIndex={-1}
            className="text-xl font-semibold focus:outline-none"
          >
            Add an account first
          </h1>
          <p className="max-w-[52ch] text-sm text-muted-foreground">
            Transactions and transfers belong to your wallets or bank accounts.
          </p>
        </div>
        <Button size="sm" onClick={onGoToAccounts}>
          Go to Accounts
        </Button>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1
            id="transactions-heading"
            tabIndex={-1}
            className="text-2xl font-semibold tracking-tight focus:outline-none"
          >
            Transactions
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Paired transfers move money between wallets without skewing cashflow.
          </p>
        </div>
        <Button
          variant={showForm ? "outline" : "primary"}
          size="sm"
          onClick={() => {
            setShowForm((prev) => !prev);
            setError(null);
          }}
        >
          <Plus className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
          {showForm ? "Close" : "Add transaction"}
        </Button>
      </div>

      <div className="space-y-4 rounded-lg border border-border bg-surface p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <span id="tx-filter-month-label" className="block text-xs text-muted-foreground">
              Month
            </span>
            <Select
              id="tx-filter-month"
              labelId="tx-filter-month-label"
              sheetTitle="Select month"
              value={month}
              options={monthOptions}
              onChange={onMonthChange}
            />
          </div>
          <div className="space-y-1">
            <span id="tx-filter-account-label" className="block text-xs text-muted-foreground">
              Account
            </span>
            <Select
              id="tx-filter-account"
              labelId="tx-filter-account-label"
              sheetTitle="Filter by account"
              value={filterAccountId}
              options={accountFilterOptions}
              onChange={onFilterAccountChange}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="tx-search" className="block text-xs text-muted-foreground">
              Search
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                strokeWidth={ICON_STROKE_WIDTH}
                aria-hidden="true"
              />
              <Input
                id="tx-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Note, category, or wallet…"
                className="pl-9 pr-10"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery("")}
                  className="motion-crisp absolute top-1/2 right-0 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                >
                  <X className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <SegmentedControl
            layout="scroll"
            ariaLabel="Filter transactions by type"
            value={typeFilter}
            options={TYPE_FILTER_OPTIONS}
            onChange={setTypeFilter}
          />

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setTypeFilter("all");
                setSearchQuery("");
                onFilterAccountChange("");
              }}
              className="motion-crisp min-h-11 shrink-0 touch-manipulation px-2 text-xs font-medium text-primary-text underline-offset-4 hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>

        <div className="space-y-2 border-t border-border pt-3">
          {displayedSummaries.length > 1 ? (
            <div className="space-y-3">
              {displayedSummaries.map((groupSummary) => (
                <div
                  key={groupSummary.currency}
                  className="space-y-1.5 border-t border-border pt-2.5 first:border-t-0 first:pt-0"
                >
                  <p className="text-xs font-medium text-foreground">
                    {groupSummary.currency}
                    {groupSummary.currency === summaryCurrency ? " (base)" : ""}
                  </p>
                  <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-4">
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {isFiltered ? "Filtered income" : "Income"}
                      </dt>
                      <dd className="tabular-mono mt-0.5 text-sm font-semibold text-primary-text sm:text-base">
                        {formatMinor(groupSummary.incomeMinor, groupSummary.currency, {
                          showCode: true,
                        })}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {isFiltered ? "Filtered expenses" : "Expenses"}
                      </dt>
                      <dd className="tabular-mono mt-0.5 text-sm font-semibold text-foreground sm:text-base">
                        {formatMinor(groupSummary.expenseMinor, groupSummary.currency, {
                          showCode: true,
                        })}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {isFiltered ? "Filtered net" : "Net"}
                      </dt>
                      <dd
                        className={`tabular-mono mt-0.5 text-sm font-semibold sm:text-base ${
                          groupSummary.netCashflowMinor < 0
                            ? "text-destructive"
                            : "text-foreground"
                        }`}
                      >
                        {formatMinor(groupSummary.netCashflowMinor, groupSummary.currency, {
                          showCode: true,
                        })}
                      </dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
          ) : (
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
              <div>
                <dt className="text-xs text-muted-foreground">
                  {isFiltered ? "Filtered income" : "Income"}
                </dt>
                <dd className="tabular-mono mt-0.5 text-sm font-semibold text-primary-text sm:text-base">
                  {formatMinor(displayedSummary.incomeMinor, summaryCurrency)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {isFiltered ? "Filtered expenses" : "Expenses"}
                </dt>
                <dd className="tabular-mono mt-0.5 text-sm font-semibold text-foreground sm:text-base">
                  {formatMinor(displayedSummary.expenseMinor, summaryCurrency)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {isFiltered ? "Filtered net" : "Net"}
                </dt>
                <dd
                  className={`tabular-mono mt-0.5 text-sm font-semibold sm:text-base ${
                    displayedSummary.netCashflowMinor < 0
                      ? "text-destructive"
                      : "text-foreground"
                  }`}
                >
                  {formatMinor(displayedSummary.netCashflowMinor, summaryCurrency)}
                </dd>
              </div>
            </dl>
          )}
          <p className="text-xs text-muted-foreground">
            {displayedSummaries.length > 1
              ? "Totals are grouped by currency and are never combined."
              : hasMixedCurrencies
                ? `Showing ${summaryCurrency} totals separately from ${otherTxCurrencies.join(", ")}.`
                : filterAccountId
                  ? `Totals in ${summaryCurrency}`
                  : `All accounts totaled in ${summaryCurrency}`}
          </p>
        </div>
      </div>

      {error && <InlineNotice tone="error">{error}</InlineNotice>}

      {showForm && (
        <TransactionEntryForm
          variant="inline"
          defaultCurrency={defaultCurrency}
          accounts={accounts}
          categories={categories}
          initialAccountId={filterAccountId}
          onSaved={async () => {
            setShowForm(false);
            await onRefresh();
          }}
        />
      )}

      {loading && transactions.length === 0 ? (
        <TransactionsSkeleton />
      ) : transactions.length === 0 ? (
        <div className="space-y-3 rounded-lg border border-border bg-surface p-6">
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">
              No transactions for {month}
            </p>
            <p className="text-xs text-muted-foreground">
              Record an expense, income, or transfer to keep your balances current.
            </p>
          </div>
          <Button size="sm" onClick={() => setShowForm(true)}>
            Add transaction
          </Button>
        </div>
      ) : filteredTransactions.length === 0 ? (
        <div className="space-y-3 rounded-lg border border-border bg-surface p-6">
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">
              No matching transactions
            </p>
            <p className="text-xs text-muted-foreground">
              Try clearing your search or choosing another entry type.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setTypeFilter("all");
              setSearchQuery("");
              onFilterAccountChange("");
            }}
          >
            Reset filters
          </Button>
        </div>
      ) : (
        <div
          className={`space-y-3${revealAfterSkeleton ? " motion-content-fade" : ""}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="tabular-mono text-xs text-muted-foreground">
              {hasMore && totalCount !== undefined && totalCount > transactions.length
                ? `${sortedTransactions.length} loaded of ${totalCount} ${totalCount === 1 ? "entry" : "entries"}`
                : `${sortedTransactions.length} ${sortedTransactions.length === 1 ? "entry" : "entries"}`}
            </p>
            <div className="flex items-center gap-2">
              {sortMode === "largest" && hasMixedCurrencies && (
                <span className="text-xs text-muted-foreground">
                  Grouped by currency
                </span>
              )}
              <span id="tx-sort-label" className="sr-only">
                Sort transactions
              </span>
              <div className="min-w-[11.25rem]">
                <Select
                  id="tx-sort"
                  labelId="tx-sort-label"
                  sheetTitle="Sort transactions"
                  value={sortMode}
                  options={SORT_OPTIONS}
                  leadingIcon={
                    <span
                      key={sortAnimateKey}
                      data-dir={sortMode}
                      className={`motion-sort-arrow${sortAnimateKey > 0 ? " motion-sort-arrow-animate" : ""}`}
                    >
                      <ArrowDown className="h-3.5 w-3.5" strokeWidth={ICON_STROKE_WIDTH} />
                    </span>
                  }
                  onChange={(value) => {
                    const next = value as SortMode;
                    if (next !== sortMode) {
                      setSortMode(next);
                      setSortAnimateKey((k) => k + 1);
                    }
                  }}
                />
              </div>
            </div>
          </div>

          <div
            role="region"
            aria-label="Transaction history"
            className="rounded-lg border border-border bg-surface"
          >
            <div
              aria-hidden="true"
              className="hidden rounded-t-lg border-b border-border bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground md:grid md:grid-cols-[minmax(0,1.5fr)_minmax(0,0.9fr)_minmax(0,0.8fr)_minmax(7rem,0.8fr)_4.75rem] md:items-center md:gap-4"
            >
              <span>Entry</span>
              <span>Category</span>
              <span>Account</span>
              <span className="text-right">Amount</span>
              <span className="sr-only">Actions</span>
            </div>

            {dateGroups.map((group, groupIndex) => {
              const currencyEntries = Object.entries(group.netByCurrency).sort(
                ([a], [b]) => {
                  if (a === summaryCurrency && b !== summaryCurrency) return -1;
                  if (b === summaryCurrency && a !== summaryCurrency) return 1;
                  return a.localeCompare(b);
                },
              );
              const dailyHasAnyCashflow = currencyEntries.length > 0;
              const dailyNetText = dailyHasAnyCashflow
                ? currencyEntries
                    .map(([code, net]) => {
                      const prefix = net > 0 ? "+" : "";
                      return `${prefix}${formatMinor(
                        net,
                        code,
                        hasMixedCurrencies ? { showCode: true } : undefined,
                      )}`;
                    })
                    .join("  ")
                : group.hasTransfer
                  ? "Transfers only"
                  : `${summaryCurrency} unchanged`;
              const singleCurrencyEntry =
                currencyEntries.length === 1 ? currencyEntries[0] : undefined;
              const dailyIsPositiveOnly =
                singleCurrencyEntry !== undefined && singleCurrencyEntry[1] > 0;

              return (
                <section
                  key={group.date}
                  aria-labelledby={`tx-group-${group.date}`}
                  className={groupIndex > 0 ? "border-t border-border" : undefined}
                >
                  <div
                    className={`sticky top-[var(--app-header-offset)] z-10 flex items-center justify-between gap-3 border-b border-border bg-muted/95 px-4 py-2 backdrop-blur-sm ${
                      groupIndex === 0 ? "rounded-t-lg md:rounded-none" : ""
                    }`}
                  >
                    <h2
                      id={`tx-group-${group.date}`}
                      className="text-xs font-semibold text-foreground"
                    >
                      {group.label}
                    </h2>
                    <span
                      className={`tabular-mono text-right text-xs font-medium ${
                        !dailyHasAnyCashflow
                          ? "text-muted-foreground"
                          : dailyIsPositiveOnly
                            ? "text-primary-text"
                            : "text-foreground"
                      }`}
                    >
                      {dailyNetText}
                    </span>
                  </div>

                  <ul className="divide-y divide-border">
                    {group.items.map((tx) => {
                      const EntryIcon = TRANSACTION_TYPE_ICONS[tx.type];
                      const isTransfer =
                        tx.type === "transfer_in" || tx.type === "transfer_out";
                      const isAdjustment = tx.type === "adjustment";
                      const signedAmount =
                        tx.type === "expense" || tx.type === "transfer_out"
                          ? -tx.amountMinor
                          : tx.amountMinor;
                      const isConfirming = confirmDeleteId === tx.id;
                      const isEditing = editingTxId === tx.id;
                      const isDuplicate = duplicateIds.has(tx.id);
                      const editCategories = categories.filter((c) =>
                        editType === "income" || editType === "expense"
                          ? c.kind === editType
                          : false,
                      );
                      const editTargetCurrency = isTransfer
                        ? tx.accountCurrency
                        : accounts.find((a) => a.id === editAccountId)?.currency ??
                          tx.accountCurrency;
                      const editAccountOptions: ReadonlyArray<SelectOption> = accounts
                        .filter((acc) => acc.currency === tx.accountCurrency)
                        .map((acc) => ({
                          value: acc.id,
                          label: acc.name,
                          meta: [ACCOUNT_TYPE_LABELS[acc.type], acc.currency],
                          note: acc.isLiquid ? undefined : "Excluded",
                        }));
                      const editCategoryOptions: ReadonlyArray<SelectOption> = [
                        { value: "", label: "Uncategorized" },
                        ...editCategories.map((cat) => ({
                          value: cat.id,
                          label: cat.name,
                        })),
                      ];
                      const categoryLabel = isTransfer
                        ? "Paired transfer"
                        : isAdjustment
                          ? "Adjustment"
                          : tx.categoryName || "Uncategorized";
                      const isUncategorized =
                        !isTransfer && !isAdjustment && !tx.categoryName;
                      const typeFallback =
                        tx.type === "transfer_out"
                          ? "Transfer out"
                          : tx.type === "transfer_in"
                            ? "Transfer in"
                            : tx.type === "income"
                              ? "Income"
                              : tx.type === "expense"
                                ? "Expense"
                                : "Adjustment";
                      const entryLabel =
                        tx.note || tx.categoryName || typeFallback;
                      const amountColorClass =
                        tx.type === "income"
                          ? "text-primary-text"
                          : isTransfer
                            ? "text-muted-foreground"
                            : "text-foreground";
                      const formattedAmount = `${signedAmount > 0 ? "+" : ""}${formatMinor(
                        signedAmount,
                        tx.accountCurrency,
                        hasMixedCurrencies ? { showCode: true } : undefined,
                      )}`;

                      return (
                        <li
                          key={tx.id}
                          data-exiting={exitingTxIds.has(tx.id) ? "true" : undefined}
                          className="motion-row-exit"
                        >
                          {/* Mobile compact 2-line tappable ledger row */}
                          <button
                            type="button"
                            onClick={() => handleMobileRowTap(tx)}
                            disabled={busy}
                            data-tapped={tappedTxId === tx.id ? "true" : undefined}
                            aria-expanded={isEditing}
                            aria-label={`Edit ${entryLabel}`}
                            className="motion-crisp motion-row-tap flex min-h-11 w-full touch-manipulation flex-col gap-0.5 px-4 py-3 text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:hidden"
                          >
                            <span className="flex w-full min-w-0 items-baseline justify-between gap-3">
                              <span className="min-w-0 truncate text-sm font-medium text-foreground">
                                {entryLabel}
                              </span>
                              <span
                                className={`tabular-mono shrink-0 text-sm font-semibold ${amountColorClass}`}
                              >
                                {formattedAmount}
                              </span>
                            </span>
                            <span className="flex w-full min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
                              <span>{tx.accountName}</span>
                              <span
                                className={
                                  isUncategorized
                                    ? "text-muted-foreground/75"
                                    : undefined
                                }
                              >
                                {categoryLabel}
                              </span>
                              {isDuplicate && (
                                <span className="text-muted-foreground/85">
                                  Possible duplicate
                                </span>
                              )}
                            </span>
                          </button>

                          {/* Desktop ledger row */}
                          <div className="motion-crisp group hidden px-4 py-2.5 hover:bg-muted/30 md:grid md:grid-cols-[minmax(0,1.5fr)_minmax(0,0.9fr)_minmax(0,0.8fr)_minmax(7rem,0.8fr)_4.75rem] md:items-center md:gap-4">
                            <div className="flex min-w-0 items-center gap-2">
                              <EntryIcon
                                className="h-4 w-4 shrink-0 text-muted-foreground"
                                strokeWidth={ICON_STROKE_WIDTH}
                                aria-hidden="true"
                              />
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-foreground">
                                  {entryLabel}
                                </p>
                                {isDuplicate && (
                                  <p className="text-xs text-muted-foreground">
                                    Possible duplicate
                                  </p>
                                )}
                              </div>
                            </div>

                            <p
                              className={`min-w-0 truncate text-xs ${
                                isUncategorized
                                  ? "text-muted-foreground/75"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {categoryLabel}
                            </p>

                            <p className="min-w-0 truncate text-xs text-muted-foreground">
                              {tx.accountName}
                            </p>

                            <p
                              className={`tabular-mono whitespace-nowrap text-right text-sm font-semibold ${amountColorClass}`}
                            >
                              {formattedAmount}
                            </p>

                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={() => openEditTx(tx)}
                                disabled={busy}
                                aria-expanded={isEditing}
                                aria-label={`Edit ${entryLabel}`}
                                className="motion-crisp inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring motion-safe:active:scale-[0.98]"
                              >
                                <Pencil
                                  className="h-3.5 w-3.5"
                                  strokeWidth={ICON_STROKE_WIDTH}
                                  aria-hidden="true"
                                />
                                <span>{isEditing ? "Close" : "Edit"}</span>
                              </button>
                            </div>
                          </div>

                          {isEditing && (
                            <div className="reveal-discrete border-t border-border bg-background p-4">
                              <div className="space-y-3 border-l-2 border-primary bg-surface p-4">
                                {isTransfer && (
                                  <p className="text-xs text-muted-foreground">
                                    Updating amount, date, or note updates both sides of this paired transfer.
                                  </p>
                                )}
                                {editError && (
                                  <InlineNotice
                                    id={`edit-tx-error-${tx.id}`}
                                    tone="error"
                                    size="compact"
                                  >
                                    {editError}
                                  </InlineNotice>
                                )}
                                <div className="grid gap-3 sm:grid-cols-2">
                                  {!isTransfer && (
                                    <>
                                      <div className="space-y-1">
                                        <span
                                          id={`edit-tx-type-label-${tx.id}`}
                                          className="block text-xs font-medium text-foreground"
                                        >
                                          Type
                                        </span>
                                        <Select
                                          id={`edit-tx-type-${tx.id}`}
                                          labelId={`edit-tx-type-label-${tx.id}`}
                                          sheetTitle="Entry type"
                                          value={editType}
                                          options={EDIT_TYPE_OPTIONS}
                                          onChange={(value) => {
                                            setEditType(value as NonTransferTransactionType);
                                            setEditCategoryId("");
                                            if (editAmountInvalid) {
                                              setEditAmountInvalid(false);
                                              setEditError(null);
                                            }
                                          }}
                                        />
                                      </div>
                                      <div className="space-y-1">
                                        <span
                                          id={`edit-tx-account-label-${tx.id}`}
                                          className="block text-xs font-medium text-foreground"
                                        >
                                          Account ({tx.accountCurrency})
                                        </span>
                                        <Select
                                          id={`edit-tx-account-${tx.id}`}
                                          labelId={`edit-tx-account-label-${tx.id}`}
                                          sheetTitle={`Account (${tx.accountCurrency})`}
                                          value={editAccountId}
                                          options={editAccountOptions}
                                          onChange={setEditAccountId}
                                        />
                                        {accounts.some(
                                          (acc) =>
                                            acc.currency !== tx.accountCurrency,
                                        ) && (
                                          <p className="text-xs text-muted-foreground">
                                            Only {tx.accountCurrency} accounts can hold this entry.
                                          </p>
                                        )}
                                      </div>
                                    </>
                                  )}

                                  <div className="space-y-1">
                                    <label
                                      htmlFor={`edit-tx-amount-${tx.id}`}
                                      className="block text-xs font-medium text-foreground"
                                    >
                                      Amount ({editTargetCurrency})
                                    </label>
                                    <Input
                                      id={`edit-tx-amount-${tx.id}`}
                                      type="text"
                                      inputMode={getAmountInputMode(
                                        editTargetCurrency,
                                        !isTransfer && editType === "adjustment",
                                      )}
                                      aria-invalid={editAmountInvalid || undefined}
                                      aria-describedby={
                                        editAmountInvalid && editError
                                          ? `edit-tx-error-${tx.id}`
                                          : undefined
                                      }
                                      className="tabular-mono"
                                      value={editAmount}
                                      onChange={(e) => {
                                        setEditAmount(e.target.value);
                                        if (editAmountInvalid) {
                                          setEditAmountInvalid(false);
                                          setEditError(null);
                                        }
                                      }}
                                    />
                                  </div>

                                  <div className="space-y-1">
                                    <label
                                      htmlFor={`edit-tx-date-${tx.id}`}
                                      className="block text-xs font-medium text-foreground"
                                    >
                                      Date
                                    </label>
                                    <Input
                                      id={`edit-tx-date-${tx.id}`}
                                      type="date"
                                      className="tabular-mono"
                                      value={editOccurredOn}
                                      onChange={(e) =>
                                        setEditOccurredOn(e.target.value)
                                      }
                                    />
                                  </div>

                                  {!isTransfer &&
                                    (editType === "income" ||
                                      editType === "expense") && (
                                      <div className="space-y-1">
                                        <span
                                          id={`edit-tx-category-label-${tx.id}`}
                                          className="block text-xs font-medium text-foreground"
                                        >
                                          Category
                                        </span>
                                        <Select
                                          id={`edit-tx-category-${tx.id}`}
                                          labelId={`edit-tx-category-label-${tx.id}`}
                                          sheetTitle="Select category"
                                          value={editCategoryId}
                                          options={editCategoryOptions}
                                          onChange={setEditCategoryId}
                                        />
                                      </div>
                                    )}

                                  <div
                                    className={
                                      !isTransfer &&
                                      (editType === "income" ||
                                        editType === "expense")
                                        ? "space-y-1"
                                        : "space-y-1 sm:col-span-2"
                                    }
                                  >
                                    <label
                                      htmlFor={`edit-tx-note-${tx.id}`}
                                      className="block text-xs font-medium text-foreground"
                                    >
                                      Note
                                    </label>
                                    <Input
                                      id={`edit-tx-note-${tx.id}`}
                                      type="text"
                                      maxLength={500}
                                      value={editNote}
                                      onChange={(e) =>
                                        setEditNote(e.target.value)
                                      }
                                    />
                                  </div>
                                </div>

                                {isConfirming ? (
                                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-destructive-wash p-3">
                                    <span className="text-xs font-medium text-destructive">
                                      {isTransfer
                                        ? "Removes both sides of this paired transfer."
                                        : "Remove this transaction?"}
                                    </span>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => void handleDelete(tx.id)}
                                        disabled={busy}
                                        className="border-destructive text-destructive"
                                      >
                                        Confirm delete
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => setConfirmDeleteId(null)}
                                        disabled={busy}
                                      >
                                        Cancel
                                      </Button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      disabled={busy}
                                      onClick={() => setConfirmDeleteId(tx.id)}
                                      className="text-destructive hover:text-destructive"
                                    >
                                      <Trash2
                                        className="h-3.5 w-3.5"
                                        strokeWidth={ICON_STROKE_WIDTH}
                                        aria-hidden="true"
                                      />
                                      <span>Delete</span>
                                    </Button>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        disabled={busy}
                                        onClick={() => {
                                          setEditingTxId(null);
                                          setConfirmDeleteId(null);
                                          setEditError(null);
                                          setEditAmountInvalid(false);
                                        }}
                                      >
                                        Cancel
                                      </Button>
                                      <Button
                                        type="button"
                                        size="sm"
                                        disabled={busy}
                                        onClick={() => void handleSaveEdit(tx)}
                                      >
                                        {busy ? "Saving…" : "Save changes"}
                                      </Button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>

          {(visibleCount < sortedTransactions.length || (hasMore && onLoadMore)) && (
            <div className="flex flex-col items-center justify-between gap-3 pt-1 sm:flex-row">
              <p className="tabular-mono text-xs text-muted-foreground">
                Showing {visibleTransactions.length} of{" "}
                {hasMore && totalCount !== undefined
                  ? totalCount
                  : sortedTransactions.length}
              </p>
              {visibleCount < sortedTransactions.length ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                >
                  Show more
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loadingMore}
                  onClick={() => {
                    if (onLoadMore) {
                      setVisibleCount((prev) => prev + PAGE_SIZE);
                      void onLoadMore();
                    }
                  }}
                >
                  {loadingMore ? "Loading…" : "Load older entries"}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
