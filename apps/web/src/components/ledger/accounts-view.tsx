import {
  SUPPORTED_CURRENCIES,
  formatMinor,
  getAmountInputMode,
  getCurrencyMinorUnits,
  minorToPlainDecimal,
  parseToMinor,
  type Account,
  type AccountType,
  type Category,
  type CategoryKind,
} from "@finance-tracker/shared";
import { ArrowRight, ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { SegmentedShareBar } from "@/components/ui/data-viz";
import { ACCOUNT_TYPE_ICONS, ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { AccountsSkeleton } from "@/components/ui/skeleton";
import {
  ApiClientError,
  createAccount,
  createCategory,
  deleteAccount,
  deleteCategory,
  updateAccount,
} from "@/lib/api";
import { MOTION_ROW_EXIT_MS } from "@/lib/motion";

const STARTER_CATEGORIES: ReadonlyArray<{ name: string; kind: CategoryKind }> = [
  { name: "Food & Groceries", kind: "expense" },
  { name: "Bills & Utilities", kind: "expense" },
  { name: "Transport", kind: "expense" },
  { name: "Salary", kind: "income" },
];

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  e_wallet: "E-wallet",
  bank: "Bank",
  cash: "Cash",
  savings: "Savings",
  credit: "Credit card",
  other: "Other",
};

const ACCOUNT_TYPES: ReadonlyArray<{ value: AccountType; label: string }> = [
  { value: "e_wallet", label: ACCOUNT_TYPE_LABELS.e_wallet },
  { value: "bank", label: ACCOUNT_TYPE_LABELS.bank },
  { value: "cash", label: ACCOUNT_TYPE_LABELS.cash },
  { value: "savings", label: ACCOUNT_TYPE_LABELS.savings },
  { value: "credit", label: ACCOUNT_TYPE_LABELS.credit },
  { value: "other", label: ACCOUNT_TYPE_LABELS.other },
];

const CURRENCY_OPTIONS = SUPPORTED_CURRENCIES.map((code) => ({
  value: code,
  label: code,
}));

const CATEGORY_KIND_OPTIONS: ReadonlyArray<{ value: CategoryKind; label: string }> = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
];

export interface AccountsViewProps {
  defaultCurrency: string;
  accounts: Account[];
  categories: Category[];
  loading: boolean;
  onInspectAccount?: (accountId: string) => void;
  onRefresh: () => Promise<void>;
}

export function AccountsView({
  defaultCurrency,
  accounts,
  categories,
  loading,
  onInspectAccount,
  onRefresh,
}: AccountsViewProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>("e_wallet");
  const [currency, setCurrency] = useState(defaultCurrency);
  const [openingBalance, setOpeningBalance] = useState("");
  const [isLiquid, setIsLiquid] = useState(true);
  const [addErrorField, setAddErrorField] = useState<"name" | "opening" | null>(null);
  const prevAddNegRef = useRef(false);

  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editType, setEditType] = useState<AccountType>("e_wallet");
  const [editOpening, setEditOpening] = useState("");
  const [editIsLiquid, setEditIsLiquid] = useState(true);
  const [editError, setEditError] = useState<string | null>(null);
  const [editErrorField, setEditErrorField] = useState<"name" | "opening" | null>(null);
  const prevEditNegRef = useRef(false);

  const [confirmDeleteAccountId, setConfirmDeleteAccountId] = useState<string | null>(null);
  const [categoryName, setCategoryName] = useState("");
  const [categoryKind, setCategoryKind] = useState<CategoryKind>("expense");
  const [confirmDeleteCategoryId, setConfirmDeleteCategoryId] = useState<string | null>(null);
  const [exitingCategoryIds, setExitingCategoryIds] = useState<Set<string>>(() => new Set());
  const categoryExitTimersRef = useRef<Map<string, number>>(new Map());

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hadSkeletonRef = useRef(loading && accounts.length === 0);
  const [revealAfterSkeleton, setRevealAfterSkeleton] = useState(false);

  useEffect(() => {
    setCurrency(defaultCurrency);
  }, [defaultCurrency]);

  useEffect(() => {
    const timers = categoryExitTimersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (loading && accounts.length === 0) {
      hadSkeletonRef.current = true;
    } else if (!loading && hadSkeletonRef.current) {
      hadSkeletonRef.current = false;
      setRevealAfterSkeleton(true);
    }
  }, [loading, accounts.length]);

  const openingDecimals = getCurrencyMinorUnits(currency);
  const openingPlaceholder =
    openingDecimals === 0 ? "0" : openingDecimals === 3 ? "0.000" : "0.00";
  const parsedAddOpening = openingBalance.trim()
    ? parseToMinor(openingBalance, currency)
    : 0;
  const isAddNegative = parsedAddOpening !== null && parsedAddOpening < 0;

  // Per-currency liquidity buckets (ISO 4217 — never mix distinct currencies)
  const currencyBuckets = new Map<string, { liquid: number; excluded: number }>();
  for (const account of accounts) {
    const bucket = currencyBuckets.get(account.currency) ?? {
      liquid: 0,
      excluded: 0,
    };
    if (account.isLiquid) {
      bucket.liquid += account.currentBalanceMinor;
    } else {
      bucket.excluded += account.currentBalanceMinor;
    }
    currencyBuckets.set(account.currency, bucket);
  }
  const sortedCurrencies = [...currencyBuckets.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  );
  const hasMultipleCurrencies = sortedCurrencies.length > 1;

  const handleAddOpeningChange = (raw: string): void => {
    setOpeningBalance(raw);
    if (addErrorField === "opening") {
      setAddErrorField(null);
      setError(null);
    }
    const parsed = raw.trim() ? parseToMinor(raw, currency) : 0;
    const isNowNeg = parsed !== null && parsed < 0;
    if (isNowNeg && !prevAddNegRef.current) {
      setIsLiquid(false);
    }
    prevAddNegRef.current = isNowNeg;
  };

  const handleAddAccount = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setAddErrorField(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Enter a name for this account.");
      setAddErrorField("name");
      requestAnimationFrame(() => document.getElementById("acc-name")?.focus());
      return;
    }
    const rawOpening = openingBalance.trim();
    const minor = parseToMinor(rawOpening.length > 0 ? rawOpening : "0", currency);
    if (minor === null) {
      setError(`Enter a valid balance with up to ${openingDecimals} decimal place${openingDecimals === 1 ? "" : "s"}.`);
      setAddErrorField("opening");
      requestAnimationFrame(() => document.getElementById("acc-opening")?.focus());
      return;
    }

    setBusy(true);
    try {
      await createAccount({
        name: trimmedName,
        type,
        currency,
        openingBalanceMinor: minor,
        isLiquid,
      });
      setName("");
      setOpeningBalance("");
      prevAddNegRef.current = false;
      setIsLiquid(true);
      setType("e_wallet");
      setShowAddForm(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not add account.");
    } finally {
      setBusy(false);
    }
  };

  const openEditAccount = (account: Account): void => {
    setError(null);
    setEditError(null);
    setEditErrorField(null);
    setConfirmDeleteAccountId(null);
    if (editingAccountId === account.id) {
      setEditingAccountId(null);
      return;
    }
    setEditingAccountId(account.id);
    setEditName(account.name);
    setEditType(account.type);
    setEditOpening(minorToPlainDecimal(account.openingBalanceMinor, account.currency));
    setEditIsLiquid(account.isLiquid);
    prevEditNegRef.current = account.openingBalanceMinor < 0;
  };

  const handleEditOpeningChange = (raw: string, accountCurrency: string): void => {
    setEditOpening(raw);
    if (editErrorField === "opening") {
      setEditErrorField(null);
      setEditError(null);
    }
    const parsed = raw.trim() ? parseToMinor(raw, accountCurrency) : 0;
    const isNowNeg = parsed !== null && parsed < 0;
    if (isNowNeg && !prevEditNegRef.current) {
      setEditIsLiquid(false);
    }
    prevEditNegRef.current = isNowNeg;
  };

  const handleSaveAccountEdit = async (
    event: FormEvent<HTMLFormElement>,
    account: Account,
  ): Promise<void> => {
    event.preventDefault();
    setEditError(null);
    setEditErrorField(null);
    const trimmedName = editName.trim();
    if (!trimmedName) {
      setEditError("Enter a name for this account.");
      setEditErrorField("name");
      requestAnimationFrame(() =>
        document.getElementById(`edit-acc-name-${account.id}`)?.focus(),
      );
      return;
    }
    const rawOpening = editOpening.trim();
    const decimals = getCurrencyMinorUnits(account.currency);
    const minor = parseToMinor(rawOpening.length > 0 ? rawOpening : "0", account.currency);
    if (minor === null) {
      setEditError(
        `Enter a valid balance with up to ${decimals} decimal place${decimals === 1 ? "" : "s"}.`,
      );
      setEditErrorField("opening");
      requestAnimationFrame(() =>
        document.getElementById(`edit-acc-opening-${account.id}`)?.focus(),
      );
      return;
    }

    setBusy(true);
    try {
      await updateAccount(account.id, {
        name: trimmedName,
        type: editType,
        openingBalanceMinor: minor,
        isLiquid: editIsLiquid,
      });
      setEditingAccountId(null);
      setEditError(null);
      setEditErrorField(null);
      await onRefresh();
    } catch (err) {
      setEditError(
        err instanceof ApiClientError ? err.message : "Could not update account.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleToggleLiquid = async (account: Account): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await updateAccount(account.id, { isLiquid: !account.isLiquid });
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not update account.");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccount = async (accountId: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(accountId);
      setConfirmDeleteAccountId(null);
      setEditingAccountId((prev) => (prev === accountId ? null : prev));
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not delete account.");
    } finally {
      setBusy(false);
    }
  };

  const handleAddCategory = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    const trimmed = categoryName.trim();
    if (!trimmed) {
      setError("Enter a category name.");
      requestAnimationFrame(() => document.getElementById("cat-name")?.focus());
      return;
    }
    setBusy(true);
    try {
      await createCategory({ name: trimmed, kind: categoryKind });
      setCategoryName("");
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not add category.");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCategory = async (categoryId: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await deleteCategory(categoryId);
      setConfirmDeleteCategoryId(null);
      setExitingCategoryIds((prev) => {
        const next = new Set(prev);
        next.add(categoryId);
        return next;
      });
      const existingTimer = categoryExitTimersRef.current.get(categoryId);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }
      const timerId = window.setTimeout(() => {
        categoryExitTimersRef.current.delete(categoryId);
        setExitingCategoryIds((prev) => {
          const next = new Set(prev);
          next.delete(categoryId);
          return next;
        });
        void onRefresh();
      }, MOTION_ROW_EXIT_MS);
      categoryExitTimersRef.current.set(categoryId, timerId);
    } catch (err) {
      setExitingCategoryIds((prev) => {
        if (!prev.has(categoryId)) return prev;
        const next = new Set(prev);
        next.delete(categoryId);
        return next;
      });
      setError(err instanceof ApiClientError ? err.message : "Could not delete category.");
    } finally {
      setBusy(false);
    }
  };

  const handleAddStarterCategories = async (): Promise<void> => {
    setBusy(true);
    setError(null);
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
    <div className="space-y-6">
      <section aria-labelledby="accounts-heading" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1
              id="accounts-heading"
              tabIndex={-1}
              className="text-2xl font-semibold tracking-tight focus:outline-none"
            >
              Accounts &amp; wallets
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Balances are calculated from opening balance plus every transaction.
            </p>
          </div>
          <Button
            variant={showAddForm ? "outline" : "primary"}
            size="sm"
            onClick={() => {
              setShowAddForm((prev) => !prev);
              setError(null);
              setAddErrorField(null);
            }}
          >
            <Plus className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
            {showAddForm ? "Close" : "Add account"}
          </Button>
        </div>

        {/* Per-currency liquidity overview */}
        {sortedCurrencies.length > 0 && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {sortedCurrencies.map(([curr, bucket]) => {
              const liquidWeight = Math.max(0, bucket.liquid);
              const excludedWeight = Math.max(0, bucket.excluded);
              const totalWeight = liquidWeight + excludedWeight;
              const liquidPct =
                totalWeight > 0
                  ? Math.round((liquidWeight / totalWeight) * 100)
                  : 0;
              const excludedPct = totalWeight > 0 ? 100 - liquidPct : 0;

              return (
                <div
                  key={curr}
                  className="panel-container space-y-4 rounded-lg border border-border bg-surface p-5"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-xs font-medium text-muted-foreground">
                      Liquidity split ({curr})
                    </p>
                    <p className="tabular-mono text-lg font-semibold text-foreground">
                      {formatMinor(
                        bucket.liquid,
                        curr,
                        hasMultipleCurrencies ? { showCode: true } : undefined,
                      )}
                    </p>
                  </div>
                  <SegmentedShareBar
                    currency={curr}
                    ariaLabel={`${curr} liquidity split: ${liquidPct} percent liquid, ${excludedPct} percent excluded`}
                    segments={[
                      {
                        id: `${curr}-liquid`,
                        label: "Liquid (Safe-to-Spend)",
                        valueMinor: bucket.liquid,
                        sharePct: liquidPct,
                        tone: "primary",
                      },
                      {
                        id: `${curr}-excluded`,
                        label: "Excluded (credit / reserve)",
                        valueMinor: bucket.excluded,
                        sharePct: excludedPct,
                        tone: "warning",
                      },
                    ]}
                  />
                </div>
              );
            })}
          </div>
        )}

        {error && (
          <p
            id="accounts-error"
            role="alert"
            className="border-l-2 border-destructive pl-3 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        {showAddForm && (
          <form
            onSubmit={handleAddAccount}
            noValidate
            className="reveal-discrete space-y-4 rounded-lg border border-border bg-surface p-5"
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="acc-name" className="block text-sm font-medium">
                  Name
                </label>
                <Input
                  id="acc-name"
                  required
                  maxLength={80}
                  aria-invalid={addErrorField === "name" || undefined}
                  aria-describedby={addErrorField === "name" && error ? "accounts-error" : undefined}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (addErrorField === "name") {
                      setAddErrorField(null);
                      setError(null);
                    }
                  }}
                  placeholder="BPI Checking"
                />
              </div>
              <div className="space-y-1.5">
                <span
                  id="acc-type-label"
                  className="block text-sm font-medium"
                >
                  Type
                </span>
                <Select
                  id="acc-type"
                  labelId="acc-type-label"
                  sheetTitle="Select account type"
                  value={type}
                  options={ACCOUNT_TYPES}
                  onChange={(value) => {
                    const next = value as AccountType;
                    setType(next);
                    if (next === "credit") {
                      setIsLiquid(false);
                    } else if (!isAddNegative) {
                      setIsLiquid(true);
                    }
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <span
                  id="acc-currency-label"
                  className="block text-sm font-medium"
                >
                  Currency
                </span>
                <Select
                  id="acc-currency"
                  labelId="acc-currency-label"
                  sheetTitle="Select currency"
                  value={currency}
                  options={CURRENCY_OPTIONS}
                  onChange={setCurrency}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="acc-opening" className="block text-sm font-medium">
                  Opening balance ({currency})
                </label>
                <Input
                  id="acc-opening"
                  type="text"
                  inputMode={getAmountInputMode(currency, true)}
                  aria-invalid={addErrorField === "opening" || undefined}
                  aria-describedby={addErrorField === "opening" && error ? "accounts-error" : undefined}
                  placeholder={openingPlaceholder}
                  value={openingBalance}
                  onChange={(e) => handleAddOpeningChange(e.target.value)}
                  className="tabular-mono"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={isLiquid}
                  onChange={(e) => setIsLiquid(e.target.checked)}
                  className="h-5 w-5 rounded border-border-control"
                />
                <span>Include in Safe-to-Spend (liquid balance)</span>
              </label>
              <p className="pl-8 text-xs text-muted-foreground">
                {type === "credit" || isAddNegative
                  ? "Unchecked by default for credit or negative balances. Leave unchecked unless this should reduce Safe-to-Spend."
                  : "Uncheck for emergency funds, locked savings, or credit cards."}
              </p>
            </div>

            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save account"}
            </Button>
          </form>
        )}

        {loading && accounts.length === 0 ? (
          <AccountsSkeleton />
        ) : accounts.length === 0 ? (
          <div className="space-y-3 rounded-lg border border-border bg-surface py-10 text-center">
            <p className="text-sm font-medium text-foreground">
              No accounts yet.
            </p>
            <p className="text-sm text-muted-foreground">
              Add a wallet, bank account, or cash balance to start tracking.
            </p>
            <Button size="sm" onClick={() => setShowAddForm(true)}>
              Add your first account
            </Button>
          </div>
        ) : (
          <ul
            className={`grid grid-cols-1 gap-4 md:grid-cols-2${
              revealAfterSkeleton ? " motion-content-fade" : ""
            }`}
          >
            {accounts.map((account) => {
              const isConfirming = confirmDeleteAccountId === account.id;
              const isEditing = editingAccountId === account.id;
              const AccountIcon = ACCOUNT_TYPE_ICONS[account.type];
              const parsedEditOpening = editOpening.trim()
                ? parseToMinor(editOpening, account.currency)
                : 0;
              const isEditNegative = parsedEditOpening !== null && parsedEditOpening < 0;

              return (
                <li
                  key={account.id}
                  className="panel-container flex flex-col justify-between gap-4 rounded-lg border border-border bg-surface p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <AccountIcon
                        className="mt-1 h-4 w-4 shrink-0 text-muted-foreground"
                        strokeWidth={ICON_STROKE_WIDTH}
                        aria-hidden="true"
                      />
                      <div>
                        <p className="text-base font-medium text-foreground">
                          {account.name}
                        </p>
                        <p className="flex flex-wrap gap-x-2.5 text-xs text-muted-foreground">
                          <span>{ACCOUNT_TYPE_LABELS[account.type]}</span>
                          <span className="tabular-mono">{account.currency}</span>
                          <span>{account.isLiquid ? "Liquid" : "Excluded"}</span>
                        </p>
                      </div>
                    </div>
                    <p
                      className={`tabular-mono text-lg font-semibold ${
                        account.currentBalanceMinor < 0
                          ? "text-destructive"
                          : "text-foreground"
                      }`}
                    >
                      {formatMinor(
                        account.currentBalanceMinor,
                        account.currency,
                        hasMultipleCurrencies ? { showCode: true } : undefined,
                      )}
                    </p>
                  </div>

                  {isEditing && (
                    <form
                      onSubmit={(e) => void handleSaveAccountEdit(e, account)}
                      noValidate
                      className="reveal-discrete space-y-3 border-l-2 border-primary bg-background p-4"
                    >
                      {editError && (
                        <p
                          id={`edit-acc-error-${account.id}`}
                          role="alert"
                          className="border-l-2 border-destructive pl-3 text-xs text-destructive"
                        >
                          {editError}
                        </p>
                      )}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1 sm:col-span-2">
                          <label
                            htmlFor={`edit-acc-name-${account.id}`}
                            className="block text-xs font-medium text-foreground"
                          >
                            Name
                          </label>
                          <Input
                            id={`edit-acc-name-${account.id}`}
                            maxLength={80}
                            aria-invalid={editErrorField === "name" || undefined}
                            aria-describedby={
                              editErrorField === "name" && editError
                                ? `edit-acc-error-${account.id}`
                                : undefined
                            }
                            value={editName}
                            onChange={(e) => {
                              setEditName(e.target.value);
                              if (editErrorField === "name") {
                                setEditErrorField(null);
                                setEditError(null);
                              }
                            }}
                          />
                        </div>

                        <div className="space-y-1">
                          <span
                            id={`edit-acc-type-label-${account.id}`}
                            className="block text-xs font-medium text-foreground"
                          >
                            Type
                          </span>
                          <Select
                            id={`edit-acc-type-${account.id}`}
                            labelId={`edit-acc-type-label-${account.id}`}
                            sheetTitle="Select account type"
                            value={editType}
                            options={ACCOUNT_TYPES}
                            onChange={(value) => {
                              const next = value as AccountType;
                              setEditType(next);
                              if (next === "credit") {
                                setEditIsLiquid(false);
                              }
                            }}
                          />
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor={`edit-acc-opening-${account.id}`}
                            className="block text-xs font-medium text-foreground"
                          >
                            Opening balance ({account.currency})
                          </label>
                          <Input
                            id={`edit-acc-opening-${account.id}`}
                            type="text"
                            inputMode={getAmountInputMode(account.currency, true)}
                            aria-invalid={editErrorField === "opening" || undefined}
                            aria-describedby={
                              editErrorField === "opening" && editError
                                ? `edit-acc-error-${account.id}`
                                : undefined
                            }
                            className="tabular-mono"
                            value={editOpening}
                            onChange={(e) =>
                              handleEditOpeningChange(e.target.value, account.currency)
                            }
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-xs text-foreground">
                          <input
                            type="checkbox"
                            checked={editIsLiquid}
                            onChange={(e) => setEditIsLiquid(e.target.checked)}
                            className="h-4 w-4 rounded border-border-control"
                          />
                          <span>Include in Safe-to-Spend (liquid balance)</span>
                        </label>
                        {(editType === "credit" || isEditNegative) && (
                          <p className="pl-6 text-xs text-muted-foreground">
                            Negative or credit balances reduce Safe-to-Spend if included.
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => {
                            setEditingAccountId(null);
                            setEditError(null);
                            setEditErrorField(null);
                          }}
                        >
                          Cancel
                        </Button>
                        <Button type="submit" size="sm" disabled={busy}>
                          {busy ? "Saving…" : "Save changes"}
                        </Button>
                      </div>
                    </form>
                  )}

                  <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                    {onInspectAccount && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onInspectAccount(account.id)}
                        disabled={busy}
                      >
                        View transactions
                        <ArrowRight className="h-3.5 w-3.5" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
                      </Button>
                    )}

                    <Button
                      variant="ghost"
                      size="sm"
                      aria-expanded={isEditing}
                      onClick={() => openEditAccount(account)}
                      disabled={busy}
                    >
                      <Pencil className="h-3.5 w-3.5" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
                      <span>{isEditing ? "Close" : "Edit"}</span>
                    </Button>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void handleToggleLiquid(account)}
                      disabled={busy}
                    >
                      {account.isLiquid ? "Exclude" : "Include"}
                    </Button>

                    {!isConfirming ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setEditingAccountId(null);
                          setConfirmDeleteAccountId(account.id);
                        }}
                        disabled={busy}
                        aria-label={`Delete ${account.name}`}
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
                      </Button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-destructive">
                          Deletes its transactions and paired transfers too.
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleDeleteAccount(account.id)}
                          disabled={busy}
                          className="border-destructive text-destructive"
                        >
                          Confirm delete
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDeleteAccountId(null)}
                          disabled={busy}
                        >
                          Cancel
                        </Button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <details className="group rounded-lg border border-border bg-surface px-5 py-4">
        <summary className="motion-crisp flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-md text-sm font-medium text-foreground motion-safe:active:scale-[0.98]">
          <span>Categories (optional)</span>
          <span className="flex items-center gap-2">
            <span className="tabular-mono text-xs text-muted-foreground">
              {categories.length}
            </span>
            <ChevronDown
              className="motion-chevron h-4 w-4 shrink-0 text-muted-foreground group-open:rotate-180"
              strokeWidth={ICON_STROKE_WIDTH}
              aria-hidden="true"
            />
          </span>
        </summary>

        <div className="mt-4 space-y-4 border-t border-border pt-4">
          <form onSubmit={handleAddCategory} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1.5">
              <label htmlFor="cat-name" className="block text-sm font-medium">
                New category
              </label>
              <Input
                id="cat-name"
                maxLength={60}
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value)}
                placeholder="Groceries"
              />
            </div>
            <div className="w-full space-y-1.5 sm:w-36">
              <span
                id="cat-kind-label"
                className="block text-sm font-medium"
              >
                Kind
              </span>
              <Select
                id="cat-kind"
                labelId="cat-kind-label"
                sheetTitle="Select category kind"
                value={categoryKind}
                options={CATEGORY_KIND_OPTIONS}
                onChange={(value) => setCategoryKind(value as CategoryKind)}
              />
            </div>
            <Button type="submit" variant="outline" disabled={busy}>
              Add
            </Button>
          </form>

          {categories.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <p className="text-xs text-muted-foreground">
                Start quickly with common categories (Food &amp; Groceries, Bills &amp; Utilities, Transport, Salary).
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void handleAddStarterCategories()}
              >
                Add starter categories
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {categories.map((cat) => {
                const isConfirmingCategory = confirmDeleteCategoryId === cat.id;
                return (
                  <li
                    key={cat.id}
                    data-exiting={exitingCategoryIds.has(cat.id) ? "true" : undefined}
                    className="motion-row-exit flex min-h-11 flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <span className="flex items-baseline gap-x-2 text-sm text-foreground">
                      <span>{cat.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {cat.kind === "income" ? "Income" : "Expense"}
                      </span>
                    </span>
                    {isConfirmingCategory ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleDeleteCategory(cat.id)}
                          className="border-destructive text-destructive"
                        >
                          Confirm delete
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => setConfirmDeleteCategoryId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Delete category ${cat.name}`}
                        onClick={() => setConfirmDeleteCategoryId(cat.id)}
                        disabled={busy}
                        className="motion-crisp inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive motion-safe:active:scale-[0.98]"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </details>
    </div>
  );
}
