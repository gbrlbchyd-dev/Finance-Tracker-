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
import { ArrowLeftRight, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ApiClientError,
  createTransaction,
  createTransfer,
  deleteTransaction,
  updateTransaction,
} from "@/lib/api";
import { getLocalDateIso } from "@/lib/date";

type EntryMode = NonTransferTransactionType | "transfer";

const SELECT_CLASS =
  "motion-crisp min-h-11 w-full rounded-md border border-border bg-surface px-3 py-2 text-base text-foreground";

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
  onMonthChange,
  onFilterAccountChange,
  onGoToAccounts,
  onRefresh,
}: TransactionsViewProps) {
  const [showForm, setShowForm] = useState(false);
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

  const selectedAccount =
    accounts.find((a) => a.id === (accountId || accounts[0]?.id)) ?? accounts[0];
  const entryCurrency = selectedAccount?.currency ?? defaultCurrency;
  const availableCategories = categories.filter((c) =>
    mode === "income" || mode === "expense" ? c.kind === mode : false,
  );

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

      <div className="grid grid-cols-1 gap-3 border-t border-b border-border py-4 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="tx-filter-month" className="block text-xs text-muted-foreground">
            Month
          </label>
          <Input
            id="tx-filter-month"
            type="month"
            value={month}
            onChange={(e) => onMonthChange(e.target.value)}
            className="tabular-mono"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="tx-filter-account" className="block text-xs text-muted-foreground">
            Account
          </label>
          <select
            id="tx-filter-account"
            value={filterAccountId}
            onChange={(e) => onFilterAccountChange(e.target.value)}
            className={SELECT_CLASS}
          >
            <option value="">All accounts</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.name} ({acc.currency})
              </option>
            ))}
          </select>
        </div>
      </div>

      {(() => {
        const summaryCurrency =
          (filterAccountId
            ? accounts.find((a) => a.id === filterAccountId)?.currency
            : undefined) ?? defaultCurrency;
        return (
          <dl className="grid grid-cols-3 gap-4 border-b border-border pb-4">
            <div>
              <dt className="text-xs text-muted-foreground">Income</dt>
              <dd className="tabular-mono mt-0.5 text-sm font-semibold text-foreground sm:text-base">
                {formatMinor(summary.incomeMinor, summaryCurrency)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Expenses</dt>
              <dd className="tabular-mono mt-0.5 text-sm font-semibold text-foreground sm:text-base">
                {formatMinor(summary.expenseMinor, summaryCurrency)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Net</dt>
              <dd className="tabular-mono mt-0.5 text-sm font-semibold text-foreground sm:text-base">
                {formatMinor(summary.netCashflowMinor, summaryCurrency)}
              </dd>
            </div>
          </dl>
        );
      })()}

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
        <p className="py-6 text-sm text-muted-foreground">Loading ledger…</p>
      ) : transactions.length === 0 ? (
        <div className="border-t border-b border-border py-8 text-center space-y-3">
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
      ) : (
        <ul className="divide-y divide-border border-t border-b border-border">
          {transactions.map((tx) => {
            const isTransfer = tx.type === "transfer_in" || tx.type === "transfer_out";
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

            return (
              <li key={tx.id} className="py-3.5 space-y-2">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                      {isTransfer && (
                        <ArrowLeftRight
                          className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      )}
                      <span className="truncate">
                        {tx.note ||
                          (tx.type === "transfer_out"
                            ? "Transfer out"
                            : tx.type === "transfer_in"
                              ? "Transfer in"
                              : tx.categoryName || tx.type)}
                      </span>
                    </p>
                    <p className="tabular-mono mt-0.5 text-xs text-muted-foreground">
                      {tx.occurredOn} · {tx.accountName}
                      {tx.categoryName ? ` · ${tx.categoryName}` : ""}
                      {isTransfer ? " · transfer" : ""}
                    </p>
                  </div>
                  <p className="tabular-mono shrink-0 text-sm font-semibold text-foreground">
                    {signedAmount > 0 ? "+" : ""}
                    {formatMinor(signedAmount, tx.accountCurrency)}
                  </p>
                </div>

                {!isConfirming && !isEditing ? (
                  <div className="flex flex-wrap items-center gap-4">
                    <button
                      type="button"
                      onClick={() => openEditTx(tx)}
                      disabled={busy}
                      className="inline-flex min-h-11 items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTxId(null);
                        setConfirmDeleteId(tx.id);
                      }}
                      disabled={busy}
                      className="inline-flex min-h-11 items-center gap-1 text-xs text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                ) : isEditing ? (
                  <div className="space-y-3 border-l-2 border-primary bg-surface p-3">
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
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-destructive">
                      {isTransfer
                        ? "Removes both sides of this transfer."
                        : "Remove this entry?"}
                    </span>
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
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
