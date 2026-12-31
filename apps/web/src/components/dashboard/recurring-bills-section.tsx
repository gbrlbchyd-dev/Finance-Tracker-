import {
  advanceDueDateByOneMonth,
  formatMinor,
  getAmountInputMode,
  getCurrencyMinorUnits,
  minorToPlainDecimal,
  parseToMinor,
  type Account,
  type Category,
  type DashboardUpcomingBill,
  type RecurringBill,
  type Transaction,
} from "@finance-tracker/shared";
import {
  AlertTriangle,
  Check,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { EditorialDialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { BillsSkeleton } from "@/components/ui/skeleton";
import {
  ApiClientError,
  createRecurringBill,
  deleteRecurringBill,
  generateIdempotencyKey,
  payRecurringBill,
  updateRecurringBill,
} from "@/lib/api";
import { getLocalDateIso } from "@/lib/date";
import { MOTION_ROW_EXIT_MS, useExitTimer } from "@/lib/motion";

const SELECT_CLASS =
  "motion-crisp min-h-11 w-full rounded-md border border-border-control bg-surface px-3 py-2 text-base text-foreground";

const getTodayIso = getLocalDateIso;

function formatDueCountdown(daysUntilDue: number): {
  label: string;
  tone: "danger" | "warn" | "muted";
} {
  if (daysUntilDue < 0) {
    const overdue = Math.abs(daysUntilDue);
    return {
      label: overdue === 1 ? "1 day overdue" : `${overdue} days overdue`,
      tone: "danger",
    };
  }
  if (daysUntilDue === 0) {
    return { label: "Due today", tone: "warn" };
  }
  if (daysUntilDue === 1) {
    return { label: "Due tomorrow", tone: "warn" };
  }
  return { label: `Due in ${daysUntilDue} days`, tone: "muted" };
}

export interface RecurringBillsSectionProps {
  currency: string;
  asOfDate: string;
  accounts: Account[];
  categories?: Category[];
  upcomingBills: DashboardUpcomingBill[];
  allBills: RecurringBill[];
  recentTransactions?: Transaction[];
  loading: boolean;
  onRefresh: () => Promise<void>;
}

export function RecurringBillsSection({
  currency,
  asOfDate,
  accounts,
  categories = [],
  upcomingBills,
  allBills,
  recentTransactions = [],
  loading,
  onRefresh,
}: RecurringBillsSectionProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [nextDueDate, setNextDueDate] = useState(() => asOfDate || getTodayIso());
  const [accountId, setAccountId] = useState("");
  const [installments, setInstallments] = useState("");

  // Pay confirmation dialog/sheet state
  const [payingBillId, setPayingBillId] = useState<string | null>(null);
  const lastPayBillRef = useRef<DashboardUpcomingBill | null>(null);
  const payIdempotencyKeyRef = useRef<string | null>(null);
  const [payAccountId, setPayAccountId] = useState("");
  const [payCategoryId, setPayCategoryId] = useState("");
  const [payDate, setPayDate] = useState(() => asOfDate || getTodayIso());
  const [recordTx, setRecordTx] = useState(true);
  const [payDialogError, setPayDialogError] = useState<string | null>(null);
  const [sessionPaidToday, setSessionPaidToday] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [exitingBillId, setExitingBillId] = useState<string | null>(null);
  const deleteTimer = useExitTimer();
  const hadSkeletonRef = useRef(loading && upcomingBills.length === 0);
  const [revealAfterSkeleton, setRevealAfterSkeleton] = useState(false);

  useEffect(() => {
    if (loading && upcomingBills.length === 0) {
      hadSkeletonRef.current = true;
    } else if (!loading && hadSkeletonRef.current) {
      hadSkeletonRef.current = false;
      setRevealAfterSkeleton(true);
    }
  }, [loading, upcomingBills.length]);

  // Inline edit state
  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editNextDueDate, setEditNextDueDate] = useState("");
  const [editAccountId, setEditAccountId] = useState("");
  const [editInstallments, setEditInstallments] = useState("");

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const matchingAccounts = accounts.filter((acc) => acc.currency === currency);
  const getMatchingAccounts = (billCurrency: string): Account[] =>
    accounts.filter((acc) => acc.currency === billCurrency);
  const expenseCategories = categories.filter((cat) => cat.kind === "expense");
  const hasForeignAccounts = accounts.length > matchingAccounts.length;
  const inactiveBills = allBills.filter((bill) => bill.status !== "active");
  const todayIso = asOfDate || getTodayIso();
  const activePayBill = payingBillId
    ? upcomingBills.find((b) => b.id === payingBillId) ?? null
    : null;
  if (activePayBill) {
    lastPayBillRef.current = activePayBill;
  }

  const isBillPaidOnDate = (bill: DashboardUpcomingBill, targetDate: string): boolean => {
    const key = `${bill.id}:${targetDate}`;
    if (sessionPaidToday.has(key)) {
      return true;
    }
    const expectedNote = `Bill payment: ${bill.name}`.slice(0, 500);
    return recentTransactions.some(
      (tx) =>
        tx.occurredOn === targetDate &&
        (tx.recurringBillId === bill.id ||
          (tx.type === "expense" &&
            tx.accountCurrency === bill.currency &&
            tx.amountMinor === bill.amountMinor &&
            tx.note === expectedNote)),
    );
  };

  const openPayForm = (bill: DashboardUpcomingBill): void => {
    setError(null);
    setPayDialogError(null);
    setNotice(null);
    setConfirmDeleteId(null);
    setEditingBillId(null);
    payIdempotencyKeyRef.current = generateIdempotencyKey();
    setPayingBillId(bill.id);
    const billAccounts = getMatchingAccounts(bill.currency);
    const linkedMatching = bill.accountId
      ? billAccounts.find((a) => a.id === bill.accountId)?.id
      : undefined;
    const defaultAccount = linkedMatching ?? billAccounts[0]?.id ?? "";
    setPayAccountId(defaultAccount);
    setPayCategoryId("");
    setPayDate(todayIso);
    setRecordTx(Boolean(defaultAccount));
  };

  const openEditForm = (bill: DashboardUpcomingBill): void => {
    setError(null);
    setNotice(null);
    setConfirmDeleteId(null);
    setPayingBillId(null);
    setEditingBillId(bill.id);
    setEditName(bill.name);
    setEditAmount(minorToPlainDecimal(bill.amountMinor, bill.currency));
    setEditNextDueDate(bill.nextDueDate);
    const billAccounts = getMatchingAccounts(bill.currency);
    setEditAccountId(
      bill.accountId && billAccounts.some((a) => a.id === bill.accountId)
        ? bill.accountId
        : "",
    );
    setEditInstallments(
      bill.remainingInstallments !== null
        ? String(bill.remainingInstallments)
        : "",
    );
  };

  const handleSaveEdit = async (bill: DashboardUpcomingBill): Promise<void> => {
    setError(null);
    setNotice(null);

    const trimmedName = editName.trim();
    if (!trimmedName) {
      setError("Enter a name for this bill or installment.");
      return;
    }

    const amountMinor = parseToMinor(editAmount, bill.currency);
    if (amountMinor === null || amountMinor <= 0) {
      const decimals = getCurrencyMinorUnits(bill.currency);
      setError(
        `Enter a positive amount with up to ${decimals} decimal place${decimals === 1 ? "" : "s"}.`,
      );
      return;
    }

    let remainingInstallments: number | null = null;
    if (editInstallments.trim().length > 0) {
      if (!/^\d+$/.test(editInstallments.trim())) {
        setError("Installments left must be a whole number.");
        return;
      }
      const parsed = Number(editInstallments.trim());
      if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 600) {
        setError("Installments left must be between 0 and 600.");
        return;
      }
      remainingInstallments = parsed;
    }

    setBusy(true);
    try {
      await updateRecurringBill(bill.id, {
        name: trimmedName,
        amountMinor,
        nextDueDate: editNextDueDate,
        dueDay: Number(editNextDueDate.slice(8, 10)),
        accountId: editAccountId || null,
        remainingInstallments,
      });
      setEditingBillId(null);
      setNotice(`Updated "${trimmedName}".`);
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not update recurring bill.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBill = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Enter a name for this bill or installment.");
      return;
    }

    const amountMinor = parseToMinor(amount, currency);
    if (amountMinor === null || amountMinor <= 0) {
      const decimals = getCurrencyMinorUnits(currency);
      setError(
        `Enter a positive amount with up to ${decimals} decimal place${decimals === 1 ? "" : "s"}.`,
      );
      return;
    }

    let remainingInstallments: number | null = null;
    if (installments.trim().length > 0) {
      if (!/^\d+$/.test(installments.trim())) {
        setError("Installments left must be a whole number.");
        return;
      }
      const parsed = Number(installments.trim());
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 600) {
        setError("Installments left must be between 1 and 600.");
        return;
      }
      remainingInstallments = parsed;
    }

    setBusy(true);
    try {
      await createRecurringBill({
        name: trimmedName,
        currency,
        amountMinor,
        nextDueDate,
        accountId: accountId || null,
        remainingInstallments,
      });
      setName("");
      setAmount("");
      setInstallments("");
      setAccountId("");
      setShowAddForm(false);
      setNotice(`Added "${trimmedName}".`);
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not add recurring bill.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPay = async (bill: DashboardUpcomingBill): Promise<void> => {
    setError(null);
    setPayDialogError(null);
    setNotice(null);

    if (recordTx && !payAccountId) {
      setPayDialogError("Choose an account to record this payment, or uncheck recording.");
      return;
    }

    setBusy(true);
    try {
      const result = await payRecurringBill(
        bill.id,
        {
          accountId: recordTx ? payAccountId : null,
          categoryId: recordTx && payCategoryId ? payCategoryId : null,
          paidOn: payDate,
          expectedNextDueDate: bill.nextDueDate,
          recordTransaction: recordTx,
        },
        { idempotencyKey: payIdempotencyKeyRef.current ?? undefined },
      );
      payIdempotencyKeyRef.current = null;
      setSessionPaidToday((prev) => {
        const next = new Set(prev);
        next.add(`${bill.id}:${payDate}`);
        return next;
      });
      setPayingBillId(null);
      if (result.bill.status === "completed") {
        setNotice(`Final installment paid for "${bill.name}". Marked completed.`);
      } else {
        setNotice(
          `Paid "${bill.name}". Next due ${result.bill.nextDueDate}.`,
        );
      }
      await onRefresh();
    } catch (err) {
      setPayDialogError(
        err instanceof ApiClientError
          ? err.message
          : "Could not record bill payment.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePause = async (bill: RecurringBill): Promise<void> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const nextStatus = bill.status === "paused" ? "active" : "paused";
      await updateRecurringBill(bill.id, { status: nextStatus });
      setNotice(
        nextStatus === "paused"
          ? `Paused "${bill.name}". Excluded from Safe-to-Spend.`
          : `Resumed "${bill.name}". Included in Safe-to-Spend.`,
      );
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not update bill status.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (billId: string, billName: string): Promise<void> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await deleteRecurringBill(billId);
      setConfirmDeleteId(null);
      setExitingBillId(billId);
      deleteTimer.schedule(MOTION_ROW_EXIT_MS, () => {
        setExitingBillId((prev) => (prev === billId ? null : prev));
        setNotice(`Removed "${billName}".`);
        void onRefresh();
      });
    } catch (err) {
      setExitingBillId(null);
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not delete recurring bill.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      id="upcoming-bills"
      aria-labelledby="upcoming-bills-heading"
      className="space-y-4"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h2
            id="upcoming-bills-heading"
            className="text-lg font-semibold tracking-tight text-foreground"
          >
            Upcoming bills &amp; installments
          </h2>
          <p className="text-xs text-muted-foreground">
            Active bills due before your next payday are reserved from Safe-to-Spend.
          </p>
        </div>

        <Button
          type="button"
          variant={showAddForm ? "outline" : "primary"}
          size="sm"
          onClick={() => {
            setError(null);
            setShowAddForm((prev) => !prev);
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {showAddForm ? "Close" : "Add bill"}
        </Button>
      </div>

      {error && (
        <p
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
          onSubmit={handleCreateBill}
          className="reveal-discrete space-y-4 border-t border-b border-border bg-surface p-4"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="bill-name"
                className="block text-sm font-medium text-foreground"
              >
                Bill or installment name
              </label>
              <Input
                id="bill-name"
                type="text"
                maxLength={80}
                placeholder="Rent, Electric, Phone plan"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bill-amount"
                className="block text-sm font-medium text-foreground"
              >
                Amount ({currency})
              </label>
              <Input
                id="bill-amount"
                type="text"
                inputMode={getAmountInputMode(currency, false)}
                placeholder={getCurrencyMinorUnits(currency) === 0 ? "5000" : "1699.00"}
                className="tabular-mono"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bill-next-due"
                className="block text-sm font-medium text-foreground"
              >
                Next due date
              </label>
              <Input
                id="bill-next-due"
                type="date"
                className="tabular-mono"
                value={nextDueDate}
                onChange={(e) => setNextDueDate(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <span
                id="bill-account-label"
                className="block text-sm font-medium text-foreground"
              >
                Default wallet (optional)
              </span>
              <Select
                id="bill-account"
                labelId="bill-account-label"
                sheetTitle="Select default wallet"
                value={accountId}
                options={[
                  { value: "", label: "Choose when paying" },
                  ...matchingAccounts.map((acc) => ({
                    value: acc.id,
                    label: acc.name,
                    meta: [acc.currency],
                  })),
                ]}
                onChange={setAccountId}
              />
              {hasForeignAccounts && (
                <p className="text-xs text-muted-foreground">
                  Only {currency} accounts are shown for bill payments.
                </p>
              )}
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label
                htmlFor="bill-installments"
                className="block text-sm font-medium text-foreground"
              >
                Installments remaining (optional)
              </label>
              <Input
                id="bill-installments"
                type="text"
                inputMode="numeric"
                placeholder="Leave blank for ongoing monthly bill"
                className="tabular-mono"
                value={installments}
                onChange={(e) => setInstallments(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowAddForm(false)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save bill"}
            </Button>
          </div>
        </form>
      )}

      {loading && upcomingBills.length === 0 ? (
        <BillsSkeleton />
      ) : upcomingBills.length === 0 ? (
        <div className="space-y-2 border-t border-b border-border py-5">
          <p className="text-sm font-medium text-foreground">
            No active bills yet
          </p>
          <p className="text-xs text-muted-foreground">
            Add rent, utilities, or loan installments so Safe-to-Spend reserves them automatically.
          </p>
        </div>
      ) : (
        <ul
          className={`divide-y divide-border border-t border-b border-border${
            revealAfterSkeleton ? " motion-content-fade" : ""
          }`}
        >
          {upcomingBills.map((bill) => {
            const countdown = formatDueCountdown(bill.daysUntilDue);
            const isEditing = editingBillId === bill.id;
            const isConfirmingDelete = confirmDeleteId === bill.id;
            const billMatchingAccounts = getMatchingAccounts(bill.currency);

            return (
              <li
                key={bill.id}
                data-exiting={exitingBillId === bill.id ? "true" : undefined}
                className="motion-row-exit space-y-3 py-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <p className="font-medium text-foreground">{bill.name}</p>
                      {bill.currency !== currency && (
                        <span className="tabular-mono text-xs text-muted-foreground">
                          {bill.currency} (not in {currency} Safe-to-Spend)
                        </span>
                      )}
                      {bill.isDueBeforePayday && (
                        <span className="border-b border-primary text-xs font-medium text-primary-text">
                          Reserved
                        </span>
                      )}
                      {bill.remainingInstallments !== null && (
                        <span className="tabular-mono text-xs text-muted-foreground">
                          {bill.remainingInstallments} left
                        </span>
                      )}
                    </div>
                    <p className="tabular-mono flex flex-wrap gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
                      <span
                        className={
                          countdown.tone === "danger"
                            ? "font-medium text-destructive"
                            : countdown.tone === "warn"
                              ? "font-medium text-warning"
                              : undefined
                        }
                      >
                        {countdown.label}
                      </span>
                      <span>{bill.nextDueDate}</span>
                      {bill.accountName && <span>{bill.accountName}</span>}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <p className="tabular-mono text-base font-medium text-foreground">
                      {formatMinor(bill.amountMinor, bill.currency)}
                    </p>
                  </div>
                </div>

                {!isEditing ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={bill.isDueBeforePayday ? "primary" : "outline"}
                      disabled={busy}
                      onClick={() => openPayForm(bill)}
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      Pay bill
                    </Button>

                    <div className="flex items-center gap-1">
                      {isConfirmingDelete ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="border-destructive text-destructive"
                            disabled={busy}
                            onClick={() => handleDelete(bill.id, bill.name)}
                          >
                            Confirm delete
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </Button>
                        </>
                      ) : (
                        <details className="relative">
                          <summary className="motion-crisp inline-flex min-h-11 cursor-pointer list-none items-center rounded-md px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
                            More
                          </summary>
                          <div className="mt-1 flex flex-wrap gap-1 border-t border-border pt-2 sm:absolute sm:right-0 sm:z-10 sm:w-40 sm:flex-col sm:rounded-md sm:border sm:bg-surface sm:p-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => openEditForm(bill)}
                              className="motion-crisp inline-flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-xs font-medium text-foreground hover:bg-muted"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              Edit bill
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleTogglePause(bill)}
                              className="motion-crisp inline-flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-xs font-medium text-foreground hover:bg-muted"
                            >
                              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                              Pause bill
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmDeleteId(bill.id)}
                              className="motion-crisp inline-flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-xs font-medium text-destructive hover:bg-muted"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Delete bill
                            </button>
                          </div>
                        </details>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="reveal-discrete space-y-3 border-l-2 border-primary bg-surface p-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label
                          htmlFor={`edit-bill-name-${bill.id}`}
                          className="block text-xs font-medium text-foreground"
                        >
                          Bill name
                        </label>
                        <Input
                          id={`edit-bill-name-${bill.id}`}
                          type="text"
                          maxLength={80}
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={`edit-bill-amount-${bill.id}`}
                          className="block text-xs font-medium text-foreground"
                        >
                          Amount ({bill.currency})
                        </label>
                        <Input
                          id={`edit-bill-amount-${bill.id}`}
                          type="text"
                          inputMode={getAmountInputMode(bill.currency, false)}
                          className="tabular-mono"
                          value={editAmount}
                          onChange={(e) => setEditAmount(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={`edit-bill-due-${bill.id}`}
                          className="block text-xs font-medium text-foreground"
                        >
                          Next due date
                        </label>
                        <Input
                          id={`edit-bill-due-${bill.id}`}
                          type="date"
                          className="tabular-mono"
                          value={editNextDueDate}
                          onChange={(e) => setEditNextDueDate(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <span
                          id={`edit-bill-account-label-${bill.id}`}
                          className="block text-xs font-medium text-foreground"
                        >
                          Default wallet ({bill.currency})
                        </span>
                        <Select
                          id={`edit-bill-account-${bill.id}`}
                          labelId={`edit-bill-account-label-${bill.id}`}
                          sheetTitle="Select default wallet"
                          value={editAccountId}
                          options={[
                            { value: "", label: "Choose when paying" },
                            ...billMatchingAccounts.map((acc) => ({
                              value: acc.id,
                              label: acc.name,
                              meta: [acc.currency],
                            })),
                          ]}
                          onChange={setEditAccountId}
                        />
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <label
                          htmlFor={`edit-bill-installments-${bill.id}`}
                          className="block text-xs font-medium text-foreground"
                        >
                          Installments remaining (optional)
                        </label>
                        <Input
                          id={`edit-bill-installments-${bill.id}`}
                          type="text"
                          inputMode="numeric"
                          placeholder="Leave blank for ongoing monthly bill"
                          className="tabular-mono"
                          value={editInstallments}
                          onChange={(e) => setEditInstallments(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => setEditingBillId(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => handleSaveEdit(bill)}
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

      {(() => {
        const bill = activePayBill ?? lastPayBillRef.current;
        if (!bill) {
          return null;
        }
        const billAccounts = getMatchingAccounts(bill.currency);
        const billHasForeignAccounts = accounts.length > billAccounts.length;
        const isFinalInstallment =
          bill.remainingInstallments !== null && bill.remainingInstallments <= 1;
        const newNextDueDate = isFinalInstallment
          ? "Completed (final installment)"
          : advanceDueDateByOneMonth(bill.nextDueDate, bill.dueDay);
        const selectedAccountName = recordTx
          ? billAccounts.find((acc) => acc.id === payAccountId)?.name ??
            "Select an account"
          : "Not recorded in Transactions";
        const alreadyPaidToday = isBillPaidOnDate(bill, todayIso);
        const alreadyPaidOnSelectedDate =
          payDate !== todayIso && isBillPaidOnDate(bill, payDate);
        const isNotYetDue = bill.daysUntilDue > 0;
        const countdown = formatDueCountdown(bill.daysUntilDue);

        return (
          <EditorialDialog
            open={Boolean(activePayBill)}
            onClose={() => {
              if (!busy) {
                setPayingBillId(null);
                setPayDialogError(null);
              }
            }}
            title={`Confirm payment: ${bill.name}`}
            description="Review the details below before advancing this bill's schedule."
          >
            <div className="space-y-4">
              <dl className="divide-y divide-border rounded-md border border-border bg-background px-4 text-sm">
                <div className="flex items-baseline justify-between gap-3 py-2.5">
                  <dt className="text-xs text-muted-foreground">Bill</dt>
                  <dd className="min-w-0 truncate font-medium text-foreground">
                    {bill.name}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3 py-2.5">
                  <dt className="text-xs text-muted-foreground">Amount</dt>
                  <dd className="tabular-mono font-semibold text-foreground">
                    {formatMinor(bill.amountMinor, bill.currency)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3 py-2.5">
                  <dt className="text-xs text-muted-foreground">Account</dt>
                  <dd className="min-w-0 truncate text-right font-medium text-foreground">
                    {selectedAccountName}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3 py-2.5">
                  <dt className="text-xs text-muted-foreground">
                    New next due date
                  </dt>
                  <dd className="tabular-mono text-right font-medium text-foreground">
                    {isFinalInstallment ? (
                      newNextDueDate
                    ) : (
                      <>
                        <span className="text-muted-foreground">
                          {bill.nextDueDate}
                        </span>{" "}
                        → {newNextDueDate}
                      </>
                    )}
                  </dd>
                </div>
              </dl>

              {(alreadyPaidToday || alreadyPaidOnSelectedDate || isNotYetDue) && (
                <div
                  role="status"
                  className="space-y-2 rounded-r-md border-l-2 border-warning bg-warning-wash p-3 text-xs leading-relaxed text-foreground"
                >
                  {(alreadyPaidToday || alreadyPaidOnSelectedDate) && (
                    <p className="flex items-start gap-2">
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                        aria-hidden="true"
                      />
                      <span>
                        {alreadyPaidToday
                          ? "You already recorded a payment for this bill today. Pay the next cycle anyway?"
                          : `You already recorded a payment for this bill on ${payDate}. Pay the next cycle anyway?`}
                      </span>
                    </p>
                  )}
                  {isNotYetDue && (
                    <p className="flex items-start gap-2">
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                        aria-hidden="true"
                      />
                      <span>
                        This bill isn&apos;t due yet ({countdown.label.toLowerCase()} on{" "}
                        <span className="tabular-mono">{bill.nextDueDate}</span>
                        ).{" "}
                        {isFinalInstallment
                          ? "Confirming will mark it completed now."
                          : `Confirming will move the next due date to ${newNextDueDate}.`}
                      </span>
                    </p>
                  )}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label
                    htmlFor={`pay-date-${bill.id}`}
                    className="block text-xs font-medium text-foreground"
                  >
                    Date paid
                  </label>
                  <Input
                    id={`pay-date-${bill.id}`}
                    type="date"
                    className="tabular-mono"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`pay-account-${bill.id}`}
                    className="block text-xs font-medium text-foreground"
                  >
                    Paid from account ({bill.currency})
                  </label>
                  <select
                    id={`pay-account-${bill.id}`}
                    value={payAccountId}
                    disabled={!recordTx || billAccounts.length === 0}
                    onChange={(e) => setPayAccountId(e.target.value)}
                    className={SELECT_CLASS}
                  >
                    {billAccounts.length === 0 ? (
                      <option value="">No {bill.currency} accounts yet</option>
                    ) : (
                      billAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name} (
                          {formatMinor(acc.currentBalanceMinor, acc.currency)})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              {billHasForeignAccounts && (
                <p className="text-xs text-muted-foreground">
                  Only {bill.currency} accounts can record this bill payment.
                </p>
              )}

              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={recordTx}
                  disabled={billAccounts.length === 0}
                  onChange={(e) => setRecordTx(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                <span>
                  Record {formatMinor(bill.amountMinor, bill.currency)} expense in
                  Transactions
                </span>
              </label>

              {recordTx && expenseCategories.length > 0 && (
                <div className="space-y-1">
                  <label
                    htmlFor={`pay-category-${bill.id}`}
                    className="block text-xs font-medium text-foreground"
                  >
                    Category (optional, counts toward Budgets)
                  </label>
                  <select
                    id={`pay-category-${bill.id}`}
                    value={payCategoryId}
                    onChange={(e) => setPayCategoryId(e.target.value)}
                    className={SELECT_CLASS}
                  >
                    <option value="">Uncategorized</option>
                    {expenseCategories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {payDialogError && (
                <p
                  role="alert"
                  className="border-l-2 border-destructive pl-3 text-xs text-destructive"
                >
                  {payDialogError}
                </p>
              )}

              <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setPayingBillId(null);
                    setPayDialogError(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleConfirmPay(bill)}
                >
                  {busy
                    ? "Recording…"
                    : alreadyPaidToday || alreadyPaidOnSelectedDate
                      ? "Pay next cycle anyway"
                      : "Confirm payment"}
                </Button>
              </div>
            </div>
          </EditorialDialog>
        );
      })()}

      {inactiveBills.length > 0 && (
        <details className="pt-1">
          <summary className="motion-crisp inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-muted-foreground hover:text-foreground">
            Paused &amp; completed bills ({inactiveBills.length})
          </summary>
          <ul className="mt-2 divide-y divide-border border-t border-b border-border">
            {inactiveBills.map((bill) => (
              <li
                key={bill.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
              >
                <div className="space-y-0.5">
                  <p className="font-medium text-muted-foreground">{bill.name}</p>
                  <p className="tabular-mono flex flex-wrap gap-x-2.5 text-xs text-muted-foreground">
                    <span>{bill.status === "completed" ? "Completed" : "Paused"}</span>
                    <span>{formatMinor(bill.amountMinor, bill.currency)}</span>
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  {bill.status === "paused" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => handleTogglePause(bill)}
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      Resume
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={`Delete ${bill.name}`}
                    onClick={() => handleDelete(bill.id, bill.name)}
                  >
                    <Trash2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
