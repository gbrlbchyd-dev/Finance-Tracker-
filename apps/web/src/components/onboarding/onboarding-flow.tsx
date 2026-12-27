import {
  SUPPORTED_CURRENCIES,
  getCurrencyMinorUnits,
  isValidIsoCalendarDate,
  parseDecimalToMinor,
  type AccountType,
  type OnboardingCompleteResponse,
} from "@finance-tracker/shared";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiClientError, completeOnboarding } from "@/lib/api";

type StepNumber = 1 | 2 | 3;

const ACCOUNT_TYPE_OPTIONS: ReadonlyArray<{ value: AccountType; label: string }> = [
  { value: "e_wallet", label: "E-wallet (e.g. GCash, Maya)" },
  { value: "bank", label: "Bank account" },
  { value: "cash", label: "Cash on hand" },
  { value: "savings", label: "Savings" },
  { value: "credit", label: "Credit card" },
  { value: "other", label: "Other" },
];

const SELECT_CLASS =
  "motion-crisp min-h-11 w-full rounded-md border border-border bg-surface px-3 py-2 text-base text-foreground";

function getSuggestedDate(daysAhead: number): string {
  const now = new Date();
  const future = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysAhead),
  );
  const year = future.getUTCFullYear();
  const month = String(future.getUTCMonth() + 1).padStart(2, "0");
  const day = String(future.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export interface OnboardingFlowProps {
  initialCurrency: string;
  onCompleted: (result: OnboardingCompleteResponse) => void;
}

export function OnboardingFlow({
  initialCurrency,
  onCompleted,
}: OnboardingFlowProps) {
  const [step, setStep] = useState<StepNumber>(1);

  // Step 1: Currency & payday
  const [defaultCurrency, setDefaultCurrency] = useState(
    SUPPORTED_CURRENCIES.includes(initialCurrency) ? initialCurrency : "PHP",
  );
  const [payCycleNextDate, setPayCycleNextDate] = useState(() =>
    getSuggestedDate(14),
  );

  // Step 2: First wallet / account
  const [accountName, setAccountName] = useState("");
  const [accountType, setAccountType] = useState<AccountType>("e_wallet");
  const [openingBalance, setOpeningBalance] = useState("0");
  const [isLiquid, setIsLiquid] = useState(true);

  // Step 3: Optional recurring bill / installment
  const [billName, setBillName] = useState("");
  const [billAmount, setBillAmount] = useState("");
  const [billDueDate, setBillDueDate] = useState(() => getSuggestedDate(7));
  const [remainingInstallments, setRemainingInstallments] = useState("");

  const [stepError, setStepError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isSlow, setIsSlow] = useState(false);

  const minorUnits = getCurrencyMinorUnits(defaultCurrency);
  const balancePlaceholder =
    minorUnits === 0 ? "0" : minorUnits === 3 ? "0.000" : "0.00";

  const handleAccountTypeChange = (next: AccountType): void => {
    setAccountType(next);
    setIsLiquid(next !== "credit");
  };

  const validateStep1 = (): boolean => {
    if (!SUPPORTED_CURRENCIES.includes(defaultCurrency)) {
      setStepError("Choose a valid 3-letter currency code.");
      return false;
    }
    if (!isValidIsoCalendarDate(payCycleNextDate)) {
      setStepError("Enter a valid next payday date (YYYY-MM-DD).");
      return false;
    }
    setStepError(null);
    return true;
  };

  const validateStep2 = (): number | null => {
    if (accountName.trim().length === 0) {
      setStepError("Give your first wallet or account a short name.");
      return null;
    }
    const minor = parseDecimalToMinor(openingBalance, defaultCurrency);
    if (minor === null) {
      setStepError(
        `Enter a valid starting balance with up to ${minorUnits} decimal place${minorUnits === 1 ? "" : "s"}.`,
      );
      return null;
    }
    setStepError(null);
    return minor;
  };

  const handleNext = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setSubmitError(null);
    if (step === 1 && validateStep1()) {
      setStep(2);
    } else if (step === 2 && validateStep2() !== null) {
      setStep(3);
    }
  };

  const submitSetup = async (skipBill: boolean): Promise<void> => {
    setSubmitError(null);
    setStepError(null);

    if (!validateStep1()) {
      setStep(1);
      return;
    }
    const openingBalanceMinor = validateStep2();
    if (openingBalanceMinor === null) {
      setStep(2);
      return;
    }

    let recurringBill: {
      name: string;
      amountMinor: number;
      nextDueDate: string;
      remainingInstallments: number | null;
    } | null = null;

    if (!skipBill) {
      if (billName.trim().length === 0) {
        setStepError(
          "Enter a bill name, or choose Skip for now to finish setup.",
        );
        return;
      }
      const billMinor = parseDecimalToMinor(billAmount, defaultCurrency);
      if (billMinor === null || billMinor <= 0) {
        setStepError(
          `Enter a positive bill amount with up to ${minorUnits} decimal place${minorUnits === 1 ? "" : "s"}.`,
        );
        return;
      }
      if (!isValidIsoCalendarDate(billDueDate)) {
        setStepError("Enter a valid due date (YYYY-MM-DD).");
        return;
      }

      let installments: number | null = null;
      const trimmedInstallments = remainingInstallments.trim();
      if (trimmedInstallments.length > 0) {
        if (!/^\d+$/.test(trimmedInstallments)) {
          setStepError("Installments left must be a whole number.");
          return;
        }
        const parsedCount = Number(trimmedInstallments);
        if (parsedCount < 1 || parsedCount > 600) {
          setStepError("Installments left must be between 1 and 600.");
          return;
        }
        installments = parsedCount;
      }

      recurringBill = {
        name: billName.trim(),
        amountMinor: billMinor,
        nextDueDate: billDueDate,
        remainingInstallments: installments,
      };
    }

    setSubmitting(true);
    setIsSlow(false);
    try {
      const result = await completeOnboarding(
        {
          defaultCurrency,
          payCycleNextDate,
          account: {
            name: accountName.trim(),
            type: accountType,
            currency: defaultCurrency,
            openingBalanceMinor,
            isLiquid,
          },
          recurringBill,
        },
        { onSlowServer: () => setIsSlow(true) },
      );
      onCompleted(result);
    } catch (error) {
      setSubmitError(
        error instanceof ApiClientError
          ? error.message
          : "Could not save your setup right now. Please try again.",
      );
    } finally {
      setSubmitting(false);
      setIsSlow(false);
    }
  };

  const handleStep3Submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submitSetup(false);
  };

  return (
    <section
      aria-labelledby="onboarding-heading"
      className="mx-auto w-full max-w-md space-y-6"
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span className="tabular-mono">Step {step} of 3</span>
          <span>
            {step === 1
              ? "Pay cycle"
              : step === 2
                ? "First wallet"
                : "Optional bill"}
          </span>
        </div>
        <div
          className="h-1 w-full bg-muted"
          role="progressbar"
          aria-valuenow={step}
          aria-valuemin={1}
          aria-valuemax={3}
          aria-label="Setup progress"
        >
          <div
            className="motion-crisp h-full bg-primary"
            style={{ width: `${(step / 3) * 100}%` }}
          />
        </div>
      </div>

      <div className="space-y-2">
        <h1
          id="onboarding-heading"
          className="text-3xl font-semibold tracking-tight"
        >
          {step === 1
            ? "Set your currency and next payday"
            : step === 2
              ? "Add your first wallet or account"
              : "Add one upcoming bill (optional)"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {step === 1
            ? "We use your next payday to calculate how much is safe to spend."
            : step === 2
              ? "Start with just one account you use daily. You can add more anytime."
              : "Include a recurring bill or loan installment due before payday, or skip this for now."}
        </p>
      </div>

      {step < 3 ? (
        <form onSubmit={handleNext} noValidate className="space-y-5">
          {step === 1 && (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="onboard-currency"
                  className="block text-sm font-medium"
                >
                  Base currency (ISO 4217)
                </label>
                <p
                  id="onboard-currency-hint"
                  className="text-xs text-muted-foreground"
                >
                  Amounts are stored exactly in minor units for this currency.
                </p>
                <select
                  id="onboard-currency"
                  value={defaultCurrency}
                  onChange={(e) => setDefaultCurrency(e.target.value)}
                  aria-describedby="onboard-currency-hint"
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
                <label
                  htmlFor="onboard-payday"
                  className="block text-sm font-medium"
                >
                  Next payday date
                </label>
                <p
                  id="onboard-payday-hint"
                  className="text-xs text-muted-foreground"
                >
                  Bills due before this date are reserved from Safe-to-Spend.
                </p>
                <Input
                  id="onboard-payday"
                  type="date"
                  required
                  enterKeyHint="next"
                  value={payCycleNextDate}
                  onChange={(e) => setPayCycleNextDate(e.target.value)}
                  aria-describedby="onboard-payday-hint"
                  className="tabular-mono"
                />
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="onboard-account-name"
                  className="block text-sm font-medium"
                >
                  Account or wallet name
                </label>
                <p
                  id="onboard-account-hint"
                  className="text-xs text-muted-foreground"
                >
                  For example: GCash, BPI Checking, or Cash.
                </p>
                <Input
                  id="onboard-account-name"
                  type="text"
                  required
                  maxLength={80}
                  enterKeyHint="next"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  aria-describedby="onboard-account-hint"
                  placeholder="GCash"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="onboard-account-type"
                  className="block text-sm font-medium"
                >
                  Account type
                </label>
                <select
                  id="onboard-account-type"
                  value={accountType}
                  onChange={(e) =>
                    handleAccountTypeChange(e.target.value as AccountType)
                  }
                  className={SELECT_CLASS}
                >
                  {ACCOUNT_TYPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="onboard-balance"
                  className="block text-sm font-medium"
                >
                  Starting balance ({defaultCurrency})
                </label>
                <p
                  id="onboard-balance-hint"
                  className="text-xs text-muted-foreground"
                >
                  Up to {minorUnits} decimal place{minorUnits === 1 ? "" : "s"}.
                  Negative values are allowed for balances owed.
                </p>
                <Input
                  id="onboard-balance"
                  type="text"
                  inputMode="decimal"
                  required
                  enterKeyHint="next"
                  value={openingBalance}
                  onChange={(e) => setOpeningBalance(e.target.value)}
                  aria-describedby="onboard-balance-hint"
                  className="tabular-mono"
                  placeholder={balancePlaceholder}
                />
              </div>

              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={isLiquid}
                  onChange={(e) => setIsLiquid(e.target.checked)}
                  className="h-5 w-5 rounded border-border"
                />
                <span>Include in Safe-to-Spend (liquid balance)</span>
              </label>
            </>
          )}

          {stepError && (
            <p
              role="alert"
              className="border-l-2 border-destructive pl-3 text-sm text-destructive"
            >
              {stepError}
            </p>
          )}

          <div className="flex flex-wrap gap-2 pt-2">
            {step > 1 && (
              <Button
                variant="outline"
                onClick={() => {
                  setStepError(null);
                  setStep(1);
                }}
              >
                Back
              </Button>
            )}
            <Button type="submit" className="flex-1">
              Continue
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleStep3Submit} noValidate className="space-y-5">
          <div className="space-y-1.5">
            <label
              htmlFor="onboard-bill-name"
              className="block text-sm font-medium"
            >
              Bill or installment name
            </label>
            <p
              id="onboard-bill-hint"
              className="text-xs text-muted-foreground"
            >
              For example: Rent, Fiber internet, or Phone installment.
            </p>
            <Input
              id="onboard-bill-name"
              type="text"
              maxLength={80}
              enterKeyHint="next"
              value={billName}
              onChange={(e) => setBillName(e.target.value)}
              aria-describedby="onboard-bill-hint"
              placeholder="Fiber internet"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="onboard-bill-amount"
              className="block text-sm font-medium"
            >
              Amount ({defaultCurrency})
            </label>
            <Input
              id="onboard-bill-amount"
              type="text"
              inputMode="decimal"
              enterKeyHint="next"
              value={billAmount}
              onChange={(e) => setBillAmount(e.target.value)}
              className="tabular-mono"
              placeholder={balancePlaceholder}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="onboard-bill-date"
                className="block text-sm font-medium"
              >
                Next due date
              </label>
              <Input
                id="onboard-bill-date"
                type="date"
                enterKeyHint="next"
                value={billDueDate}
                onChange={(e) => setBillDueDate(e.target.value)}
                className="tabular-mono"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="onboard-bill-installments"
                className="block text-sm font-medium"
              >
                Installments left (optional)
              </label>
              <Input
                id="onboard-bill-installments"
                type="text"
                inputMode="numeric"
                enterKeyHint="done"
                value={remainingInstallments}
                onChange={(e) =>
                  setRemainingInstallments(e.target.value.replace(/\D/g, ""))
                }
                className="tabular-mono"
                placeholder="Ongoing"
              />
            </div>
          </div>

          {(stepError || submitError) && (
            <p
              role="alert"
              className="border-l-2 border-destructive pl-3 text-sm text-destructive"
            >
              {stepError ?? submitError}
            </p>
          )}

          {submitting && isSlow && (
            <p aria-live="polite" className="text-sm text-muted-foreground">
              Waking up server… this takes a few seconds on first load.
            </p>
          )}

          <div className="flex flex-col gap-2 pt-2">
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting
                ? isSlow
                  ? "Waking up server…"
                  : "Saving setup…"
                : "Complete setup"}
            </Button>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="ghost"
                onClick={() => {
                  setStepError(null);
                  setSubmitError(null);
                  setStep(2);
                }}
                disabled={submitting}
              >
                Back
              </Button>
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => void submitSetup(true)}
                disabled={submitting}
              >
                Skip for now
              </Button>
            </div>
          </div>
        </form>
      )}

      <p className="border-t border-border pt-4 text-xs text-muted-foreground">
        Encrypted in transit · No bank credentials required
      </p>
    </section>
  );
}
