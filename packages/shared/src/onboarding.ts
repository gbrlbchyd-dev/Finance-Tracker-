import { z } from "zod";
import { AuthenticatedUserSchema } from "./auth.js";
import {
  CurrencyCodeSchema,
  IsoDateSchema,
  getCurrencyMinorUnits,
} from "./iso.js";

export const AccountTypeSchema = z.enum([
  "cash",
  "bank",
  "e_wallet",
  "savings",
  "credit",
  "other",
]);
export type AccountType = z.infer<typeof AccountTypeSchema>;

export const RecurringBillStatusSchema = z.enum([
  "active",
  "paused",
  "completed",
]);
export type RecurringBillStatus = z.infer<typeof RecurringBillStatusSchema>;

/**
 * Exact string-based decimal-to-minor-unit converter (avoids IEEE-754 float errors).
 * Respects ISO 4217 decimal places (e.g., 2 for PHP/USD, 0 for JPY, 3 for KWD).
 */
export function parseDecimalToMinor(
  raw: string,
  currency: string,
): number | null {
  const cleaned = raw.trim().replace(/,/g, "");
  if (cleaned.length === 0) {
    return null;
  }

  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) {
    return null;
  }

  const sign = match[1] ?? "";
  const integerPart = match[2] ?? "0";
  const fractionPart = match[3] ?? "";
  const minorUnits = getCurrencyMinorUnits(currency);

  if (fractionPart.length > minorUnits) {
    return null;
  }

  const paddedFraction = fractionPart.padEnd(minorUnits, "0");
  const combined = BigInt(`${sign}${integerPart}${paddedFraction}`);

  if (
    combined < BigInt(Number.MIN_SAFE_INTEGER) ||
    combined > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    return null;
  }

  const result = Number(combined);
  return Object.is(result, -0) ? 0 : result;
}

export const OnboardingAccountInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter an account or wallet name.")
    .max(80, "Account name must be 80 characters or fewer."),
  type: AccountTypeSchema,
  currency: CurrencyCodeSchema.optional(),
  openingBalanceMinor: z
    .number()
    .int("Opening balance must be a whole minor-unit amount.")
    .safe("Opening balance is outside the supported range."),
  isLiquid: z.boolean().optional(),
});
export type OnboardingAccountInput = z.infer<
  typeof OnboardingAccountInputSchema
>;

export const OnboardingBillInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter a bill or installment name.")
    .max(80, "Bill name must be 80 characters or fewer."),
  amountMinor: z
    .number()
    .int("Bill amount must be a whole minor-unit amount.")
    .safe("Bill amount is outside the supported range.")
    .positive("Enter a bill amount greater than zero."),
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
export type OnboardingBillInput = z.infer<typeof OnboardingBillInputSchema>;

export const OnboardingCompleteRequestSchema = z.object({
  defaultCurrency: CurrencyCodeSchema,
  payCycleNextDate: IsoDateSchema,
  account: OnboardingAccountInputSchema,
  recurringBill: OnboardingBillInputSchema.nullish(),
});
export type OnboardingCompleteRequest = z.infer<
  typeof OnboardingCompleteRequestSchema
>;

export const OnboardingAccountSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  type: AccountTypeSchema,
  currency: CurrencyCodeSchema,
  openingBalanceMinor: z.number().int().safe(),
  isLiquid: z.boolean(),
});
export type OnboardingAccount = z.infer<typeof OnboardingAccountSchema>;

export const OnboardingRecurringBillSchema = z.object({
  id: z.string().uuid(),
  accountId: z.string().uuid().nullable(),
  name: z.string().min(1),
  amountMinor: z.number().int().safe().positive(),
  dueDay: z.number().int().min(1).max(31),
  nextDueDate: IsoDateSchema,
  remainingInstallments: z.number().int().min(0).nullable(),
  status: RecurringBillStatusSchema,
});
export type OnboardingRecurringBill = z.infer<
  typeof OnboardingRecurringBillSchema
>;

export const OnboardingCompleteResponseSchema = z.object({
  user: AuthenticatedUserSchema,
  needsOnboarding: z.literal(false),
  account: OnboardingAccountSchema,
  recurringBill: OnboardingRecurringBillSchema.nullable(),
});
export type OnboardingCompleteResponse = z.infer<
  typeof OnboardingCompleteResponseSchema
>;
