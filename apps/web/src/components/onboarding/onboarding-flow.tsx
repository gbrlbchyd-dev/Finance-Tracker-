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
import { getLocalSuggestedDateIso } from "@/lib/date";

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
  "motion-crisp min-h-11 w-full rounded-md border border-border-control bg-surface px-3 py-2 text-base text-foreground";

const getSuggestedDate = getLocalSuggestedDateIso;

function formatReadableDate(iso: string): string | null {
  if (!isValidIsoCalendarDate(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return null;
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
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
  const [openingBalance, setOpeningBalance] = useState("");
  const [isLiquid, setIsLiquid] = useState(true);
  const [liquidManuallySet, setLiquidManuallySet] = useState(false);

  // Step 3: Optional recurring bill / installment
  const [billName, setBillName] = useState("");
  const [billAmount, setBillAmount] = useState("");
  const [billDueDate, setBillDueDate] = useState(() => getSuggestedDate(7));
  const [isFixedInstallment, setIsFixedInstallment] = useState(false);
  const [remainingInstallments, setRemainingInstallments] = useState("");

  const [stepError, setStepError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isSlow, setIsSlow] = useState(false);

  const minorUnits = getCurrencyMinorUnits(defaultCurrency);
  const balancePlaceholder =
    minorUnits === 0 ? "0" : minorUnits === 3 ? "0.000" : "0.00";

  const parsedOpeningPreview =
    openingBalance.trim().length > 0
      ? parseDecimalToMinor(openingBalance, defaultCurrency)
      : 0;
  const isNegativeBalance =
    parsedOpeningPreview !== null && parsedOpeningPreview < 0;

  const trimmedBillName = billName.trim();
  const trimmedBillAmount = billAmount.trim();
  const parsedBillMinor =
    trimmedBillAmount.length > 0
      ? parseDecimalToMinor(trimmedBillAmount, defaultCurrency)
      : null;
  const hasValidBill =
    trimmedBillName.length > 0 &&
    parsedBillMinor !== null &&
    parsedBillMinor > 0;

  const readablePayday = formatReadableDate(payCycleNextDate);
  const readableBillDue = formatReadableDate(billDueDate);
  const billDueBeforePayday =
    isValidIsoCalendarDate(billDueDate) &&
    isValidIsoCalendarDate(payCycleNextDate) &&
    billDueDate < payCycleNextDate;
  const billDueSameDay =
    isValidIsoCalendarDate(billDueDate) &&
    isValidIsoCalendarDate(payCycleNextDate) &&
    billDueDate === payCycleNextDate;

  const handleAccountTypeChange = (next: AccountType): void => {
    setAccountType(next);
    if (!liquidManuallySet) {
      setIsLiquid(next !== "credit" && !isNegativeBalance);
    } else if (next === "credit") {
      setIsLiquid(false);
    }
  };

  const handleOpeningBalanceChange = (nextValue: string): void => {
    setOpeningBalance(nextValue);
    if (!liquidManuallySet) {
      const nextMinor =
        nextValue.trim().length > 0
          ? parseDecimalToMinor(nextValue, defaultCurrency)
          : 0;
      if (nextMinor !== null && nextMinor < 0) {
        setIsLiquid(false);
      } else if (accountType !== "credit") {
        setIsLiquid(true);
      }
    }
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
    const rawBalance = openingBalance.trim();
    const minor = parseDecimalToMinor(
      rawBalance.length > 0 ? rawBalance : "0",
      defaultCurrency,
    );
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

    const billFormUntouched =
      trimmedBillName.length === 0 && trimmedBillAmount.length === 0;

    if (!skipBill && !billFormUntouched) {
      if (trimmedBillName.length === 0) {
        setStepError(
          "Enter a bill name, or choose Skip for now to finish setup.",
        );
        return;
      }
      const billMinor = parseDecimalToMinor(trimmedBillAmount, defaultCurrency);
      if (billMinor === null || billMinor <= 0) {
        setStepError("Enter an amount above 0, or choose Skip for now.");
        return;
      }
      if (!isValidIsoCalendarDate(billDueDate)) {
        setStepError("Enter a valid due date (YYYY-MM-DD).");
        return;
      }

      let installments: number | null = null;
      if (isFixedInstallment) {
        const trimmedInstallments = remainingInstallments.trim();
        if (!/^\d+$/.test(trimmedInstallments)) {
          setStepError("Enter how many payments are left (whole number).");
          return;
        }
        const parsedCount = Number(trimmedInstallments);
        if (parsedCount < 1 || parsedCount > 600) {
          setStepError("Payments left must be between 1 and 600.");
          return;
        }
        installments = parsedCount;
      }

      recurringBill = {
        name: trimmedBillName,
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
          tabIndex={-1}
          className="text-3xl font-semibold tracking-tight focus:outline-none"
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
                  Base currency
                </label>
                <p
                  id="onboard-currency-hint"
                  className="text-xs text-muted-foreground"
                >
                  Choose the main currency you earn and spend in.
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
                  No fixed payday? Pick your next check-in date (like the 1st or 15th).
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
                {readablePayday && (
                  <p className="tabular-mono text-xs text-muted-foreground">
                    Selected: {readablePayday} ({payCycleNextDate})
                  </p>
                )}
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
                  {minorUnits === 0
                    ? "Whole units only (no decimals)."
                    : `Up to ${minorUnits} decimal place${minorUnits === 1 ? "" : "s"}.`}{" "}
                  Leave blank for {balancePlaceholder}. Negative values allowed for balances owed.
                </p>
                <Input
                  id="onboard-balance"
                  type="text"
                  inputMode="decimal"
                  enterKeyHint="next"
                  value={openingBalance}
                  onChange={(e) => handleOpeningBalanceChange(e.target.value)}
                  aria-describedby="onboard-balance-hint"
                  className="tabular-mono"
                  placeholder={balancePlaceholder}
                />
              </div>

              <div className="space-y-1.5">
                <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1 text-sm text-foreground">
                  <input
                    type="checkbox"
                    checked={isLiquid}
                    onChange={(e) => {
                      setLiquidManuallySet(true);
                      setIsLiquid(e.target.checked);
                    }}
                    className="mt-0.5 h-5 w-5 shrink-0 rounded border-border-control"
                  />
                  <span className="space-y-0.5">
                    <span className="block font-medium">
                      Include in Safe-to-Spend (liquid balance)
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      Uncheck for emergency funds, locked savings, or credit cards.
                    </span>
                  </span>
                </label>

                {(accountType === "credit" || isNegativeBalance) && (
                  <p className="border-l-2 border-warning pl-3 text-xs text-muted-foreground">
                    {isLiquid
                      ? "This balance reduces your Safe-to-Spend amount. Uncheck above if you track it separately."
                      : "Excluded from Safe-to-Spend so balances owed or credit cards do not distort daily cash."}
                  </p>
                )}
              </div>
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
                type="button"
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
              enterKeyHint={isFixedInstallment ? "next" : "done"}
              value={billDueDate}
              onChange={(e) => setBillDueDate(e.target.value)}
              className="tabular-mono"
            />
            {readableBillDue && readablePayday && (
              <p className="text-xs text-muted-foreground">
                <span className="tabular-mono">{readableBillDue}</span>
                {". "}
                {billDueBeforePayday
                  ? `Reserved from Safe-to-Spend (due before ${readablePayday}).`
                  : billDueSameDay
                    ? `Won't reduce this cycle's Safe-to-Spend (due on payday, ${readablePayday}).`
                    : `Won't reduce this cycle's Safe-to-Spend (due after ${readablePayday}).`}
              </p>
            )}
          </div>

          <div className="space-y-2.5">
            <p className="text-sm font-medium">Schedule type</p>
            <div
              role="group"
              aria-label="Bill schedule type"
              className="grid grid-cols-2 gap-0.5 rounded-lg border border-border-control bg-background p-0.5"
            >
              <button
                type="button"
                aria-pressed={!isFixedInstallment}
                onClick={() => {
                  setIsFixedInstallment(false);
                  setRemainingInstallments("");
                }}
                className={
                  !isFixedInstallment
                    ? "motion-crisp inline-flex min-h-11 items-center justify-center rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground"
                    : "motion-crisp inline-flex min-h-11 items-center justify-center rounded-[6px] px-3 text-xs font-medium text-muted-foreground hover:text-foreground"
                }
              >
                Ongoing bill
              </button>
              <button
                type="button"
                aria-pressed={isFixedInstallment}
                onClick={() => setIsFixedInstallment(true)}
                className={
                  isFixedInstallment
                    ? "motion-crisp inline-flex min-h-11 items-center justify-center rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground"
                    : "motion-crisp inline-flex min-h-11 items-center justify-center rounded-[6px] px-3 text-xs font-medium text-muted-foreground hover:text-foreground"
                }
              >
                Fixed installments
              </button>
            </div>

            {isFixedInstallment && (
              <div className="space-y-1.5 pt-1">
                <label
                  htmlFor="onboard-bill-installments"
                  className="block text-sm font-medium"
                >
                  Payments left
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
                  placeholder="e.g. 12"
                />
              </div>
            )}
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

          <div className="space-y-2 pt-2">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setStepError(null);
                  setSubmitError(null);
                  setStep(2);
                }}
                disabled={submitting}
              >
                Back
              </Button>
              <Button type="submit" className="flex-1" disabled={submitting}>
                {submitting
                  ? isSlow
                    ? "Waking up server…"
                    : "Saving setup…"
                  : hasValidBill
                    ? "Save bill & finish"
                    : "Complete setup"}
              </Button>
            </div>
            <button
              type="button"
              onClick={() => void submitSetup(true)}
              disabled={submitting}
              className="motion-crisp flex min-h-11 w-full items-center justify-center rounded-md text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:pointer-events-none disabled:opacity-50"
            >
              Skip for now
            </button>
          </div>
        </form>
      )}

      {step !== 2 && (
        <p
          className={`flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-4 text-xs text-muted-foreground ${
            step === 3 ? "opacity-80" : ""
          }`}
        >
          <span>Encrypted in transit</span>
          <span>No bank credentials required</span>
        </p>
      )}
    </section>
  );
}
