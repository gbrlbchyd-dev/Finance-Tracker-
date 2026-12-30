import { randomUUID } from "node:crypto";
import {
  ApiErrorResponseSchema,
  DashboardSummaryResponseSchema,
  PayRecurringBillResponseSchema,
  RecurringBillResponseSchema,
  RecurringBillsListResponseSchema,
  advanceDueDateByOneMonth,
  calculateAccountBalance,
  calculateMonthlyCashflow,
  calculateSafeToSpend,
  daysBetweenIsoDates,
  getRecentMonths,
  type Account,
  type Category,
  type DashboardUpcomingBill,
  type RecurringBill,
  type Transaction,
} from "@finance-tracker/shared";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import type { AuthRepository, UserRecord } from "../lib/auth-types.js";
import { deriveEncryptionKey } from "../lib/crypto.js";
import type { DashboardRepository } from "../lib/dashboard-types.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";

const ORIGIN = "http://localhost:5173";
const KEY = deriveEncryptionKey("test-totp-key-that-is-at-least-32-chars-long");
const FIXED_NOW_MS = Date.parse("2026-12-27T08:00:00.000Z");

function createTestLogger(): Logger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

function createHarness() {
  const users = new Map<string, UserRecord>();
  const sessions = new Map<string, { userId: string; expiresAt: string }>();
  const accounts = new Map<string, Account & { userId: string }>();
  const categories = new Map<string, Category & { userId: string }>();
  const transactions = new Map<
    string,
    {
      id: string;
      userId: string;
      accountId: string;
      categoryId: string | null;
      type: Transaction["type"];
      amountMinor: number;
      occurredOn: string;
      note: string | null;
      transferPairId: string | null;
      createdAt: string;
      updatedAt: string;
    }
  >();
  const bills = new Map<string, RecurringBill & { userId: string }>();

  const computeAccount = (row: Account & { userId: string }): Account => {
    const entries = [...transactions.values()].filter(
      (t) => t.userId === row.userId && t.accountId === row.id,
    );
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      currency: row.currency,
      openingBalanceMinor: row.openingBalanceMinor,
      currentBalanceMinor: calculateAccountBalance(
        row.openingBalanceMinor,
        entries,
      ),
      isLiquid: row.isLiquid,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  };

  const toBill = (row: RecurringBill & { userId: string }): RecurringBill => {
    const acc = row.accountId ? accounts.get(row.accountId) : undefined;
    return {
      id: row.id,
      accountId: row.accountId,
      accountName: acc && acc.userId === row.userId ? acc.name : null,
      name: row.name,
      currency: row.currency,
      amountMinor: row.amountMinor,
      dueDay: row.dueDay,
      nextDueDate: row.nextDueDate,
      remainingInstallments: row.remainingInstallments,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  };

  const authRepo: AuthRepository = {
    async createUser({ email, passwordHash }) {
      const nowIso = new Date(FIXED_NOW_MS).toISOString();
      const user: UserRecord = {
        id: randomUUID(),
        email,
        passwordHash,
        defaultCurrency: "PHP",
        payCycleNextDate: "2027-01-15",
        onboardingCompletedAt: nowIso,
        totpSecretEncrypted: null,
        totpEnabled: false,
        totpLastUsedStep: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      users.set(user.id, user);
      return user;
    },
    async findOrCreateGoogleUser({ email }) {
      const normalized = email.toLowerCase();
      const existing = [...users.values()].find(
        (u) => u.email.toLowerCase() === normalized,
      );
      if (existing) {
        return { user: existing, isNew: false };
      }
      const nowIso = new Date(FIXED_NOW_MS).toISOString();
      const user: UserRecord = {
        id: randomUUID(),
        email: normalized,
        passwordHash: null,
        defaultCurrency: "PHP",
        payCycleNextDate: "2027-01-15",
        onboardingCompletedAt: nowIso,
        totpSecretEncrypted: null,
        totpEnabled: false,
        totpLastUsedStep: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      users.set(user.id, user);
      return { user, isNew: true };
    },
    async findUserByEmail(email) {
      return (
        [...users.values()].find(
          (u) => u.email.toLowerCase() === email.toLowerCase(),
        ) ?? null
      );
    },
    async findUserById(userId) {
      return users.get(userId) ?? null;
    },
    async createSession({ idHash, userId, expiresAt }) {
      sessions.set(idHash, { userId, expiresAt: expiresAt.toISOString() });
    },
    async findSessionWithUser(idHash) {
      const session = sessions.get(idHash);
      if (!session) return null;
      const user = users.get(session.userId);
      if (!user) return null;
      return { sessionIdHash: idHash, expiresAt: session.expiresAt, user };
    },
    async deleteSession(idHash) {
      sessions.delete(idHash);
    },
    async setPendingTotpSecret() {},
    async enableTotpWithRecoveryCodes() {},
    async listUnusedRecoveryCodes() {
      return [];
    },
    async markRecoveryCodeUsed() {
      return false;
    },
    async consumeTotpStep() {
      return true;
    },
    async disableTotp() {},
    async updateUserProfile() {
      return null;
    },
  };

  const dashboardRepo: DashboardRepository = {
    async listRecurringBills(userId) {
      const rank = { active: 0, paused: 1, completed: 2 } as const;
      return [...bills.values()]
        .filter((b) => b.userId === userId)
        .sort(
          (a, b) =>
            rank[a.status] - rank[b.status] ||
            a.nextDueDate.localeCompare(b.nextDueDate),
        )
        .map(toBill);
    },
    async findRecurringBillById(userId, billId) {
      const row = bills.get(billId);
      return row && row.userId === userId ? toBill(row) : null;
    },
    async createRecurringBill(input) {
      const owner = users.get(input.userId);
      const billCurrency = input.currency ?? owner?.defaultCurrency ?? "PHP";
      if (input.accountId) {
        const acc = accounts.get(input.accountId);
        if (!acc || acc.userId !== input.userId) {
          throw new AppError({
            statusCode: 404,
            code: "ACCOUNT_NOT_FOUND",
            message: "The selected account was not found.",
          });
        }
        if (acc.currency !== billCurrency) {
          throw new AppError({
            statusCode: 400,
            code: "CURRENCY_MISMATCH",
            message: `Choose a ${billCurrency} account for this bill.`,
          });
        }
      }
      const nowIso = new Date(FIXED_NOW_MS).toISOString();
      const row: RecurringBill & { userId: string } = {
        id: randomUUID(),
        userId: input.userId,
        accountId: input.accountId,
        accountName: null,
        name: input.name,
        currency: billCurrency,
        amountMinor: input.amountMinor,
        dueDay: input.dueDay,
        nextDueDate: input.nextDueDate,
        remainingInstallments: input.remainingInstallments,
        status: "active",
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      bills.set(row.id, row);
      return toBill(row);
    },
    async updateRecurringBill(input) {
      const row = bills.get(input.billId);
      if (!row || row.userId !== input.userId) return null;
      if (input.accountId) {
        const acc = accounts.get(input.accountId);
        if (!acc || acc.userId !== input.userId) {
          throw new AppError({
            statusCode: 404,
            code: "ACCOUNT_NOT_FOUND",
            message: "The selected account was not found.",
          });
        }
        if (acc.currency !== row.currency) {
          throw new AppError({
            statusCode: 400,
            code: "CURRENCY_MISMATCH",
            message: `Choose a ${row.currency} account for this bill.`,
          });
        }
      }
      if (input.accountId !== undefined) row.accountId = input.accountId;
      if (input.name !== undefined) row.name = input.name;
      if (input.amountMinor !== undefined) row.amountMinor = input.amountMinor;
      if (input.dueDay !== undefined) row.dueDay = input.dueDay;
      if (input.nextDueDate !== undefined) row.nextDueDate = input.nextDueDate;
      if (input.remainingInstallments !== undefined) {
        row.remainingInstallments = input.remainingInstallments;
      }
      if (input.status !== undefined) row.status = input.status;
      row.updatedAt = new Date(FIXED_NOW_MS).toISOString();
      return toBill(row);
    },
    async deleteRecurringBill(userId, billId) {
      const row = bills.get(billId);
      if (!row || row.userId !== userId) return false;
      bills.delete(billId);
      return true;
    },
    async payRecurringBill(input) {
      const row = bills.get(input.billId);
      if (!row || row.userId !== input.userId) return null;
      if (row.status !== "active") {
        throw new AppError({
          statusCode: 409,
          code: "BILL_NOT_ACTIVE",
          message: "Only active bills can be marked as paid.",
        });
      }
      const resolvedAccountId =
        input.accountId !== undefined ? input.accountId : row.accountId;

      let createdTx: Transaction | null = null;
      if (input.recordTransaction) {
        if (!resolvedAccountId) {
          throw new AppError({
            statusCode: 400,
            code: "ACCOUNT_REQUIRED",
            message: "Choose an account to record this payment.",
          });
        }
        const acc = accounts.get(resolvedAccountId);
        if (!acc || acc.userId !== input.userId) {
          throw new AppError({
            statusCode: 404,
            code: "ACCOUNT_NOT_FOUND",
            message: "The selected account was not found.",
          });
        }
        if (acc.currency !== row.currency) {
          throw new AppError({
            statusCode: 400,
            code: "CURRENCY_MISMATCH",
            message: `Choose a ${row.currency} account to pay this bill, or turn off recording a transaction.`,
          });
        }
        let resolvedCategoryId: string | null = null;
        let resolvedCategoryName: string | null = null;
        if (input.categoryId) {
          const cat = categories.get(input.categoryId);
          if (!cat || cat.userId !== input.userId) {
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
              message: "Choose an expense category when paying a bill.",
            });
          }
          resolvedCategoryId = cat.id;
          resolvedCategoryName = cat.name;
        }
        const nowIso = new Date(FIXED_NOW_MS).toISOString();
        const txId = randomUUID();
        const tx = {
          id: txId,
          userId: input.userId,
          accountId: acc.id,
          categoryId: resolvedCategoryId,
          type: "expense" as const,
          amountMinor: row.amountMinor,
          occurredOn: input.paidOn,
          note: `Bill payment: ${row.name}`.slice(0, 500),
          transferPairId: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        transactions.set(txId, tx);
        createdTx = {
          id: tx.id,
          accountId: tx.accountId,
          accountName: acc.name,
          accountCurrency: acc.currency,
          categoryId: resolvedCategoryId,
          categoryName: resolvedCategoryName,
          type: tx.type,
          amountMinor: tx.amountMinor,
          occurredOn: tx.occurredOn,
          note: tx.note,
          transferPairId: null,
          createdAt: tx.createdAt,
          updatedAt: tx.updatedAt,
        };
      }

      if (row.remainingInstallments !== null) {
        if (row.remainingInstallments <= 1) {
          row.remainingInstallments = 0;
          row.status = "completed";
        } else {
          row.remainingInstallments -= 1;
          row.nextDueDate = advanceDueDateByOneMonth(
            row.nextDueDate,
            row.dueDay,
          );
        }
      } else {
        row.nextDueDate = advanceDueDateByOneMonth(row.nextDueDate, row.dueDay);
      }
      row.updatedAt = new Date(FIXED_NOW_MS).toISOString();
      return { bill: toBill(row), transaction: createdTx };
    },
    async getDashboardSummary(input) {
      const user = users.get(input.userId);
      if (!user) {
        throw new AppError({
          statusCode: 404,
          code: "USER_NOT_FOUND",
          message: "Account profile not found.",
        });
      }
      const userAccounts = [...accounts.values()]
        .filter((a) => a.userId === input.userId)
        .map(computeAccount);

      let liquidPrimary = 0;
      const excluded = new Map<string, number>();
      for (const acc of userAccounts) {
        if (!acc.isLiquid) continue;
        if (acc.currency === user.defaultCurrency) {
          liquidPrimary += acc.currentBalanceMinor;
        } else {
          excluded.set(
            acc.currency,
            (excluded.get(acc.currency) ?? 0) + acc.currentBalanceMinor,
          );
        }
      }

      const activeBills = [...bills.values()]
        .filter((b) => b.userId === input.userId && b.status === "active")
        .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate))
        .map(toBill);

      const upcomingBills: DashboardUpcomingBill[] = activeBills.map((bill) => ({
        ...bill,
        daysUntilDue: daysBetweenIsoDates(input.asOfDate, bill.nextDueDate),
        isDueBeforePayday: Boolean(
          user.payCycleNextDate &&
            bill.currency === user.defaultCurrency &&
            bill.nextDueDate < user.payCycleNextDate,
        ),
      }));

      const safeToSpend = calculateSafeToSpend({
        liquidBalanceMinor: liquidPrimary,
        upcomingBills: activeBills.filter(
          (b) => b.currency === user.defaultCurrency,
        ),
        nextPaydayDate: user.payCycleNextDate,
        asOfDate: input.asOfDate,
      });

      const primaryAccountIds = new Set(
        userAccounts
          .filter((a) => a.currency === user.defaultCurrency)
          .map((a) => a.id),
      );
      const primaryEntries = [...transactions.values()].filter(
        (t) => t.userId === input.userId && primaryAccountIds.has(t.accountId),
      );

      const months = getRecentMonths(input.month, 6);
      const cashflowHistory = months.map((m) =>
        calculateMonthlyCashflow(primaryEntries, m),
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
        currency: user.defaultCurrency,
        payCycleNextDate: user.payCycleNextDate,
        daysUntilPayday: user.payCycleNextDate
          ? daysBetweenIsoDates(input.asOfDate, user.payCycleNextDate)
          : null,
        safeToSpend,
        excludedLiquidCurrencies: [...excluded.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([currency, balanceMinor]) => ({ currency, balanceMinor })),
        upcomingBills,
        accounts: userAccounts,
        cashflow,
        cashflowHistory,
      };
    },
  };

  const app = createApp({
    checkDatabase: async () => ({ status: "connected", latencyMs: 1 }),
    logger: createTestLogger(),
    auth: {
      authRepo,
      dashboardRepo,
      frontendOrigin: ORIGIN,
      cookieSecure: false,
      sessionTtlHours: 24,
      totpEncryptionKey: KEY,
      now: () => FIXED_NOW_MS,
    },
  });

  async function registerAndGetCookie(email: string): Promise<{
    cookie: string;
    userId: string;
  }> {
    const res = await app.request("/api/auth/register", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email,
        password: "correct horse battery staple",
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { user: { id: string } };
    const setCookie = res.headers.get("set-cookie");
    const cookie = setCookie?.split(";")[0] ?? "";
    return { cookie, userId: body.user.id };
  }

  function seedAccount(
    userId: string,
    overrides: Partial<Account> = {},
  ): Account {
    const nowIso = new Date(FIXED_NOW_MS).toISOString();
    const acc: Account & { userId: string } = {
      id: randomUUID(),
      userId,
      name: overrides.name ?? "GCash",
      type: overrides.type ?? "e_wallet",
      currency: overrides.currency ?? "PHP",
      openingBalanceMinor: overrides.openingBalanceMinor ?? 500_000,
      currentBalanceMinor: overrides.openingBalanceMinor ?? 500_000,
      isLiquid: overrides.isLiquid ?? true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    accounts.set(acc.id, acc);
    return acc;
  }

  function seedTransaction(input: {
    userId: string;
    accountId: string;
    type: Transaction["type"];
    amountMinor: number;
    occurredOn: string;
    transferPairId?: string | null;
  }): void {
    const nowIso = new Date(FIXED_NOW_MS).toISOString();
    const id = randomUUID();
    transactions.set(id, {
      id,
      userId: input.userId,
      accountId: input.accountId,
      categoryId: null,
      type: input.type,
      amountMinor: input.amountMinor,
      occurredOn: input.occurredOn,
      note: null,
      transferPairId: input.transferPairId ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  function seedCategory(
    userId: string,
    overrides: Partial<Category> = {},
  ): Category {
    const cat: Category & { userId: string } = {
      id: randomUUID(),
      userId,
      name: overrides.name ?? "Utilities",
      kind: overrides.kind ?? "expense",
    };
    categories.set(cat.id, cat);
    return cat;
  }

  return {
    app,
    registerAndGetCookie,
    seedAccount,
    seedCategory,
    seedTransaction,
    transactions,
  };
}

describe("Recurring bills & dashboard summary routes", () => {
  it("requires authentication for recurring bills and dashboard summary", async () => {
    const { app } = createHarness();
    const billsRes = await app.request("/api/recurring-bills");
    expect(billsRes.status).toBe(401);

    const summaryRes = await app.request("/api/dashboard/summary");
    expect(summaryRes.status).toBe(401);
  });

  it("handles recurring bill CRUD, validation, and cross-user isolation", async () => {
    const { app, registerAndGetCookie, seedAccount } = createHarness();
    const alice = await registerAndGetCookie("alice@example.com");
    const bob = await registerAndGetCookie("bob@example.com");
    const aliceAcc = seedAccount(alice.userId, { name: "BPI" });

    // Create bill for Alice with derived dueDay
    const createRes = await app.request("/api/recurring-bills", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountId: aliceAcc.id,
        name: "Internet",
        amountMinor: 169_900,
        nextDueDate: "2027-01-05",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = RecurringBillResponseSchema.parse(await createRes.json());
    expect(created.bill.dueDay).toBe(5);
    expect(created.bill.accountName).toBe("BPI");

    // Bob cannot attach Alice's account or access Alice's bill
    const crossAccRes = await app.request("/api/recurring-bills", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: bob.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountId: aliceAcc.id,
        name: "Sneaky",
        amountMinor: 1000,
        nextDueDate: "2027-01-05",
      }),
    });
    expect(crossAccRes.status).toBe(404);

    const crossPatchRes = await app.request(
      `/api/recurring-bills/${created.bill.id}`,
      {
        method: "PATCH",
        headers: {
          Origin: ORIGIN,
          Cookie: bob.cookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "paused" }),
      },
    );
    expect(crossPatchRes.status).toBe(404);

    const badIdRes = await app.request("/api/recurring-bills/not-a-uuid", {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: alice.cookie },
    });
    expect(badIdRes.status).toBe(400);
    const badIdErr = ApiErrorResponseSchema.parse(await badIdRes.json());
    expect(badIdErr.error.code).toBe("INVALID_ID");

    // Pause then delete Alice's bill
    const patchRes = await app.request(
      `/api/recurring-bills/${created.bill.id}`,
      {
        method: "PATCH",
        headers: {
          Origin: ORIGIN,
          Cookie: alice.cookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "paused" }),
      },
    );
    expect(patchRes.status).toBe(200);
    expect(
      RecurringBillResponseSchema.parse(await patchRes.json()).bill.status,
    ).toBe("paused");

    const listRes = await app.request("/api/recurring-bills", {
      headers: { Cookie: alice.cookie },
    });
    expect(listRes.status).toBe(200);
    expect(
      RecurringBillsListResponseSchema.parse(await listRes.json()).bills,
    ).toHaveLength(1);

    const delRes = await app.request(
      `/api/recurring-bills/${created.bill.id}`,
      {
        method: "DELETE",
        headers: { Origin: ORIGIN, Cookie: alice.cookie },
      },
    );
    expect(delRes.status).toBe(200);
  });

  it("decrements installments atomically with month-end clamping and creates expense transactions", async () => {
    const { app, registerAndGetCookie, seedAccount, transactions } =
      createHarness();
    const alice = await registerAndGetCookie("installment@example.com");
    const acc = seedAccount(alice.userId, { name: "Main Bank" });

    const createRes = await app.request("/api/recurring-bills", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountId: acc.id,
        name: "Phone Plan",
        amountMinor: 250_000,
        dueDay: 31,
        nextDueDate: "2027-01-31",
        remainingInstallments: 2,
      }),
    });
    const billId = RecurringBillResponseSchema.parse(await createRes.json()).bill
      .id;

    // Payment 1: 2 -> 1, 2027-01-31 -> 2027-02-28
    const pay1Res = await app.request(`/api/recurring-bills/${billId}/pay`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ paidOn: "2027-01-30" }),
    });
    expect(pay1Res.status).toBe(200);
    const pay1 = PayRecurringBillResponseSchema.parse(await pay1Res.json());
    expect(pay1.bill.remainingInstallments).toBe(1);
    expect(pay1.bill.status).toBe("active");
    expect(pay1.bill.nextDueDate).toBe("2027-02-28");
    expect(pay1.transaction?.type).toBe("expense");
    expect(pay1.transaction?.amountMinor).toBe(250_000);
    expect(pay1.transaction?.note).toBe("Bill payment: Phone Plan");

    // Payment 2: 1 -> 0, status -> completed
    const pay2Res = await app.request(`/api/recurring-bills/${billId}/pay`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ paidOn: "2027-02-28" }),
    });
    expect(pay2Res.status).toBe(200);
    const pay2 = PayRecurringBillResponseSchema.parse(await pay2Res.json());
    expect(pay2.bill.remainingInstallments).toBe(0);
    expect(pay2.bill.status).toBe("completed");
    expect(pay2.bill.nextDueDate).toBe("2027-02-28");

    // Paying again returns 409 BILL_NOT_ACTIVE
    const pay3Res = await app.request(`/api/recurring-bills/${billId}/pay`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(pay3Res.status).toBe(409);
    const err = ApiErrorResponseSchema.parse(await pay3Res.json());
    expect(err.error.code).toBe("BILL_NOT_ACTIVE");
    expect(transactions.size).toBe(2);
  });

  it("handles account-less bills cleanly when paying with or without recording a transaction", async () => {
    const { app, registerAndGetCookie, transactions } = createHarness();
    const alice = await registerAndGetCookie("noacc@example.com");

    const createRes = await app.request("/api/recurring-bills", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "Rent",
        amountMinor: 1_200_000,
        nextDueDate: "2027-01-01",
      }),
    });
    const billId = RecurringBillResponseSchema.parse(await createRes.json()).bill
      .id;

    // Missing account when recordTransaction is true -> 400
    const failRes = await app.request(`/api/recurring-bills/${billId}/pay`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ recordTransaction: true }),
    });
    expect(failRes.status).toBe(400);
    expect(ApiErrorResponseSchema.parse(await failRes.json()).error.code).toBe(
      "ACCOUNT_REQUIRED",
    );

    // Succeeds when recordTransaction is false
    const okRes = await app.request(`/api/recurring-bills/${billId}/pay`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ recordTransaction: false }),
    });
    expect(okRes.status).toBe(200);
    const paid = PayRecurringBillResponseSchema.parse(await okRes.json());
    expect(paid.transaction).toBeNull();
    expect(paid.bill.nextDueDate).toBe("2027-02-01");
    expect(transactions.size).toBe(0);
  });

  it("computes Safe-to-Spend, multi-currency exclusions, and 6-month transfer-free cashflow history", async () => {
    const { app, registerAndGetCookie, seedAccount, seedTransaction } =
      createHarness();
    const alice = await registerAndGetCookie("dash@example.com");

    const phpWallet = seedAccount(alice.userId, {
      name: "GCash",
      currency: "PHP",
      openingBalanceMinor: 2_000_000, // ₱20,000.00
      isLiquid: true,
    });
    const phpSavings = seedAccount(alice.userId, {
      name: "Time Deposit",
      type: "savings",
      currency: "PHP",
      openingBalanceMinor: 5_000_000,
      isLiquid: false,
    });
    const usdWallet = seedAccount(alice.userId, {
      name: "Wise USD",
      currency: "USD",
      openingBalanceMinor: 15_000, // $150.00
      isLiquid: true,
    });

    // Primary currency cashflow + paired transfer (excluded from income/expense)
    seedTransaction({
      userId: alice.userId,
      accountId: phpWallet.id,
      type: "income",
      amountMinor: 1_000_000,
      occurredOn: "2026-12-15",
    });
    seedTransaction({
      userId: alice.userId,
      accountId: phpWallet.id,
      type: "expense",
      amountMinor: 300_000,
      occurredOn: "2026-12-20",
    });
    const pairId = randomUUID();
    seedTransaction({
      userId: alice.userId,
      accountId: phpWallet.id,
      type: "transfer_out",
      amountMinor: 200_000,
      occurredOn: "2026-12-21",
      transferPairId: pairId,
    });
    seedTransaction({
      userId: alice.userId,
      accountId: phpSavings.id,
      type: "transfer_in",
      amountMinor: 200_000,
      occurredOn: "2026-12-21",
      transferPairId: pairId,
    });
    // Foreign currency income must not mix into PHP cashflow history
    seedTransaction({
      userId: alice.userId,
      accountId: usdWallet.id,
      type: "income",
      amountMinor: 50_000,
      occurredOn: "2026-12-18",
    });

    // Overdue bill (included in Safe-to-Spend)
    await app.request("/api/recurring-bills", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountId: phpWallet.id,
        name: "Water",
        amountMinor: 50_000,
        nextDueDate: "2026-12-25",
      }),
    });
    // Due strictly before payday (2027-01-15)
    await app.request("/api/recurring-bills", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountId: phpWallet.id,
        name: "Electric",
        amountMinor: 250_000,
        nextDueDate: "2027-01-10",
      }),
    });
    // Due ON payday (excluded from reservation)
    await app.request("/api/recurring-bills", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountId: phpWallet.id,
        name: "Internet",
        amountMinor: 169_900,
        nextDueDate: "2027-01-15",
      }),
    });

    const res = await app.request(
      "/api/dashboard/summary?month=2026-12&asOf=2026-12-27",
      { headers: { Cookie: alice.cookie } },
    );
    expect(res.status).toBe(200);
    const summary = DashboardSummaryResponseSchema.parse(await res.json());

    // phpWallet balance = 2,000,000 + 1,000,000 - 300,000 - 200,000 = 2,500,000
    expect(summary.safeToSpend.liquidBalanceMinor).toBe(2_500_000);
    // reserved = 50,000 (overdue) + 250,000 (before payday) = 300,000
    expect(summary.safeToSpend.reservedBillsMinor).toBe(300_000);
    expect(summary.safeToSpend.safeToSpendMinor).toBe(2_200_000);
    expect(summary.safeToSpend.dueBillsCount).toBe(2);
    expect(summary.daysUntilPayday).toBe(19);

    // USD wallet excluded and reported transparently
    expect(summary.excludedLiquidCurrencies).toEqual([
      { currency: "USD", balanceMinor: 65_000 },
    ]);

    expect(summary.upcomingBills).toHaveLength(3);
    expect(summary.upcomingBills[0]?.daysUntilDue).toBe(-2);
    expect(summary.upcomingBills[0]?.isDueBeforePayday).toBe(true);
    expect(summary.upcomingBills[2]?.isDueBeforePayday).toBe(false);

    // 6-month history ends at 2026-12 and excludes transfers + USD
    expect(summary.cashflowHistory).toHaveLength(6);
    expect(summary.cashflowHistory[0]?.month).toBe("2026-07");
    expect(summary.cashflow.month).toBe("2026-12");
    expect(summary.cashflow.incomeMinor).toBe(1_000_000);
    expect(summary.cashflow.expenseMinor).toBe(300_000);
    expect(summary.cashflow.netCashflowMinor).toBe(700_000);
  });

  it("rejects recording a bill payment from an account with a mismatched currency", async () => {
    const { app, registerAndGetCookie, seedAccount, transactions } =
      createHarness();
    const alice = await registerAndGetCookie("fx-bill@example.com");
    const usdAcc = seedAccount(alice.userId, {
      name: "Wise USD",
      currency: "USD",
      openingBalanceMinor: 50_000,
    });

    const createRes = await app.request("/api/recurring-bills", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "Internet",
        amountMinor: 169_900,
        nextDueDate: "2027-01-05",
      }),
    });
    const billId = RecurringBillResponseSchema.parse(await createRes.json()).bill
      .id;

    const payRes = await app.request(`/api/recurring-bills/${billId}/pay`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountId: usdAcc.id,
        recordTransaction: true,
      }),
    });
    expect(payRes.status).toBe(400);
    expect(ApiErrorResponseSchema.parse(await payRes.json()).error.code).toBe(
      "CURRENCY_MISMATCH",
    );
    expect(transactions.size).toBe(0);
  });

  it("attaches optional expense categoryId when paying a bill and rejects income categories", async () => {
    const { app, registerAndGetCookie, seedAccount, seedCategory } =
      createHarness();
    const alice = await registerAndGetCookie("cat-bill@example.com");
    const phpAcc = seedAccount(alice.userId, {
      name: "GCash",
      currency: "PHP",
      openingBalanceMinor: 500_000,
    });
    const expenseCat = seedCategory(alice.userId, {
      name: "Bills & Utilities",
      kind: "expense",
    });
    const incomeCat = seedCategory(alice.userId, {
      name: "Salary",
      kind: "income",
    });

    const createRes = await app.request("/api/recurring-bills", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "Electricity",
        amountMinor: 250_000,
        nextDueDate: "2027-01-05",
      }),
    });
    const billId = RecurringBillResponseSchema.parse(await createRes.json()).bill
      .id;

    // Income category rejected
    const badRes = await app.request(`/api/recurring-bills/${billId}/pay`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountId: phpAcc.id,
        categoryId: incomeCat.id,
        recordTransaction: true,
      }),
    });
    expect(badRes.status).toBe(400);
    expect(ApiErrorResponseSchema.parse(await badRes.json()).error.code).toBe(
      "CATEGORY_KIND_MISMATCH",
    );

    // Expense category accepted and persisted on ledger transaction
    const okRes = await app.request(`/api/recurring-bills/${billId}/pay`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountId: phpAcc.id,
        categoryId: expenseCat.id,
        recordTransaction: true,
      }),
    });
    expect(okRes.status).toBe(200);
    const paid = PayRecurringBillResponseSchema.parse(await okRes.json());
    expect(paid.transaction?.categoryId).toBe(expenseCat.id);
    expect(paid.transaction?.categoryName).toBe("Bills & Utilities");
  });

  it("isolates foreign-currency recurring bills from defaultCurrency Safe-to-Spend and allows matching-currency payment", async () => {
    const { app, registerAndGetCookie, seedAccount } = createHarness();
    const alice = await registerAndGetCookie("multi-fx-bill@example.com");
    seedAccount(alice.userId, {
      name: "BPI PHP",
      currency: "PHP",
      openingBalanceMinor: 500_000,
    });
    const usdAcc = seedAccount(alice.userId, {
      name: "Wise USD",
      currency: "USD",
      openingBalanceMinor: 20_000,
    });

    const usdBillRes = await app.request("/api/recurring-bills", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountId: usdAcc.id,
        name: "Cloud Hosting",
        currency: "USD",
        amountMinor: 2_000,
        nextDueDate: "2027-01-05",
      }),
    });
    expect(usdBillRes.status).toBe(201);
    const usdBill = RecurringBillResponseSchema.parse(await usdBillRes.json()).bill;
    expect(usdBill.currency).toBe("USD");

    const summaryRes = await app.request(
      "/api/dashboard/summary?month=2026-12&asOf=2026-12-27",
      { headers: { Cookie: alice.cookie } },
    );
    expect(summaryRes.status).toBe(200);
    const summary = DashboardSummaryResponseSchema.parse(await summaryRes.json());
    expect(summary.safeToSpend.reservedBillsMinor).toBe(0);
    expect(summary.safeToSpend.safeToSpendMinor).toBe(500_000);
    expect(
      summary.upcomingBills.find((b) => b.id === usdBill.id)?.isDueBeforePayday,
    ).toBe(false);

    const payUsdRes = await app.request(`/api/recurring-bills/${usdBill.id}/pay`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountId: usdAcc.id,
        recordTransaction: true,
      }),
    });
    expect(payUsdRes.status).toBe(200);
    const paidUsd = PayRecurringBillResponseSchema.parse(await payUsdRes.json());
    expect(paidUsd.transaction?.accountCurrency).toBe("USD");
  });
});
