import {
  SUPPORTED_CURRENCIES,
  isValidIsoCalendarDate,
  type AuthenticatedUser,
  type MeResponse,
} from "@finance-tracker/shared";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiClientError, updateProfile } from "@/lib/api";

const SELECT_CLASS =
  "motion-crisp min-h-11 w-full rounded-md border border-border-control bg-surface px-3 py-2 text-base text-foreground";

export interface ProfilePreferencesPanelProps {
  user: AuthenticatedUser;
  onSessionUpdated: (session: MeResponse) => Promise<void> | void;
}

export function ProfilePreferencesPanel({
  user,
  onSessionUpdated,
}: ProfilePreferencesPanelProps) {
  const [defaultCurrency, setDefaultCurrency] = useState(user.defaultCurrency);
  const [payCycleNextDate, setPayCycleNextDate] = useState(
    user.payCycleNextDate ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDefaultCurrency(user.defaultCurrency);
    setPayCycleNextDate(user.payCycleNextDate ?? "");
  }, [user.defaultCurrency, user.payCycleNextDate]);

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

    setBusy(true);
    try {
      const updated = await updateProfile({
        defaultCurrency,
        payCycleNextDate: trimmedDate || null,
      });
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

  return (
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
            <label
              htmlFor="pref-default-currency"
              className="block text-sm font-medium text-foreground"
            >
              Base currency (ISO 4217)
            </label>
            <select
              id="pref-default-currency"
              value={defaultCurrency}
              onChange={(e) => setDefaultCurrency(e.target.value)}
              className={SELECT_CLASS}
            >
              {SUPPORTED_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            Changing base currency does not convert existing account balances.
          </p>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save preferences"}
          </Button>
        </div>
      </form>
    </section>
  );
}
