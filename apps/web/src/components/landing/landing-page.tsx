import {
  BRAND,
  calculateSafeToSpend,
  formatMinor,
  type SafeToSpendBill,
} from "@finance-tracker/shared";
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowRight,
  Check,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { useState, type MouseEvent } from "react";
import type { ServerConnectionStatus } from "@/components/auth/auth-screen";
import { Button } from "@/components/ui/button";
import { PaydayMarginGauge } from "@/components/ui/data-viz";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";

type SpecimenCurrency = "PHP" | "USD" | "JPY";

interface SpecimenBill extends SafeToSpendBill {
  id: string;
  label: string;
  dueLabel: string;
  detail: string;
}

interface SpecimenCashflowPoint {
  month: string;
  label: string;
  incomeMinor: number;
  expenseMinor: number;
}

interface SpecimenPreset {
  currency: SpecimenCurrency;
  liquidBalanceMinor: number;
  bills: ReadonlyArray<SpecimenBill>;
  cashflow: ReadonlyArray<SpecimenCashflowPoint>;
}

const PAYDAY_HORIZONS: ReadonlyArray<{
  id: "3d" | "7d" | "14d";
  label: string;
  paydayIso: string;
  note: string;
}> = [
  { id: "3d", label: "3 days", paydayIso: "2027-01-06", note: "Jan 6" },
  { id: "7d", label: "7 days", paydayIso: "2027-01-11", note: "Jan 11" },
  { id: "14d", label: "14 days", paydayIso: "2027-01-15", note: "Jan 15" },
];

const SPECIMEN_PRESETS: Record<SpecimenCurrency, SpecimenPreset> = {
  PHP: {
    currency: "PHP",
    liquidBalanceMinor: 4_250_000, // ₱42,500.00
    bills: [
      {
        id: "rent",
        label: "Apartment rent",
        dueLabel: "Jan 5",
        detail: "Monthly bill",
        amountMinor: 1_400_000,
        nextDueDate: "2027-01-05",
        status: "active",
      },
      {
        id: "internet",
        label: "Home fiber",
        dueLabel: "Jan 10",
        detail: "Monthly bill",
        amountMinor: 169_900,
        nextDueDate: "2027-01-10",
        status: "active",
      },
      {
        id: "phone",
        label: "Phone installment",
        dueLabel: "Jan 12",
        detail: "3 of 12 left",
        amountMinor: 245_000,
        nextDueDate: "2027-01-12",
        status: "active",
      },
    ],
    cashflow: [
      { month: "Jul", label: "July", incomeMinor: 4_600_000, expenseMinor: 3_150_000 },
      { month: "Aug", label: "August", incomeMinor: 4_600_000, expenseMinor: 2_900_000 },
      { month: "Sep", label: "September", incomeMinor: 4_850_000, expenseMinor: 3_420_000 },
      { month: "Oct", label: "October", incomeMinor: 4_700_000, expenseMinor: 2_840_000 },
      { month: "Nov", label: "November", incomeMinor: 5_100_000, expenseMinor: 3_250_000 },
      { month: "Dec", label: "December", incomeMinor: 5_400_000, expenseMinor: 3_620_000 },
    ],
  },
  USD: {
    currency: "USD",
    liquidBalanceMinor: 245_000, // $2,450.00
    bills: [
      {
        id: "rent",
        label: "Apartment rent",
        dueLabel: "Jan 5",
        detail: "Monthly bill",
        amountMinor: 95_000,
        nextDueDate: "2027-01-05",
        status: "active",
      },
      {
        id: "internet",
        label: "Home fiber",
        dueLabel: "Jan 10",
        detail: "Monthly bill",
        amountMinor: 6_500,
        nextDueDate: "2027-01-10",
        status: "active",
      },
      {
        id: "phone",
        label: "Phone installment",
        dueLabel: "Jan 12",
        detail: "3 of 12 left",
        amountMinor: 12_000,
        nextDueDate: "2027-01-12",
        status: "active",
      },
    ],
    cashflow: [
      { month: "Jul", label: "July", incomeMinor: 380_000, expenseMinor: 245_000 },
      { month: "Aug", label: "August", incomeMinor: 380_000, expenseMinor: 228_000 },
      { month: "Sep", label: "September", incomeMinor: 395_000, expenseMinor: 274_000 },
      { month: "Oct", label: "October", incomeMinor: 385_000, expenseMinor: 230_000 },
      { month: "Nov", label: "November", incomeMinor: 410_000, expenseMinor: 262_000 },
      { month: "Dec", label: "December", incomeMinor: 430_000, expenseMinor: 289_000 },
    ],
  },
  JPY: {
    currency: "JPY",
    liquidBalanceMinor: 185_000, // ¥185,000
    bills: [
      {
        id: "rent",
        label: "Apartment rent",
        dueLabel: "Jan 5",
        detail: "Monthly bill",
        amountMinor: 68_000,
        nextDueDate: "2027-01-05",
        status: "active",
      },
      {
        id: "internet",
        label: "Home fiber",
        dueLabel: "Jan 10",
        detail: "Monthly bill",
        amountMinor: 5_500,
        nextDueDate: "2027-01-10",
        status: "active",
      },
      {
        id: "phone",
        label: "Phone installment",
        dueLabel: "Jan 12",
        detail: "3 of 12 left",
        amountMinor: 9_800,
        nextDueDate: "2027-01-12",
        status: "active",
      },
    ],
    cashflow: [
      { month: "Jul", label: "July", incomeMinor: 285_000, expenseMinor: 196_000 },
      { month: "Aug", label: "August", incomeMinor: 285_000, expenseMinor: 182_000 },
      { month: "Sep", label: "September", incomeMinor: 298_000, expenseMinor: 215_000 },
      { month: "Oct", label: "October", incomeMinor: 290_000, expenseMinor: 188_000 },
      { month: "Nov", label: "November", incomeMinor: 312_000, expenseMinor: 204_000 },
      { month: "Dec", label: "December", incomeMinor: 340_000, expenseMinor: 238_000 },
    ],
  },
};

const SPECIMEN_CURRENCIES: ReadonlyArray<SpecimenCurrency> = ["PHP", "USD", "JPY"];

const PRINCIPLES = [
  {
    index: "01",
    Icon: Scale,
    title: "Exact down to the last cent",
    body: "Every balance, bill, and transfer is calculated as whole numbers—whether your currency uses decimals like PHP and USD or none like JPY—so your totals never drift from rounding.",
  },
  {
    index: "02",
    Icon: ArrowLeftRight,
    title: "Clean transfers & installment countdowns",
    body: "Moving money between your own wallets updates both balances without inflating your income or spending. Marking an installment paid automatically counts down what is left.",
  },
  {
    index: "03",
    Icon: ShieldCheck,
    title: "Private & portable by design",
    body: "No bank logins required. Sign in with email or your Google account, add an optional authenticator app whenever you are ready, and download full backups in one click.",
  },
] as const;

const SETUP_STEPS: ReadonlyArray<{
  step: string;
  title: string;
  detail: string;
}> = [
  {
    step: "1",
    title: "Currency & next payday",
    detail: "Choose your main currency and when you get paid next.",
  },
  {
    step: "2",
    title: "First wallet or account",
    detail: "Enter one cash, bank, or e-wallet starting balance.",
  },
  {
    step: "3",
    title: "Optional bill",
    detail: "Set aside one upcoming bill now—or skip and add later.",
  },
];

export interface LandingPageProps {
  serverStatus: ServerConnectionStatus;
  serverError: string | null;
  onRetryServer: () => void;
  onGetStarted: () => void;
}

export function LandingPage({
  serverStatus,
  serverError,
  onRetryServer,
  onGetStarted,
}: LandingPageProps) {
  const scrollToDemoPreview = (
    event: React.MouseEvent<HTMLAnchorElement>,
  ): void => {
    const target = document.getElementById("demo-preview");
    if (!target) {
      return;
    }
    event.preventDefault();
    const reduceMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    target.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
  };
  const [currency, setCurrency] = useState<SpecimenCurrency>("PHP");
  const [horizonId, setHorizonId] = useState<"3d" | "7d" | "14d">("14d");
  const [selectedMonthIndex, setSelectedMonthIndex] = useState(5);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(SPECIMEN_PRESETS.PHP.bills.map((bill) => bill.id)),
  );

  const preset = SPECIMEN_PRESETS[currency];
  const activeHorizon =
    PAYDAY_HORIZONS.find((item) => item.id === horizonId) ?? PAYDAY_HORIZONS[2];
  const paydayIso = activeHorizon?.paydayIso ?? "2027-01-15";

  const toggleBill = (billId: string): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(billId)) {
        next.delete(billId);
      } else {
        next.add(billId);
      }
      return next;
    });
  };

  const result = calculateSafeToSpend({
    liquidBalanceMinor: preset.liquidBalanceMinor,
    nextPaydayDate: paydayIso,
    upcomingBills: preset.bills.map((bill) => ({
      amountMinor: bill.amountMinor,
      nextDueDate: bill.nextDueDate,
      status: selectedIds.has(bill.id) ? "active" : "paused",
    })),
  });

  const safeMarginPct =
    result.liquidBalanceMinor > 0
      ? Math.round((result.safeToSpendMinor / result.liquidBalanceMinor) * 100)
      : 0;
  const maxChartVal = preset.cashflow.reduce(
    (max, pt) => Math.max(max, pt.incomeMinor, pt.expenseMinor),
    1,
  );
  const selectedPoint =
    preset.cashflow[selectedMonthIndex] ?? preset.cashflow[preset.cashflow.length - 1];
  const selectedNetMinor = selectedPoint
    ? selectedPoint.incomeMinor - selectedPoint.expenseMinor
    : 0;

  return (
    <div className="space-y-14 pb-24 sm:space-y-16 sm:pb-6">
      {/* Tier 1: Editorial hero + interactive calculator */}
      <section aria-labelledby="landing-heading" className="space-y-8 pt-2 sm:pt-4">
        <div className="max-w-2xl space-y-5">
          <p className="tabular-mono text-xs font-medium tracking-widest uppercase text-muted-foreground">
            {BRAND.name} · {BRAND.tagline}
          </p>
          <h1
            id="landing-heading"
            tabIndex={-1}
            className="text-[clamp(1.875rem,1.25rem+2.5vw,3rem)] leading-[1.08] font-semibold tracking-[-0.03em] text-foreground focus:outline-none"
          >
            Know what is safe to spend before payday.
          </h1>
          <p className="max-w-[54ch] text-base leading-relaxed text-muted-foreground">
            Automatically set aside money for bills and installments due before
            your next payday—across cash, banks, and e-wallets, with no bank logins.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button type="button" onClick={onGetStarted}>
              Get started free
              <ArrowRight className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
            </Button>
            <a
              href="#demo-preview"
              onClick={(event) => {
                const target = document.getElementById("demo-preview");
                if (!target) return;
                event.preventDefault();
                const reduceMotion = window.matchMedia?.(
                  "(prefers-reduced-motion: reduce)",
                ).matches;
                target.scrollIntoView({
                  behavior: reduceMotion ? "auto" : "smooth",
                  block: "start",
                });
              }}
              className="motion-crisp inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Try the demo
              <ArrowDown className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
            </a>
          </div>

          {serverStatus === "warming" && (
            <div
              aria-live="polite"
              className="reveal-discrete max-w-md space-y-2 pt-2 text-xs text-muted-foreground"
            >
              <p>Waking up server… this takes a few seconds on first load.</p>
              <div className="wake-rail" aria-hidden="true" />
            </div>
          )}

          {serverStatus === "error" && (
            <div
              role="status"
              className="reveal-discrete max-w-md space-y-2 border-l-2 border-warning bg-warning-wash py-2.5 pr-3 pl-3 text-xs text-foreground"
            >
              <p className="font-medium">Connection check paused</p>
              <p className="text-muted-foreground">
                {serverError ??
                  "The server did not respond yet. Check your internet connection or try again."}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetryServer}
              >
                Try again
              </Button>
            </div>
          )}
        </div>

        {/* Interactive example powered by real calculateSafeToSpend math */}
        <figure
          id="demo-preview"
          aria-labelledby="specimen-caption"
          className="panel-container scroll-mt-6 rounded-lg border border-border bg-surface p-4 sm:p-6"
        >
          <figcaption
            id="specimen-caption"
            className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4"
          >
            <div className="space-y-0.5">
              <span className="tabular-mono block text-xs font-medium tracking-wider uppercase text-muted-foreground">
                Try how it works · {currency}
              </span>
              <span className="tabular-mono block text-xs text-muted-foreground">
                Next payday: {activeHorizon?.note ?? "Jan 15"} ({paydayIso})
              </span>
            </div>

            <div className="flex max-w-full flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Next payday in"
                className="inline-flex max-w-full flex-wrap rounded-md border border-border-control bg-background p-0.5"
              >
                {PAYDAY_HORIZONS.map((item) => {
                  const active = horizonId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setHorizonId(item.id)}
                      className={
                        active
                          ? "motion-crisp min-h-11 min-w-11 whitespace-nowrap rounded-[5px] bg-primary px-2.5 text-xs font-medium text-primary-foreground"
                          : "motion-crisp min-h-11 min-w-11 whitespace-nowrap rounded-[5px] px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                      }
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              <div
                role="group"
                aria-label="Example currency"
                className="inline-flex max-w-full flex-wrap rounded-md border border-border-control bg-background p-0.5"
              >
                {SPECIMEN_CURRENCIES.map((code) => {
                  const active = currency === code;
                  return (
                    <button
                      key={code}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setCurrency(code)}
                      className={
                        active
                          ? "motion-crisp motion-spring tabular-mono min-h-11 min-w-11 whitespace-nowrap rounded-[5px] bg-primary px-2.5 text-xs font-medium text-primary-foreground motion-safe:active:scale-[0.96]"
                          : "motion-crisp motion-spring tabular-mono min-h-11 min-w-11 whitespace-nowrap rounded-[5px] px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground motion-safe:active:scale-[0.96]"
                      }
                    >
                      {code}
                    </button>
                  );
                })}
              </div>
            </div>
          </figcaption>

          <div className="grid grid-cols-1 gap-6 pt-5 lg:grid-cols-12">
            {/* Left column: Safe-to-Spend hero + interactive 6-month chart */}
            <div className="min-w-0 space-y-6 lg:col-span-7">
              <div className="space-y-3">
                <p className="text-xs font-medium text-muted-foreground">
                  Safe to spend
                </p>
                <p
                  aria-live="polite"
                  className="tabular-mono text-3xl font-semibold tracking-tight text-foreground sm:text-5xl"
                >
                  {formatMinor(result.safeToSpendMinor, currency)}
                </p>

                <dl className="grid grid-cols-1 gap-3 border-t border-border pt-3 text-sm sm:grid-cols-2 sm:gap-8">
                  <div>
                    <dt className="text-xs text-muted-foreground">
                      Available cash &amp; wallets
                    </dt>
                    <dd className="tabular-mono mt-0.5 font-medium text-foreground">
                      {formatMinor(result.liquidBalanceMinor, currency)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">
                      Set aside for bills ({result.dueBillsCount})
                    </dt>
                    <dd className="tabular-mono mt-0.5 font-medium text-foreground">
                      −{formatMinor(result.reservedBillsMinor, currency)}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Interactive income vs. spending mini-bars */}
              <div className="space-y-3 border-t border-border pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium text-foreground">
                    6-month income vs. spending
                  </p>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-[2px] bg-primary"
                        aria-hidden="true"
                      />
                      Income
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-[2px] bg-warning"
                        aria-hidden="true"
                      />
                      Spending
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <div
                    role="group"
                    aria-label="Inspect monthly income and spending example"
                    className="grid min-w-[280px] grid-cols-6 gap-2 border-b border-border pt-1 pb-2"
                  >
                    {preset.cashflow.map((point, index) => {
                      const isSelected = index === selectedMonthIndex;
                      const incomePct = Math.max(
                        8,
                        Math.round((point.incomeMinor / maxChartVal) * 100),
                      );
                      const expensePct = Math.max(
                        8,
                        Math.round((point.expenseMinor / maxChartVal) * 100),
                      );
                      return (
                        <button
                          key={point.month}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setSelectedMonthIndex(index)}
                          onMouseEnter={() => setSelectedMonthIndex(index)}
                          className={`motion-crisp flex min-h-11 flex-col items-center justify-end gap-1.5 rounded-md px-1 pt-2 pb-1 ${
                            isSelected ? "bg-muted/70" : "hover:bg-muted/40"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-24 w-full max-w-10 items-end justify-center gap-1"
                          >
                            <span
                              className={`motion-crisp w-1/2 rounded-t-[2px] ${
                                isSelected ? "bar-hatched-primary" : "bg-primary/45"
                              }`}
                              style={{ height: `${incomePct}%` }}
                            />
                            <span
                              className={`motion-crisp w-1/2 rounded-t-[2px] ${
                                isSelected ? "bar-hatched-warning" : "bg-warning/45"
                              }`}
                              style={{ height: `${expensePct}%` }}
                            />
                          </span>
                          <span
                            className={`tabular-mono text-xs ${
                              isSelected
                                ? "font-semibold text-foreground"
                                : "text-muted-foreground"
                            }`}
                          >
                            {point.month}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {selectedPoint && (
                  <dl
                    aria-live="polite"
                    className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3"
                  >
                    <div>
                      <dt className="text-muted-foreground">
                        {selectedPoint.label} income
                      </dt>
                      <dd className="tabular-mono mt-0.5 font-medium text-foreground">
                        {formatMinor(selectedPoint.incomeMinor, currency)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">
                        {selectedPoint.label} spending
                      </dt>
                      <dd className="tabular-mono mt-0.5 font-medium text-foreground">
                        {formatMinor(selectedPoint.expenseMinor, currency)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Net</dt>
                      <dd
                        className={`tabular-mono mt-0.5 font-medium ${
                          selectedNetMinor < 0
                            ? "text-destructive"
                            : "text-primary-text"
                        }`}
                      >
                        {formatMinor(selectedNetMinor, currency)}
                      </dd>
                    </div>
                  </dl>
                )}
              </div>
            </div>

            {/* Right column: margin gauge + interactive bills checklist */}
            <div className="min-w-0 space-y-5 border-t border-border pt-5 lg:col-span-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
              <PaydayMarginGauge
                marginPct={safeMarginPct}
                isNegative={result.safeToSpendMinor < 0}
                subtitle="left to spend freely"
                ariaLabel={`${Math.max(0, safeMarginPct)} percent left to spend freely`}
              />

              <div className="border-t border-border pt-3">
                <p className="pb-2 text-xs text-muted-foreground">
                  Turn bills on or off to see what is due before {activeHorizon?.note ?? "Jan 15"}:
                </p>
                <ul className="divide-y divide-border border-t border-b border-border">
                  {preset.bills.map((bill) => {
                    const checked = selectedIds.has(bill.id);
                    const withinHorizon = bill.nextDueDate < paydayIso;
                    return (
                      <li key={bill.id}>
                        <button
                          type="button"
                          aria-pressed={checked}
                          onClick={() => toggleBill(bill.id)}
                          className="motion-crisp flex min-h-11 w-full items-center justify-between gap-3 px-2 py-2.5 text-left text-sm hover:bg-muted/50"
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <span
                              aria-hidden="true"
                              className={
                                checked && withinHorizon
                                  ? "motion-spring inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border border-primary bg-primary text-primary-foreground"
                                  : checked
                                    ? "motion-spring inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border border-warning bg-warning-wash text-warning"
                                    : "motion-spring inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border border-border-control bg-background"
                              }
                            >
                              {checked && (
                                <Check className="h-3.5 w-3.5" strokeWidth={2.25} />
                              )}
                            </span>
                            <span className="min-w-0">
                              <span
                                className={
                                  checked && withinHorizon
                                    ? "block truncate font-medium text-foreground"
                                    : "block truncate font-medium text-muted-foreground"
                                }
                              >
                                {bill.label}
                              </span>
                              <span className="block text-xs text-muted-foreground">
                                Due {bill.dueLabel}
                                {!withinHorizon ? " · after payday" : ` · ${bill.detail}`}
                              </span>
                            </span>
                          </span>
                          <span
                            className={
                              checked && withinHorizon
                                ? "tabular-mono shrink-0 text-xs font-medium text-foreground"
                                : "tabular-mono shrink-0 text-xs text-muted-foreground line-through"
                            }
                          >
                            {formatMinor(bill.amountMinor, currency)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </div>
        </figure>
      </section>

      {/* Tier 2: Plain-language product pillars */}
      <section aria-labelledby="principles-heading" className="space-y-4">
        <h2
          id="principles-heading"
          className="text-lg font-semibold tracking-tight text-foreground"
        >
          Built like a calm accounting book
        </h2>
        <ol className="divide-y divide-border border-t border-b border-border">
          {PRINCIPLES.map((item) => {
            const Icon = item.Icon;
            return (
              <li
                key={item.index}
                className="scroll-reveal grid grid-cols-1 gap-2 py-5 sm:grid-cols-[3.5rem_1fr] sm:gap-4"
              >
                <span className="inline-flex items-center gap-2 text-muted-foreground sm:flex-col sm:items-start sm:gap-1.5 sm:pt-0.5">
                  <span className="tabular-mono text-xs font-medium">
                    {item.index}
                  </span>
                  <Icon
                    className="h-4 w-4 text-primary-text"
                    strokeWidth={ICON_STROKE_WIDTH}
                    aria-hidden="true"
                  />
                </span>
                <div className="space-y-1">
                  <h3 className="text-base font-medium text-foreground">
                    {item.title}
                  </h3>
                  <p className="max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
                    {item.body}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {/* Tier 3: 3-step onboarding preview */}
      <section
        aria-labelledby="setup-preview-heading"
        className="scroll-reveal space-y-5"
      >
        <div className="space-y-1">
          <h2
            id="setup-preview-heading"
            className="text-lg font-semibold tracking-tight text-foreground"
          >
            Ready in three quick steps
          </h2>
          <p className="text-sm text-muted-foreground">
            Change anything later. No forced tours or setup walls.
          </p>
        </div>

        <ol className="grid grid-cols-1 divide-y divide-border border-t border-b border-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {SETUP_STEPS.map((item) => (
            <li key={item.step} className="space-y-1 py-4 sm:px-4 sm:first:pl-0 sm:last:pr-0">
              <p className="tabular-mono text-xs font-medium text-muted-foreground">
                Step {item.step}
              </p>
              <p className="text-sm font-medium text-foreground">{item.title}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {item.detail}
              </p>
            </li>
          ))}
        </ol>

        <div className="hidden flex-wrap items-center justify-between gap-4 pt-1 sm:flex">
          <p className="text-xs text-muted-foreground">
            Encrypted in transit · No bank logins required · Download backups anytime
          </p>
          <Button type="button" onClick={onGetStarted}>
            Create your account
            <ArrowRight className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
          </Button>
        </div>

        <p className="text-xs text-muted-foreground sm:hidden">
          Encrypted in transit · No bank logins required · Download backups anytime
        </p>
      </section>

      {/* Mobile sticky bottom action bar (Fitts's Law: >= 44px touch targets) */}
      <div
        role="region"
        aria-label="Account actions"
        className="safe-bottom-bar fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t border-border bg-background/95 px-4 py-3 backdrop-blur-sm sm:hidden"
      >
        <Button type="button" className="flex-1" onClick={onGetStarted}>
          Start free
        </Button>
        <a
          href="#demo-preview"
          onClick={scrollToDemoPreview}
          className="motion-crisp inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md border border-border-control bg-surface px-4 py-2 text-sm font-medium whitespace-nowrap text-foreground hover:bg-muted"
        >
          Try the demo
          <ArrowDown className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
