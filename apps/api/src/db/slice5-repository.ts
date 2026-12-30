import {
  computeBudgetMetrics,
  getPreviousMonth,
  type Account,
  type AccountType,
  type Budget,
  type BudgetsListResponse,
  type Category,
  type CategoryKind,
  type ExportBudgetRecord,
  type ExportJsonResponse,
  type RecurringBill,
  type RecurringBillStatus,
  type Transaction,
  type TransactionType,
} from "@finance-tracker/shared";
import { AppError } from "../lib/errors.js";
import type { Slice5Repository } from "../lib/slice5-types.js";
import type { DatabasePool } from "./pool.js";

interface RawBudgetRow {
  id: string;
  category_id: string;
  category_name: string;
  currency: string;
  month: string;
  limit_minor: string;
  rollover: boolean;
}

interface RawCategorySpendRow {
  category_id: string;
  currency: string;
  month: string;
  spent_minor: string;
}

interface RawUserExportRow {
  id: string;
  email: string;
  default_currency: string;
  pay_cycle_next_date: string | null;
  totp_enabled: boolean;
  onboarding_completed_at: Date | null;
  created_at: Date;
}

interface RawAccountRow {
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

interface RawCategoryRow {
  id: string;
  name: string;
  kind: CategoryKind;
}

interface RawTransactionRow {
  id: string;
  account_id: string;
  account_name: string;
  account_currency: string;
  category_id: string | null;
  category_name: string | null;
  type: TransactionType;
  amount_minor: string;
  occurred_on: string;
  note: string | null;
  transfer_pair_id: string | null;
  created_at: Date;
  updated_at: Date;
}

interface RawRecurringBillRow {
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

function isPgUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

export function createPgSlice5Repository(
  pool: DatabasePool,
): Slice5Repository {
  async function loadBudgetById(
    userId: string,
    budgetId: string,
  ): Promise<Budget | null> {
    const res = await pool.query<{ month: string }>(
      `
      SELECT month
      FROM budgets
      WHERE user_id = $1 AND id = $2
      LIMIT 1
      `,
      [userId, budgetId],
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    const list = await repo.listBudgets(userId, row.month.trim());
    return list.budgets.find((b) => b.id === budgetId) ?? null;
  }

  const repo: Slice5Repository = {
    async listBudgets(userId, month): Promise<BudgetsListResponse> {
      const prevMonth = getPreviousMonth(month);
      const userRes = await pool.query<{ default_currency: string }>(
        "SELECT default_currency FROM users WHERE id = $1 LIMIT 1",
        [userId],
      );
      const userRow = userRes.rows[0];
      if (!userRow) {
        throw new AppError({
          statusCode: 404,
          code: "USER_NOT_FOUND",
          message: "Account profile not found.",
        });
      }
      const currency = userRow.default_currency.trim().toUpperCase();

      const [budgetsRes, prevBudgetsRes, spendRes] = await Promise.all([
        pool.query<RawBudgetRow>(
          `
          SELECT
            b.id,
            b.category_id,
            c.name AS category_name,
            b.currency,
            b.month,
            b.limit_minor,
            b.rollover
          FROM budgets b
          INNER JOIN categories c
            ON c.id = b.category_id AND c.user_id = b.user_id
          WHERE b.user_id = $1 AND b.month = $2
          ORDER BY lower(c.name) ASC
          `,
          [userId, month],
        ),
        pool.query<{
          category_id: string;
          currency: string;
          limit_minor: string;
        }>(
          `
          SELECT category_id, currency, limit_minor
          FROM budgets
          WHERE user_id = $1 AND month = $2
          `,
          [userId, prevMonth],
        ),
        pool.query<RawCategorySpendRow>(
          `
          SELECT
            t.category_id,
            a.currency,
            TO_CHAR(t.occurred_on, 'YYYY-MM') AS month,
            COALESCE(SUM(t.amount_minor), 0)::bigint AS spent_minor
          FROM transactions t
          INNER JOIN accounts a
            ON a.id = t.account_id AND a.user_id = t.user_id
          WHERE
            t.user_id = $1
            AND t.type = 'expense'
            AND t.category_id IS NOT NULL
            AND t.occurred_on >= $2::date
            AND t.occurred_on < ($3::date + INTERVAL '1 month')
          GROUP BY t.category_id, a.currency, TO_CHAR(t.occurred_on, 'YYYY-MM')
          `,
          [userId, `${prevMonth}-01`, `${month}-01`],
        ),
      ]);

      const prevLimitByCatCurrency = new Map<string, number>();
      for (const row of prevBudgetsRes.rows) {
        const rowCurrency = row.currency.trim().toUpperCase();
        prevLimitByCatCurrency.set(
          `${row.category_id}:${rowCurrency}`,
          Number(row.limit_minor),
        );
      }

      const spentByCatCurrencyMonth = new Map<string, number>();
      for (const row of spendRes.rows) {
        const rowCurrency = row.currency.trim().toUpperCase();
        spentByCatCurrencyMonth.set(
          `${row.category_id}:${rowCurrency}:${row.month}`,
          Number(row.spent_minor),
        );
      }

      let totalLimit = 0n;
      let totalSpent = 0n;

      const budgets: Budget[] = budgetsRes.rows.map((row) => {
        const budgetCurrency = row.currency.trim().toUpperCase();
        const limitMinor = Number(row.limit_minor);
        const spentMinor =
          spentByCatCurrencyMonth.get(
            `${row.category_id}:${budgetCurrency}:${month}`,
          ) ?? 0;
        const prevLimitMinor =
          prevLimitByCatCurrency.get(`${row.category_id}:${budgetCurrency}`) ??
          null;
        const prevSpentMinor =
          spentByCatCurrencyMonth.get(
            `${row.category_id}:${budgetCurrency}:${prevMonth}`,
          ) ?? 0;

        const metrics = computeBudgetMetrics({
          limitMinor,
          spentMinor,
          prevLimitMinor,
          prevSpentMinor,
          rollover: row.rollover,
        });

        if (budgetCurrency === currency) {
          totalLimit += BigInt(metrics.effectiveLimitMinor);
          totalSpent += BigInt(spentMinor);
        }

        return {
          id: row.id,
          categoryId: row.category_id,
          categoryName: row.category_name,
          currency: budgetCurrency,
          month: row.month.trim(),
          limitMinor,
          rollover: row.rollover,
          spentMinor,
          carryoverMinor: metrics.carryoverMinor,
          effectiveLimitMinor: metrics.effectiveLimitMinor,
          remainingMinor: metrics.remainingMinor,
          utilizationPct: metrics.utilizationPct,
        };
      });

      return {
        month,
        currency,
        totalLimitMinor: Number(totalLimit),
        totalSpentMinor: Number(totalSpent),
        budgets,
      };
    },

    async createBudget(input): Promise<Budget> {
      const catRes = await pool.query<{ id: string; kind: CategoryKind }>(
        `
        SELECT id, kind
        FROM categories
        WHERE user_id = $1 AND id = $2
        LIMIT 1
        `,
        [input.userId, input.categoryId],
      );
      const cat = catRes.rows[0];
      if (!cat) {
        throw new AppError({
          statusCode: 404,
          code: "CATEGORY_NOT_FOUND",
          message: "The selected category was not found.",
        });
      }
      if (cat.kind !== "expense") {
        throw new AppError({
          statusCode: 400,
          code: "CATEGORY_KIND_MISMATCH",
          message: "Budgets can only be set on expense categories.",
        });
      }

      try {
        let budgetCurrency = input.currency?.trim().toUpperCase();
        if (!budgetCurrency) {
          const userRes = await pool.query<{ default_currency: string }>(
            "SELECT default_currency FROM users WHERE id = $1 LIMIT 1",
            [input.userId],
          );
          budgetCurrency = userRes.rows[0]?.default_currency
            ?.trim()
            .toUpperCase() ?? "PHP";
        }
        const insertRes = await pool.query<{ id: string }>(
          `
          INSERT INTO budgets (user_id, category_id, currency, month, limit_minor, rollover)
          VALUES ($1, $2, $3, $4, $5::bigint, $6)
          RETURNING id
          `,
          [
            input.userId,
            input.categoryId,
            budgetCurrency,
            input.month,
            String(input.limitMinor),
            input.rollover,
          ],
        );
        const insertedId = insertRes.rows[0]?.id;
        if (!insertedId) {
          throw new Error("Failed to create budget");
        }
        const loaded = await loadBudgetById(input.userId, insertedId);
        if (!loaded) {
          throw new Error("Failed to load created budget");
        }
        return loaded;
      } catch (error) {
        if (isPgUniqueViolation(error)) {
          throw new AppError({
            statusCode: 409,
            code: "BUDGET_EXISTS",
            message: "A budget already exists for that category and month.",
          });
        }
        throw error;
      }
    },

    async updateBudget(input): Promise<Budget | null> {
      const sets: string[] = [];
      const params: unknown[] = [input.userId, input.budgetId];

      if (input.limitMinor !== undefined) {
        params.push(String(input.limitMinor));
        sets.push(`limit_minor = $${params.length}::bigint`);
      }
      if (input.rollover !== undefined) {
        params.push(input.rollover);
        sets.push(`rollover = $${params.length}`);
      }

      if (sets.length === 0) {
        return loadBudgetById(input.userId, input.budgetId);
      }

      const res = await pool.query<{ id: string }>(
        `
        UPDATE budgets
        SET ${sets.join(", ")}
        WHERE user_id = $1 AND id = $2
        RETURNING id
        `,
        params,
      );
      if ((res.rowCount ?? 0) === 0) {
        return null;
      }
      return loadBudgetById(input.userId, input.budgetId);
    },

    async deleteBudget(userId, budgetId): Promise<boolean> {
      const res = await pool.query(
        "DELETE FROM budgets WHERE user_id = $1 AND id = $2",
        [userId, budgetId],
      );
      return (res.rowCount ?? 0) > 0;
    },

    async getExportSnapshot(
      userId,
      exportedAtIso,
    ): Promise<ExportJsonResponse> {
      const [userRes, accountsRes, categoriesRes, txRes, billsRes, budgetsRes] =
        await Promise.all([
          pool.query<RawUserExportRow>(
            `
            SELECT
              id,
              email,
              default_currency,
              TO_CHAR(pay_cycle_next_date, 'YYYY-MM-DD') AS pay_cycle_next_date,
              totp_enabled,
              onboarding_completed_at,
              created_at
            FROM users
            WHERE id = $1
            LIMIT 1
            `,
            [userId],
          ),
          pool.query<RawAccountRow>(
            `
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
            WHERE a.user_id = $1
            GROUP BY a.id
            ORDER BY a.created_at ASC, a.name ASC
            `,
            [userId],
          ),
          pool.query<RawCategoryRow>(
            `
            SELECT id, name, kind
            FROM categories
            WHERE user_id = $1
            ORDER BY kind ASC, lower(name) ASC
            `,
            [userId],
          ),
          pool.query<RawTransactionRow>(
            `
            SELECT
              t.id,
              t.account_id,
              a.name AS account_name,
              a.currency AS account_currency,
              t.category_id,
              c.name AS category_name,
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
            WHERE t.user_id = $1
            ORDER BY t.occurred_on DESC, t.created_at DESC
            `,
            [userId],
          ),
          pool.query<RawRecurringBillRow>(
            `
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
            WHERE rb.user_id = $1
            ORDER BY rb.next_due_date ASC, rb.created_at ASC
            `,
            [userId],
          ),
          pool.query<RawBudgetRow>(
            `
            SELECT
              b.id,
              b.category_id,
              c.name AS category_name,
              b.currency,
              b.month,
              b.limit_minor,
              b.rollover
            FROM budgets b
            INNER JOIN categories c
              ON c.id = b.category_id AND c.user_id = b.user_id
            WHERE b.user_id = $1
            ORDER BY b.month DESC, lower(c.name) ASC
            `,
            [userId],
          ),
        ]);

      const userRow = userRes.rows[0];
      if (!userRow) {
        throw new AppError({
          statusCode: 404,
          code: "USER_NOT_FOUND",
          message: "Account profile not found.",
        });
      }

      const accounts: Account[] = accountsRes.rows.map((row) => ({
        id: row.id,
        name: row.name,
        type: row.type,
        currency: row.currency.trim().toUpperCase(),
        openingBalanceMinor: Number(row.opening_balance_minor),
        currentBalanceMinor: Number(row.current_balance_minor),
        isLiquid: row.is_liquid,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      }));

      const categories: Category[] = categoriesRes.rows.map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
      }));

      const transactions: Transaction[] = txRes.rows.map((row) => ({
        id: row.id,
        accountId: row.account_id,
        accountName: row.account_name,
        accountCurrency: row.account_currency.trim().toUpperCase(),
        categoryId: row.category_id,
        categoryName: row.category_name,
        type: row.type,
        amountMinor: Number(row.amount_minor),
        occurredOn: row.occurred_on,
        note: row.note,
        transferPairId: row.transfer_pair_id,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      }));

      const recurringBills: RecurringBill[] = billsRes.rows.map((row) => ({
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
      }));

      const budgets: ExportBudgetRecord[] = budgetsRes.rows.map((row) => ({
        id: row.id,
        categoryId: row.category_id,
        categoryName: row.category_name,
        currency: row.currency.trim().toUpperCase(),
        month: row.month.trim(),
        limitMinor: Number(row.limit_minor),
        rollover: row.rollover,
      }));

      return {
        version: 1,
        exportedAt: exportedAtIso,
        profile: {
          id: userRow.id,
          email: userRow.email,
          defaultCurrency: userRow.default_currency.trim().toUpperCase(),
          payCycleNextDate: userRow.pay_cycle_next_date,
          totpEnabled: userRow.totp_enabled,
          onboardingCompletedAt: userRow.onboarding_completed_at
            ? userRow.onboarding_completed_at.toISOString()
            : null,
          createdAt: userRow.created_at.toISOString(),
        },
        accounts,
        categories,
        transactions,
        recurringBills,
        budgets,
      };
    },
  };

  return repo;
}
