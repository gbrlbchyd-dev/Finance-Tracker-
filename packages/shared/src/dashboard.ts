import { z } from "zod";
import { CurrencyCodeSchema, IsoDateSchema, IsoMonthSchema } from "./iso.js";
import {
  AccountSchema,
  CashflowSummarySchema,
  TransactionSchema,
  UuidSchema,
} from "./ledger.js";
import { RecurringBillStatusSchema } from "./onboarding.js";

/**
 * Computes whole calendar days from `fromIso` to `toIso` (to - from) in UTC.
 * Both arguments must be valid YYYY-MM-DD strings.
 */
export function daysBetweenIsoDates(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  const fromUtc = Date.UTC(fy ?? 0, (fm ?? 1) - 1, fd ?? 1);
  const toUtc = Date.UTC(ty ?? 0, (tm ?? 1) - 1, td ?? 1);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

/**
 * Advances an ISO 8601 due date by one calendar month while honoring the
 * bill's preferred `dueDay` (clamped to the target month's last day).
 * Example: 2027-01-31 (dueDay 31) -> 2027-02-28 -> 2027-03-31.
 */
export function advanceDueDateByOneMonth(
  currentDueDate: string,
  dueDay: number,
): string {
  const [yearNum, monthNum] = currentDueDate.split("-").map(Number);
  const year = yearNum ?? 2026;
  const monthIndex = (monthNum ?? 1) - 1; // 0-based

  const nextYear = monthIndex === 11 ? year + 1 : year;
  const nextMonthIndex = (monthIndex + 1) % 12;
  const lastDayOfNextMonth = new Date(
    Date.UTC(nextYear, nextMonthIndex + 1, 0),
  ).getUTCDate();
  const clampedDay = Math.min(Math.max(1, dueDay), lastDayOfNextMonth);

  return `${String(nextYear).padStart(4, "0")}-${String(nextMonthIndex + 1).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

/**
 * Returns the last `count` YYYY-MM strings ending with `endMonth` inclusive.
 */
export function getRecentMonths(endMonth: string, count = 6): string[] {
  const [yearNum, monthNum] = endMonth.split("-").map(Number);
  const baseYear = yearNum ?? 2026;
  const baseMonthIndex = (monthNum ?? 1) - 1;
  const months: string[] = [];

  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(baseYear, baseMonthIndex - offset, 1));
    months.push(
      `${String(d.getUTCFullYear()).padStart(4, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
    );
  }

  return months;
}

// ----------------------------------------------------------------------------
// Recurring Bills & Installments
// ----------------------------------------------------------------------------
export const RecurringBillSchema = z.object({
  id: UuidSchema,
  accountId: UuidSchema.nullable(),
  accountName: z.string().nullable(),
  currency: CurrencyCodeSchema,
  name: z.string().min(1),
  amountMinor: z.number().int().safe().positive(),
  dueDay: z.number().int().min(1).max(31),
  nextDueDate: IsoDateSchema,
  remainingInstallments: z.number().int().min(0).nullable(),
  status: RecurringBillStatusSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type RecurringBill = z.infer<typeof RecurringBillSchema>;

export const CreateRecurringBillRequestSchema = z.object({
  accountId: UuidSchema.nullish(),
  currency: CurrencyCodeSchema.optional(),
  name: z
    .string()
    .trim()
    .min(1, "Enter a bill or installment name.")
    .max(80, "Bill name must be 80 characters or fewer."),
  amountMinor: z
    .number()
    .int("Amount must be a whole minor-unit value.")
    .safe("Amount is outside the supported range.")
    .positive("Enter an amount greater than zero."),
  nextDueDate: IsoDateSchema,
  dueDay: z.number().int().min(1).max(31).optional(),
  remainingInstallments: z
    .number()
    .int("Installments must be a whole number.")
    .min(1, "Installments must be at least 1.")
    .max(600, "Installments must be 600 or fewer.")
    .nullable()
    .optional(),
});
export type CreateRecurringBillRequest = z.infer<
  typeof CreateRecurringBillRequestSchema
>;

export const UpdateRecurringBillRequestSchema = z
  .object({
    accountId: UuidSchema.nullish(),
    name: z
      .string()
      .trim()
      .min(1, "Enter a bill or installment name.")
      .max(80, "Bill name must be 80 characters or fewer.")
      .optional(),
    amountMinor: z
      .number()
      .int("Amount must be a whole minor-unit value.")
      .safe("Amount is outside the supported range.")
      .positive("Enter an amount greater than zero.")
      .optional(),
    nextDueDate: IsoDateSchema.optional(),
    dueDay: z.number().int().min(1).max(31).optional(),
    remainingInstallments: z
      .number()
      .int("Installments must be a whole number.")
      .min(0, "Installments cannot be negative.")
      .max(600, "Installments must be 600 or fewer.")
      .nullable()
      .optional(),
    status: RecurringBillStatusSchema.optional(),
  })
  .refine(
    (data) => Object.keys(data).length > 0,
    "Provide at least one field to update.",
  );
export type UpdateRecurringBillRequest = z.infer<
  typeof UpdateRecurringBillRequestSchema
>;

export const PayRecurringBillRequestSchema = z.object({
  accountId: UuidSchema.nullish(),
  categoryId: UuidSchema.nullish(),
  paidOn: IsoDateSchema.optional(),
  expectedNextDueDate: IsoDateSchema.optional(),
  recordTransaction: z.boolean().default(true),
});
export type PayRecurringBillRequest = z.infer<
  typeof PayRecurringBillRequestSchema
>;

export const RecurringBillsListResponseSchema = z.object({
  bills: z.array(RecurringBillSchema),
});
export type RecurringBillsListResponse = z.infer<
  typeof RecurringBillsListResponseSchema
>;

export const RecurringBillResponseSchema = z.object({
  bill: RecurringBillSchema,
});
export type RecurringBillResponse = z.infer<typeof RecurringBillResponseSchema>;

export const PayRecurringBillResponseSchema = z.object({
  bill: RecurringBillSchema,
  transaction: TransactionSchema.nullable(),
});
export type PayRecurringBillResponse = z.infer<
  typeof PayRecurringBillResponseSchema
>;

// ----------------------------------------------------------------------------
// Dashboard Summary
// ----------------------------------------------------------------------------
export const DashboardUpcomingBillSchema = RecurringBillSchema.extend({
  daysUntilDue: z.number().int(),
  isDueBeforePayday: z.boolean(),
});
export type DashboardUpcomingBill = z.infer<typeof DashboardUpcomingBillSchema>;

export const MonthlyCashflowPointSchema = CashflowSummarySchema.extend({
  month: IsoMonthSchema,
});
export type MonthlyCashflowPoint = z.infer<typeof MonthlyCashflowPointSchema>;

export const DashboardSummaryQuerySchema = z.object({
  month: IsoMonthSchema.optional(),
  asOf: IsoDateSchema.optional(),
});
export type DashboardSummaryQuery = z.infer<typeof DashboardSummaryQuerySchema>;

export const DashboardSummaryResponseSchema = z.object({
  asOfDate: IsoDateSchema,
  month: IsoMonthSchema,
  currency: CurrencyCodeSchema,
  payCycleNextDate: IsoDateSchema.nullable(),
  daysUntilPayday: z.number().int().nullable(),
  safeToSpend: z.object({
    liquidBalanceMinor: z.number().int().safe(),
    reservedBillsMinor: z.number().int().safe(),
    safeToSpendMinor: z.number().int().safe(),
    dueBillsCount: z.number().int().nonnegative(),
  }),
  excludedLiquidCurrencies: z.array(
    z.object({
      currency: CurrencyCodeSchema,
      balanceMinor: z.number().int().safe(),
    }),
  ),
  upcomingBills: z.array(DashboardUpcomingBillSchema),
  accounts: z.array(AccountSchema),
  cashflow: MonthlyCashflowPointSchema,
  cashflowHistory: z.array(MonthlyCashflowPointSchema),
});
export type DashboardSummaryResponse = z.infer<
  typeof DashboardSummaryResponseSchema
>;
