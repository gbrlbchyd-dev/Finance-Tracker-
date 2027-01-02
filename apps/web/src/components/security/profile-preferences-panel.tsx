import {
  SUPPORTED_CURRENCIES,
  isValidIsoCalendarDate,
  type AuthenticatedUser,
  type MeResponse,
} from "@finance-tracker/shared";
import { Check, Download } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { EditorialDialog } from "@/components/ui/dialog";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { InlineNotice } from "@/components/ui/inline-notice";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Select } from "@/components/ui/select";
import {
  ApiClientError,
  changePassword,
  deleteOwnAccount,
  downloadExportFile,
  getGoogleDeleteReauthUrl,
  updateProfile,
} from "@/lib/api";
import { useTransientConfirm } from "@/lib/motion";

const REAUTH_WINDOW_MS = 10 * 60 * 1000;

const CURRENCY_OPTIONS = SUPPORTED_CURRENCIES.map((code) => ({
  value: code,
  label: code,
}));

function formatPaydayPreview(isoDate: string): string | null {
  const trimmed = isoDate.trim();
  if (!trimmed || !isValidIsoCalendarDate(trimmed)) {
    return null;
  }
  const [year, month, day] = trimmed.split("-").map(Number);
  if (!year || !month || !day) {
    return null;
  }
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function isRecentAuth(isoTimestamp: string | undefined): boolean {
  if (!isoTimestamp) {
    return false;
  }
  const parsed = Date.parse(isoTimestamp);
  if (Number.isNaN(parsed)) {
    return false;
  }
  return Date.now() - parsed <= REAUTH_WINDOW_MS;
}

export interface ProfilePreferencesPanelProps {
  user: AuthenticatedUser;
  accountsCount?: number;
  billsCount?: number;
  initialDeleteDialogOpen?: boolean;
  reauthReady?: boolean;
  onSessionUpdated: (session: MeResponse) => Promise<void> | void;
  onAccountDeleted?: () => void;
}

export function ProfilePreferencesPanel({
  user,
  accountsCount = 0,
  billsCount = 0,
  initialDeleteDialogOpen = false,
  reauthReady = false,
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
  const [paydayInvalid, setPaydayInvalid] = useState(false);
  const [confirmCurrencyOpen, setConfirmCurrencyOpen] = useState(false);
  const saveConfirm = useTransientConfirm<"prefs" | "backup">();

  // Change password state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [passwordTotp, setPasswordTotp] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordStatus, setPasswordStatus] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordErrorField, setPasswordErrorField] = useState<
    "current" | "new" | "totp" | null
  >(null);

  // Delete account state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(initialDeleteDialogOpen);
  const [deletePassword, setDeletePassword] = useState("");
  const [showDeletePassword, setShowDeletePassword] = useState(false);
  const [deleteConfirmEmail, setDeleteConfirmEmail] = useState("");
  const [deleteTotp, setDeleteTotp] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteErrorField, setDeleteErrorField] = useState<
    "password" | "email" | "totp" | null
  >(null);

  useEffect(() => {
    if (initialDeleteDialogOpen) {
      setDeleteDialogOpen(true);
    }
  }, [initialDeleteDialogOpen]);

  const googleNeedsReauth =
    !user.hasPassword && !reauthReady && !isRecentAuth(user.recentAuthAt);

  useEffect(() => {
    setDefaultCurrency(user.defaultCurrency);
    setPayCycleNextDate(user.payCycleNextDate ?? "");
  }, [user.defaultCurrency, user.payCycleNextDate]);

  const paydayPreview = formatPaydayPreview(payCycleNextDate);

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
    setPaydayInvalid(false);

    const trimmedDate = payCycleNextDate.trim();
    if (trimmedDate && !isValidIsoCalendarDate(trimmedDate)) {
      setError("Enter a valid payday date (YYYY-MM-DD), or leave it blank.");
      setPaydayInvalid(true);
      requestAnimationFrame(() =>
        document.getElementById("pref-payday-date")?.focus(),
      );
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
    setPasswordErrorField(null);

    if (!currentPassword) {
      setPasswordError("Enter your current password.");
      setPasswordErrorField("current");
      requestAnimationFrame(() =>
        document.getElementById("pref-current-password")?.focus(),
      );
      return;
    }
    if (newPassword.length < 10) {
      setPasswordError("Use at least 10 characters for your new password.");
      setPasswordErrorField("new");
      requestAnimationFrame(() =>
        document.getElementById("pref-new-password")?.focus(),
      );
      return;
    }
    const trimmedCode = passwordTotp.trim();
    if (user.totpEnabled && !trimmedCode) {
      setPasswordError("Enter your 6-digit authenticator code or recovery code.");
      setPasswordErrorField("totp");
      requestAnimationFrame(() =>
        document.getElementById("pref-password-totp")?.focus(),
      );
      return;
    }

    setPasswordBusy(true);
    try {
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
      setShowCurrentPassword(false);
      setShowNewPassword(false);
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
    setDeleteErrorField(null);

    if (user.hasPassword && !deletePassword) {
      setDeleteError("Enter your password to confirm account deletion.");
      setDeleteErrorField("password");
      requestAnimationFrame(() =>
        document.getElementById("delete-account-password")?.focus(),
      );
      return;
    }
    if (
      !user.hasPassword &&
      deleteConfirmEmail.trim().toLowerCase() !== user.email.toLowerCase()
    ) {
      setDeleteError("Type your email address exactly to confirm deletion.");
      setDeleteErrorField("email");
      requestAnimationFrame(() =>
        document.getElementById("delete-account-email")?.focus(),
      );
      return;
    }
    const trimmedCode = deleteTotp.trim();
    if (user.totpEnabled && !trimmedCode) {
      setDeleteError("Enter your 6-digit authenticator code or recovery code.");
      setDeleteErrorField("totp");
      requestAnimationFrame(() =>
        document.getElementById("delete-account-totp")?.focus(),
      );
      return;
    }

    setDeleteBusy(true);
    try {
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
          <InlineNotice id="pref-error" tone="error">
            {error}
          </InlineNotice>
        )}

        {status && <InlineNotice tone="info">{status}</InlineNotice>}

        <form
          onSubmit={handleSubmit}
          noValidate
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
                aria-invalid={paydayInvalid || undefined}
                aria-describedby={paydayInvalid && error ? "pref-error" : undefined}
                className="tabular-mono"
                value={payCycleNextDate}
                onChange={(e) => {
                  setPayCycleNextDate(e.target.value);
                  if (paydayInvalid) {
                    setPaydayInvalid(false);
                    setError(null);
                  }
                }}
              />
              {paydayPreview && (
                <p className="text-xs text-muted-foreground">
                  Next check-in: {paydayPreview}
                </p>
              )}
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
            <InlineNotice id="pref-password-error" tone="error">
              {passwordError}
            </InlineNotice>
          )}

          {passwordStatus && (
            <InlineNotice tone="info">{passwordStatus}</InlineNotice>
          )}

          <form
            onSubmit={handleChangePassword}
            noValidate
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
                <PasswordInput
                  id="pref-current-password"
                  autoComplete="current-password"
                  showLabel="Show current password"
                  hideLabel="Hide current password"
                  visible={showCurrentPassword}
                  onVisibleChange={setShowCurrentPassword}
                  aria-invalid={passwordErrorField === "current" || undefined}
                  aria-describedby={
                    passwordErrorField === "current" && passwordError
                      ? "pref-password-error"
                      : undefined
                  }
                  value={currentPassword}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value);
                    if (passwordErrorField === "current") {
                      setPasswordErrorField(null);
                      setPasswordError(null);
                    }
                  }}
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
                <PasswordInput
                  id="pref-new-password"
                  autoComplete="new-password"
                  showLabel="Show new password"
                  hideLabel="Hide new password"
                  visible={showNewPassword}
                  onVisibleChange={setShowNewPassword}
                  minLength={10}
                  aria-invalid={passwordErrorField === "new" || undefined}
                  aria-describedby={
                    passwordErrorField === "new" && passwordError
                      ? "pref-password-error"
                      : undefined
                  }
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                    if (passwordErrorField === "new") {
                      setPasswordErrorField(null);
                      setPasswordError(null);
                    }
                  }}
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
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-invalid={passwordErrorField === "totp" || undefined}
                    aria-describedby={
                      passwordErrorField === "totp" && passwordError
                        ? "pref-password-error"
                        : undefined
                    }
                    className="tabular-mono tracking-wider"
                    value={passwordTotp}
                    onChange={(e) => {
                      setPasswordTotp(e.target.value);
                      if (passwordErrorField === "totp") {
                        setPasswordErrorField(null);
                        setPasswordError(null);
                      }
                    }}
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
                setDeleteErrorField(null);
                setDeletePassword("");
                setShowDeletePassword(false);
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
          if (!deleteBusy && !backupBusy) {
            setDeleteDialogOpen(false);
          }
        }}
        title="Delete your account?"
        description="This immediately removes your profile, ledger entries, sessions, OAuth links, two-factor keys, and activity log from the live database."
      >
        <form onSubmit={handleDeleteAccount} noValidate className="space-y-4">
          <div className="space-y-2 border-t border-b border-border py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-foreground">
                  Save a copy first
                </p>
                <p className="text-xs text-muted-foreground">
                  Export your accounts, transactions, bills, and budgets as JSON.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={backupBusy || deleteBusy}
                onClick={async () => {
                  setBackupBusy(true);
                  setBackupError(null);
                  try {
                    await downloadExportFile("json");
                    saveConfirm.trigger("backup");
                  } catch (err) {
                    setBackupError(
                      err instanceof ApiClientError
                        ? err.message
                        : "Could not download backup right now.",
                    );
                  } finally {
                    setBackupBusy(false);
                  }
                }}
              >
                <span className="motion-icon-swap h-3.5 w-3.5" aria-hidden="true">
                  <span
                    className="motion-icon-layer"
                    data-active={saveConfirm.activeKey === "backup" ? "false" : "true"}
                  >
                    <Download className="h-3.5 w-3.5" strokeWidth={ICON_STROKE_WIDTH} />
                  </span>
                  <span
                    className="motion-icon-layer text-primary-text"
                    data-active={saveConfirm.activeKey === "backup" ? "true" : "false"}
                  >
                    <Check className="h-3.5 w-3.5" strokeWidth={2.25} />
                  </span>
                </span>
                {backupBusy
                  ? "Preparing…"
                  : saveConfirm.activeKey === "backup"
                    ? "Backup saved"
                    : "Download JSON backup"}
              </Button>
            </div>
            {backupError && (
              <InlineNotice tone="error" size="compact">
                {backupError}
              </InlineNotice>
            )}
            <p className="text-xs text-muted-foreground">
              Live database deletion is permanent. If automated database backups are enabled by the host, encrypted copies rotate off automatically.
            </p>
          </div>

          {deleteError && (
            <InlineNotice id="delete-account-error" tone="error">
              {deleteError}
            </InlineNotice>
          )}

          {googleNeedsReauth && (
            <InlineNotice tone="warning" className="space-y-2">
              <p className="text-xs text-foreground">
                For your protection, confirm your identity with Google before deleting this account.
              </p>
              <a
                href={getGoogleDeleteReauthUrl()}
                className="motion-crisp inline-flex min-h-11 items-center justify-center rounded-md border border-border-control bg-surface px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted motion-safe:active:scale-[0.98]"
              >
                Re-verify with Google
              </a>
            </InlineNotice>
          )}

          {user.hasPassword ? (
            <div className="space-y-1.5">
              <label
                htmlFor="delete-account-password"
                className="block text-sm font-medium text-foreground"
              >
                Confirm password
              </label>
              <PasswordInput
                id="delete-account-password"
                autoComplete="current-password"
                visible={showDeletePassword}
                onVisibleChange={setShowDeletePassword}
                aria-invalid={deleteErrorField === "password" || undefined}
                aria-describedby={
                  deleteErrorField === "password" && deleteError
                    ? "delete-account-error"
                    : undefined
                }
                value={deletePassword}
                onChange={(e) => {
                  setDeletePassword(e.target.value);
                  if (deleteErrorField === "password") {
                    setDeleteErrorField(null);
                    setDeleteError(null);
                  }
                }}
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
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                disabled={googleNeedsReauth}
                aria-invalid={deleteErrorField === "email" || undefined}
                aria-describedby={
                  deleteErrorField === "email" && deleteError
                    ? "delete-account-error"
                    : undefined
                }
                value={deleteConfirmEmail}
                onChange={(e) => {
                  setDeleteConfirmEmail(e.target.value);
                  if (deleteErrorField === "email") {
                    setDeleteErrorField(null);
                    setDeleteError(null);
                  }
                }}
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
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                disabled={googleNeedsReauth}
                aria-invalid={deleteErrorField === "totp" || undefined}
                aria-describedby={
                  deleteErrorField === "totp" && deleteError
                    ? "delete-account-error"
                    : undefined
                }
                className="tabular-mono tracking-wider"
                value={deleteTotp}
                onChange={(e) => {
                  setDeleteTotp(e.target.value);
                  if (deleteErrorField === "totp") {
                    setDeleteErrorField(null);
                    setDeleteError(null);
                  }
                }}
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
              disabled={deleteBusy || googleNeedsReauth}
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
