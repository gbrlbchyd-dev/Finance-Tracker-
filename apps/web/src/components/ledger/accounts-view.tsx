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
import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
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
  onRefresh: () => Promise<void>;
}

export function AccountsView({
  defaultCurrency,
  accounts,
  categories,
  loading,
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

  const liquidByCurrency = new Map<string, number>();
  for (const account of accounts) {
    if (!account.isLiquid) continue;
    liquidByCurrency.set(
      account.currency,
      (liquidByCurrency.get(account.currency) ?? 0) + account.currentBalanceMinor,
    );
  }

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

  return (
    <div className="space-y-8">
      <section aria-labelledby="accounts-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1
              id="accounts-heading"
              tabIndex={-1}
              className="text-2xl font-semibold tracking-tight focus:outline-none"
            >
              Accounts & wallets
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Balances are calculated from opening balance plus every ledger entry.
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
            <Plus className="h-4 w-4" aria-hidden="true" />
            {showAddForm ? "Close" : "Add account"}
          </Button>
        </div>

        {liquidByCurrency.size > 0 && (
          <div className="flex flex-wrap gap-6 border-t border-b border-border py-3">
            {[...liquidByCurrency.entries()].map(([curr, total]) => (
              <div key={curr}>
                <p className="text-xs text-muted-foreground">
                  Liquid balance ({curr})
                </p>
                <p className="tabular-mono text-xl font-semibold text-foreground">
                  {formatMinor(total, curr)}
                </p>
              </div>
            ))}
          </div>
        )}

        {error && (
          <p role="alert" className="border-l-2 border-destructive pl-3 text-sm text-destructive">
            {error}
          </p>
        )}

        {showAddForm && (
          <form onSubmit={handleAddAccount} noValidate className="space-y-4 border-b border-border pb-6">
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
                className="h-5 w-5 rounded border-border"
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
          <div className="border-t border-b border-border py-8 text-center space-y-3">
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
          <ul className="divide-y divide-border border-t border-b border-border">
            {accounts.map((account) => {
              const isConfirming = confirmDeleteAccountId === account.id;
              const AccountIcon = ACCOUNT_TYPE_ICONS[account.type];
              return (
                <li key={account.id} className="py-4 space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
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
                        <p className="text-xs text-muted-foreground">
                          {account.type.replace("_", " ")} · {account.currency} ·{" "}
                          {account.isLiquid ? "liquid" : "excluded from Safe-to-Spend"}
                        </p>
                      </div>
                    </div>
                    <p className="tabular-mono text-lg font-semibold text-foreground">
                      {formatMinor(account.currentBalanceMinor, account.currency)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void handleToggleLiquid(account)}
                      disabled={busy}
                    >
                      {account.isLiquid ? "Exclude from liquid" : "Include in liquid"}
                    </Button>

                    {!isConfirming ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirmDeleteAccountId(account.id)}
                        disabled={busy}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        Delete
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

      <details className="border-t border-b border-border py-4">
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

          {categories.length > 0 && (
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
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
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
