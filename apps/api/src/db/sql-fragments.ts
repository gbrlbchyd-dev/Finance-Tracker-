import type {
  Account,
  AccountType,
  Category,
  CategoryKind,
  RecurringBill,
  RecurringBillStatus,
  Transaction,
  TransactionType,
} from "@finance-tracker/shared";
import type { UserRecord } from "../lib/auth-types.js";
import type { DatabasePool } from "./pool.js";

export interface RawUserRow {
  id: string;
  email: string;
  password_hash: string | null;
  default_currency: string;
  pay_cycle_next_date: string | null;
  onboarding_completed_at: Date | null;
  totp_secret_encrypted: string | null;
  totp_enabled: boolean;
  totp_last_used_step: string | number | null;
  created_at: Date;
  updated_at: Date;
}

export interface RawAccountRow {
  id: string;
  name: string;
  type: AccountType;
  currency: string;
  opening_balance_minor: string;
  current_balance_minor: string;
  is_liquid: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface RawCategoryRow {
  id: string;
  name: string;
  kind: CategoryKind;
}

export interface RawTransactionRow {
  id: string;
  account_id: string;
  account_name: string;
  account_currency: string;
  category_id: string | null;
  category_name: string | null;
  recurring_bill_id: string | null;
  type: TransactionType;
  amount_minor: string;
  occurred_on: string;
  note: string | null;
  transfer_pair_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface RawRecurringBillRow {
  id: string;
  account_id: string | null;
  account_name: string | null;
  currency: string;
  name: string;
  amount_minor: string;
  due_day: number;
  next_due_date: string;
  remaining_installments: number | null;
  status: RecurringBillStatus;
  created_at: Date;
  updated_at: Date;
}

export const USER_SELECT_COLUMNS = `
  id,
  email,
  password_hash,
  default_currency,
  TO_CHAR(pay_cycle_next_date, 'YYYY-MM-DD') AS pay_cycle_next_date,
  onboarding_completed_at,
  totp_secret_encrypted,
  totp_enabled,
  totp_last_used_step,
  created_at,
  updated_at
`;

export const ACCOUNT_WITH_BALANCE_SELECT = `
  SELECT
    a.id,
    a.name,
    a.type,
    a.currency,
    a.opening_balance_minor,
    (
      a.opening_balance_minor + COALESCE(
        SUM(
          CASE
            WHEN t.type IN ('income', 'transfer_in', 'adjustment') THEN t.amount_minor
            WHEN t.type IN ('expense', 'transfer_out') THEN -t.amount_minor
            ELSE 0
          END
        ),
        0
      )
    )::bigint AS current_balance_minor,
    a.is_liquid,
    a.created_at,
    a.updated_at
  FROM accounts a
  LEFT JOIN transactions t
    ON t.account_id = a.id AND t.user_id = a.user_id
`;

export const TRANSACTION_JOIN_SELECT = `
  SELECT
    t.id,
    t.account_id,
    a.name AS account_name,
    a.currency AS account_currency,
    t.category_id,
    c.name AS category_name,
    t.recurring_bill_id,
    t.type,
    t.amount_minor,
    TO_CHAR(t.occurred_on, 'YYYY-MM-DD') AS occurred_on,
    t.note,
    t.transfer_pair_id,
    t.created_at,
    t.updated_at
  FROM transactions t
  INNER JOIN accounts a ON a.id = t.account_id AND a.user_id = t.user_id
  LEFT JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
`;

export const RECURRING_BILL_SELECT = `
  SELECT
    rb.id,
    rb.account_id,
    a.name AS account_name,
    rb.currency,
    rb.name,
    rb.amount_minor,
    rb.due_day,
    TO_CHAR(rb.next_due_date, 'YYYY-MM-DD') AS next_due_date,
    rb.remaining_installments,
    rb.status,
    rb.created_at,
    rb.updated_at
  FROM recurring_bills rb
  LEFT JOIN accounts a
    ON a.id = rb.account_id AND a.user_id = rb.user_id
`;

export function mapUserRow(row: RawUserRow): UserRecord {
  const step =
    row.totp_last_used_step === null || row.totp_last_used_step === undefined
      ? null
      : Number(row.totp_last_used_step);
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    defaultCurrency: row.default_currency.trim().toUpperCase(),
    payCycleNextDate: row.pay_cycle_next_date,
    onboardingCompletedAt: row.onboarding_completed_at
      ? row.onboarding_completed_at.toISOString()
      : null,
    totpSecretEncrypted: row.totp_secret_encrypted,
    totpEnabled: row.totp_enabled,
    totpLastUsedStep: Number.isSafeInteger(step) ? step : null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function mapAccountRow(row: RawAccountRow): Account {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    currency: row.currency.trim().toUpperCase(),
    openingBalanceMinor: Number(row.opening_balance_minor),
    currentBalanceMinor: Number(row.current_balance_minor),
    isLiquid: row.is_liquid,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function mapCategoryRow(row: RawCategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
  };
}

export function mapTransactionRow(row: RawTransactionRow): Transaction {
  return {
    id: row.id,
    accountId: row.account_id,
    accountName: row.account_name,
    accountCurrency: row.account_currency.trim().toUpperCase(),
    categoryId: row.category_id,
    categoryName: row.category_name,
    recurringBillId: row.recurring_bill_id,
    type: row.type,
    amountMinor: Number(row.amount_minor),
    occurredOn: row.occurred_on,
    note: row.note,
    transferPairId: row.transfer_pair_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function mapRecurringBillRow(row: RawRecurringBillRow): RecurringBill {
  return {
    id: row.id,
    accountId: row.account_id,
    accountName: row.account_name,
    currency: row.currency.trim().toUpperCase(),
    name: row.name,
    amountMinor: Number(row.amount_minor),
    dueDay: Number(row.due_day),
    nextDueDate: row.next_due_date,
    remainingInstallments: row.remaining_installments,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function isPgUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

/**
 * Escapes LIKE/ILIKE wildcard characters so user search strings match literally.
 */
export function escapeSqlLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
}

/**
 * Executes a multi-query read inside a consistent REPEATABLE READ READ ONLY snapshot.
 */
export async function withReadSnapshot<T>(
  pool: DatabasePool,
  fn: (queryable: Pick<DatabasePool, "query">) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
