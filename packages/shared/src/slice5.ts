import { z } from "zod";
import { CurrencyCodeSchema, IsoDateSchema, IsoMonthSchema } from "./iso.js";
import {
  AccountSchema,
  CategorySchema,
  TransactionSchema,
  UuidSchema,
} from "./ledger.js";
import { RecurringBillSchema } from "./dashboard.js";

/**
 * Returns the immediately preceding YYYY-MM month string in UTC.
 */
export function getPreviousMonth(month: string): string {
  const [yearNum, monthNum] = month.split("-").map(Number);
  const year = yearNum ?? 2026;
  const monthIndex = (monthNum ?? 1) - 1;
  const d = new Date(Date.UTC(year, monthIndex - 1, 1));
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export interface BudgetMetricsInput {
  limitMinor: number;
  spentMinor: number;
  prevLimitMinor?: number | null;
  prevSpentMinor?: number | null;
  rollover: boolean;
}

export interface BudgetMetricsResult {
  carryoverMinor: number;
  effectiveLimitMinor: number;
  remainingMinor: number;
  utilizationPct: number;
}

/**
 * Computes exact minor-unit budget metrics using BigInt arithmetic.
 * When rollover is enabled, carries over only the unspent positive remainder
 * from the immediately preceding month.
 */
export function computeBudgetMetrics(
  input: BudgetMetricsInput,
): BudgetMetricsResult {
  const limit = BigInt(input.limitMinor);
  const spent = BigInt(input.spentMinor);

  let carryover = 0n;
  if (
    input.rollover &&
    input.prevLimitMinor !== null &&
    input.prevLimitMinor !== undefined
  ) {
    const prevRemaining =
      BigInt(input.prevLimitMinor) - BigInt(input.prevSpentMinor ?? 0);
    if (prevRemaining > 0n) {
      carryover = prevRemaining;
    }
  }

  const effectiveLimit = limit + carryover;
  const remaining = effectiveLimit - spent;

  let utilizationPct = 0;
  if (effectiveLimit === 0n) {
    utilizationPct = spent > 0n ? 100 : 0;
  } else if (spent > 0n) {
    // Round half-up using exact integer arithmetic.
    utilizationPct = Number((spent * 100n + effectiveLimit / 2n) / effectiveLimit);
  }

  return {
    carryoverMinor: Number(carryover),
    effectiveLimitMinor: Number(effectiveLimit),
    remainingMinor: Number(remaining),
    utilizationPct,
  };
}

// ----------------------------------------------------------------------------
// Budgets
// ----------------------------------------------------------------------------
export const BudgetSchema = z.object({
  id: UuidSchema,
  categoryId: UuidSchema,
  categoryName: z.string().min(1),
  currency: CurrencyCodeSchema,
  month: IsoMonthSchema,
  limitMinor: z.number().int().safe().nonnegative(),
  rollover: z.boolean(),
  spentMinor: z.number().int().safe().nonnegative(),
  carryoverMinor: z.number().int().safe().nonnegative(),
  effectiveLimitMinor: z.number().int().safe().nonnegative(),
  remainingMinor: z.number().int().safe(),
  utilizationPct: z.number().int().nonnegative(),
});
export type Budget = z.infer<typeof BudgetSchema>;

export const CreateBudgetRequestSchema = z.object({
  categoryId: UuidSchema,
  currency: CurrencyCodeSchema.optional(),
  month: IsoMonthSchema,
  limitMinor: z
    .number()
    .int("Budget limit must be a whole minor-unit value.")
    .safe("Budget limit is outside the supported range.")
    .nonnegative("Budget limit cannot be negative."),
  rollover: z.boolean().default(false),
});
export type CreateBudgetRequest = z.infer<typeof CreateBudgetRequestSchema>;

export const UpdateBudgetRequestSchema = z
  .object({
    limitMinor: z
      .number()
      .int("Budget limit must be a whole minor-unit value.")
      .safe("Budget limit is outside the supported range.")
      .nonnegative("Budget limit cannot be negative.")
      .optional(),
    rollover: z.boolean().optional(),
  })
  .refine(
    (data) => Object.keys(data).length > 0,
    "Provide at least one field to update.",
  );
export type UpdateBudgetRequest = z.infer<typeof UpdateBudgetRequestSchema>;

export const BudgetListQuerySchema = z.object({
  month: IsoMonthSchema.optional(),
});
export type BudgetListQuery = z.infer<typeof BudgetListQuerySchema>;

export const BudgetsListResponseSchema = z.object({
  month: IsoMonthSchema,
  currency: CurrencyCodeSchema,
  totalLimitMinor: z.number().int().safe().nonnegative(),
  totalSpentMinor: z.number().int().safe().nonnegative(),
  budgets: z.array(BudgetSchema),
});
export type BudgetsListResponse = z.infer<typeof BudgetsListResponseSchema>;

export const BudgetResponseSchema = z.object({
  budget: BudgetSchema,
});
export type BudgetResponse = z.infer<typeof BudgetResponseSchema>;

// ----------------------------------------------------------------------------
// Portable Data Export (JSON & CSV)
// ----------------------------------------------------------------------------
export const ExportDatasetSchema = z.enum([
  "transactions",
  "accounts",
  "recurring_bills",
  "budgets",
]);
export type ExportDataset = z.infer<typeof ExportDatasetSchema>;

export const ExportBudgetRecordSchema = z.object({
  id: UuidSchema,
  categoryId: UuidSchema,
  categoryName: z.string().min(1),
  currency: CurrencyCodeSchema,
  month: IsoMonthSchema,
  limitMinor: z.number().int().safe().nonnegative(),
  rollover: z.boolean(),
});
export type ExportBudgetRecord = z.infer<typeof ExportBudgetRecordSchema>;

export const ExportProfileSchema = z.object({
  id: UuidSchema,
  email: z.string().email(),
  defaultCurrency: CurrencyCodeSchema,
  payCycleNextDate: IsoDateSchema.nullable(),
  totpEnabled: z.boolean(),
  onboardingCompletedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type ExportProfile = z.infer<typeof ExportProfileSchema>;

export const ExportJsonResponseSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string().datetime(),
  profile: ExportProfileSchema,
  accounts: z.array(AccountSchema),
  categories: z.array(CategorySchema),
  transactions: z.array(TransactionSchema),
  recurringBills: z.array(RecurringBillSchema),
  budgets: z.array(ExportBudgetRecordSchema),
});
export type ExportJsonResponse = z.infer<typeof ExportJsonResponseSchema>;

export const ImportBackupRequestSchema = z.object({
  mode: z.enum(["preview", "commit"]).default("preview"),
  backup: ExportJsonResponseSchema,
});
export type ImportBackupRequest = z.infer<typeof ImportBackupRequestSchema>;

export const ImportCountsSchema = z.object({
  accounts: z.number().int().nonnegative(),
  categories: z.number().int().nonnegative(),
  transactions: z.number().int().nonnegative(),
  recurringBills: z.number().int().nonnegative(),
  budgets: z.number().int().nonnegative(),
});
export type ImportCounts = z.infer<typeof ImportCountsSchema>;

export const ImportBackupResponseSchema = z.object({
  mode: z.enum(["preview", "commit"]),
  imported: ImportCountsSchema,
  skipped: ImportCountsSchema,
});
export type ImportBackupResponse = z.infer<typeof ImportBackupResponseSchema>;
