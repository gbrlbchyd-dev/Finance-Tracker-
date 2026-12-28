import {
  SUPPORTED_CURRENCIES,
  formatMinor,
  getCurrencyMinorUnits,
  parseToMinor,
  type Account,
  type AccountType,
  type Category,
  type CategoryKind,
} from "@finance-tracker/shared";
import { ArrowRight, Plus, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { SegmentedShareBar } from "@/components/ui/data-viz";
import { ACCOUNT_TYPE_ICONS, ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import {
  ApiClientError,
  createAccount,
  createCategory,
  deleteAccount,
  deleteCategory,
  updateAccount,
} from "@/lib/api";

const STARTER_CATEGORIES: ReadonlyArray<{ name: string; kind: CategoryKind }> = [
  { name: "Food & Groceries", kind: "expense" },
  { name: "Bills & Utilities", kind: "expense" },
  { name: "Transport", kind: "expense" },
  { name: "Salary", kind: "income" },
];

const ACCOUNT_TYPES: ReadonlyArray<{ value: AccountType; label: string }> = [
  { value: "e_wallet", label: "E-wallet" },
  { value: "bank", label: "Bank" },
  { value: "cash", label: "Cash" },
  { value: "savings", label: "Savings" },
  { value: "credit", label: "Credit" },
  { value: "other", label: "Other" },
];

const SELECT_CLASS =
  "motion-crisp min-h-11 w-full rounded-md border border-border-control bg-surface px-3 py-2 text-base text-foreground";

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
  const [openingBalance, setOpeningBalance] = useState("0");
  const [isLiquid, setIsLiquid] = useState(true);

  const [confirmDeleteAccountId, setConfirmDeleteAccountId] = useState<string | null>(null);
  const [categoryName, setCategoryName] = useState("");
  const [categoryKind, setCategoryKind] = useState<CategoryKind>("expense");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCurrency(defaultCurrency);
  }, [defaultCurrency]);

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

  const handleAddAccount = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Enter a name for this account.");
      return;
    }
    const minor = parseToMinor(openingBalance, currency);
    if (minor === null) {
      const decimals = getCurrencyMinorUnits(currency);
      setError(`Enter a valid balance with up to ${decimals} decimal place${decimals === 1 ? "" : "s"}.`);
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
      setOpeningBalance("0");
      setShowAddForm(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not add account.");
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
      await onRefresh();
    } catch (err) {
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
                    <p className="text-xs font-medium tracking-wider uppercase text-muted-foreground">
                      Liquidity split ({curr})
                    </p>
                    <p className="tabular-mono text-lg font-semibold text-foreground">
                      {formatMinor(bucket.liquid, curr)}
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
          <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">
            {error}
          </p>
        )}

        {showAddForm && (
          <form
            onSubmit={handleAddAccount}
            noValidate
            className="space-y-4 rounded-lg border border-border bg-surface p-5"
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
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="BPI Checking"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="acc-type" className="block text-sm font-medium">
                  Type
                </label>
                <select
                  id="acc-type"
                  value={type}
                  onChange={(e) => {
                    const next = e.target.value as AccountType;
                    setType(next);
                    setIsLiquid(next !== "credit");
                  }}
                  className={SELECT_CLASS}
                >
                  {ACCOUNT_TYPES.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="acc-currency" className="block text-sm font-medium">
                  Currency
                </label>
                <select
                  id="acc-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className={SELECT_CLASS}
                >
                  {SUPPORTED_CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="acc-opening" className="block text-sm font-medium">
                  Opening balance ({currency})
                </label>
                <Input
                  id="acc-opening"
                  type="text"
                  inputMode="decimal"
                  value={openingBalance}
                  onChange={(e) => setOpeningBalance(e.target.value)}
                  className="tabular-mono"
                />
              </div>
            </div>

            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={isLiquid}
                onChange={(e) => setIsLiquid(e.target.checked)}
                className="h-5 w-5 rounded border-border-control"
              />
              <span>Include in Safe-to-Spend (liquid balance)</span>
            </label>

            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save account"}
            </Button>
          </form>
        )}

        {loading && accounts.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">Loading accounts…</p>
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
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {accounts.map((account) => {
              const isConfirming = confirmDeleteAccountId === account.id;
              const AccountIcon = ACCOUNT_TYPE_ICONS[account.type];
              return (
                <li
                  key={account.id}
                  className="panel-container flex flex-col justify-between gap-4 rounded-lg border border-border bg-surface p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">
                        <AccountIcon
                          className="h-4 w-4"
                          strokeWidth={ICON_STROKE_WIDTH}
                          aria-hidden="true"
                        />
                      </span>
                      <div>
                        <p className="text-base font-medium text-foreground">
                          {account.name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {account.type.replace("_", " ")} · {account.currency} ·{" "}
                          {account.isLiquid ? "liquid" : "excluded"}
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
                      {formatMinor(account.currentBalanceMinor, account.currency)}
                    </p>
                  </div>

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
                        onClick={() => setConfirmDeleteAccountId(account.id)}
                        disabled={busy}
                        aria-label={`Delete ${account.name}`}
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
                      </Button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-destructive">
                          Deletes its transactions too.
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

      <details className="rounded-lg border border-border bg-surface px-5 py-4">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-sm font-medium text-foreground">
          <span>Categories (optional)</span>
          <span className="tabular-mono text-xs text-muted-foreground">
            {categories.length}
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
              <label htmlFor="cat-kind" className="block text-sm font-medium">
                Kind
              </label>
              <select
                id="cat-kind"
                value={categoryKind}
                onChange={(e) => setCategoryKind(e.target.value as CategoryKind)}
                className={SELECT_CLASS}
              >
                <option value="expense">Expense</option>
                <option value="income">Income</option>
              </select>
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
              {categories.map((cat) => (
                <li
                  key={cat.id}
                  className="flex min-h-11 items-center justify-between gap-2 py-2"
                >
                  <span className="text-sm text-foreground">
                    {cat.name}{" "}
                    <span className="text-xs text-muted-foreground">
                      · {cat.kind}
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label={`Delete category ${cat.name}`}
                    onClick={() => void handleDeleteCategory(cat.id)}
                    disabled={busy}
                    className="motion-crisp inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </div>
  );
}
