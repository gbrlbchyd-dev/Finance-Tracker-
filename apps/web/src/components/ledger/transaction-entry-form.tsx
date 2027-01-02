import {
  getAmountInputMode,
  getCurrencyMinorUnits,
  parseToMinor,
  type Account,
  type Category,
  type NonTransferTransactionType,
} from "@finance-tracker/shared";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select, type SelectOption } from "@/components/ui/select";
import {
  ApiClientError,
  createTransaction,
  createTransfer,
  generateIdempotencyKey,
} from "@/lib/api";
import { getLocalDateIso } from "@/lib/date";

export type EntryMode = NonTransferTransactionType | "transfer";
type ErrorField = "amount" | "account" | "toAccount" | null;

const ACCOUNT_TYPE_LABELS: Record<Account["type"], string> = {
  e_wallet: "E-wallet",
  bank: "Bank",
  cash: "Cash",
  savings: "Savings",
  credit: "Credit card",
  other: "Other",
};

const INLINE_MODE_OPTIONS: ReadonlyArray<{ value: EntryMode; label: string }> = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
  { value: "transfer", label: "Transfer" },
  { value: "adjustment", label: "Adjustment" },
];

const QUICK_ADD_MODE_OPTIONS: ReadonlyArray<{ value: EntryMode; label: string }> = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
  { value: "transfer", label: "Transfer" },
];

export interface TransactionEntryFormProps {
  variant?: "inline" | "quick-add";
  defaultCurrency: string;
  accounts: Account[];
  categories: Category[];
  /** Optional initial account id (e.g., active filter account). */
  initialAccountId?: string;
  /** Auto-focus amount on desktop viewports when true (skips mobile to avoid zoom). */
  autoFocusAmountDesktop?: boolean;
  onSaved: (savedMode: EntryMode) => Promise<void> | void;
  onCancel?: () => void;
}

/**
 * Shared transaction & paired-transfer creation form reused by both the inline
 * Transactions page form and the global mobile quick-add bottom sheet so
 * validation, currency precision, and submission logic live in one place.
 */
export function TransactionEntryForm({
  variant = "inline",
  defaultCurrency,
  accounts,
  categories,
  initialAccountId = "",
  autoFocusAmountDesktop = false,
  onSaved,
  onCancel,
}: TransactionEntryFormProps) {
  const isQuickAdd = variant === "quick-add";
  const formId = useId();
  const errorId = `${formId}-error`;
  const amountInputRef = useRef<HTMLInputElement>(null);
  const pendingAttemptRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const [mode, setMode] = useState<EntryMode>("expense");
  const [accountId, setAccountId] = useState(
    initialAccountId && accounts.some((a) => a.id === initialAccountId)
      ? initialAccountId
      : (accounts[0]?.id ?? ""),
  );
  const [toAccountId, setToAccountId] = useState(accounts[1]?.id ?? accounts[0]?.id ?? "");
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const [occurredOn, setOccurredOn] = useState(() => getLocalDateIso());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<ErrorField>(null);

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

  useEffect(() => {
    if (!autoFocusAmountDesktop) return;
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(min-width: 768px)").matches
    ) {
      const frame = requestAnimationFrame(() => amountInputRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
  }, [autoFocusAmountDesktop]);

  const focusField = (field: ErrorField): void => {
    setErrorField(field);
    if (field === "amount") {
      requestAnimationFrame(() => amountInputRef.current?.focus());
    } else if (field === "account") {
      requestAnimationFrame(() => document.getElementById(`${formId}-account`)?.focus());
    } else if (field === "toAccount") {
      requestAnimationFrame(() => document.getElementById(`${formId}-to-account`)?.focus());
    }
  };

  const selectedAccount =
    accounts.find((a) => a.id === (accountId || accounts[0]?.id)) ?? accounts[0];
  const entryCurrency = selectedAccount?.currency ?? defaultCurrency;
  const minorUnits = getCurrencyMinorUnits(entryCurrency);
  const sameCurrencyTargets = accounts.filter(
    (a) => a.currency === entryCurrency && a.id !== selectedAccount?.id,
  );
  const effectiveTransferToId =
    toAccountId && sameCurrencyTargets.some((a) => a.id === toAccountId)
      ? toAccountId
      : (sameCurrencyTargets[0]?.id ?? "");
  const amountPlaceholder =
    minorUnits === 0 ? "0" : minorUnits === 3 ? "0.000" : "0.00";
  const adjustmentPlaceholder =
    minorUnits === 0 ? "-50 or 50" : minorUnits === 3 ? "-50.000 or 50.000" : "-50.00 or 50.00";

  const availableCategories = categories.filter((c) =>
    mode === "income" || mode === "expense" ? c.kind === mode : false,
  );
  const accountOptions: ReadonlyArray<SelectOption> = accounts.map((acc) => ({
    value: acc.id,
    label: acc.name,
    meta: [ACCOUNT_TYPE_LABELS[acc.type], acc.currency],
    note: acc.isLiquid ? undefined : "Excluded",
  }));
  const transferTargetOptions: ReadonlyArray<SelectOption> =
    sameCurrencyTargets.length === 0
      ? [{ value: "", label: `No other ${entryCurrency} account`, disabled: true }]
      : sameCurrencyTargets.map((acc) => ({
          value: acc.id,
          label: acc.name,
          meta: [ACCOUNT_TYPE_LABELS[acc.type], acc.currency],
          note: acc.isLiquid ? undefined : "Excluded",
        }));
  const categoryOptions: ReadonlyArray<SelectOption> = [
    { value: "", label: "Uncategorized" },
    ...availableCategories.map((cat) => ({
      value: cat.id,
      label: cat.name,
    })),
  ];
  const modeOptions = isQuickAdd ? QUICK_ADD_MODE_OPTIONS : INLINE_MODE_OPTIONS;

  const clearError = (): void => {
    setError(null);
    setErrorField(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    clearError();

    const effectiveFromId = accountId || accounts[0]?.id || "";
    if (!effectiveFromId) {
      setError("Add an account before logging transactions.");
      focusField("account");
      return;
    }

    const minor = parseToMinor(amount, entryCurrency);
    if (minor === null) {
      setError(
        `Enter a valid amount with up to ${minorUnits} decimal place${minorUnits === 1 ? "" : "s"}.`,
      );
      focusField("amount");
      return;
    }

    setBusy(true);
    try {
      if (mode === "transfer") {
        const effectiveToId = effectiveTransferToId;
        if (!effectiveToId || effectiveToId === effectiveFromId) {
          setError(
            `Add a second ${entryCurrency} account to record a same-currency transfer.`,
          );
          focusField("toAccount");
          setBusy(false);
          return;
        }
        if (minor <= 0) {
          setError("Enter a transfer amount greater than zero.");
          focusField("amount");
          setBusy(false);
          return;
        }
        const transferPayload = {
          fromAccountId: effectiveFromId,
          toAccountId: effectiveToId,
          amountMinor: minor,
          occurredOn,
          note: note.trim() || null,
        };
        const fingerprint = JSON.stringify({ kind: "transfer", ...transferPayload });
        const idempotencyKey =
          pendingAttemptRef.current?.fingerprint === fingerprint
            ? pendingAttemptRef.current.key
            : generateIdempotencyKey();
        pendingAttemptRef.current = { fingerprint, key: idempotencyKey };
        await createTransfer(transferPayload, { idempotencyKey });
      } else {
        if (mode === "adjustment" ? minor === 0 : minor <= 0) {
          setError(
            mode === "adjustment"
              ? "Enter a non-zero signed adjustment amount."
              : "Enter an amount greater than zero.",
          );
          focusField("amount");
          setBusy(false);
          return;
        }
        const txPayload = {
          accountId: effectiveFromId,
          categoryId:
            (mode === "income" || mode === "expense") && categoryId
              ? categoryId
              : null,
          type: mode,
          amountMinor: minor,
          occurredOn,
          note: note.trim() || null,
        };
        const fingerprint = JSON.stringify({ kind: "tx", ...txPayload });
        const idempotencyKey =
          pendingAttemptRef.current?.fingerprint === fingerprint
            ? pendingAttemptRef.current.key
            : generateIdempotencyKey();
        pendingAttemptRef.current = { fingerprint, key: idempotencyKey };
        await createTransaction(txPayload, { idempotencyKey });
      }

      pendingAttemptRef.current = null;
      setAmount("");
      setNote("");
      setCategoryId("");
      await onSaved(mode);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not save entry. Please try again.",
      );
      setErrorField(null);
    } finally {
      setBusy(false);
    }
  };

  const amountField = (
    <div className="space-y-1.5">
      <label htmlFor={`${formId}-amount`} className="block text-sm font-medium">
        Amount ({entryCurrency})
      </label>
      <Input
        ref={amountInputRef}
        id={`${formId}-amount`}
        type="text"
        inputMode={getAmountInputMode(entryCurrency, mode === "adjustment")}
        required
        aria-invalid={errorField === "amount" || undefined}
        aria-describedby={errorField === "amount" && error ? errorId : undefined}
        value={amount}
        onChange={(e) => {
          setAmount(e.target.value);
          if (errorField === "amount") clearError();
        }}
        placeholder={mode === "adjustment" ? adjustmentPlaceholder : amountPlaceholder}
        className={isQuickAdd ? "tabular-mono text-lg font-medium" : "tabular-mono"}
      />
    </div>
  );

  const accountField = (
    <div className="space-y-1.5">
      <span id={`${formId}-account-label`} className="block text-sm font-medium">
        {mode === "transfer" ? "From account" : "Account"}
      </span>
      <Select
        id={`${formId}-account`}
        labelId={`${formId}-account-label`}
        sheetTitle={mode === "transfer" ? "Select source account" : "Select account"}
        value={accountId || accounts[0]?.id || ""}
        options={accountOptions}
        onChange={(nextId) => {
          setAccountId(nextId);
          if (errorField === "account" || errorField === "toAccount") clearError();
        }}
      />
    </div>
  );

  const toOrCategoryField =
    mode === "transfer" ? (
      <div className="space-y-1.5">
        <span id={`${formId}-to-account-label`} className="block text-sm font-medium">
          To account ({entryCurrency})
        </span>
        <Select
          id={`${formId}-to-account`}
          labelId={`${formId}-to-account-label`}
          sheetTitle={`Select destination account (${entryCurrency})`}
          value={effectiveTransferToId}
          placeholder={`No other ${entryCurrency} account`}
          disabled={sameCurrencyTargets.length === 0}
          options={transferTargetOptions}
          onChange={(nextId) => {
            setToAccountId(nextId);
            if (errorField === "toAccount") clearError();
          }}
        />
        {accounts.some((acc) => acc.currency !== entryCurrency) && (
          <p className="text-xs text-muted-foreground">
            {sameCurrencyTargets.length === 0
              ? "Transfers must share the same currency. Log separate entries for cross-currency moves."
              : `Showing ${entryCurrency} accounts only.`}
          </p>
        )}
      </div>
    ) : (
      (mode === "income" || mode === "expense") && (
        <div className="space-y-1.5">
          <span id={`${formId}-category-label`} className="block text-sm font-medium">
            Category (optional)
          </span>
          <Select
            id={`${formId}-category`}
            labelId={`${formId}-category-label`}
            sheetTitle="Select category"
            value={categoryId}
            options={categoryOptions}
            onChange={setCategoryId}
          />
        </div>
      )
    );

  const dateField = (
    <div className="space-y-1.5">
      <label htmlFor={`${formId}-date`} className="block text-sm font-medium">
        Date
      </label>
      <Input
        id={`${formId}-date`}
        type="date"
        required
        value={occurredOn}
        onChange={(e) => setOccurredOn(e.target.value)}
        className="tabular-mono"
      />
    </div>
  );

  const noteField = (
    <div className="space-y-1.5">
      <label htmlFor={`${formId}-note`} className="block text-sm font-medium">
        Note (optional)
      </label>
      <Input
        id={`${formId}-note`}
        maxLength={500}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Coffee, salary, wallet top-up…"
      />
    </div>
  );

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className={
        isQuickAdd
          ? "space-y-4"
          : "reveal-discrete space-y-4 border-b border-border pb-6"
      }
    >
      {isQuickAdd ? (
        <SegmentedControl
          ariaLabel="Entry type"
          value={mode}
          options={modeOptions}
          onChange={(nextMode) => {
            setMode(nextMode);
            setCategoryId("");
            clearError();
          }}
        />
      ) : (
        <div
          className="grid grid-cols-2 gap-1 border-b border-border sm:grid-cols-4"
          role="group"
          aria-label="Entry type"
        >
          {modeOptions.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={mode === item.value}
              onClick={() => {
                setMode(item.value);
                setCategoryId("");
                clearError();
              }}
              className={
                mode === item.value
                  ? "motion-crisp min-h-11 border-b-2 border-primary pb-2 text-sm font-medium text-foreground motion-safe:active:scale-[0.98]"
                  : "motion-crisp min-h-11 border-b-2 border-transparent pb-2 text-sm font-medium text-muted-foreground hover:text-foreground motion-safe:active:scale-[0.98]"
              }
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {error && (
        <p
          id={errorId}
          role="alert"
          className="border-l-2 border-destructive pl-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      {isQuickAdd ? (
        <>
          {amountField}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {accountField}
            {toOrCategoryField}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {dateField}
            {noteField}
          </div>
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {accountField}
            {toOrCategoryField}
            {amountField}
            {dateField}
          </div>
          {noteField}
        </>
      )}

      <div className={isQuickAdd ? "flex flex-wrap gap-2 pt-1" : "pt-0"}>
        {isQuickAdd && onCancel && (
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          className={isQuickAdd ? "flex-1" : "w-full sm:w-auto"}
          disabled={busy}
        >
          {busy
            ? "Saving…"
            : mode === "transfer"
              ? "Record transfer"
              : mode === "income"
                ? "Save income"
                : mode === "expense"
                  ? "Save expense"
                  : "Save adjustment"}
        </Button>
      </div>
    </form>
  );
}
