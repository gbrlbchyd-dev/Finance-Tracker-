import { randomUUID } from "node:crypto";
import {
  computeBudgetMetrics,
  getPreviousMonth,
  type Account,
  type Budget,
  type BudgetsListResponse,
  type Category,
  type CategoryKind,
  type ExportBudgetRecord,
  type ExportDataset,
  type ExportJsonResponse,
  type ImportBackupResponse,
  type RecurringBill,
  type Transaction,
} from "@finance-tracker/shared";
import { AppError } from "../lib/errors.js";
import type { Slice5Repository } from "../lib/slice5-types.js";
import type { DatabasePool } from "./pool.js";
import {
  ACCOUNT_WITH_BALANCE_SELECT,
  RECURRING_BILL_SELECT,
  TRANSACTION_JOIN_SELECT,
  isPgUniqueViolation,
  mapAccountRow,
  mapCategoryRow,
  mapRecurringBillRow,
  mapTransactionRow,
  withReadSnapshot,
  type RawAccountRow,
  type RawCategoryRow,
  type RawRecurringBillRow,
  type RawTransactionRow,
} from "./sql-fragments.js";

const MAX_CSV_EXPORT_ROWS = 50_000;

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
      return withReadSnapshot(pool, async (client) => {
        const userRes = await client.query<RawUserExportRow>(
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
        );

        const userRow = userRes.rows[0];
        if (!userRow) {
          throw new AppError({
            statusCode: 404,
            code: "USER_NOT_FOUND",
            message: "Account profile not found.",
          });
        }

        const accountsRes = await client.query<RawAccountRow>(
          `
          ${ACCOUNT_WITH_BALANCE_SELECT}
          WHERE a.user_id = $1
          GROUP BY a.id
          ORDER BY a.created_at ASC, a.name ASC
          `,
          [userId],
        );
        const categoriesRes = await client.query<RawCategoryRow>(
          `
          SELECT id, name, kind
          FROM categories
          WHERE user_id = $1
          ORDER BY kind ASC, lower(name) ASC
          `,
          [userId],
        );
        const txRes = await client.query<RawTransactionRow>(
          `
          ${TRANSACTION_JOIN_SELECT}
          WHERE t.user_id = $1
          ORDER BY t.occurred_on DESC, t.created_at DESC
          `,
          [userId],
        );
        const billsRes = await client.query<RawRecurringBillRow>(
          `
          ${RECURRING_BILL_SELECT}
          WHERE rb.user_id = $1
          ORDER BY rb.next_due_date ASC, rb.created_at ASC
          `,
          [userId],
        );
        const budgetsRes = await client.query<RawBudgetRow>(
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
        );

        const accounts: Account[] = accountsRes.rows.map(mapAccountRow);
        const categories: Category[] = categoriesRes.rows.map(mapCategoryRow);
        const transactions: Transaction[] = txRes.rows.map(mapTransactionRow);
        const recurringBills: RecurringBill[] =
          billsRes.rows.map(mapRecurringBillRow);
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
      });
    },

    async getExportDataset(
      userId,
      dataset: ExportDataset,
    ): Promise<{ data: Partial<ExportJsonResponse>; truncated: boolean }> {
      return withReadSnapshot(pool, async (client) => {
        switch (dataset) {
          case "accounts": {
            const res = await client.query<RawAccountRow>(
              `
              ${ACCOUNT_WITH_BALANCE_SELECT}
              WHERE a.user_id = $1
              GROUP BY a.id
              ORDER BY a.created_at ASC, a.name ASC
              LIMIT $2
              `,
              [userId, MAX_CSV_EXPORT_ROWS + 1],
            );
            const truncated = res.rows.length > MAX_CSV_EXPORT_ROWS;
            const rows = truncated
              ? res.rows.slice(0, MAX_CSV_EXPORT_ROWS)
              : res.rows;
            return { data: { accounts: rows.map(mapAccountRow) }, truncated };
          }
          case "recurring_bills": {
            const res = await client.query<RawRecurringBillRow>(
              `
              ${RECURRING_BILL_SELECT}
              WHERE rb.user_id = $1
              ORDER BY rb.next_due_date ASC, rb.created_at ASC
              LIMIT $2
              `,
              [userId, MAX_CSV_EXPORT_ROWS + 1],
            );
            const truncated = res.rows.length > MAX_CSV_EXPORT_ROWS;
            const rows = truncated
              ? res.rows.slice(0, MAX_CSV_EXPORT_ROWS)
              : res.rows;
            return {
              data: { recurringBills: rows.map(mapRecurringBillRow) },
              truncated,
            };
          }
          case "budgets": {
            const res = await client.query<RawBudgetRow>(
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
              LIMIT $2
              `,
              [userId, MAX_CSV_EXPORT_ROWS + 1],
            );
            const truncated = res.rows.length > MAX_CSV_EXPORT_ROWS;
            const rows = truncated
              ? res.rows.slice(0, MAX_CSV_EXPORT_ROWS)
              : res.rows;
            return {
              data: {
                budgets: rows.map((row) => ({
                  id: row.id,
                  categoryId: row.category_id,
                  categoryName: row.category_name,
                  currency: row.currency.trim().toUpperCase(),
                  month: row.month.trim(),
                  limitMinor: Number(row.limit_minor),
                  rollover: row.rollover,
                })),
              },
              truncated,
            };
          }
          case "transactions": {
            const res = await client.query<RawTransactionRow>(
              `
              ${TRANSACTION_JOIN_SELECT}
              WHERE t.user_id = $1
              ORDER BY t.occurred_on DESC, t.created_at DESC
              LIMIT $2
              `,
              [userId, MAX_CSV_EXPORT_ROWS + 1],
            );
            const truncated = res.rows.length > MAX_CSV_EXPORT_ROWS;
            const rows = truncated
              ? res.rows.slice(0, MAX_CSV_EXPORT_ROWS)
              : res.rows;
            return {
              data: { transactions: rows.map(mapTransactionRow) },
              truncated,
            };
          }
        }
      });
    },

    async importBackupSnapshot(
      userId,
      backup,
      mode,
    ): Promise<ImportBackupResponse> {
      const imported = {
        accounts: 0,
        categories: 0,
        transactions: 0,
        recurringBills: 0,
        budgets: 0,
      };
      const skipped = {
        accounts: 0,
        categories: 0,
        transactions: 0,
        recurringBills: 0,
        budgets: 0,
      };

      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        const existingCats = await client.query<{
          id: string;
          name: string;
          kind: CategoryKind;
        }>(
          "SELECT id, name, kind FROM categories WHERE user_id = $1",
          [userId],
        );
        const catKeyToId = new Map<string, string>();
        for (const row of existingCats.rows) {
          catKeyToId.set(`${row.kind}:${row.name.trim().toLowerCase()}`, row.id);
        }

        const catIdMap = new Map<string, string>();
        for (const cat of backup.categories) {
          const key = `${cat.kind}:${cat.name.trim().toLowerCase()}`;
          const existingId = catKeyToId.get(key);
          if (existingId) {
            catIdMap.set(cat.id, existingId);
            skipped.categories += 1;
            continue;
          }
          imported.categories += 1;
          if (mode === "commit") {
            const ins = await client.query<{ id: string }>(
              `
              INSERT INTO categories (user_id, name, kind)
              VALUES ($1, $2, $3)
              RETURNING id
              `,
              [userId, cat.name.trim(), cat.kind],
            );
            const newId = ins.rows[0]?.id;
            if (newId) {
              catKeyToId.set(key, newId);
              catIdMap.set(cat.id, newId);
            }
          } else {
            const placeholderId = `preview-cat-${cat.id}`;
            catKeyToId.set(key, placeholderId);
            catIdMap.set(cat.id, placeholderId);
          }
        }

        const existingAccs = await client.query<{
          id: string;
          name: string;
          currency: string;
        }>(
          "SELECT id, name, currency FROM accounts WHERE user_id = $1",
          [userId],
        );
        const accKeyToId = new Map<string, string>();
        for (const row of existingAccs.rows) {
          accKeyToId.set(
            `${row.currency.trim().toUpperCase()}:${row.name.trim().toLowerCase()}`,
            row.id,
          );
        }

        const accIdMap = new Map<string, string>();
        for (const acc of backup.accounts) {
          const code = acc.currency.trim().toUpperCase();
          const key = `${code}:${acc.name.trim().toLowerCase()}`;
          const existingId = accKeyToId.get(key);
          if (existingId) {
            accIdMap.set(acc.id, existingId);
            skipped.accounts += 1;
            continue;
          }
          imported.accounts += 1;
          if (mode === "commit") {
            const ins = await client.query<{ id: string }>(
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
                userId,
                acc.name.trim(),
                acc.type,
                code,
                String(acc.openingBalanceMinor),
                acc.isLiquid,
              ],
            );
            const newId = ins.rows[0]?.id;
            if (newId) {
              accKeyToId.set(key, newId);
              accIdMap.set(acc.id, newId);
            }
          } else {
            const placeholderId = `preview-acc-${acc.id}`;
            accKeyToId.set(key, placeholderId);
            accIdMap.set(acc.id, placeholderId);
          }
        }

        const existingBills = await client.query<{
          id: string;
          name: string;
          currency: string;
          amount_minor: string;
          next_due_date: string;
        }>(
          `
          SELECT
            id,
            name,
            currency,
            amount_minor,
            TO_CHAR(next_due_date, 'YYYY-MM-DD') AS next_due_date
          FROM recurring_bills
          WHERE user_id = $1
          `,
          [userId],
        );
        const billKeyToId = new Map<string, string>();
        for (const row of existingBills.rows) {
          billKeyToId.set(
            `${row.currency.trim().toUpperCase()}:${row.name.trim().toLowerCase()}:${row.amount_minor}:${row.next_due_date}`,
            row.id,
          );
        }

        const billIdMap = new Map<string, string>();
        for (const bill of backup.recurringBills) {
          const code = bill.currency.trim().toUpperCase();
          const key = `${code}:${bill.name.trim().toLowerCase()}:${String(bill.amountMinor)}:${bill.nextDueDate}`;
          const existingId = billKeyToId.get(key);
          if (existingId) {
            billIdMap.set(bill.id, existingId);
            skipped.recurringBills += 1;
            continue;
          }
          imported.recurringBills += 1;
          const mappedAccountId = bill.accountId
            ? (accIdMap.get(bill.accountId) ?? null)
            : null;
          if (mode === "commit") {
            const ins = await client.query<{ id: string }>(
              `
              INSERT INTO recurring_bills (
                user_id,
                account_id,
                currency,
                name,
                amount_minor,
                due_day,
                next_due_date,
                remaining_installments,
                status
              )
              VALUES ($1, $2, $3, $4, $5::bigint, $6::smallint, $7::date, $8, $9)
              RETURNING id
              `,
              [
                userId,
                mappedAccountId,
                code,
                bill.name.trim(),
                String(bill.amountMinor),
                bill.dueDay,
                bill.nextDueDate,
                bill.remainingInstallments,
                bill.status,
              ],
            );
            const newId = ins.rows[0]?.id;
            if (newId) {
              billKeyToId.set(key, newId);
              billIdMap.set(bill.id, newId);
            }
          }
        }

        const existingBudgets = await client.query<{
          category_id: string;
          month: string;
        }>(
          "SELECT category_id, month FROM budgets WHERE user_id = $1",
          [userId],
        );
        const budgetKeys = new Set<string>();
        for (const row of existingBudgets.rows) {
          budgetKeys.add(`${row.category_id}:${row.month.trim()}`);
        }
        for (const budget of backup.budgets) {
          const mappedCategoryId = catIdMap.get(budget.categoryId);
          if (!mappedCategoryId) {
            skipped.budgets += 1;
            continue;
          }
          const key = `${mappedCategoryId}:${budget.month.trim()}`;
          if (budgetKeys.has(key)) {
            skipped.budgets += 1;
            continue;
          }
          budgetKeys.add(key);
          imported.budgets += 1;
          if (mode === "commit") {
            await client.query(
              `
              INSERT INTO budgets (
                user_id,
                category_id,
                currency,
                month,
                limit_minor,
                rollover
              )
              VALUES ($1, $2, $3, $4, $5::bigint, $6)
              ON CONFLICT (user_id, category_id, month) DO NOTHING
              `,
              [
                userId,
                mappedCategoryId,
                budget.currency.trim().toUpperCase(),
                budget.month.trim(),
                String(budget.limitMinor),
                budget.rollover,
              ],
            );
          }
        }

        const existingTx = await client.query<{
          account_id: string;
          type: string;
          amount_minor: string;
          occurred_on: string;
          note: string | null;
        }>(
          `
          SELECT
            account_id,
            type,
            amount_minor,
            TO_CHAR(occurred_on, 'YYYY-MM-DD') AS occurred_on,
            note
          FROM transactions
          WHERE user_id = $1
          `,
          [userId],
        );
        const txFingerprints = new Set<string>();
        for (const row of existingTx.rows) {
          txFingerprints.add(
            `${row.account_id}|${row.type}|${row.amount_minor}|${row.occurred_on}|${(row.note ?? "").trim()}`,
          );
        }

        // Pre-validate transfer pairs in O(n) so restore never inserts an orphaned leg.
        const pairLegCounts = new Map<string, number>();
        const pairMappedAccIds = new Map<string, Set<string>>();
        const pairHasDuplicate = new Set<string>();
        for (const tx of backup.transactions) {
          if (tx.type !== "transfer_in" && tx.type !== "transfer_out") continue;
          if (!tx.transferPairId) continue;
          const mappedAccountId = accIdMap.get(tx.accountId);
          pairLegCounts.set(
            tx.transferPairId,
            (pairLegCounts.get(tx.transferPairId) ?? 0) + 1,
          );
          if (!mappedAccountId) {
            pairHasDuplicate.add(tx.transferPairId);
            continue;
          }
          const fp = `${mappedAccountId}|${tx.type}|${String(tx.amountMinor)}|${tx.occurredOn}|${(tx.note ?? "").trim()}`;
          if (txFingerprints.has(fp)) {
            pairHasDuplicate.add(tx.transferPairId);
          }
          const seenAccs = pairMappedAccIds.get(tx.transferPairId) ?? new Set<string>();
          seenAccs.add(mappedAccountId);
          pairMappedAccIds.set(tx.transferPairId, seenAccs);
        }

        const transferPairMap = new Map<string, string>();
        for (const tx of backup.transactions) {
          const mappedAccountId = accIdMap.get(tx.accountId);
          if (!mappedAccountId) {
            skipped.transactions += 1;
            continue;
          }
          const isTransfer =
            tx.type === "transfer_in" || tx.type === "transfer_out";
          const fingerprint = `${mappedAccountId}|${tx.type}|${String(tx.amountMinor)}|${tx.occurredOn}|${(tx.note ?? "").trim()}`;
          if (isTransfer) {
            if (
              !tx.transferPairId ||
              pairLegCounts.get(tx.transferPairId) !== 2 ||
              pairHasDuplicate.has(tx.transferPairId) ||
              (pairMappedAccIds.get(tx.transferPairId)?.size ?? 0) !== 2
            ) {
              skipped.transactions += 1;
              continue;
            }
          } else if (txFingerprints.has(fingerprint)) {
            skipped.transactions += 1;
            continue;
          }
          txFingerprints.add(fingerprint);
          imported.transactions += 1;

          if (mode === "commit") {
            let newPairId: string | null = null;
            if (isTransfer && tx.transferPairId) {
              newPairId = transferPairMap.get(tx.transferPairId) ?? null;
              if (!newPairId) {
                newPairId = randomUUID();
                transferPairMap.set(tx.transferPairId, newPairId);
              }
            }
            const mappedCategoryId =
              !isTransfer && tx.categoryId
                ? (catIdMap.get(tx.categoryId) ?? null)
                : null;
            const mappedBillId = tx.recurringBillId
              ? (billIdMap.get(tx.recurringBillId) ?? null)
              : null;

            await client.query(
              `
              INSERT INTO transactions (
                user_id,
                account_id,
                category_id,
                recurring_bill_id,
                type,
                amount_minor,
                occurred_on,
                note,
                transfer_pair_id
              )
              VALUES ($1, $2, $3, $4, $5, $6::bigint, $7::date, $8, $9)
              `,
              [
                userId,
                mappedAccountId,
                mappedCategoryId,
                mappedBillId,
                tx.type,
                String(tx.amountMinor),
                tx.occurredOn,
                tx.note,
                newPairId,
              ],
            );
          }
        }

        if (mode === "commit") {
          await client.query("COMMIT");
        } else {
          await client.query("ROLLBACK");
        }

        return { mode, imported, skipped };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
  };

  return repo;
}
