import { z } from "zod";
import { AuthenticatedUserSchema } from "./auth.js";
import {
  CurrencyCodeSchema,
  IsoDateSchema,
} from "./iso.js";
export { parseToMinor as parseDecimalToMinor } from "./money.js";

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
  currency: CurrencyCodeSchema,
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
