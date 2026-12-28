import {
  BRAND,
  calculateSafeToSpend,
  formatMinor,
  type SafeToSpendBill,
} from "@finance-tracker/shared";
import { ArrowLeftRight, ArrowRight, Check, Scale, ShieldCheck } from "lucide-react";
import { useState } from "react";
import type { ServerConnectionStatus } from "@/components/auth/auth-screen";
import { Button } from "@/components/ui/button";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";

type SpecimenCurrency = "PHP" | "USD" | "JPY";

interface SpecimenBill extends SafeToSpendBill {
  id: string;
  label: string;
  dueLabel: string;
  detail: string;
}

interface SpecimenPreset {
  currency: SpecimenCurrency;
  liquidBalanceMinor: number;
  bills: ReadonlyArray<SpecimenBill>;
}

const SPECIMEN_PAYDAY_ISO = "2027-01-15";

const SPECIMEN_PRESETS: Record<SpecimenCurrency, SpecimenPreset> = {
  PHP: {
    currency: "PHP",
    liquidBalanceMinor: 4_250_000, // ₱42,500.00
    bills: [
      {
        id: "rent",
        label: "Apartment rent",
        dueLabel: "Jan 5",
        detail: "Recurring monthly",
        amountMinor: 1_400_000,
        nextDueDate: "2027-01-05",
        status: "active",
      },
      {
        id: "internet",
        label: "Home fiber",
        dueLabel: "Jan 10",
        detail: "Recurring monthly",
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
  },
  USD: {
    currency: "USD",
    liquidBalanceMinor: 245_000, // $2,450.00
    bills: [
      {
        id: "rent",
        label: "Apartment rent",
        dueLabel: "Jan 5",
        detail: "Recurring monthly",
        amountMinor: 95_000,
        nextDueDate: "2027-01-05",
        status: "active",
      },
      {
        id: "internet",
        label: "Home fiber",
        dueLabel: "Jan 10",
        detail: "Recurring monthly",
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
  },
  JPY: {
    currency: "JPY",
    liquidBalanceMinor: 185_000, // ¥185,000 (0-decimal ISO 4217 currency)
    bills: [
      {
        id: "rent",
        label: "Apartment rent",
        dueLabel: "Jan 5",
        detail: "Recurring monthly",
        amountMinor: 68_000,
        nextDueDate: "2027-01-05",
        status: "active",
      },
      {
        id: "internet",
        label: "Home fiber",
        dueLabel: "Jan 10",
        detail: "Recurring monthly",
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
  },
};

const SPECIMEN_CURRENCIES: ReadonlyArray<SpecimenCurrency> = ["PHP", "USD", "JPY"];

const PRINCIPLES = [
  {
    index: "01",
    Icon: Scale,
    title: "Exact integer minor-unit math",
    body: "Balances, bills, and transfers are stored as whole integer minor units with ISO 4217 precision—including 0-decimal currencies like JPY—so totals never drift by a fraction.",
  },
  {
    index: "02",
    Icon: ArrowLeftRight,
    title: "Paired transfers & finite installments",
    body: "Moving money between your own wallets records linked outgoing and incoming entries excluded from monthly cashflow. Paying an installment steps down the remaining count atomically.",
  },
  {
    index: "03",
    Icon: ShieldCheck,
    title: "Private & portable by design",
    body: "No bank passwords or scraping. Sessions stay server-side in HttpOnly cookies, optional TOTP 2FA waits until you are ready, and full JSON or CSV backups export in one click.",
  },
] as const;

const SETUP_STEPS: ReadonlyArray<{
  step: string;
  title: string;
  detail: string;
}> = [
  {
    step: "1",
    title: "Payday & currency",
    detail: "Set your ISO 4217 base currency and next payday date.",
  },
  {
    step: "2",
    title: "First wallet",
    detail: "Add one cash, bank, or e-wallet starting balance.",
  },
  {
    step: "3",
    title: "Optional bill",
    detail: "Reserve one upcoming bill now—or skip and add later.",
  },
];

export interface LandingPageProps {
  serverStatus: ServerConnectionStatus;
  serverError: string | null;
  onRetryServer: () => void;
  onGetStarted: () => void;
  onSignIn: () => void;
}

export function LandingPage({
  serverStatus,
  serverError,
  onRetryServer,
  onGetStarted,
  onSignIn,
}: LandingPageProps) {
  const [currency, setCurrency] = useState<SpecimenCurrency>("PHP");
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(SPECIMEN_PRESETS.PHP.bills.map((bill) => bill.id)),
  );

  const preset = SPECIMEN_PRESETS[currency];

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
    nextPaydayDate: SPECIMEN_PAYDAY_ISO,
    upcomingBills: preset.bills.map((bill) => ({
      amountMinor: bill.amountMinor,
      nextDueDate: bill.nextDueDate,
      status: selectedIds.has(bill.id) ? "active" : "paused",
    })),
  });

  const reservedPct =
    result.liquidBalanceMinor > 0
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round(
              (result.reservedBillsMinor / result.liquidBalanceMinor) * 100,
            ),
          ),
        )
      : 0;
  const safePct = 100 - reservedPct;

  return (
    <div className="space-y-14 pb-24 sm:space-y-16 sm:pb-6">
      {/* Tier 1: Editorial hero + interactive Safe-to-Spend specimen */}
      <section aria-labelledby="landing-heading" className="space-y-8 pt-2 sm:pt-4">
        <div className="space-y-5">
          <p className="tabular-mono text-xs font-medium tracking-widest uppercase text-muted-foreground">
            {BRAND.name} · {BRAND.tagline}
          </p>
          <h1
            id="landing-heading"
            tabIndex={-1}
            className="text-[clamp(2rem,5vw,3.125rem)] leading-[1.08] font-semibold tracking-[-0.03em] text-foreground focus:outline-none"
          >
            Know what is safe to spend before payday.
          </h1>
          <p className="max-w-[54ch] text-base leading-relaxed text-muted-foreground">
            Subtract upcoming bills and installments due before your next payday
            from your liquid wallets—with exact integer math and no bank logins.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button type="button" onClick={onGetStarted}>
              Start your ledger
              <ArrowRight className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
            </Button>
            <Button type="button" variant="outline" onClick={onSignIn}>
              Sign in
            </Button>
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
              <p className="font-medium">API connection issue</p>
              <p className="text-muted-foreground">
                {serverError ??
                  "The server did not respond to the health check yet."}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetryServer}
              >
                Retry check
              </Button>
            </div>
          )}
        </div>

        {/* Interactive specimen sheet (real calculateSafeToSpend integer math) */}
        <figure
          aria-labelledby="specimen-caption"
          className="border-t border-b border-border bg-surface px-5 py-6 sm:px-7"
        >
          <figcaption
            id="specimen-caption"
            className="flex flex-wrap items-center justify-between gap-3 pb-4"
          >
            <div className="space-y-0.5">
              <span className="tabular-mono block text-xs font-medium tracking-wider uppercase text-muted-foreground">
                Example ledger · {currency}
              </span>
              <span className="tabular-mono block text-xs text-muted-foreground">
                Next payday {SPECIMEN_PAYDAY_ISO}
              </span>
            </div>

            <div
              role="group"
              aria-label="Preview currency"
              className="inline-flex rounded-md border border-border-control bg-background p-0.5"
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
                        ? "motion-crisp motion-spring tabular-mono min-h-11 min-w-11 rounded-[5px] bg-primary px-2.5 text-xs font-medium text-primary-foreground motion-safe:active:scale-[0.96]"
                        : "motion-crisp motion-spring tabular-mono min-h-11 min-w-11 rounded-[5px] px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground motion-safe:active:scale-[0.96]"
                    }
                  >
                    {code}
                  </button>
                );
              })}
            </div>
          </figcaption>

          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                Safe to spend
              </p>
              <p
                aria-live="polite"
                className="tabular-mono text-4xl font-semibold tracking-tight text-foreground sm:text-5xl"
              >
                {formatMinor(result.safeToSpendMinor, currency)}
              </p>

              {/* Proportional allocation strip paired with explicit tabular legend */}
              <div className="space-y-1.5 pt-1">
                <div
                  role="img"
                  aria-label={`Safe margin ${safePct} percent, reserved bills ${reservedPct} percent of liquid balance`}
                  className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className="motion-crisp h-full bg-primary"
                    style={{ width: `${safePct}%` }}
                  />
                  <div
                    className="motion-crisp h-full bg-warning"
                    style={{ width: `${reservedPct}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-2 w-2 rounded-[2px] bg-primary"
                      aria-hidden="true"
                    />
                    Safe margin{" "}
                    <span className="tabular-mono font-medium text-foreground">
                      {safePct}%
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-2 w-2 rounded-[2px] bg-warning"
                      aria-hidden="true"
                    />
                    Reserved{" "}
                    <span className="tabular-mono font-medium text-foreground">
                      {reservedPct}%
                    </span>
                  </span>
                </div>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-4 border-t border-border pt-4 text-sm sm:gap-8">
              <div>
                <dt className="text-xs text-muted-foreground">Liquid balance</dt>
                <dd className="tabular-mono mt-0.5 font-medium text-foreground">
                  {formatMinor(result.liquidBalanceMinor, currency)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  Reserved bills ({result.dueBillsCount})
                </dt>
                <dd className="tabular-mono mt-0.5 font-medium text-foreground">
                  −{formatMinor(result.reservedBillsMinor, currency)}
                </dd>
              </div>
            </dl>

            <div className="border-t border-border pt-3">
              <p className="pb-2 text-xs text-muted-foreground">
                Toggle sample bills due before payday:
              </p>
              <ul className="divide-y divide-border border-t border-b border-border">
                {preset.bills.map((bill) => {
                  const checked = selectedIds.has(bill.id);
                  return (
                    <li key={bill.id}>
                      <button
                        type="button"
                        aria-pressed={checked}
                        onClick={() => toggleBill(bill.id)}
                        className="motion-crisp flex min-h-11 w-full items-center justify-between gap-3 py-2.5 text-left text-sm hover:bg-muted/50"
                      >
                        <span className="flex min-w-0 items-center gap-3">
                          <span
                            aria-hidden="true"
                            className={
                              checked
                                ? "motion-spring inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border border-primary bg-primary text-primary-foreground"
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
                                checked
                                  ? "block truncate font-medium text-foreground"
                                  : "block truncate font-medium text-muted-foreground line-through"
                              }
                            >
                              {bill.label}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {bill.detail} · Due {bill.dueLabel}
                            </span>
                          </span>
                        </span>
                        <span
                          className={
                            checked
                              ? "tabular-mono shrink-0 font-medium text-foreground"
                              : "tabular-mono shrink-0 text-muted-foreground line-through"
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
        </figure>
      </section>

      {/* Tier 2: Numbered editorial index */}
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

      {/* Tier 3: 3-step onboarding preview + trust cue */}
      <section
        aria-labelledby="setup-preview-heading"
        className="scroll-reveal space-y-5"
      >
        <div className="space-y-1">
          <h2
            id="setup-preview-heading"
            className="text-lg font-semibold tracking-tight text-foreground"
          >
            Ready in three quiet steps
          </h2>
          <p className="text-sm text-muted-foreground">
            Every step can be changed later. No forced tours or mandatory 2FA wall.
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
            Encrypted in transit · No bank credentials required · JSON/CSV export anytime
          </p>
          <Button type="button" onClick={onGetStarted}>
            Create your account
            <ArrowRight className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
          </Button>
        </div>

        <p className="text-xs text-muted-foreground sm:hidden">
          Encrypted in transit · No bank credentials required · JSON/CSV export anytime
        </p>
      </section>

      {/* Mobile sticky bottom action bar (Fitts's Law: >= 44px touch targets) */}
      <div
        role="region"
        aria-label="Account actions"
        className="fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t border-border bg-background/95 px-4 py-3 backdrop-blur-sm sm:hidden"
      >
        <Button type="button" className="flex-1" onClick={onGetStarted}>
          Start free
        </Button>
        <Button
          type="button"
          variant="outline"
          className="flex-1"
          onClick={onSignIn}
        >
          Sign in
        </Button>
      </div>
    </div>
  );
}
