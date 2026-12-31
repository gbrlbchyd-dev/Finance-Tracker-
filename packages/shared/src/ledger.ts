import { z } from "zod";
import { CurrencyCodeSchema, IsoDateSchema, IsoMonthSchema } from "./iso.js";
import { AccountTypeSchema } from "./onboarding.js";

export const UuidSchema = z.string().uuid("Invalid identifier.");

export const CategoryKindSchema = z.enum(["income", "expense"]);
export type CategoryKind = z.infer<typeof CategoryKindSchema>;

export const TransactionTypeSchema = z.enum([
  "income",
  "expense",
  "transfer_in",
  "transfer_out",
  "adjustment",
]);
export type TransactionType = z.infer<typeof TransactionTypeSchema>;

export const NonTransferTransactionTypeSchema = z.enum([
  "income",
  "expense",
  "adjustment",
]);
export type NonTransferTransactionType = z.infer<
  typeof NonTransferTransactionTypeSchema
>;

// ----------------------------------------------------------------------------
// Accounts
// ----------------------------------------------------------------------------
export const AccountSchema = z.object({
  id: UuidSchema,
  name: z.string().min(1),
  type: AccountTypeSchema,
  currency: CurrencyCodeSchema,
  openingBalanceMinor: z.number().int().safe(),
  currentBalanceMinor: z.number().int().safe(),
  isLiquid: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Account = z.infer<typeof AccountSchema>;

export const CreateAccountRequestSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter an account name.")
    .max(80, "Account name must be 80 characters or fewer."),
  type: AccountTypeSchema,
  currency: CurrencyCodeSchema.optional(),
  openingBalanceMinor: z
    .number()
    .int("Enter a whole amount for this currency.")
    .safe("Opening balance is outside the supported range.")
    .default(0),
  isLiquid: z.boolean().optional(),
});
export type CreateAccountRequest = z.infer<typeof CreateAccountRequestSchema>;

export const UpdateAccountRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Enter an account name.")
      .max(80, "Account name must be 80 characters or fewer.")
      .optional(),
    type: AccountTypeSchema.optional(),
    openingBalanceMinor: z
      .number()
      .int("Enter a whole amount for this currency.")
      .safe("Opening balance is outside the supported range.")
      .optional(),
    isLiquid: z.boolean().optional(),
  })
  .refine(
    (data) => Object.keys(data).length > 0,
    "Provide at least one field to update.",
  );
export type UpdateAccountRequest = z.infer<typeof UpdateAccountRequestSchema>;

export const AccountsListResponseSchema = z.object({
  accounts: z.array(AccountSchema),
});
export type AccountsListResponse = z.infer<typeof AccountsListResponseSchema>;

export const AccountResponseSchema = z.object({
  account: AccountSchema,
});
export type AccountResponse = z.infer<typeof AccountResponseSchema>;

// ----------------------------------------------------------------------------
// Categories
// ----------------------------------------------------------------------------
export const CategorySchema = z.object({
  id: UuidSchema,
  name: z.string().min(1),
  kind: CategoryKindSchema,
});
export type Category = z.infer<typeof CategorySchema>;

export const CreateCategoryRequestSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter a category name.")
    .max(60, "Category name must be 60 characters or fewer."),
  kind: CategoryKindSchema,
});
export type CreateCategoryRequest = z.infer<typeof CreateCategoryRequestSchema>;

export const UpdateCategoryRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Enter a category name.")
      .max(60, "Category name must be 60 characters or fewer.")
      .optional(),
    kind: CategoryKindSchema.optional(),
  })
  .refine(
    (data) => Object.keys(data).length > 0,
    "Provide at least one field to update.",
  );
export type UpdateCategoryRequest = z.infer<typeof UpdateCategoryRequestSchema>;

export const CategoriesListResponseSchema = z.object({
  categories: z.array(CategorySchema),
});
export type CategoriesListResponse = z.infer<
  typeof CategoriesListResponseSchema
>;

export const CategoryResponseSchema = z.object({
  category: CategorySchema,
});
export type CategoryResponse = z.infer<typeof CategoryResponseSchema>;

// ----------------------------------------------------------------------------
// Transactions & Paired Transfers
// ----------------------------------------------------------------------------
export const TransactionSchema = z.object({
  id: UuidSchema,
  accountId: UuidSchema,
  accountName: z.string().min(1),
  accountCurrency: CurrencyCodeSchema,
  categoryId: UuidSchema.nullable(),
  categoryName: z.string().nullable(),
  recurringBillId: UuidSchema.nullable().optional(),
  type: TransactionTypeSchema,
  amountMinor: z.number().int().safe(),
  occurredOn: IsoDateSchema,
  note: z.string().nullable(),
  transferPairId: UuidSchema.nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Transaction = z.infer<typeof TransactionSchema>;

export const CreateTransactionRequestSchema = z
  .object({
    accountId: UuidSchema,
    categoryId: UuidSchema.nullish(),
    type: NonTransferTransactionTypeSchema,
    amountMinor: z
      .number()
      .int("Enter a whole amount for this currency.")
      .safe("Amount is outside the supported range."),
    occurredOn: IsoDateSchema,
    note: z
      .string()
      .trim()
      .max(500, "Note must be 500 characters or fewer.")
      .nullish(),
  })
  .refine(
    (data) =>
      data.type === "adjustment"
        ? data.amountMinor !== 0
        : data.amountMinor > 0,
    {
      message: "Enter a positive amount (or a non-zero amount for adjustments).",
      path: ["amountMinor"],
    },
  );
export type CreateTransactionRequest = z.infer<
  typeof CreateTransactionRequestSchema
>;

export const CreateTransferRequestSchema = z
  .object({
    fromAccountId: UuidSchema,
    toAccountId: UuidSchema,
    amountMinor: z
      .number()
      .int("Enter a whole amount for this currency.")
      .safe("Transfer amount is outside the supported range.")
      .positive("Enter a transfer amount greater than zero."),
    occurredOn: IsoDateSchema,
    note: z
      .string()
      .trim()
      .max(500, "Note must be 500 characters or fewer.")
      .nullish(),
  })
  .refine((data) => data.fromAccountId !== data.toAccountId, {
    message: "Choose two different accounts for a transfer.",
    path: ["toAccountId"],
  });
export type CreateTransferRequest = z.infer<typeof CreateTransferRequestSchema>;

export const UpdateTransactionRequestSchema = z
  .object({
    accountId: UuidSchema.optional(),
    categoryId: UuidSchema.nullish(),
    type: NonTransferTransactionTypeSchema.optional(),
    amountMinor: z
      .number()
      .int("Enter a whole amount for this currency.")
      .safe("Amount is outside the supported range.")
      .optional(),
    occurredOn: IsoDateSchema.optional(),
    note: z
      .string()
      .trim()
      .max(500, "Note must be 500 characters or fewer.")
      .nullish(),
  })
  .refine(
    (data) => Object.keys(data).length > 0,
    "Provide at least one field to update.",
  );
export type UpdateTransactionRequest = z.infer<
  typeof UpdateTransactionRequestSchema
>;

export const TransactionTypeFilterSchema = z.enum([
  "income",
  "expense",
  "transfer_in",
  "transfer_out",
  "transfer",
  "adjustment",
]);
export type TransactionTypeFilter = z.infer<typeof TransactionTypeFilterSchema>;

export const TransactionListQuerySchema = z.object({
  accountId: UuidSchema.optional(),
  month: IsoMonthSchema.optional(),
  type: TransactionTypeFilterSchema.optional(),
  q: z.string().trim().max(100, "Search query must be 100 characters or fewer.").optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
export type TransactionListQuery = z.infer<typeof TransactionListQuerySchema>;

export const CashflowSummarySchema = z.object({
  incomeMinor: z.number().int().safe(),
  expenseMinor: z.number().int().safe(),
  adjustmentMinor: z.number().int().safe(),
  netCashflowMinor: z.number().int().safe(),
});
export type CashflowSummary = z.infer<typeof CashflowSummarySchema>;

export const CurrencyCashflowSummarySchema = CashflowSummarySchema.extend({
  currency: CurrencyCodeSchema,
});
export type CurrencyCashflowSummary = z.infer<
  typeof CurrencyCashflowSummarySchema
>;

export const TransactionsListResponseSchema = z.object({
  transactions: z.array(TransactionSchema),
  summary: CashflowSummarySchema,
  summariesByCurrency: z.array(CurrencyCashflowSummarySchema).optional(),
  totalCount: z.number().int().nonnegative(),
  hasMore: z.boolean(),
});
export type TransactionsListResponse = z.infer<
  typeof TransactionsListResponseSchema
>;

export const TransactionResponseSchema = z.object({
  transaction: TransactionSchema,
});
export type TransactionResponse = z.infer<typeof TransactionResponseSchema>;

export const TransferResponseSchema = z.object({
  transferPairId: UuidSchema,
  outgoing: TransactionSchema,
  incoming: TransactionSchema,
});
export type TransferResponse = z.infer<typeof TransferResponseSchema>;
