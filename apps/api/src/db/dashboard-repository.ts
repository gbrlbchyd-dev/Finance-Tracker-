import {
  advanceDueDateByOneMonth,
  calculateSafeToSpend,
  daysBetweenIsoDates,
  getRecentMonths,
  type Account,
  type AccountType,
  type DashboardSummaryResponse,
  type DashboardUpcomingBill,
  type MonthlyCashflowPoint,
  type RecurringBill,
  type RecurringBillStatus,
  type Transaction,
  type TransactionType,
} from "@finance-tracker/shared";
import type { DashboardRepository } from "../lib/dashboard-types.js";
import { AppError } from "../lib/errors.js";
import type { DatabasePool } from "./pool.js";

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

interface RawMonthlyCashflowRow {
  month: string;
  income_minor: string;
  expense_minor: string;
  adjustment_minor: string;
}

interface RawUserCycleRow {
  default_currency: string;
  pay_cycle_next_date: string | null;
}

const RECURRING_BILL_SELECT = `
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

function mapRecurringBillRow(row: RawRecurringBillRow): RecurringBill {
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

export function createPgDashboardRepository(
  pool: DatabasePool,
): DashboardRepository {
  async function getBillByIdWithClient(
    queryable: Pick<DatabasePool, "query">,
    userId: string,
    billId: string,
  ): Promise<RecurringBill | null> {
    const res = await queryable.query<RawRecurringBillRow>(
      `
      ${RECURRING_BILL_SELECT}
      WHERE rb.user_id = $1 AND rb.id = $2
      LIMIT 1
      `,
      [userId, billId],
    );
    const row = res.rows[0];
    return row ? mapRecurringBillRow(row) : null;
  }

  async function verifyAccountOwnership(
    queryable: Pick<DatabasePool, "query">,
    userId: string,
    accountId: string,
  ): Promise<string> {
    const res = await queryable.query<{ id: string; currency: string }>(
      `
      SELECT id, currency
      FROM accounts
      WHERE user_id = $1 AND id = $2
      LIMIT 1
      `,
      [userId, accountId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new AppError({
        statusCode: 404,
        code: "ACCOUNT_NOT_FOUND",
        message: "The selected account was not found.",
      });
    }
    return row.currency.trim().toUpperCase();
  }

  return {
    async listRecurringBills(userId): Promise<RecurringBill[]> {
      const res = await pool.query<RawRecurringBillRow>(
        `
        ${RECURRING_BILL_SELECT}
        WHERE rb.user_id = $1
        ORDER BY
          CASE rb.status
            WHEN 'active' THEN 0
            WHEN 'paused' THEN 1
            ELSE 2
          END ASC,
          rb.next_due_date ASC,
          rb.created_at ASC
        `,
        [userId],
      );
      return res.rows.map(mapRecurringBillRow);
    },

    async findRecurringBillById(userId, billId): Promise<RecurringBill | null> {
      return getBillByIdWithClient(pool, userId, billId);
    },

    async createRecurringBill(input): Promise<RecurringBill> {
      let billCurrency = input.currency?.trim().toUpperCase();
      if (input.accountId) {
        const accountCurrency = await verifyAccountOwnership(
          pool,
          input.userId,
          input.accountId,
        );
        if (!billCurrency) {
          billCurrency = accountCurrency;
        } else if (billCurrency !== accountCurrency) {
          throw new AppError({
            statusCode: 400,
            code: "CURRENCY_MISMATCH",
            message: `Choose a ${billCurrency} account for this bill.`,
          });
        }
      }
      if (!billCurrency) {
        const userRes = await pool.query<{ default_currency: string }>(
          "SELECT default_currency FROM users WHERE id = $1 LIMIT 1",
          [input.userId],
        );
        billCurrency =
          userRes.rows[0]?.default_currency?.trim().toUpperCase() ?? "PHP";
      }

      const res = await pool.query<{ id: string }>(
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
        VALUES ($1, $2, $3, $4, $5::bigint, $6::smallint, $7::date, $8, 'active')
        RETURNING id
        `,
        [
          input.userId,
          input.accountId,
          billCurrency,
          input.name,
          String(input.amountMinor),
          input.dueDay,
          input.nextDueDate,
          input.remainingInstallments,
        ],
      );
      const inserted = res.rows[0];
      if (!inserted) {
        throw new Error("Failed to create recurring bill");
      }
      const bill = await getBillByIdWithClient(pool, input.userId, inserted.id);
      if (!bill) {
        throw new Error("Failed to load created recurring bill");
      }
      return bill;
    },

    async updateRecurringBill(input): Promise<RecurringBill | null> {
      if (input.accountId) {
        const accountCurrency = await verifyAccountOwnership(
          pool,
          input.userId,
          input.accountId,
        );
        const existingBill = await getBillByIdWithClient(
          pool,
          input.userId,
          input.billId,
        );
        if (!existingBill) {
          return null;
        }
        if (accountCurrency !== existingBill.currency) {
          throw new AppError({
            statusCode: 400,
            code: "CURRENCY_MISMATCH",
            message: `Choose a ${existingBill.currency} account for this bill.`,
          });
        }
      }

      const sets: string[] = [];
      const params: unknown[] = [input.userId, input.billId];

      if (input.accountId !== undefined) {
        params.push(input.accountId);
        sets.push(`account_id = $${params.length}`);
      }
      if (input.name !== undefined) {
        params.push(input.name);
        sets.push(`name = $${params.length}`);
      }
      if (input.amountMinor !== undefined) {
        params.push(String(input.amountMinor));
        sets.push(`amount_minor = $${params.length}::bigint`);
      }
      if (input.dueDay !== undefined) {
        params.push(input.dueDay);
        sets.push(`due_day = $${params.length}::smallint`);
      }
      if (input.nextDueDate !== undefined) {
        params.push(input.nextDueDate);
        sets.push(`next_due_date = $${params.length}::date`);
      }
      if (input.remainingInstallments !== undefined) {
        params.push(input.remainingInstallments);
        sets.push(`remaining_installments = $${params.length}`);
      }
      if (input.status !== undefined) {
        params.push(input.status);
        sets.push(`status = $${params.length}`);
      }

      if (sets.length === 0) {
        return getBillByIdWithClient(pool, input.userId, input.billId);
      }

      const updated = await pool.query<{ id: string }>(
        `
        UPDATE recurring_bills
        SET ${sets.join(", ")}
        WHERE user_id = $1 AND id = $2
        RETURNING id
        `,
        params,
      );
      if ((updated.rowCount ?? 0) === 0) {
        return null;
      }
      return getBillByIdWithClient(pool, input.userId, input.billId);
    },

    async deleteRecurringBill(userId, billId): Promise<boolean> {
      const res = await pool.query(
        "DELETE FROM recurring_bills WHERE user_id = $1 AND id = $2",
        [userId, billId],
      );
      return (res.rowCount ?? 0) > 0;
    },

    async payRecurringBill(input): Promise<{
      bill: RecurringBill;
      transaction: Transaction | null;
    } | null> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        const existingRes = await client.query<{
          id: string;
          account_id: string | null;
          currency: string;
          name: string;
          amount_minor: string;
          due_day: number;
          next_due_date: string;
          remaining_installments: number | null;
          status: RecurringBillStatus;
        }>(
          `
          SELECT
            id,
            account_id,
            currency,
            name,
            amount_minor,
            due_day,
            TO_CHAR(next_due_date, 'YYYY-MM-DD') AS next_due_date,
            remaining_installments,
            status
          FROM recurring_bills
          WHERE user_id = $1 AND id = $2
          FOR UPDATE
          `,
          [input.userId, input.billId],
        );

        const existing = existingRes.rows[0];
        if (!existing) {
          await client.query("ROLLBACK");
          return null;
        }

        if (existing.status !== "active") {
          throw new AppError({
            statusCode: 409,
            code: "BILL_NOT_ACTIVE",
            message: "Only active bills can be marked as paid.",
          });
        }

        const resolvedAccountId =
          input.accountId !== undefined ? input.accountId : existing.account_id;
        const billCurrency = existing.currency.trim().toUpperCase();

        let createdTx: Transaction | null = null;
        if (input.recordTransaction) {
          if (!resolvedAccountId) {
            throw new AppError({
              statusCode: 400,
              code: "ACCOUNT_REQUIRED",
              message:
                "Choose an account to record this payment, or turn off recording a transaction.",
            });
          }

          const accountCurrency = await verifyAccountOwnership(
            client,
            input.userId,
            resolvedAccountId,
          );
          if (accountCurrency !== billCurrency) {
            throw new AppError({
              statusCode: 400,
              code: "CURRENCY_MISMATCH",
              message: `Choose a ${billCurrency} account to pay this bill, or turn off recording a transaction.`,
            });
          }

          let resolvedCategoryId: string | null = null;
          if (input.categoryId) {
            const catRes = await client.query<{ id: string; kind: string }>(
              `
              SELECT id, kind
              FROM categories
              WHERE user_id = $1 AND id = $2
              LIMIT 1
              `,
              [input.userId, input.categoryId],
            );
            const catRow = catRes.rows[0];
            if (!catRow) {
              throw new AppError({
                statusCode: 404,
                code: "CATEGORY_NOT_FOUND",
                message: "The selected category was not found.",
              });
            }
            if (catRow.kind !== "expense") {
              throw new AppError({
                statusCode: 400,
                code: "CATEGORY_KIND_MISMATCH",
                message: "Choose an expense category when paying a bill.",
              });
            }
            resolvedCategoryId = catRow.id;
          }

          const note = `Bill payment: ${existing.name}`.slice(0, 500);
          const txInsertRes = await client.query<{ id: string }>(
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
            VALUES ($1, $2, $3, 'expense', $4::bigint, $5::date, $6)
            RETURNING id
            `,
            [
              input.userId,
              resolvedAccountId,
              resolvedCategoryId,
              existing.amount_minor,
              input.paidOn,
              note,
            ],
          );
          const txId = txInsertRes.rows[0]?.id;
          if (!txId) {
            throw new Error("Failed to insert bill payment transaction");
          }
          const txRes = await client.query<RawTransactionRow>(
            `
            ${TRANSACTION_JOIN_SELECT}
            WHERE t.user_id = $1 AND t.id = $2
            LIMIT 1
            `,
            [input.userId, txId],
          );
          const txRow = txRes.rows[0];
          if (!txRow) {
            throw new Error("Failed to load bill payment transaction");
          }
          createdTx = mapTransactionRow(txRow);
        }

        let nextDueDate = existing.next_due_date;
        let nextRemaining = existing.remaining_installments;
        let nextStatus: RecurringBillStatus = existing.status;

        if (existing.remaining_installments !== null) {
          if (existing.remaining_installments <= 1) {
            nextRemaining = 0;
            nextStatus = "completed";
          } else {
            nextRemaining = existing.remaining_installments - 1;
            nextDueDate = advanceDueDateByOneMonth(
              existing.next_due_date,
              Number(existing.due_day),
            );
          }
        } else {
          nextDueDate = advanceDueDateByOneMonth(
            existing.next_due_date,
            Number(existing.due_day),
          );
        }

        await client.query(
          `
          UPDATE recurring_bills
          SET
            next_due_date = $3::date,
            remaining_installments = $4,
            status = $5
          WHERE user_id = $1 AND id = $2
          `,
          [
            input.userId,
            input.billId,
            nextDueDate,
            nextRemaining,
            nextStatus,
          ],
        );

        const updatedBill = await getBillByIdWithClient(
          client,
          input.userId,
          input.billId,
        );
        if (!updatedBill) {
          throw new Error("Failed to load updated recurring bill");
        }

        await client.query("COMMIT");
        return { bill: updatedBill, transaction: createdTx };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async getDashboardSummary(input): Promise<DashboardSummaryResponse> {
      const userRes = await pool.query<RawUserCycleRow>(
        `
        SELECT
          default_currency,
          TO_CHAR(pay_cycle_next_date, 'YYYY-MM-DD') AS pay_cycle_next_date
        FROM users
        WHERE id = $1
        LIMIT 1
        `,
        [input.userId],
      );
      const userRow = userRes.rows[0];
      if (!userRow) {
        throw new AppError({
          statusCode: 404,
          code: "USER_NOT_FOUND",
          message: "Account profile not found.",
        });
      }

      const defaultCurrency = userRow.default_currency.trim().toUpperCase();
      const payCycleNextDate = userRow.pay_cycle_next_date;

      const months = getRecentMonths(input.month, 6);
      const rangeStart = `${months[0] ?? input.month}-01`;
      const rangeEnd = `${months[months.length - 1] ?? input.month}-01`;

      const [accountsRes, billsRes, cashflowRes] = await Promise.all([
        pool.query<RawAccountRow>(
          `
          ${ACCOUNT_WITH_BALANCE_SELECT}
          WHERE a.user_id = $1
          GROUP BY a.id
          ORDER BY a.created_at ASC, a.name ASC
          `,
          [input.userId],
        ),
        pool.query<RawRecurringBillRow>(
          `
          ${RECURRING_BILL_SELECT}
          WHERE rb.user_id = $1 AND rb.status = 'active'
          ORDER BY rb.next_due_date ASC, rb.created_at ASC
          `,
          [input.userId],
        ),
        pool.query<RawMonthlyCashflowRow>(
          `
          SELECT
            TO_CHAR(t.occurred_on, 'YYYY-MM') AS month,
            COALESCE(SUM(t.amount_minor) FILTER (WHERE t.type = 'income'), 0)::bigint AS income_minor,
            COALESCE(SUM(t.amount_minor) FILTER (WHERE t.type = 'expense'), 0)::bigint AS expense_minor,
            COALESCE(SUM(t.amount_minor) FILTER (WHERE t.type = 'adjustment'), 0)::bigint AS adjustment_minor
          FROM transactions t
          INNER JOIN accounts a ON a.id = t.account_id AND a.user_id = t.user_id
          WHERE
            t.user_id = $1
            AND a.currency = $2
            AND t.occurred_on >= $3::date
            AND t.occurred_on < ($4::date + INTERVAL '1 month')
          GROUP BY TO_CHAR(t.occurred_on, 'YYYY-MM')
          `,
          [input.userId, defaultCurrency, rangeStart, rangeEnd],
        ),
      ]);

      const accounts = accountsRes.rows.map(mapAccountRow);

      let liquidPrimary = 0n;
      const excludedByCurrency = new Map<string, bigint>();
      for (const account of accounts) {
        if (!account.isLiquid) continue;
        if (account.currency === defaultCurrency) {
          liquidPrimary += BigInt(account.currentBalanceMinor);
        } else {
          excludedByCurrency.set(
            account.currency,
            (excludedByCurrency.get(account.currency) ?? 0n) +
              BigInt(account.currentBalanceMinor),
          );
        }
      }

      const excludedLiquidCurrencies = [...excludedByCurrency.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, balance]) => ({
          currency,
          balanceMinor: Number(balance),
        }));

      const activeBills = billsRes.rows.map(mapRecurringBillRow);
      const upcomingBills: DashboardUpcomingBill[] = activeBills.map((bill) => ({
        ...bill,
        daysUntilDue: daysBetweenIsoDates(input.asOfDate, bill.nextDueDate),
        isDueBeforePayday: Boolean(
          payCycleNextDate &&
            bill.currency === defaultCurrency &&
            bill.nextDueDate < payCycleNextDate,
        ),
      }));

      const safeToSpend = calculateSafeToSpend({
        liquidBalanceMinor: Number(liquidPrimary),
        upcomingBills: activeBills.filter(
          (bill) => bill.currency === defaultCurrency,
        ),
        nextPaydayDate: payCycleNextDate,
        asOfDate: input.asOfDate,
      });

      const cashflowByMonth = new Map<string, MonthlyCashflowPoint>();
      for (const row of cashflowRes.rows) {
        const incomeMinor = Number(row.income_minor);
        const expenseMinor = Number(row.expense_minor);
        const adjustmentMinor = Number(row.adjustment_minor);
        cashflowByMonth.set(row.month, {
          month: row.month,
          incomeMinor,
          expenseMinor,
          adjustmentMinor,
          netCashflowMinor: incomeMinor - expenseMinor + adjustmentMinor,
        });
      }

      const cashflowHistory: MonthlyCashflowPoint[] = months.map(
        (m) =>
          cashflowByMonth.get(m) ?? {
            month: m,
            incomeMinor: 0,
            expenseMinor: 0,
            adjustmentMinor: 0,
            netCashflowMinor: 0,
          },
      );

      const cashflow =
        cashflowHistory[cashflowHistory.length - 1] ?? {
          month: input.month,
          incomeMinor: 0,
          expenseMinor: 0,
          adjustmentMinor: 0,
          netCashflowMinor: 0,
        };

      return {
        asOfDate: input.asOfDate,
        month: input.month,
        currency: defaultCurrency,
        payCycleNextDate,
        daysUntilPayday: payCycleNextDate
          ? daysBetweenIsoDates(input.asOfDate, payCycleNextDate)
          : null,
        safeToSpend,
        excludedLiquidCurrencies,
        upcomingBills,
        accounts,
        cashflow,
        cashflowHistory,
      };
    },
  };
}
