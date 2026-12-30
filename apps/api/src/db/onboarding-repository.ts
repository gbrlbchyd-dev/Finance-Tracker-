import type {
  AccountType,
  OnboardingAccount,
  OnboardingRecurringBill,
  RecurringBillStatus,
} from "@finance-tracker/shared";
import { AppError } from "../lib/errors.js";
import type {
  CompleteOnboardingResult,
  OnboardingRepository,
} from "../lib/onboarding-types.js";
import type { DatabasePool } from "./pool.js";
import {
  USER_SELECT_COLUMNS,
  mapUserRow,
  type RawUserRow,
} from "./sql-fragments.js";

interface RawAccountRow {
  id: string;
  name: string;
  type: AccountType;
  currency: string;
  opening_balance_minor: string;
  is_liquid: boolean;
}

interface RawRecurringBillRow {
  id: string;
  account_id: string | null;
  currency: string;
  name: string;
  amount_minor: string;
  due_day: number;
  next_due_date: string;
  remaining_installments: number | null;
  status: RecurringBillStatus;
}

function mapAccountRow(row: RawAccountRow): OnboardingAccount {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    currency: row.currency.trim().toUpperCase(),
    openingBalanceMinor: Number(row.opening_balance_minor),
    isLiquid: row.is_liquid,
  };
}

function mapRecurringBillRow(row: RawRecurringBillRow): OnboardingRecurringBill {
  return {
    id: row.id,
    accountId: row.account_id,
    currency: row.currency.trim().toUpperCase(),
    name: row.name,
    amountMinor: Number(row.amount_minor),
    dueDay: row.due_day,
    nextDueDate: row.next_due_date,
    remainingInstallments: row.remaining_installments,
    status: row.status,
  };
}

export function createPgOnboardingRepository(
  pool: DatabasePool,
): OnboardingRepository {
  return {
    async completeOnboarding(input): Promise<CompleteOnboardingResult> {
      const accountCurrency = input.account.currency.trim().toUpperCase();
      const baseCurrency = input.defaultCurrency.trim().toUpperCase();
      if (input.recurringBill && accountCurrency !== baseCurrency) {
        throw new AppError({
          statusCode: 400,
          code: "CURRENCY_MISMATCH",
          message:
            "Your first bill must match your first wallet's currency, or skip adding a bill during setup.",
        });
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        const lockResult = await client.query<{
          id: string;
          onboarding_completed_at: Date | null;
        }>(
          `
          SELECT id, onboarding_completed_at
          FROM users
          WHERE id = $1
          FOR UPDATE
          `,
          [input.userId],
        );

        const lockedUser = lockResult.rows[0];
        if (!lockedUser) {
          throw new AppError({
            statusCode: 404,
            code: "USER_NOT_FOUND",
            message: "Account not found.",
          });
        }

        if (lockedUser.onboarding_completed_at !== null) {
          throw new AppError({
            statusCode: 409,
            code: "ONBOARDING_ALREADY_COMPLETED",
            message: "Your setup is already complete.",
          });
        }

        const userResult = await client.query<RawUserRow>(
          `
          UPDATE users
          SET
            default_currency = $2,
            pay_cycle_next_date = $3::date,
            onboarding_completed_at = NOW()
          WHERE id = $1
          RETURNING ${USER_SELECT_COLUMNS}
          `,
          [input.userId, baseCurrency, input.payCycleNextDate],
        );
        const updatedUser = userResult.rows[0];
        if (!updatedUser) {
          throw new Error("Failed to update user onboarding settings");
        }

        const accountResult = await client.query<RawAccountRow>(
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
          RETURNING
            id,
            name,
            type,
            currency,
            opening_balance_minor,
            is_liquid
          `,
          [
            input.userId,
            input.account.name,
            input.account.type,
            input.account.currency,
            String(input.account.openingBalanceMinor),
            input.account.isLiquid,
          ],
        );
        const createdAccount = accountResult.rows[0];
        if (!createdAccount) {
          throw new Error("Failed to create initial account");
        }

        let createdBill: OnboardingRecurringBill | null = null;
        if (input.recurringBill) {
          const billResult = await client.query<RawRecurringBillRow>(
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
            VALUES ($1, $2, $3, $4, $5::bigint, $6, $7::date, $8, 'active')
            RETURNING
              id,
              account_id,
              currency,
              name,
              amount_minor,
              due_day,
              TO_CHAR(next_due_date, 'YYYY-MM-DD') AS next_due_date,
              remaining_installments,
              status
            `,
            [
              input.userId,
              createdAccount.id,
              input.defaultCurrency,
              input.recurringBill.name,
              String(input.recurringBill.amountMinor),
              input.recurringBill.dueDay,
              input.recurringBill.nextDueDate,
              input.recurringBill.remainingInstallments,
            ],
          );
          const billRow = billResult.rows[0];
          if (!billRow) {
            throw new Error("Failed to create initial recurring bill");
          }
          createdBill = mapRecurringBillRow(billRow);
        }

        await client.query("COMMIT");

        return {
          user: mapUserRow(updatedUser),
          account: mapAccountRow(createdAccount),
          recurringBill: createdBill,
        };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
