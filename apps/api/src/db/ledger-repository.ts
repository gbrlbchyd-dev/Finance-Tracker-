import { randomUUID } from "node:crypto";
import type {
  Account,
  AccountType,
  CashflowSummary,
  Category,
  CategoryKind,
  Transaction,
  TransactionType,
} from "@finance-tracker/shared";
import { AppError } from "../lib/errors.js";
import type { LedgerRepository } from "../lib/ledger-types.js";
import type { DatabasePool } from "./pool.js";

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

interface RawSummaryRow {
  income_minor: string;
  expense_minor: string;
  adjustment_minor: string;
}

function mapAccountRow(row: RawAccountRow): Account {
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

function mapCategoryRow(row: RawCategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
  };
}

function mapTransactionRow(row: RawTransactionRow): Transaction {
  return {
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
  };
}

const ACCOUNT_WITH_BALANCE_SELECT = `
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

const TRANSACTION_JOIN_SELECT = `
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
`;

function isPgUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

export function createPgLedgerRepository(pool: DatabasePool): LedgerRepository {
  async function getAccountByIdWithClient(
    queryable: Pick<DatabasePool, "query">,
    userId: string,
    accountId: string,
  ): Promise<Account | null> {
    const res = await queryable.query<RawAccountRow>(
      `
      ${ACCOUNT_WITH_BALANCE_SELECT}
      WHERE a.user_id = $1 AND a.id = $2
      GROUP BY a.id
      LIMIT 1
      `,
      [userId, accountId],
    );
    const row = res.rows[0];
    return row ? mapAccountRow(row) : null;
  }

  async function getTransactionByIdWithClient(
    queryable: Pick<DatabasePool, "query">,
    userId: string,
    transactionId: string,
  ): Promise<Transaction | null> {
    const res = await queryable.query<RawTransactionRow>(
      `
      ${TRANSACTION_JOIN_SELECT}
      WHERE t.user_id = $1 AND t.id = $2
      LIMIT 1
      `,
      [userId, transactionId],
    );
    const row = res.rows[0];
    return row ? mapTransactionRow(row) : null;
  }

  async function verifyCategoryForType(
    queryable: Pick<DatabasePool, "query">,
    userId: string,
    categoryId: string,
    txType: string,
  ): Promise<void> {
    const res = await queryable.query<{ id: string; kind: CategoryKind }>(
      `
      SELECT id, kind
      FROM categories
      WHERE user_id = $1 AND id = $2
      LIMIT 1
      `,
      [userId, categoryId],
    );
    const cat = res.rows[0];
    if (!cat) {
      throw new AppError({
        statusCode: 404,
        code: "CATEGORY_NOT_FOUND",
        message: "The selected category was not found.",
      });
    }
    if ((txType === "income" || txType === "expense") && cat.kind !== txType) {
      throw new AppError({
        statusCode: 400,
        code: "CATEGORY_KIND_MISMATCH",
        message: `Choose an ${txType} category for this transaction.`,
      });
    }
  }

  return {
    async listAccounts(userId): Promise<Account[]> {
      const res = await pool.query<RawAccountRow>(
        `
        ${ACCOUNT_WITH_BALANCE_SELECT}
        WHERE a.user_id = $1
        GROUP BY a.id
        ORDER BY a.created_at ASC, a.name ASC
        `,
        [userId],
      );
      return res.rows.map(mapAccountRow);
    },

    async findAccountById(userId, accountId): Promise<Account | null> {
      return getAccountByIdWithClient(pool, userId, accountId);
    },

    async createAccount(input): Promise<Account> {
      const res = await pool.query<{ id: string }>(
        `
        INSERT INTO accounts (
          user_id,
          name,
          type,
          currency,
          opening_balance_minor,
          is_liquid
        )
        VALUES ($1, $2, $3, $4, $5::bigint, $6)
        RETURNING id
        `,
        [
          input.userId,
          input.name,
          input.type,
          input.currency,
          String(input.openingBalanceMinor),
          input.isLiquid,
        ],
      );
      const inserted = res.rows[0];
      if (!inserted) {
        throw new Error("Failed to create account");
      }
      const full = await getAccountByIdWithClient(pool, input.userId, inserted.id);
      if (!full) {
        throw new Error("Failed to load created account");
      }
      return full;
    },

    async updateAccount(input): Promise<Account | null> {
      const sets: string[] = [];
      const params: unknown[] = [input.userId, input.accountId];

      if (input.name !== undefined) {
        params.push(input.name);
        sets.push(`name = $${params.length}`);
      }
      if (input.type !== undefined) {
        params.push(input.type);
        sets.push(`type = $${params.length}`);
      }
      if (input.openingBalanceMinor !== undefined) {
        params.push(String(input.openingBalanceMinor));
        sets.push(`opening_balance_minor = $${params.length}::bigint`);
      }
      if (input.isLiquid !== undefined) {
        params.push(input.isLiquid);
        sets.push(`is_liquid = $${params.length}`);
      }

      if (sets.length === 0) {
        return getAccountByIdWithClient(pool, input.userId, input.accountId);
      }

      const updated = await pool.query<{ id: string }>(
        `
        UPDATE accounts
        SET ${sets.join(", ")}
        WHERE user_id = $1 AND id = $2
        RETURNING id
        `,
        params,
      );
      if ((updated.rowCount ?? 0) === 0) {
        return null;
      }
      return getAccountByIdWithClient(pool, input.userId, input.accountId);
    },

    async deleteAccount(userId, accountId): Promise<boolean> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existsRes = await client.query<{ id: string }>(
          "SELECT id FROM accounts WHERE user_id = $1 AND id = $2 FOR UPDATE",
          [userId, accountId],
        );
        if ((existsRes.rowCount ?? 0) === 0) {
          await client.query("ROLLBACK");
          return false;
        }
        await client.query(
          `
          DELETE FROM transactions
          WHERE user_id = $1
            AND transfer_pair_id IN (
              SELECT transfer_pair_id
              FROM transactions
              WHERE user_id = $1
                AND account_id = $2
                AND transfer_pair_id IS NOT NULL
            )
          `,
          [userId, accountId],
        );
        const res = await client.query(
          "DELETE FROM accounts WHERE user_id = $1 AND id = $2",
          [userId, accountId],
        );
        await client.query("COMMIT");
        return (res.rowCount ?? 0) > 0;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async listCategories(userId): Promise<Category[]> {
      const res = await pool.query<RawCategoryRow>(
        `
        SELECT id, name, kind
        FROM categories
        WHERE user_id = $1
        ORDER BY kind ASC, lower(name) ASC
        `,
        [userId],
      );
      return res.rows.map(mapCategoryRow);
    },

    async findCategoryById(userId, categoryId): Promise<Category | null> {
      const res = await pool.query<RawCategoryRow>(
        `
        SELECT id, name, kind
        FROM categories
        WHERE user_id = $1 AND id = $2
        LIMIT 1
        `,
        [userId, categoryId],
      );
      const row = res.rows[0];
      return row ? mapCategoryRow(row) : null;
    },

    async createCategory(input): Promise<Category> {
      try {
        const res = await pool.query<RawCategoryRow>(
          `
          INSERT INTO categories (user_id, name, kind)
          VALUES ($1, $2, $3)
          RETURNING id, name, kind
          `,
          [input.userId, input.name, input.kind],
        );
        const row = res.rows[0];
        if (!row) {
          throw new Error("Failed to create category");
        }
        return mapCategoryRow(row);
      } catch (error) {
        if (isPgUniqueViolation(error)) {
          throw new AppError({
            statusCode: 409,
            code: "CATEGORY_EXISTS",
            message: "A category with that name already exists.",
          });
        }
        throw error;
      }
    },

    async updateCategory(input): Promise<Category | null> {
      const sets: string[] = [];
      const params: unknown[] = [input.userId, input.categoryId];

      if (input.name !== undefined) {
        params.push(input.name);
        sets.push(`name = $${params.length}`);
      }
      if (input.kind !== undefined) {
        params.push(input.kind);
        sets.push(`kind = $${params.length}`);
      }

      if (sets.length === 0) {
        const res = await pool.query<RawCategoryRow>(
          "SELECT id, name, kind FROM categories WHERE user_id = $1 AND id = $2 LIMIT 1",
          [input.userId, input.categoryId],
        );
        const row = res.rows[0];
        return row ? mapCategoryRow(row) : null;
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existingRes = await client.query<RawCategoryRow>(
          "SELECT id, name, kind FROM categories WHERE user_id = $1 AND id = $2 FOR UPDATE",
          [input.userId, input.categoryId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          await client.query("ROLLBACK");
          return null;
        }
        if (input.kind !== undefined && input.kind !== existing.kind) {
          const refRes = await client.query<{
            has_tx: boolean;
            has_budget: boolean;
          }>(
            `
            SELECT
              EXISTS(SELECT 1 FROM transactions WHERE user_id = $1 AND category_id = $2) AS has_tx,
              EXISTS(SELECT 1 FROM budgets WHERE user_id = $1 AND category_id = $2) AS has_budget
            `,
            [input.userId, input.categoryId],
          );
          const refs = refRes.rows[0];
          if (refs?.has_tx || refs?.has_budget) {
            throw new AppError({
              statusCode: 409,
              code: "CATEGORY_IN_USE",
              message:
                "Cannot change category type while transactions or budgets use it.",
            });
          }
        }
        const res = await client.query<RawCategoryRow>(
          `
          UPDATE categories
          SET ${sets.join(", ")}
          WHERE user_id = $1 AND id = $2
          RETURNING id, name, kind
          `,
          params,
        );
        await client.query("COMMIT");
        const row = res.rows[0];
        return row ? mapCategoryRow(row) : null;
      } catch (error) {
        await client.query("ROLLBACK");
        if (isPgUniqueViolation(error)) {
          throw new AppError({
            statusCode: 409,
            code: "CATEGORY_EXISTS",
            message: "A category with that name already exists.",
          });
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async deleteCategory(userId, categoryId): Promise<boolean> {
      const res = await pool.query(
        "DELETE FROM categories WHERE user_id = $1 AND id = $2",
        [userId, categoryId],
      );
      return (res.rowCount ?? 0) > 0;
    },

    async listTransactions(input): Promise<{
      transactions: Transaction[];
      summary: CashflowSummary;
      totalCount: number;
      hasMore: boolean;
    }> {
      const conditions: string[] = ["t.user_id = $1"];
      const filterParams: unknown[] = [input.userId];

      if (input.accountId) {
        filterParams.push(input.accountId);
        conditions.push(`t.account_id = $${filterParams.length}`);
      }
      if (input.month) {
        filterParams.push(`${input.month}-01`);
        conditions.push(
          `t.occurred_on >= $${filterParams.length}::date AND t.occurred_on < ($${filterParams.length}::date + INTERVAL '1 month')`,
        );
      }
      if (input.type) {
        filterParams.push(input.type);
        conditions.push(`t.type = $${filterParams.length}`);
      }

      const whereClause = conditions.join(" AND ");

      const summaryConditions = [...conditions];
      const summaryParams = [...filterParams];
      if (!input.accountId) {
        const userCurrencyRes = await pool.query<{ default_currency: string }>(
          "SELECT default_currency FROM users WHERE id = $1 LIMIT 1",
          [input.userId],
        );
        const defaultCurrency = userCurrencyRes.rows[0]?.default_currency
          ?.trim()
          .toUpperCase();
        if (defaultCurrency) {
          summaryParams.push(defaultCurrency);
          summaryConditions.push(`a.currency = $${summaryParams.length}`);
        }
      }
      const summaryWhereClause = summaryConditions.join(" AND ");

      const listParams = [...filterParams, input.limit, input.offset];
      const limitIdx = filterParams.length + 1;
      const offsetIdx = filterParams.length + 2;

      const [summaryRes, countRes, listRes] = await Promise.all([
        pool.query<RawSummaryRow>(
          `
          SELECT
            COALESCE(SUM(t.amount_minor) FILTER (WHERE t.type = 'income'), 0)::bigint AS income_minor,
            COALESCE(SUM(t.amount_minor) FILTER (WHERE t.type = 'expense'), 0)::bigint AS expense_minor,
            COALESCE(SUM(t.amount_minor) FILTER (WHERE t.type = 'adjustment'), 0)::bigint AS adjustment_minor
          FROM transactions t
          INNER JOIN accounts a ON a.id = t.account_id AND a.user_id = t.user_id
          WHERE ${summaryWhereClause}
          `,
          summaryParams,
        ),
        pool.query<{ total_count: number }>(
          `
          SELECT COUNT(*)::int AS total_count
          FROM transactions t
          WHERE ${whereClause}
          `,
          filterParams,
        ),
        pool.query<RawTransactionRow>(
          `
          ${TRANSACTION_JOIN_SELECT}
          WHERE ${whereClause}
          ORDER BY t.occurred_on DESC, t.created_at DESC
          LIMIT $${limitIdx} OFFSET $${offsetIdx}
          `,
          listParams,
        ),
      ]);

      const sumRow = summaryRes.rows[0];
      const incomeMinor = Number(sumRow?.income_minor ?? "0");
      const expenseMinor = Number(sumRow?.expense_minor ?? "0");
      const adjustmentMinor = Number(sumRow?.adjustment_minor ?? "0");
      const totalCount = Number(countRes.rows[0]?.total_count ?? 0);

      return {
        transactions: listRes.rows.map(mapTransactionRow),
        summary: {
          incomeMinor,
          expenseMinor,
          adjustmentMinor,
          netCashflowMinor: incomeMinor - expenseMinor + adjustmentMinor,
        },
        totalCount,
        hasMore: input.offset + listRes.rows.length < totalCount,
      };
    },

    async createTransaction(input): Promise<Transaction> {
      const account = await getAccountByIdWithClient(
        pool,
        input.userId,
        input.accountId,
      );
      if (!account) {
        throw new AppError({
          statusCode: 404,
          code: "ACCOUNT_NOT_FOUND",
          message: "The selected account was not found.",
        });
      }

      if (input.categoryId) {
        await verifyCategoryForType(
          pool,
          input.userId,
          input.categoryId,
          input.type,
        );
      }

      const res = await pool.query<{ id: string }>(
        `
        INSERT INTO transactions (
          user_id,
          account_id,
          category_id,
          type,
          amount_minor,
          occurred_on,
          note
        )
        VALUES ($1, $2, $3, $4, $5::bigint, $6::date, $7)
        RETURNING id
        `,
        [
          input.userId,
          input.accountId,
          input.categoryId,
          input.type,
          String(input.amountMinor),
          input.occurredOn,
          input.note,
        ],
      );
      const inserted = res.rows[0];
      if (!inserted) {
        throw new Error("Failed to insert transaction");
      }
      const full = await getTransactionByIdWithClient(
        pool,
        input.userId,
        inserted.id,
      );
      if (!full) {
        throw new Error("Failed to load created transaction");
      }
      return full;
    },

    async createTransfer(input) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        const accRes = await client.query<{
          id: string;
          currency: string;
        }>(
          `
          SELECT id, currency
          FROM accounts
          WHERE user_id = $1 AND id IN ($2, $3)
          FOR SHARE
          `,
          [input.userId, input.fromAccountId, input.toAccountId],
        );

        const fromAcc = accRes.rows.find((row) => row.id === input.fromAccountId);
        const toAcc = accRes.rows.find((row) => row.id === input.toAccountId);
        if (!fromAcc || !toAcc) {
          throw new AppError({
            statusCode: 404,
            code: "ACCOUNT_NOT_FOUND",
            message: "Both transfer accounts must belong to your profile.",
          });
        }

        if (fromAcc.currency.trim().toUpperCase() !== toAcc.currency.trim().toUpperCase()) {
          throw new AppError({
            statusCode: 400,
            code: "CURRENCY_MISMATCH",
            message: "Transfers must be between accounts using the same currency.",
          });
        }

        const transferPairId = randomUUID();

        const outRes = await client.query<{ id: string }>(
          `
          INSERT INTO transactions (
            user_id,
            account_id,
            category_id,
            type,
            amount_minor,
            occurred_on,
            note,
            transfer_pair_id
          )
          VALUES ($1, $2, NULL, 'transfer_out', $3::bigint, $4::date, $5, $6)
          RETURNING id
          `,
          [
            input.userId,
            input.fromAccountId,
            String(input.amountMinor),
            input.occurredOn,
            input.note,
            transferPairId,
          ],
        );

        const inRes = await client.query<{ id: string }>(
          `
          INSERT INTO transactions (
            user_id,
            account_id,
            category_id,
            type,
            amount_minor,
            occurred_on,
            note,
            transfer_pair_id
          )
          VALUES ($1, $2, NULL, 'transfer_in', $3::bigint, $4::date, $5, $6)
          RETURNING id
          `,
          [
            input.userId,
            input.toAccountId,
            String(input.amountMinor),
            input.occurredOn,
            input.note,
            transferPairId,
          ],
        );

        const outId = outRes.rows[0]?.id;
        const inId = inRes.rows[0]?.id;
        if (!outId || !inId) {
          throw new Error("Failed to insert paired transfer entries");
        }

        const outgoing = await getTransactionByIdWithClient(
          client,
          input.userId,
          outId,
        );
        const incoming = await getTransactionByIdWithClient(
          client,
          input.userId,
          inId,
        );
        if (!outgoing || !incoming) {
          throw new Error("Failed to load paired transfer entries");
        }

        await client.query("COMMIT");
        return { transferPairId, outgoing, incoming };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async updateTransaction(input): Promise<Transaction | null> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        const existingRes = await client.query<{
          id: string;
          type: TransactionType;
          amount_minor: string;
          category_id: string | null;
          transfer_pair_id: string | null;
        }>(
          `
          SELECT id, type, amount_minor, category_id, transfer_pair_id
          FROM transactions
          WHERE user_id = $1 AND id = $2
          FOR UPDATE
          `,
          [input.userId, input.transactionId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          await client.query("ROLLBACK");
          return null;
        }

        if (existing.transfer_pair_id) {
          if (
            input.accountId !== undefined ||
            input.categoryId !== undefined ||
            input.type !== undefined
          ) {
            throw new AppError({
              statusCode: 400,
              code: "TRANSFER_FIELDS_LOCKED",
              message:
                "Transfers cannot change type, account, or category. Delete and re-create the transfer instead.",
            });
          }

          if (input.amountMinor !== undefined && input.amountMinor <= 0) {
            throw new AppError({
              statusCode: 400,
              code: "VALIDATION_ERROR",
              message: "Enter a transfer amount greater than zero.",
            });
          }

          const sets: string[] = [];
          const params: unknown[] = [input.userId, existing.transfer_pair_id];
          if (input.amountMinor !== undefined) {
            params.push(String(input.amountMinor));
            sets.push(`amount_minor = $${params.length}::bigint`);
          }
          if (input.occurredOn !== undefined) {
            params.push(input.occurredOn);
            sets.push(`occurred_on = $${params.length}::date`);
          }
          if (input.note !== undefined) {
            params.push(input.note);
            sets.push(`note = $${params.length}`);
          }

          if (sets.length > 0) {
            await client.query(
              `
              UPDATE transactions
              SET ${sets.join(", ")}
              WHERE user_id = $1 AND transfer_pair_id = $2
              `,
              params,
            );
          }

          const updated = await getTransactionByIdWithClient(
            client,
            input.userId,
            input.transactionId,
          );
          await client.query("COMMIT");
          return updated;
        }

        const nextType = input.type ?? existing.type;
        const effectiveAmountMinor =
          input.amountMinor !== undefined
            ? input.amountMinor
            : Number(existing.amount_minor);
        if (nextType === "adjustment" && effectiveAmountMinor === 0) {
          throw new AppError({
            statusCode: 400,
            code: "VALIDATION_ERROR",
            message: "Enter a non-zero adjustment amount.",
          });
        }
        if (nextType !== "adjustment" && effectiveAmountMinor <= 0) {
          throw new AppError({
            statusCode: 400,
            code: "VALIDATION_ERROR",
            message: "Enter a positive amount.",
          });
        }

        if (input.accountId !== undefined) {
          const account = await getAccountByIdWithClient(
            client,
            input.userId,
            input.accountId,
          );
          if (!account) {
            throw new AppError({
              statusCode: 404,
              code: "ACCOUNT_NOT_FOUND",
              message: "The selected account was not found.",
            });
          }
        }

        let resolvedCategoryUpdate: string | null | undefined = input.categoryId;
        if (nextType === "adjustment") {
          if (input.categoryId) {
            throw new AppError({
              statusCode: 400,
              code: "CATEGORY_KIND_MISMATCH",
              message: "Adjustments cannot have an income or expense category.",
            });
          }
          if (existing.category_id !== null && input.categoryId === undefined) {
            resolvedCategoryUpdate = null;
          }
        } else if (input.categoryId) {
          await verifyCategoryForType(
            client,
            input.userId,
            input.categoryId,
            nextType,
          );
        } else if (
          input.type !== undefined &&
          input.categoryId === undefined &&
          existing.category_id !== null
        ) {
          const existingCatRes = await client.query<{ kind: CategoryKind }>(
            "SELECT kind FROM categories WHERE user_id = $1 AND id = $2 LIMIT 1",
            [input.userId, existing.category_id],
          );
          const existingKind = existingCatRes.rows[0]?.kind;
          if (!existingKind || existingKind !== nextType) {
            resolvedCategoryUpdate = null;
          }
        }

        const sets: string[] = [];
        const params: unknown[] = [input.userId, input.transactionId];
        if (input.accountId !== undefined) {
          params.push(input.accountId);
          sets.push(`account_id = $${params.length}`);
        }
        if (resolvedCategoryUpdate !== undefined) {
          params.push(resolvedCategoryUpdate);
          sets.push(`category_id = $${params.length}`);
        }
        if (input.type !== undefined) {
          params.push(input.type);
          sets.push(`type = $${params.length}`);
        }
        if (input.amountMinor !== undefined) {
          params.push(String(input.amountMinor));
          sets.push(`amount_minor = $${params.length}::bigint`);
        }
        if (input.occurredOn !== undefined) {
          params.push(input.occurredOn);
          sets.push(`occurred_on = $${params.length}::date`);
        }
        if (input.note !== undefined) {
          params.push(input.note);
          sets.push(`note = $${params.length}`);
        }

        if (sets.length > 0) {
          await client.query(
            `
            UPDATE transactions
            SET ${sets.join(", ")}
            WHERE user_id = $1 AND id = $2
            `,
            params,
          );
        }

        const updated = await getTransactionByIdWithClient(
          client,
          input.userId,
          input.transactionId,
        );
        await client.query("COMMIT");
        return updated;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async deleteTransaction(userId, transactionId): Promise<boolean> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existingRes = await client.query<{
          id: string;
          transfer_pair_id: string | null;
        }>(
          `
          SELECT id, transfer_pair_id
          FROM transactions
          WHERE user_id = $1 AND id = $2
          FOR UPDATE
          `,
          [userId, transactionId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          await client.query("ROLLBACK");
          return false;
        }

        if (existing.transfer_pair_id) {
          await client.query(
            "DELETE FROM transactions WHERE user_id = $1 AND transfer_pair_id = $2",
            [userId, existing.transfer_pair_id],
          );
        } else {
          await client.query(
            "DELETE FROM transactions WHERE user_id = $1 AND id = $2",
            [userId, transactionId],
          );
        }

        await client.query("COMMIT");
        return true;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
