import {
  formatMinor,
  getCurrencyMinorUnits,
  minorToPlainDecimal,
  parseToMinor,
  type Account,
  type CashflowSummary,
  type Category,
  type NonTransferTransactionType,
  type Transaction,
} from "@finance-tracker/shared";
import { Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { Fragment, useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  ICON_STROKE_WIDTH,
  TRANSACTION_TYPE_ICONS,
} from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Select, type SelectOption } from "@/components/ui/select";
import {
  ApiClientError,
  createTransaction,
  createTransfer,
  deleteTransaction,
  updateTransaction,
} from "@/lib/api";
import { getLocalDateIso, getMonthSelectOptions } from "@/lib/date";

type EntryMode = NonTransferTransactionType | "transfer";
type TypeFilter = "all" | "expense" | "income" | "transfer" | "adjustment";

const TYPE_FILTER_OPTIONS: ReadonlyArray<{ value: TypeFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "expense", label: "Expenses" },
  { value: "income", label: "Income" },
  { value: "transfer", label: "Transfers" },
  { value: "adjustment", label: "Adjustments" },
];

const ACCOUNT_TYPE_LABELS: Record<Account["type"], string> = {
  e_wallet: "E-wallet",
  bank: "Bank",
  cash: "Cash",
  savings: "Savings",
  credit: "Credit card",
  other: "Other",
};

const SELECT_CLASS =
  "motion-crisp min-h-11 w-full rounded-md border border-border-control bg-surface px-3 py-2 text-base text-foreground";

const getTodayIso = getLocalDateIso;

export interface TransactionsViewProps {
  defaultCurrency: string;
  month: string;
  filterAccountId: string;
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  summary: CashflowSummary;
  loading: boolean;
  openFormTrigger?: number;
  onMonthChange: (month: string) => void;
  onFilterAccountChange: (accountId: string) => void;
  onGoToAccounts: () => void;
  onRefresh: () => Promise<void>;
}

export function TransactionsView({
  defaultCurrency,
  month,
  filterAccountId,
  accounts,
  categories,
  transactions,
  summary,
  loading,
  openFormTrigger,
  onMonthChange,
  onFilterAccountChange,
  onGoToAccounts,
  onRefresh,
}: TransactionsViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [mode, setMode] = useState<EntryMode>("expense");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [toAccountId, setToAccountId] = useState(accounts[1]?.id ?? "");
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const [occurredOn, setOccurredOn] = useState(() => getTodayIso());
  const [note, setNote] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingTxId, setEditingTxId] = useState<string | null>(null);
  const [editType, setEditType] = useState<NonTransferTransactionType>("expense");
  const [editAccountId, setEditAccountId] = useState("");
  const [editCategoryId, setEditCategoryId] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editOccurredOn, setEditOccurredOn] = useState("");
  const [editNote, setEditNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (openFormTrigger && openFormTrigger > 0) {
      setShowForm(true);
    }
  }, [openFormTrigger]);

  useEffect(() => {
    if (accounts.length === 0) {
      setAccountId("");
      setToAccountId("");
      return;
    }
    if (!accountId || !accounts.some((a) => a.id === accountId)) {
      setAccountId(accounts[0]?.id ?? "");
    }
    if (!toAccountId || !accounts.some((a) => a.id === toAccountId)) {
      setToAccountId(accounts[1]?.id ?? accounts[0]?.id ?? "");
    }
  }, [accounts, accountId, toAccountId]);

  const selectedAccount =
    accounts.find((a) => a.id === (accountId || accounts[0]?.id)) ?? accounts[0];
  const entryCurrency = selectedAccount?.currency ?? defaultCurrency;
  const availableCategories = categories.filter((c) =>
    mode === "income" || mode === "expense" ? c.kind === mode : false,
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isFiltered = typeFilter !== "all" || normalizedQuery.length > 0;
  const filteredTransactions = transactions.filter((tx) => {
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
  const otherTxCurrencies = Array.from(
    new Set(
      transactions
        .map((tx) => tx.accountCurrency)
        .filter((code) => code !== summaryCurrency),
    ),
  );
  const hasMixedCurrencies = !filterAccountId && otherTxCurrencies.length > 0;
  const displayedSummary: CashflowSummary = isFiltered
    ? filteredTransactions.reduce<CashflowSummary>(
        (acc, tx) => {
          if (tx.accountCurrency !== summaryCurrency) return acc;
          if (tx.type === "income") {
            acc.incomeMinor += tx.amountMinor;
            acc.netCashflowMinor += tx.amountMinor;
          } else if (tx.type === "expense") {
            acc.expenseMinor += tx.amountMinor;
            acc.netCashflowMinor -= tx.amountMinor;
          } else if (tx.type === "adjustment") {
            acc.adjustmentMinor += tx.amountMinor;
            acc.netCashflowMinor += tx.amountMinor;
          }
          return acc;
        },
        {
          incomeMinor: 0,
          expenseMinor: 0,
          adjustmentMinor: 0,
          netCashflowMinor: 0,
        },
      )
    : summary;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);

    const effectiveFromId = accountId || accounts[0]?.id || "";
    if (!effectiveFromId) {
      setError("Add an account before logging transactions.");
      return;
    }

    const minor = parseToMinor(amount, entryCurrency);
    if (minor === null) {
      const decimals = getCurrencyMinorUnits(entryCurrency);
      setError(
        `Enter a valid amount with up to ${decimals} decimal place${decimals === 1 ? "" : "s"}.`,
      );
      return;
    }

    setBusy(true);
    try {
      if (mode === "transfer") {
        const effectiveToId = toAccountId || accounts[1]?.id || "";
        if (!effectiveToId || effectiveToId === effectiveFromId) {
          setError("Choose two different accounts for a transfer.");
          setBusy(false);
          return;
        }
        if (minor <= 0) {
          setError("Enter a transfer amount greater than zero.");
          setBusy(false);
          return;
        }
        await createTransfer({
          fromAccountId: effectiveFromId,
          toAccountId: effectiveToId,
          amountMinor: minor,
          occurredOn,
          note: note.trim() || null,
        });
      } else {
        if (mode === "adjustment" ? minor === 0 : minor <= 0) {
          setError(
            mode === "adjustment"
              ? "Enter a non-zero signed adjustment amount."
              : "Enter an amount greater than zero.",
          );
          setBusy(false);
          return;
        }
        await createTransaction({
          accountId: effectiveFromId,
          categoryId:
            (mode === "income" || mode === "expense") && categoryId
              ? categoryId
              : null,
          type: mode,
          amountMinor: minor,
          occurredOn,
          note: note.trim() || null,
        });
      }

      setAmount("");
      setNote("");
      setCategoryId("");
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not save entry. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await deleteTransaction(id);
      setConfirmDeleteId(null);
      await onRefresh();
    } catch (err) {
      setError(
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
    setConfirmDeleteId(null);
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

  const handleSaveEdit = async (tx: Transaction): Promise<void> => {
    setError(null);
    const isTransfer = tx.type === "transfer_in" || tx.type === "transfer_out";
    const targetCurrency = isTransfer
      ? tx.accountCurrency
      : accounts.find((a) => a.id === editAccountId)?.currency ?? tx.accountCurrency;
    const minor = parseToMinor(editAmount, targetCurrency);
    if (minor === null) {
      const decimals = getCurrencyMinorUnits(targetCurrency);
      setError(
        `Enter a valid amount with up to ${decimals} decimal place${decimals === 1 ? "" : "s"}.`,
      );
      return;
    }

    if (isTransfer && minor <= 0) {
      setError("Enter a transfer amount greater than zero.");
      return;
    }
    if (!isTransfer && (editType === "adjustment" ? minor === 0 : minor <= 0)) {
      setError(
        editType === "adjustment"
          ? "Enter a non-zero signed adjustment amount."
          : "Enter an amount greater than zero.",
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
      await onRefresh();
    } catch (err) {
      setError(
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
      <section className="space-y-4 border-t border-b border-border py-10 text-center">
        <h1
          id="transactions-heading"
          tabIndex={-1}
          className="text-xl font-semibold focus:outline-none"
        >
          Add an account first
        </h1>
        <p className="mx-auto max-w-[44ch] text-sm text-muted-foreground">
          Transactions and transfers belong to your wallets or bank accounts.
        </p>
        <Button onClick={onGoToAccounts}>Go to Accounts</Button>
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
          <Plus className="h-4 w-4" aria-hidden="true" />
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
          <div
            role="group"
            aria-label="Filter transactions by type"
            className="flex flex-wrap gap-2"
          >
            {TYPE_FILTER_OPTIONS.map((option) => {
              const active = typeFilter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTypeFilter(option.value)}
                  className={
                    active
                      ? "motion-crisp min-h-11 touch-manipulation rounded-md border border-primary bg-primary px-3 text-xs font-medium text-primary-foreground"
                      : "motion-crisp min-h-11 touch-manipulation rounded-md border border-border-control bg-background px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                  }
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setTypeFilter("all");
                setSearchQuery("");
                onFilterAccountChange("");
              }}
              className="min-h-11 shrink-0 touch-manipulation px-2 text-xs font-medium text-primary-text underline-offset-4 hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>

        <div className="space-y-2 border-t border-border pt-3">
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
          <p className="text-xs text-muted-foreground">
            {hasMixedCurrencies
              ? `Totals reflect ${summaryCurrency} entries only. Select an account to view ${otherTxCurrencies.join(", ")}.`
              : filterAccountId
                ? `Totals in ${summaryCurrency}`
                : `All accounts totaled in ${summaryCurrency}`}
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} noValidate className="space-y-4 border-b border-border pb-6">
          <div className="grid grid-cols-2 gap-1 border-b border-border sm:grid-cols-4" role="group" aria-label="Entry type">
            {(
              [
                { value: "expense", label: "Expense" },
                { value: "income", label: "Income" },
                { value: "transfer", label: "Transfer" },
                { value: "adjustment", label: "Adjustment" },
              ] as const
            ).map((item) => (
              <button
                key={item.value}
                type="button"
                aria-pressed={mode === item.value}
                onClick={() => {
                  setMode(item.value);
                  setCategoryId("");
                  setError(null);
                }}
                className={
                  mode === item.value
                    ? "motion-crisp min-h-11 border-b-2 border-primary pb-2 text-sm font-medium text-foreground"
                    : "motion-crisp min-h-11 border-b-2 border-transparent pb-2 text-sm font-medium text-muted-foreground hover:text-foreground"
                }
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="tx-account" className="block text-sm font-medium">
                {mode === "transfer" ? "From account" : "Account"}
              </label>
              <select
                id="tx-account"
                value={accountId || accounts[0]?.id || ""}
                onChange={(e) => setAccountId(e.target.value)}
                className={SELECT_CLASS}
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.currency})
                  </option>
                ))}
              </select>
            </div>

            {mode === "transfer" ? (
              <div className="space-y-1.5">
                <label htmlFor="tx-to-account" className="block text-sm font-medium">
                  To account
                </label>
                <select
                  id="tx-to-account"
                  value={toAccountId || accounts[1]?.id || ""}
                  onChange={(e) => setToAccountId(e.target.value)}
                  className={SELECT_CLASS}
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({acc.currency})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              (mode === "income" || mode === "expense") && (
                <div className="space-y-1.5">
                  <label htmlFor="tx-category" className="block text-sm font-medium">
                    Category (optional)
                  </label>
                  <select
                    id="tx-category"
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className={SELECT_CLASS}
                  >
                    <option value="">Uncategorized</option>
                    {availableCategories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
              )
            )}

            <div className="space-y-1.5">
              <label htmlFor="tx-amount" className="block text-sm font-medium">
                Amount ({entryCurrency})
              </label>
              <Input
                id="tx-amount"
                type="text"
                inputMode="decimal"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={mode === "adjustment" ? "-50.00 or 50.00" : "0.00"}
                className="tabular-mono"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="tx-date" className="block text-sm font-medium">
                Date
              </label>
              <Input
                id="tx-date"
                type="date"
                required
                value={occurredOn}
                onChange={(e) => setOccurredOn(e.target.value)}
                className="tabular-mono"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="tx-note" className="block text-sm font-medium">
              Note (optional)
            </label>
            <Input
              id="tx-note"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Coffee, salary, wallet top-up…"
            />
          </div>

          <Button type="submit" className="w-full sm:w-auto" disabled={busy}>
            {busy
              ? "Saving…"
              : mode === "transfer"
                ? "Record paired transfer"
                : "Save transaction"}
          </Button>
        </form>
      )}

      {loading && transactions.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">Loading transactions…</p>
      ) : transactions.length === 0 ? (
        <div className="space-y-3 rounded-lg border border-border bg-surface py-10 text-center">
          <p className="text-sm font-medium text-foreground">
            No transactions for {month}.
          </p>
          <p className="text-sm text-muted-foreground">
            Record an expense, income, or transfer to keep your balances current.
          </p>
          <Button size="sm" onClick={() => setShowForm(true)}>
            Add transaction
          </Button>
        </div>
      ) : filteredTransactions.length === 0 ? (
        <div className="space-y-3 rounded-lg border border-border bg-surface py-10 text-center">
          <p className="text-sm font-medium text-foreground">
            No matching transactions.
          </p>
          <p className="text-sm text-muted-foreground">
            Try clearing your search or choosing another entry type.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setTypeFilter("all");
              setSearchQuery("");
            }}
          >
            Reset filters
          </Button>
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label="Transaction history"
          className="ledger-table-container overflow-x-auto rounded-lg border border-border bg-surface"
        >
          <table className="ledger-table w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                <th scope="col" className="px-4 py-3">Date</th>
                <th scope="col" className="px-4 py-3">Entry</th>
                <th scope="col" className="px-4 py-3">Account</th>
                <th scope="col" className="px-4 py-3 text-right">Amount</th>
                <th scope="col" className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredTransactions.map((tx) => {
                const EntryIcon = TRANSACTION_TYPE_ICONS[tx.type];
                const isTransfer =
                  tx.type === "transfer_in" || tx.type === "transfer_out";
                const signedAmount =
                  tx.type === "expense" || tx.type === "transfer_out"
                    ? -tx.amountMinor
                    : tx.amountMinor;
                const isConfirming = confirmDeleteId === tx.id;
                const isEditing = editingTxId === tx.id;
                const editCategories = categories.filter((c) =>
                  editType === "income" || editType === "expense"
                    ? c.kind === editType
                    : false,
                );
                const editTargetCurrency = isTransfer
                  ? tx.accountCurrency
                  : accounts.find((a) => a.id === editAccountId)?.currency ??
                    tx.accountCurrency;
                const entryLabel =
                  tx.note ||
                  (tx.type === "transfer_out"
                    ? "Transfer out"
                    : tx.type === "transfer_in"
                      ? "Transfer in"
                      : tx.categoryName || tx.type);

                return (
                  <Fragment key={tx.id}>
                    <tr className="motion-crisp hover:bg-muted/30">
                      <td
                        data-label="Date"
                        className="tabular-mono px-4 py-3 text-xs text-muted-foreground sm:whitespace-nowrap"
                      >
                        {tx.occurredOn}
                      </td>
                      <td data-label="Entry" className="min-w-0 px-4 py-3">
                        <div className="flex min-w-0 items-center gap-2">
                          <EntryIcon
                            className="h-4 w-4 shrink-0 text-muted-foreground"
                            strokeWidth={ICON_STROKE_WIDTH}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="break-words font-medium text-foreground sm:truncate">
                              {entryLabel}
                            </p>
                            {(tx.categoryName || isTransfer) && (
                              <p className="text-xs text-muted-foreground">
                                {isTransfer ? "Paired transfer" : tx.categoryName}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td
                        data-label="Account"
                        className="min-w-0 break-words px-4 py-3 text-xs text-muted-foreground sm:whitespace-nowrap"
                      >
                        {tx.accountName}
                      </td>
                      <td
                        data-label="Amount"
                        className={`tabular-mono whitespace-nowrap px-4 py-3 text-right font-semibold ${
                          tx.type === "income"
                            ? "text-primary-text"
                            : isTransfer
                              ? "text-muted-foreground"
                              : "text-foreground"
                        }`}
                      >
                        {signedAmount > 0 ? "+" : ""}
                        {formatMinor(signedAmount, tx.accountCurrency)}
                      </td>
                      <td data-label="Actions" className="whitespace-nowrap px-4 py-1.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openEditTx(tx)}
                            disabled={busy}
                            aria-label={`Edit ${entryLabel}`}
                            className="motion-crisp inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <Pencil className="h-3.5 w-3.5" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTxId(null);
                              setConfirmDeleteId(tx.id);
                            }}
                            disabled={busy}
                            aria-label={`Delete ${entryLabel}`}
                            className="motion-crisp inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </td>
                    </tr>

                    {isEditing && (
                      <tr className="ledger-row-expand bg-background">
                        <td colSpan={5} className="p-4">
                          <div className="space-y-3 border-l-2 border-primary bg-surface p-4">
                            {isTransfer && (
                              <p className="text-xs text-muted-foreground">
                                Updating amount, date, or note updates both sides of this paired transfer.
                              </p>
                            )}
                            <div className="grid gap-3 sm:grid-cols-2">
                              {!isTransfer && (
                                <>
                                  <div className="space-y-1">
                                    <label
                                      htmlFor={`edit-tx-type-${tx.id}`}
                                      className="block text-xs font-medium text-foreground"
                                    >
                                      Type
                                    </label>
                                    <select
                                      id={`edit-tx-type-${tx.id}`}
                                      value={editType}
                                      onChange={(e) => {
                                        setEditType(
                                          e.target.value as NonTransferTransactionType,
                                        );
                                        setEditCategoryId("");
                                      }}
                                      className={SELECT_CLASS}
                                    >
                                      <option value="expense">Expense</option>
                                      <option value="income">Income</option>
                                      <option value="adjustment">Adjustment</option>
                                    </select>
                                  </div>
                                  <div className="space-y-1">
                                    <label
                                      htmlFor={`edit-tx-account-${tx.id}`}
                                      className="block text-xs font-medium text-foreground"
                                    >
                                      Account
                                    </label>
                                    <select
                                      id={`edit-tx-account-${tx.id}`}
                                      value={editAccountId}
                                      onChange={(e) => setEditAccountId(e.target.value)}
                                      className={SELECT_CLASS}
                                    >
                                      {accounts.map((acc) => (
                                        <option key={acc.id} value={acc.id}>
                                          {acc.name} ({acc.currency})
                                        </option>
                                      ))}
                                    </select>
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
                                  inputMode={
                                    !isTransfer && editType === "adjustment"
                                      ? "text"
                                      : "decimal"
                                  }
                                  className="tabular-mono"
                                  value={editAmount}
                                  onChange={(e) => setEditAmount(e.target.value)}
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
                                  onChange={(e) => setEditOccurredOn(e.target.value)}
                                />
                              </div>

                              {!isTransfer &&
                                (editType === "income" || editType === "expense") && (
                                  <div className="space-y-1">
                                    <label
                                      htmlFor={`edit-tx-category-${tx.id}`}
                                      className="block text-xs font-medium text-foreground"
                                    >
                                      Category
                                    </label>
                                    <select
                                      id={`edit-tx-category-${tx.id}`}
                                      value={editCategoryId}
                                      onChange={(e) => setEditCategoryId(e.target.value)}
                                      className={SELECT_CLASS}
                                    >
                                      <option value="">Uncategorized</option>
                                      {editCategories.map((cat) => (
                                        <option key={cat.id} value={cat.id}>
                                          {cat.name}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                )}

                              <div
                                className={
                                  !isTransfer &&
                                  (editType === "income" || editType === "expense")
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
                                  onChange={(e) => setEditNote(e.target.value)}
                                />
                              </div>
                            </div>

                            <div className="flex flex-wrap justify-end gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={busy}
                                onClick={() => setEditingTxId(null)}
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
                        </td>
                      </tr>
                    )}

                    {isConfirming && (
                      <tr className="ledger-row-expand bg-destructive-wash">
                        <td colSpan={5} className="p-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <span className="text-xs font-medium text-destructive">
                              {isTransfer
                                ? "Removes both sides of this paired transfer."
                                : "Remove this transaction?"}
                            </span>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => void handleDelete(tx.id)}
                                disabled={busy}
                                className="border-destructive text-destructive"
                              >
                                Confirm delete
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setConfirmDeleteId(null)}
                                disabled={busy}
                              >
                                Cancel
                              </Button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
