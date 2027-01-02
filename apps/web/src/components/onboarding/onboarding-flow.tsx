import {
  SUPPORTED_CURRENCIES,
  getAmountInputMode,
  getCurrencyMinorUnits,
  isValidIsoCalendarDate,
  parseDecimalToMinor,
  type AccountType,
  type OnboardingCompleteResponse,
} from "@finance-tracker/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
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

const CURRENCY_OPTIONS = SUPPORTED_CURRENCIES.map((code) => ({
  value: code,
  label: code,
}));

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
  const [errorField, setErrorField] = useState<
    | "currency"
    | "payday"
    | "accountName"
    | "balance"
    | "billName"
    | "billAmount"
    | "billDate"
    | "installments"
    | null
  >(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isSlow, setIsSlow] = useState(false);
  const didMountRef = useRef(false);

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    document.getElementById("onboarding-heading")?.focus();
  }, [step]);

  const clearStepError = (
    field?:
      | "currency"
      | "payday"
      | "accountName"
      | "balance"
      | "billName"
      | "billAmount"
      | "billDate"
      | "installments",
  ): void => {
    if (!field || errorField === field) {
      setStepError(null);
      setErrorField(null);
    }
  };

  const setFieldError = (
    field:
      | "currency"
      | "payday"
      | "accountName"
      | "balance"
      | "billName"
      | "billAmount"
      | "billDate"
      | "installments",
    message: string,
    focusId?: string,
  ): void => {
    setErrorField(field);
    setStepError(message);
    if (focusId) {
      document.getElementById(focusId)?.focus();
    }
  };

  const minorUnits = getCurrencyMinorUnits(defaultCurrency);
  const balancePlaceholder =
    minorUnits === 0 ? "0" : minorUnits === 3 ? "0.000" : "0.00";
  const decimalHintText =
    minorUnits === 0
      ? "Whole units only (no decimals)."
      : `Up to ${minorUnits} decimal place${minorUnits === 1 ? "" : "s"}.`;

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
    clearStepError("balance");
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

  const validateStep1 = (focusOnError = true): boolean => {
    if (!SUPPORTED_CURRENCIES.includes(defaultCurrency)) {
      setFieldError(
        "currency",
        "Choose a valid 3-letter currency code.",
        focusOnError ? "onboard-currency" : undefined,
      );
      return false;
    }
    if (!isValidIsoCalendarDate(payCycleNextDate)) {
      setFieldError(
        "payday",
        "Enter a valid next payday date (YYYY-MM-DD).",
        focusOnError ? "onboard-payday" : undefined,
      );
      return false;
    }
    clearStepError();
    return true;
  };

  const validateStep2 = (focusOnError = true): number | null => {
    if (accountName.trim().length === 0) {
      setFieldError(
        "accountName",
        "Give your first wallet or account a short name.",
        focusOnError ? "onboard-account-name" : undefined,
      );
      return null;
    }
    const rawBalance = openingBalance.trim();
    const minor = parseDecimalToMinor(
      rawBalance.length > 0 ? rawBalance : "0",
      defaultCurrency,
    );
    if (minor === null) {
      setFieldError(
        "balance",
        `Enter a valid starting balance with up to ${minorUnits} decimal place${minorUnits === 1 ? "" : "s"}.`,
        focusOnError ? "onboard-balance" : undefined,
      );
      return null;
    }
    clearStepError();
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
    clearStepError();

    if (!validateStep1(step === 1)) {
      setStep(1);
      return;
    }
    const openingBalanceMinor = validateStep2(step === 2);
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
      trimmedBillName.length === 0 &&
      trimmedBillAmount.length === 0 &&
      remainingInstallments.trim().length === 0;

    if (!skipBill && !billFormUntouched) {
      if (trimmedBillName.length === 0) {
        setFieldError(
          "billName",
          "Enter a bill name, or choose Skip for now to finish setup.",
          "onboard-bill-name",
        );
        return;
      }
      const billMinor = parseDecimalToMinor(trimmedBillAmount, defaultCurrency);
      if (billMinor === null || billMinor <= 0) {
        setFieldError(
          "billAmount",
          "Enter an amount above 0, or choose Skip for now.",
          "onboard-bill-amount",
        );
        return;
      }
      if (!isValidIsoCalendarDate(billDueDate)) {
        setFieldError(
          "billDate",
          "Enter a valid due date (YYYY-MM-DD).",
          "onboard-bill-date",
        );
        return;
      }

      let installments: number | null = null;
      if (isFixedInstallment) {
        const trimmedInstallments = remainingInstallments.trim();
        if (!/^\d+$/.test(trimmedInstallments)) {
          setFieldError(
            "installments",
            "Enter how many payments are left (whole number).",
            "onboard-bill-installments",
          );
          return;
        }
        const parsedCount = Number(trimmedInstallments);
        if (parsedCount < 1 || parsedCount > 600) {
          setFieldError(
            "installments",
            "Payments left must be between 1 and 600.",
            "onboard-bill-installments",
          );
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
          className="h-1 w-full overflow-hidden bg-muted"
          role="progressbar"
          aria-valuenow={step}
          aria-valuemin={1}
          aria-valuemax={3}
          aria-valuetext={`Step ${step} of 3`}
          aria-label="Setup progress"
        >
          <div
            className="motion-data h-full w-full origin-left bg-primary"
            style={{ transform: `scaleX(${step / 3})` }}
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
        <form key={step} onSubmit={handleNext} noValidate className="reveal-discrete space-y-5">
          {step === 1 && (
            <>
              <div className="space-y-1.5">
                <span
                  id="onboard-currency-label"
                  className="block text-sm font-medium"
                >
                  Base currency
                </span>
                <p
                  id="onboard-currency-hint"
                  className="text-xs text-muted-foreground"
                >
                  Choose the main currency you earn and spend in.
                </p>
                <Select
                  id="onboard-currency"
                  labelId="onboard-currency-label"
                  sheetTitle="Select base currency"
                  value={defaultCurrency}
                  options={CURRENCY_OPTIONS}
                  onChange={(value) => {
                    setDefaultCurrency(value);
                    clearStepError("currency");
                  }}
                />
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
                  onChange={(e) => {
                    setPayCycleNextDate(e.target.value);
                    clearStepError("payday");
                  }}
                  aria-invalid={errorField === "payday" ? "true" : undefined}
                  aria-describedby={
                    errorField === "payday"
                      ? "onboard-payday-hint onboarding-step-error"
                      : "onboard-payday-hint"
                  }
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
                  onChange={(e) => {
                    setAccountName(e.target.value);
                    clearStepError("accountName");
                  }}
                  aria-invalid={errorField === "accountName" ? "true" : undefined}
                  aria-describedby={
                    errorField === "accountName"
                      ? "onboard-account-hint onboarding-step-error"
                      : "onboard-account-hint"
                  }
                  placeholder="GCash"
                />
              </div>

              <div className="space-y-1.5">
                <span
                  id="onboard-account-type-label"
                  className="block text-sm font-medium"
                >
                  Account type
                </span>
                <Select
                  id="onboard-account-type"
                  labelId="onboard-account-type-label"
                  sheetTitle="Select account type"
                  value={accountType}
                  options={ACCOUNT_TYPE_OPTIONS}
                  onChange={(value) =>
                    handleAccountTypeChange(value as AccountType)
                  }
                />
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
                  {decimalHintText} Leave blank for {balancePlaceholder}. Negative values allowed for balances owed.
                </p>
                <Input
                  id="onboard-balance"
                  type="text"
                  inputMode={getAmountInputMode(defaultCurrency, true)}
                  enterKeyHint="next"
                  value={openingBalance}
                  onChange={(e) => handleOpeningBalanceChange(e.target.value)}
                  aria-invalid={errorField === "balance" ? "true" : undefined}
                  aria-describedby={
                    errorField === "balance"
                      ? "onboard-balance-hint onboarding-step-error"
                      : "onboard-balance-hint"
                  }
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
              id="onboarding-step-error"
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
                  clearStepError();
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
        <form key={3} onSubmit={handleStep3Submit} noValidate className="reveal-discrete space-y-5">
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
              onChange={(e) => {
                setBillName(e.target.value);
                clearStepError("billName");
              }}
              aria-invalid={errorField === "billName" ? "true" : undefined}
              aria-describedby={
                errorField === "billName"
                  ? "onboard-bill-hint onboarding-step-error"
                  : "onboard-bill-hint"
              }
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
            <p
              id="onboard-bill-amount-hint"
              className="text-xs text-muted-foreground"
            >
              {decimalHintText}
            </p>
            <Input
              id="onboard-bill-amount"
              type="text"
              inputMode={getAmountInputMode(defaultCurrency, false)}
              enterKeyHint="next"
              value={billAmount}
              onChange={(e) => {
                setBillAmount(e.target.value);
                clearStepError("billAmount");
              }}
              aria-invalid={errorField === "billAmount" ? "true" : undefined}
              aria-describedby={
                errorField === "billAmount"
                  ? "onboard-bill-amount-hint onboarding-step-error"
                  : "onboard-bill-amount-hint"
              }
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
              onChange={(e) => {
                setBillDueDate(e.target.value);
                clearStepError("billDate");
              }}
              aria-invalid={errorField === "billDate" ? "true" : undefined}
              aria-describedby={
                errorField === "billDate" ? "onboarding-step-error" : undefined
              }
              className="tabular-mono"
            />
            {readableBillDue && readablePayday && (
              <p className="text-xs text-muted-foreground">
                <span className="tabular-mono">
                  Selected: {readableBillDue} ({billDueDate})
                </span>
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
            <SegmentedControl
              ariaLabel="Bill schedule type"
              value={isFixedInstallment ? "fixed" : "ongoing"}
              options={[
                { value: "ongoing", label: "Ongoing bill" },
                { value: "fixed", label: "Fixed installments" },
              ]}
              onChange={(next) => {
                if (next === "ongoing") {
                  setIsFixedInstallment(false);
                  setRemainingInstallments("");
                  clearStepError("installments");
                } else {
                  setIsFixedInstallment(true);
                }
              }}
            />

            {isFixedInstallment && (
              <div className="reveal-discrete space-y-1.5 pt-1">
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
                  onChange={(e) => {
                    setRemainingInstallments(e.target.value.replace(/\D/g, ""));
                    clearStepError("installments");
                  }}
                  aria-invalid={errorField === "installments" ? "true" : undefined}
                  aria-describedby={
                    errorField === "installments"
                      ? "onboarding-step-error"
                      : undefined
                  }
                  className="tabular-mono"
                  placeholder="e.g. 12"
                />
              </div>
            )}
          </div>

          {(stepError || submitError) && (
            <p
              id="onboarding-step-error"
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
                  clearStepError();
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
              className="motion-button flex min-h-11 w-full items-center justify-center rounded-md text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline motion-safe:active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
            >
              Skip for now
            </button>
          </div>
        </form>
      )}

      {step === 1 && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-4 text-xs text-muted-foreground">
          <span>Encrypted in transit</span>
          <span>No bank credentials required</span>
        </p>
      )}
    </section>
  );
}
