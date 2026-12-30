import { randomUUID } from "node:crypto";
import {
  AccountResponseSchema,
  AccountsListResponseSchema,
  ApiErrorResponseSchema,
  CategoriesListResponseSchema,
  CategoryResponseSchema,
  TransactionResponseSchema,
  TransactionsListResponseSchema,
  TransferResponseSchema,
  calculateAccountBalance,
  calculateMonthlyCashflow,
  type Account,
  type Category,
  type Transaction,
} from "@finance-tracker/shared";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import type { AuthRepository, UserRecord } from "../lib/auth-types.js";
import { deriveEncryptionKey } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { LedgerRepository } from "../lib/ledger-types.js";
import type { Logger } from "../lib/logger.js";

const ORIGIN = "http://localhost:5173";
const KEY = deriveEncryptionKey("test-totp-key-that-is-at-least-32-chars-long");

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

  const toTransaction = (t: (typeof transactions extends Map<string, infer V> ? V : never)): Transaction => {
    const acc = accounts.get(t.accountId);
    const cat = t.categoryId ? categories.get(t.categoryId) : undefined;
    return {
      id: t.id,
      accountId: t.accountId,
      accountName: acc?.name ?? "Unknown",
      accountCurrency: acc?.currency ?? "PHP",
      categoryId: t.categoryId,
      categoryName: cat?.name ?? null,
      type: t.type,
      amountMinor: t.amountMinor,
      occurredOn: t.occurredOn,
      note: t.note,
      transferPairId: t.transferPairId,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };
  };

  const authRepo: AuthRepository = {
    async createUser({ email, passwordHash }) {
      const nowIso = new Date().toISOString();
      const user: UserRecord = {
        id: randomUUID(),
        email,
        passwordHash,
        defaultCurrency: "PHP",
        payCycleNextDate: null,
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
      for (const existing of users.values()) {
        if (existing.email.toLowerCase() === normalized) {
          return { user: existing, isNew: false };
        }
      }
      const nowIso = new Date().toISOString();
      const user: UserRecord = {
        id: randomUUID(),
        email: normalized,
        passwordHash: null,
        defaultCurrency: "PHP",
        payCycleNextDate: null,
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
      const s = sessions.get(idHash);
      if (!s) return null;
      const user = users.get(s.userId);
      if (!user) return null;
      return { sessionIdHash: idHash, expiresAt: s.expiresAt, user };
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

  const ledgerRepo: LedgerRepository = {
    async listAccounts(userId) {
      return [...accounts.values()]
        .filter((a) => a.userId === userId)
        .map(computeAccount);
    },
    async findAccountById(userId, accountId) {
      const row = accounts.get(accountId);
      return row && row.userId === userId ? computeAccount(row) : null;
    },
    async createAccount(input) {
      const nowIso = new Date().toISOString();
      const row = {
        id: randomUUID(),
        userId: input.userId,
        name: input.name,
        type: input.type,
        currency: input.currency,
        openingBalanceMinor: input.openingBalanceMinor,
        currentBalanceMinor: input.openingBalanceMinor,
        isLiquid: input.isLiquid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      accounts.set(row.id, row);
      return computeAccount(row);
    },
    async updateAccount(input) {
      const row = accounts.get(input.accountId);
      if (!row || row.userId !== input.userId) return null;
      if (input.name !== undefined) row.name = input.name;
      if (input.type !== undefined) row.type = input.type;
      if (input.openingBalanceMinor !== undefined) {
        row.openingBalanceMinor = input.openingBalanceMinor;
      }
      if (input.isLiquid !== undefined) row.isLiquid = input.isLiquid;
      row.updatedAt = new Date().toISOString();
      return computeAccount(row);
    },
    async deleteAccount(userId, accountId) {
      const row = accounts.get(accountId);
      if (!row || row.userId !== userId) return false;
      const pairIds = new Set<string>();
      for (const tx of transactions.values()) {
        if (tx.userId === userId && tx.accountId === accountId && tx.transferPairId) {
          pairIds.add(tx.transferPairId);
        }
      }
      for (const [id, tx] of transactions.entries()) {
        if (
          tx.userId === userId &&
          (tx.accountId === accountId ||
            (tx.transferPairId !== null && pairIds.has(tx.transferPairId)))
        ) {
          transactions.delete(id);
        }
      }
      accounts.delete(accountId);
      return true;
    },
    async listCategories(userId) {
      return [...categories.values()]
        .filter((c) => c.userId === userId)
        .map(({ id, name, kind }) => ({ id, name, kind }));
    },
    async findCategoryById(userId, categoryId) {
      const row = categories.get(categoryId);
      return row && row.userId === userId
        ? { id: row.id, name: row.name, kind: row.kind }
        : null;
    },
    async createCategory(input) {
      const dup = [...categories.values()].find(
        (c) =>
          c.userId === input.userId &&
          c.kind === input.kind &&
          c.name.toLowerCase() === input.name.toLowerCase(),
      );
      if (dup) {
        throw new AppError({
          statusCode: 409,
          code: "CATEGORY_EXISTS",
          message: "A category with that name already exists.",
        });
      }
      const row = { id: randomUUID(), ...input };
      categories.set(row.id, row);
      return { id: row.id, name: row.name, kind: row.kind };
    },
    async updateCategory(input) {
      const row = categories.get(input.categoryId);
      if (!row || row.userId !== input.userId) return null;
      if (input.kind !== undefined && input.kind !== row.kind) {
        const inUse = [...transactions.values()].some(
          (tx) => tx.userId === input.userId && tx.categoryId === row.id,
        );
        if (inUse) {
          throw new AppError({
            statusCode: 409,
            code: "CATEGORY_IN_USE",
            message: "Cannot change category kind while it is used by existing transactions or budgets.",
          });
        }
      }
      if (input.name !== undefined) row.name = input.name;
      if (input.kind !== undefined) row.kind = input.kind;
      return { id: row.id, name: row.name, kind: row.kind };
    },
    async deleteCategory(userId, categoryId) {
      const row = categories.get(categoryId);
      if (!row || row.userId !== userId) return false;
      categories.delete(categoryId);
      return true;
    },
    async listTransactions(input) {
      const filtered = [...transactions.values()].filter((t) => {
        if (t.userId !== input.userId) return false;
        if (input.accountId && t.accountId !== input.accountId) return false;
        if (input.month && !t.occurredOn.startsWith(`${input.month}-`)) {
          return false;
        }
        if (input.type && t.type !== input.type) return false;
        return true;
      });
      const summary = input.month
        ? calculateMonthlyCashflow(filtered, input.month)
        : filtered.reduce(
            (acc, t) => {
              if (t.type === "income") acc.incomeMinor += t.amountMinor;
              if (t.type === "expense") acc.expenseMinor += t.amountMinor;
              if (t.type === "adjustment") acc.adjustmentMinor += t.amountMinor;
              acc.netCashflowMinor =
                acc.incomeMinor - acc.expenseMinor + acc.adjustmentMinor;
              return acc;
            },
            {
              incomeMinor: 0,
              expenseMinor: 0,
              adjustmentMinor: 0,
              netCashflowMinor: 0,
            },
          );
      const page = filtered.slice(input.offset, input.offset + input.limit);
      return {
        transactions: page.map(toTransaction),
        totalCount: filtered.length,
        hasMore: input.offset + page.length < filtered.length,
        summary: {
          incomeMinor: summary.incomeMinor,
          expenseMinor: summary.expenseMinor,
          adjustmentMinor: summary.adjustmentMinor,
          netCashflowMinor: summary.netCashflowMinor,
        },
      };
    },
    async createTransaction(input) {
      const acc = accounts.get(input.accountId);
      if (!acc || acc.userId !== input.userId) {
        throw new AppError({
          statusCode: 404,
          code: "ACCOUNT_NOT_FOUND",
          message: "Account not found.",
        });
      }
      const nowIso = new Date().toISOString();
      const row = {
        id: randomUUID(),
        ...input,
        transferPairId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      transactions.set(row.id, row);
      return toTransaction(row);
    },
    async createTransfer(input) {
      const from = accounts.get(input.fromAccountId);
      const to = accounts.get(input.toAccountId);
      if (!from || from.userId !== input.userId || !to || to.userId !== input.userId) {
        throw new AppError({
          statusCode: 404,
          code: "ACCOUNT_NOT_FOUND",
          message: "Both transfer accounts must belong to your profile.",
        });
      }
      if (from.currency !== to.currency) {
        throw new AppError({
          statusCode: 400,
          code: "CURRENCY_MISMATCH",
          message: "Transfers must be between accounts using the same currency.",
        });
      }
      const nowIso = new Date().toISOString();
      const transferPairId = randomUUID();
      const outRow = {
        id: randomUUID(),
        userId: input.userId,
        accountId: from.id,
        categoryId: null,
        type: "transfer_out" as const,
        amountMinor: input.amountMinor,
        occurredOn: input.occurredOn,
        note: input.note,
        transferPairId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const inRow = {
        id: randomUUID(),
        userId: input.userId,
        accountId: to.id,
        categoryId: null,
        type: "transfer_in" as const,
        amountMinor: input.amountMinor,
        occurredOn: input.occurredOn,
        note: input.note,
        transferPairId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      transactions.set(outRow.id, outRow);
      transactions.set(inRow.id, inRow);
      return {
        transferPairId,
        outgoing: toTransaction(outRow),
        incoming: toTransaction(inRow),
      };
    },
    async updateTransaction(input) {
      const row = transactions.get(input.transactionId);
      if (!row || row.userId !== input.userId) return null;
      if (row.transferPairId) {
        for (const item of transactions.values()) {
          if (item.userId === input.userId && item.transferPairId === row.transferPairId) {
            if (input.amountMinor !== undefined) item.amountMinor = input.amountMinor;
            if (input.occurredOn !== undefined) item.occurredOn = input.occurredOn;
            if (input.note !== undefined) item.note = input.note;
          }
        }
      } else {
        if (input.amountMinor !== undefined) row.amountMinor = input.amountMinor;
        if (input.occurredOn !== undefined) row.occurredOn = input.occurredOn;
        if (input.note !== undefined) row.note = input.note;
        if (input.type !== undefined) row.type = input.type;
        if (input.accountId !== undefined) row.accountId = input.accountId;
        if (input.categoryId !== undefined) row.categoryId = input.categoryId;
      }
      row.updatedAt = new Date().toISOString();
      return toTransaction(row);
    },
    async deleteTransaction(userId, transactionId) {
      const row = transactions.get(transactionId);
      if (!row || row.userId !== userId) return false;
      if (row.transferPairId) {
        for (const [id, item] of transactions.entries()) {
          if (item.userId === userId && item.transferPairId === row.transferPairId) {
            transactions.delete(id);
          }
        }
      } else {
        transactions.delete(transactionId);
      }
      return true;
    },
  };

  const app = createApp({
    checkDatabase: async () => ({ status: "connected", latencyMs: 2 }),
    logger: createTestLogger(),
    auth: {
      authRepo,
      ledgerRepo,
      frontendOrigin: ORIGIN,
      cookieSecure: false,
      sessionTtlHours: 168,
      totpEncryptionKey: KEY,
    },
  });

  return { app };
}

async function registerCookie(app: ReturnType<typeof createApp>, email: string) {
  const res = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ email, password: "ledger-test-passphrase" }),
  });
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

describe("ledger routes (accounts, categories, transactions, paired transfers)", () => {
  it("tracks paired transfers without skewing cashflow and enforces IDOR isolation", async () => {
    const { app } = createHarness();
    const userA = await registerCookie(app, "a@example.com");
    const userB = await registerCookie(app, "b@example.com");

    const acc1 = AccountResponseSchema.parse(
      await (
        await app.request("/api/accounts", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: ORIGIN,
            Cookie: userA,
          },
          body: JSON.stringify({
            name: "BPI",
            type: "bank",
            currency: "PHP",
            openingBalanceMinor: 100_000,
          }),
        })
      ).json(),
    ).account;

    const acc2 = AccountResponseSchema.parse(
      await (
        await app.request("/api/accounts", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: ORIGIN,
            Cookie: userA,
          },
          body: JSON.stringify({
            name: "GCash",
            type: "e_wallet",
            currency: "PHP",
            openingBalanceMinor: 20_000,
          }),
        })
      ).json(),
    ).account;

    const usdAcc = AccountResponseSchema.parse(
      await (
        await app.request("/api/accounts", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: ORIGIN,
            Cookie: userA,
          },
          body: JSON.stringify({
            name: "USD Savings",
            type: "savings",
            currency: "USD",
            openingBalanceMinor: 10_000,
          }),
        })
      ).json(),
    ).account;

    // Cross-currency transfer rejected
    const badTransfer = await app.request("/api/transactions/transfer", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: userA,
      },
      body: JSON.stringify({
        fromAccountId: acc1.id,
        toAccountId: usdAcc.id,
        amountMinor: 10_000,
        occurredOn: "2027-01-10",
      }),
    });
    expect(badTransfer.status).toBe(400);
    expect(ApiErrorResponseSchema.parse(await badTransfer.json()).error.code).toBe(
      "CURRENCY_MISMATCH",
    );

    // Paired transfer
    const transferRes = await app.request("/api/transactions/transfer", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: userA,
      },
      body: JSON.stringify({
        fromAccountId: acc1.id,
        toAccountId: acc2.id,
        amountMinor: 25_000,
        occurredOn: "2027-01-10",
        note: "Top up GCash",
      }),
    });
    expect(transferRes.status).toBe(201);
    const transfer = TransferResponseSchema.parse(await transferRes.json());
    expect(transfer.outgoing.type).toBe("transfer_out");
    expect(transfer.incoming.type).toBe("transfer_in");
    expect(transfer.outgoing.transferPairId).toBe(transfer.incoming.transferPairId);

    // Income + Expense
    const cat = CategoryResponseSchema.parse(
      await (
        await app.request("/api/categories", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: ORIGIN,
            Cookie: userA,
          },
          body: JSON.stringify({ name: "Groceries", kind: "expense" }),
        })
      ).json(),
    ).category;

    const catsRes = await app.request("/api/categories", {
      headers: { Cookie: userA },
    });
    expect(
      CategoriesListResponseSchema.parse(await catsRes.json()).categories,
    ).toHaveLength(1);

    const tx = TransactionResponseSchema.parse(
      await (
        await app.request("/api/transactions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: ORIGIN,
            Cookie: userA,
          },
          body: JSON.stringify({
            accountId: acc2.id,
            categoryId: cat.id,
            type: "expense",
            amountMinor: 5_000,
            occurredOn: "2027-01-11",
            note: "Market",
          }),
        })
      ).json(),
    ).transaction;

    // Balances reflect transfer + expense
    const listAccs = AccountsListResponseSchema.parse(
      await (
        await app.request("/api/accounts", { headers: { Cookie: userA } })
      ).json(),
    ).accounts;
    expect(listAccs.find((a) => a.id === acc1.id)?.currentBalanceMinor).toBe(
      75_000,
    );
    expect(listAccs.find((a) => a.id === acc2.id)?.currentBalanceMinor).toBe(
      40_000,
    );

    // Monthly cashflow excludes transfers
    const txList = TransactionsListResponseSchema.parse(
      await (
        await app.request("/api/transactions?month=2027-01", {
          headers: { Cookie: userA },
        })
      ).json(),
    );
    expect(txList.transactions).toHaveLength(3);
    expect(txList.summary).toEqual({
      incomeMinor: 0,
      expenseMinor: 5_000,
      adjustmentMinor: 0,
      netCashflowMinor: -5_000,
    });

    // IDOR: userB cannot see or delete userA's account/transaction
    const idorAcc = await app.request(`/api/accounts/${acc1.id}`, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: userB },
    });
    expect(idorAcc.status).toBe(404);

    const idorTx = await app.request(`/api/transactions/${tx.id}`, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: userB },
    });
    expect(idorTx.status).toBe(404);

    // Deleting one leg of a transfer deletes BOTH legs
    const delTransfer = await app.request(
      `/api/transactions/${transfer.outgoing.id}`,
      {
        method: "DELETE",
        headers: { Origin: ORIGIN, Cookie: userA },
      },
    );
    expect(delTransfer.status).toBe(200);

    const afterDel = TransactionsListResponseSchema.parse(
      await (
        await app.request("/api/transactions?month=2027-01", {
          headers: { Cookie: userA },
        })
      ).json(),
    );
    expect(afterDel.transactions).toHaveLength(1);
    expect(afterDel.totalCount).toBe(1);
    expect(afterDel.hasMore).toBe(false);
    expect(afterDel.transactions[0]?.id).toBe(tx.id);

    // Changing kind of a category in use returns 409 CATEGORY_IN_USE
    const badCatUpdate = await app.request(`/api/categories/${cat.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: userA,
      },
      body: JSON.stringify({ kind: "income" }),
    });
    expect(badCatUpdate.status).toBe(409);
    expect(
      ApiErrorResponseSchema.parse(await badCatUpdate.json()).error.code,
    ).toBe("CATEGORY_IN_USE");

    // Deleting an account also deletes counterparty transfer legs
    const transfer2Res = await app.request("/api/transactions/transfer", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: userA,
      },
      body: JSON.stringify({
        fromAccountId: acc1.id,
        toAccountId: acc2.id,
        amountMinor: 10_000,
        occurredOn: "2027-01-12",
        note: "Second transfer",
      }),
    });
    expect(transfer2Res.status).toBe(201);

    const delAcc1 = await app.request(`/api/accounts/${acc1.id}`, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: userA },
    });
    expect(delAcc1.status).toBe(200);

    const afterAccDel = TransactionsListResponseSchema.parse(
      await (
        await app.request("/api/transactions?month=2027-01", {
          headers: { Cookie: userA },
        })
      ).json(),
    );
    expect(afterAccDel.totalCount).toBe(1);
    expect(afterAccDel.transactions).toHaveLength(1);
    expect(afterAccDel.transactions[0]?.id).toBe(tx.id);
  });
});
