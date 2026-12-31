import {
  SUPPORTED_CURRENCIES,
  isValidIsoCalendarDate,
  type AuthenticatedUser,
  type MeResponse,
} from "@finance-tracker/shared";
import { Check } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { EditorialDialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  ApiClientError,
  changePassword,
  deleteOwnAccount,
  updateProfile,
} from "@/lib/api";
import { useTransientConfirm } from "@/lib/motion";

const CURRENCY_OPTIONS = SUPPORTED_CURRENCIES.map((code) => ({
  value: code,
  label: code,
}));

export interface ProfilePreferencesPanelProps {
  user: AuthenticatedUser;
  accountsCount?: number;
  billsCount?: number;
  onSessionUpdated: (session: MeResponse) => Promise<void> | void;
  onAccountDeleted?: () => void;
}

export function ProfilePreferencesPanel({
  user,
  accountsCount = 0,
  billsCount = 0,
  onSessionUpdated,
  onAccountDeleted,
}: ProfilePreferencesPanelProps) {
  const [defaultCurrency, setDefaultCurrency] = useState(user.defaultCurrency);
  const [payCycleNextDate, setPayCycleNextDate] = useState(
    user.payCycleNextDate ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmCurrencyOpen, setConfirmCurrencyOpen] = useState(false);
  const saveConfirm = useTransientConfirm<"prefs">();

  // Change password state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordTotp, setPasswordTotp] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordStatus, setPasswordStatus] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Delete account state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirmEmail, setDeleteConfirmEmail] = useState("");
  const [deleteTotp, setDeleteTotp] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    setDefaultCurrency(user.defaultCurrency);
    setPayCycleNextDate(user.payCycleNextDate ?? "");
  }, [user.defaultCurrency, user.payCycleNextDate]);

  const persistPreferences = async (trimmedDate: string): Promise<void> => {
    setBusy(true);
    try {
      const updated = await updateProfile({
        defaultCurrency,
        payCycleNextDate: trimmedDate || null,
      });
      setConfirmCurrencyOpen(false);
      saveConfirm.trigger("prefs");
      setStatus("Saved pay cycle and currency settings.");
      await onSessionUpdated(updated);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not save your preferences right now.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setStatus(null);
    setError(null);

    const trimmedDate = payCycleNextDate.trim();
    if (trimmedDate && !isValidIsoCalendarDate(trimmedDate)) {
      setError("Enter a valid payday date (YYYY-MM-DD), or leave it blank.");
      return;
    }

    const currencyChanged = defaultCurrency !== user.defaultCurrency;
    if (currencyChanged && (accountsCount > 0 || billsCount > 0)) {
      setConfirmCurrencyOpen(true);
      return;
    }

    await persistPreferences(trimmedDate);
  };

  const handleChangePassword = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setPasswordStatus(null);
    setPasswordError(null);

    if (newPassword.length < 10) {
      setPasswordError("Use at least 10 characters for your new password.");
      return;
    }

    setPasswordBusy(true);
    try {
      const trimmedCode = passwordTotp.trim();
      const isTotp = /^\d{6}$/.test(trimmedCode);
      await changePassword({
        currentPassword,
        newPassword,
        totpCode: user.totpEnabled && isTotp ? trimmedCode : undefined,
        recoveryCode:
          user.totpEnabled && trimmedCode && !isTotp ? trimmedCode : undefined,
      });
      setCurrentPassword("");
      setNewPassword("");
      setPasswordTotp("");
      setPasswordStatus("Password updated and other sessions signed out.");
    } catch (err) {
      setPasswordError(
        err instanceof ApiClientError
          ? err.message
          : "Could not change your password right now.",
      );
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleDeleteAccount = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setDeleteError(null);

    if (user.hasPassword && !deletePassword) {
      setDeleteError("Enter your password to confirm account deletion.");
      return;
    }
    if (
      !user.hasPassword &&
      deleteConfirmEmail.trim().toLowerCase() !== user.email.toLowerCase()
    ) {
      setDeleteError("Type your email address exactly to confirm deletion.");
      return;
    }

    setDeleteBusy(true);
    try {
      const trimmedCode = deleteTotp.trim();
      const isTotp = /^\d{6}$/.test(trimmedCode);
      await deleteOwnAccount({
        password: user.hasPassword ? deletePassword : undefined,
        confirmEmail: !user.hasPassword
          ? deleteConfirmEmail.trim().toLowerCase()
          : undefined,
        totpCode: user.totpEnabled && isTotp ? trimmedCode : undefined,
        recoveryCode:
          user.totpEnabled && trimmedCode && !isTotp ? trimmedCode : undefined,
      });
      setDeleteDialogOpen(false);
      onAccountDeleted?.();
    } catch (err) {
      setDeleteError(
        err instanceof ApiClientError
          ? err.message
          : "Could not delete your account right now.",
      );
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="pay-cycle-heading"
        className="space-y-4 border-t border-border pt-6"
      >
        <div className="space-y-1">
          <h2
            id="pay-cycle-heading"
            className="text-lg font-semibold tracking-tight text-foreground"
          >
            Payday &amp; base currency
          </h2>
          <p className="text-xs text-muted-foreground">
            Safe-to-Spend reserves active bills due strictly before your next
            payday and tracks primary balances in your base currency.
          </p>
        </div>

        {error && (
          <p
            role="alert"
            className="border-l-2 border-destructive pl-3 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        {status && (
          <p
            role="status"
            className="border-l-2 border-primary pl-3 text-sm text-foreground"
          >
            {status}
          </p>
        )}

        <form
          onSubmit={handleSubmit}
          className="space-y-4 border-t border-b border-border py-4"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="pref-payday-date"
                className="block text-sm font-medium text-foreground"
              >
                Next payday date
              </label>
              <Input
                id="pref-payday-date"
                type="date"
                className="tabular-mono"
                value={payCycleNextDate}
                onChange={(e) => setPayCycleNextDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <span
                id="pref-default-currency-label"
                className="block text-sm font-medium text-foreground"
              >
                Base currency
              </span>
              <Select
                id="pref-default-currency"
                labelId="pref-default-currency-label"
                sheetTitle="Select base currency"
                value={defaultCurrency}
                options={CURRENCY_OPTIONS}
                onChange={setDefaultCurrency}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Changing base currency does not convert existing accounts, bills, or budgets.
            </p>
            <Button type="submit" disabled={busy}>
              {saveConfirm.activeKey === "prefs" && (
                <span className="motion-icon-swap h-4 w-4" aria-hidden="true">
                  <span className="motion-icon-layer" data-active="true">
                    <Check className="h-4 w-4" strokeWidth={2.25} />
                  </span>
                </span>
              )}
              {busy
                ? "Saving…"
                : saveConfirm.activeKey === "prefs"
                  ? "Saved"
                  : "Save preferences"}
            </Button>
          </div>
        </form>
      </section>

      {user.hasPassword && (
        <section
          aria-labelledby="change-password-heading"
          className="space-y-4 border-t border-border pt-6"
        >
          <div className="space-y-1">
            <h2
              id="change-password-heading"
              className="text-lg font-semibold tracking-tight text-foreground"
            >
              Change password
            </h2>
            <p className="text-xs text-muted-foreground">
              Updating your password keeps this device signed in and signs out other sessions.
            </p>
          </div>

          {passwordError && (
            <p
              role="alert"
              className="border-l-2 border-destructive pl-3 text-sm text-destructive"
            >
              {passwordError}
            </p>
          )}

          {passwordStatus && (
            <p
              role="status"
              className="border-l-2 border-primary pl-3 text-sm text-foreground"
            >
              {passwordStatus}
            </p>
          )}

          <form
            onSubmit={handleChangePassword}
            className="space-y-4 border-t border-b border-border py-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="pref-current-password"
                  className="block text-sm font-medium text-foreground"
                >
                  Current password
                </label>
                <Input
                  id="pref-current-password"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="pref-new-password"
                  className="block text-sm font-medium text-foreground"
                >
                  New password
                </label>
                <Input
                  id="pref-new-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={10}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </div>

              {user.totpEnabled && (
                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="pref-password-totp"
                    className="block text-sm font-medium text-foreground"
                  >
                    Authenticator or recovery code
                  </label>
                  <Input
                    id="pref-password-totp"
                    type="text"
                    autoComplete="one-time-code"
                    className="tabular-mono"
                    value={passwordTotp}
                    onChange={(e) => setPasswordTotp(e.target.value)}
                    placeholder="123456"
                    required
                  />
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <Button type="submit" variant="outline" disabled={passwordBusy}>
                {passwordBusy ? "Updating…" : "Update password"}
              </Button>
            </div>
          </form>
        </section>
      )}

      {onAccountDeleted && (
        <section
          aria-labelledby="delete-account-heading"
          className="space-y-3 border-t border-border pt-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2
                id="delete-account-heading"
                className="text-base font-semibold tracking-tight text-destructive"
              >
                Delete account
              </h2>
              <p className="text-xs text-muted-foreground">
                Permanently removes your profile and all ledger data. Export a JSON backup first.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDeleteError(null);
                setDeletePassword("");
                setDeleteConfirmEmail("");
                setDeleteTotp("");
                setDeleteDialogOpen(true);
              }}
              className="border-destructive text-destructive"
            >
              Delete account
            </Button>
          </div>
        </section>
      )}

      <EditorialDialog
        open={deleteDialogOpen}
        onClose={() => {
          if (!deleteBusy) {
            setDeleteDialogOpen(false);
          }
        }}
        title="Delete your account?"
        description="This permanently deletes your accounts, transactions, bills, budgets, and sessions."
      >
        <form onSubmit={handleDeleteAccount} className="space-y-4">
          {deleteError && (
            <p
              role="alert"
              className="border-l-2 border-destructive pl-3 text-sm text-destructive"
            >
              {deleteError}
            </p>
          )}

          {user.hasPassword ? (
            <div className="space-y-1.5">
              <label
                htmlFor="delete-account-password"
                className="block text-sm font-medium text-foreground"
              >
                Confirm password
              </label>
              <Input
                id="delete-account-password"
                type="password"
                autoComplete="current-password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                required
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <label
                htmlFor="delete-account-email"
                className="block text-sm font-medium text-foreground"
              >
                Type {user.email} to confirm
              </label>
              <Input
                id="delete-account-email"
                type="email"
                value={deleteConfirmEmail}
                onChange={(e) => setDeleteConfirmEmail(e.target.value)}
                placeholder={user.email}
                required
              />
            </div>
          )}

          {user.totpEnabled && (
            <div className="space-y-1.5">
              <label
                htmlFor="delete-account-totp"
                className="block text-sm font-medium text-foreground"
              >
                Authenticator or recovery code
              </label>
              <Input
                id="delete-account-totp"
                type="text"
                autoComplete="one-time-code"
                className="tabular-mono"
                value={deleteTotp}
                onChange={(e) => setDeleteTotp(e.target.value)}
                placeholder="123456"
                required
              />
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="outline"
              disabled={deleteBusy}
              onClick={() => setDeleteDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="outline"
              disabled={deleteBusy}
              className="border-destructive text-destructive"
            >
              {deleteBusy ? "Deleting…" : "Permanently delete"}
            </Button>
          </div>
        </form>
      </EditorialDialog>
      <EditorialDialog
        open={confirmCurrencyOpen}
        onClose={() => {
          if (!busy) {
            setConfirmCurrencyOpen(false);
          }
        }}
        title={`Change base currency to ${defaultCurrency}?`}
        description="Existing accounts, recurring bills, and budgets stay in their original currency."
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Paymargin does not convert historical balances or transactions. Accounts and bills still denominated in{" "}
            <span className="font-medium text-foreground">{user.defaultCurrency}</span> will be listed separately and excluded from{" "}
            <span className="font-medium text-foreground">{defaultCurrency}</span> Safe-to-Spend until you switch back.
          </p>
          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirmCurrencyOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void persistPreferences(payCycleNextDate.trim())}
            >
              {busy ? "Saving…" : `Switch to ${defaultCurrency}`}
            </Button>
          </div>
        </div>
      </EditorialDialog>
    </div>
  );
}
