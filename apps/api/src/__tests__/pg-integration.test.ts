import { randomUUID } from "node:crypto";
import {
  AccountResponseSchema,
  ApiErrorResponseSchema,
  BudgetResponseSchema,
  BudgetsListResponseSchema,
  CategoryResponseSchema,
  DashboardSummaryResponseSchema,
  ExportJsonResponseSchema,
  HealthResponseSchema,
  LoginResponseSchema,
  MeResponseSchema,
  OnboardingCompleteResponseSchema,
  PayRecurringBillResponseSchema,
  RecurringBillResponseSchema,
  TransactionsListResponseSchema,
} from "@finance-tracker/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { createPgAuthRepository } from "../db/auth-repository.js";
import { createPgDashboardRepository } from "../db/dashboard-repository.js";
import { createPgLedgerRepository } from "../db/ledger-repository.js";
import { createPgOnboardingRepository } from "../db/onboarding-repository.js";
import {
  checkDatabaseHealth,
  createDatabasePool,
  type DatabasePool,
} from "../db/pool.js";
import { createPgSlice5Repository } from "../db/slice5-repository.js";
import { deriveEncryptionKey } from "../lib/crypto.js";
import type { Logger } from "../lib/logger.js";

const INTEGRATION_DATABASE_URL = process.env.INTEGRATION_DATABASE_URL;
const ORIGIN = "http://localhost:5173";

function createSilentLogger(): Logger {
  return {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  };
}

function extractSessionCookie(response: Response): string {
  const setCookie = response.headers.get("set-cookie") ?? "";
  const cookiePair = setCookie.split(";")[0]?.trim() ?? "";
  if (!cookiePair.startsWith("ft_session=")) {
    throw new Error("Expected ft_session cookie in Set-Cookie header");
  }
  return cookiePair;
}

describe.skipIf(!INTEGRATION_DATABASE_URL)(
  "PostgreSQL integration (auth, oauth, onboarding, ledger, bills, budgets, export)",
  () => {
    let pool: DatabasePool;
    let app: ReturnType<typeof createApp>;
    const testEmail = `ci-integration-${randomUUID()}@example.test`;
    const googleTestEmail = `ci-google-${randomUUID()}@example.test`;
    const testPassword = "correct horse battery staple 42";
    let sessionCookie = "";

    beforeAll(() => {
      if (!INTEGRATION_DATABASE_URL) {
        return;
      }
      pool = createDatabasePool({
        DATABASE_URL: INTEGRATION_DATABASE_URL,
        DATABASE_SSL: process.env.DATABASE_SSL === "true",
        DATABASE_SSL_REJECT_UNAUTHORIZED: false,
        DATABASE_CA_CERT: undefined,
      });

      app = createApp({
        checkDatabase: () => checkDatabaseHealth(pool),
        logger: createSilentLogger(),
        auth: {
          authRepo: createPgAuthRepository(pool),
          onboardingRepo: createPgOnboardingRepository(pool),
          ledgerRepo: createPgLedgerRepository(pool),
          dashboardRepo: createPgDashboardRepository(pool),
          slice5Repo: createPgSlice5Repository(pool),
          frontendOrigin: ORIGIN,
          cookieSecure: false,
          sessionTtlHours: 24,
          totpEncryptionKey: deriveEncryptionKey(
            "ci-integration-test-key-at-least-32-chars",
          ),
          rateLimitMax: {
            register: 20,
            login: 20,
            twoFactor: 20,
          },
        },
      });
    });

    afterAll(async () => {
      if (!pool) {
        return;
      }
      try {
        await pool.query(
          "DELETE FROM users WHERE lower(email) IN (lower($1), lower($2))",
          [testEmail, googleTestEmail],
        );
      } finally {
        await pool.end();
      }
    });

    it("reports connected database health via SELECT 1", async () => {
      const response = await app.request("/api/health");
      expect(response.status).toBe(200);
      const body = HealthResponseSchema.parse(await response.json());
      expect(body.status).toBe("ok");
      expect(body.database.status).toBe("connected");
    });

    it("registers a user, reads /api/me, updates profile, completes onboarding transactionally, and blocks replay", async () => {
      // 1. Register
      const regRes = await app.request("/api/auth/register", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: testEmail,
          password: testPassword,
        }),
      });
      expect(regRes.status).toBe(201);
      sessionCookie = extractSessionCookie(regRes);
      const regBody = MeResponseSchema.parse(await regRes.json());
      expect(regBody.user.email).toBe(testEmail.toLowerCase());
      expect(regBody.needsOnboarding).toBe(true);

      // 2. Fetch /api/me
      const meRes = await app.request("/api/me", {
        headers: { Cookie: sessionCookie },
      });
      expect(meRes.status).toBe(200);
      const meBody = MeResponseSchema.parse(await meRes.json());
      expect(meBody.needsOnboarding).toBe(true);

      // 3. Update profile preferences before onboarding
      const patchRes = await app.request("/api/me", {
        method: "PATCH",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          defaultCurrency: "USD",
          payCycleNextDate: "2027-01-15",
        }),
      });
      expect(patchRes.status).toBe(200);
      const patchBody = MeResponseSchema.parse(await patchRes.json());
      expect(patchBody.user.defaultCurrency).toBe("USD");
      expect(patchBody.user.payCycleNextDate).toBe("2027-01-15");

      // 4. Complete onboarding in a real DB transaction
      const onboardPayload = {
        defaultCurrency: "PHP",
        payCycleNextDate: "2027-01-15",
        account: {
          name: "Main Wallet",
          type: "e_wallet",
          openingBalanceMinor: 4_250_000,
          isLiquid: true,
        },
        recurringBill: {
          name: "Apartment Rent",
          amountMinor: 1_400_000,
          nextDueDate: "2027-01-05",
          remainingInstallments: null,
        },
      };

      const onboardRes = await app.request("/api/onboarding/complete", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(onboardPayload),
      });
      expect(onboardRes.status).toBe(200);
      const onboardBody = OnboardingCompleteResponseSchema.parse(
        await onboardRes.json(),
      );
      expect(onboardBody.needsOnboarding).toBe(false);
      expect(onboardBody.user.defaultCurrency).toBe("PHP");
      expect(onboardBody.account.openingBalanceMinor).toBe(4_250_000);
      expect(onboardBody.recurringBill?.amountMinor).toBe(1_400_000);

      // 5. Reject replay with 409 ONBOARDING_ALREADY_COMPLETED
      const replayRes = await app.request("/api/onboarding/complete", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(onboardPayload),
      });
      expect(replayRes.status).toBe(409);
      const replayErr = ApiErrorResponseSchema.parse(await replayRes.json());
      expect(replayErr.error.code).toBe("ONBOARDING_ALREADY_COMPLETED");

      // 6. Verify Safe-to-Spend math against real SQL rows
      const dashRes = await app.request(
        "/api/dashboard/summary?month=2027-01&asOf=2027-01-01",
        {
          headers: { Cookie: sessionCookie },
        },
      );
      expect(dashRes.status).toBe(200);
      const dashBody = DashboardSummaryResponseSchema.parse(
        await dashRes.json(),
      );
      expect(dashBody.safeToSpend.liquidBalanceMinor).toBe(4_250_000);
      expect(dashBody.safeToSpend.reservedBillsMinor).toBe(1_400_000);
      expect(dashBody.safeToSpend.safeToSpendMinor).toBe(2_850_000);
      expect(dashBody.safeToSpend.dueBillsCount).toBe(1);
    });

    it("authenticates valid credentials and rejects wrong passwords against argon2id hash in Postgres", async () => {
      const badRes = await app.request("/api/auth/login", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: testEmail,
          password: "wrong-password-12345",
        }),
      });
      expect(badRes.status).toBe(401);
      const badErr = ApiErrorResponseSchema.parse(await badRes.json());
      expect(badErr.error.code).toBe("INVALID_CREDENTIALS");

      const okRes = await app.request("/api/auth/login", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: testEmail,
          password: testPassword,
        }),
      });
      expect(okRes.status).toBe(200);
      const okBody = LoginResponseSchema.parse(await okRes.json());
      expect(okBody.status).toBe("authenticated");
      if (okBody.status === "authenticated") {
        expect(okBody.needsOnboarding).toBe(false);
        expect(okBody.user.email).toBe(testEmail.toLowerCase());
      }
    });

    it("interconnects accounts, multi-currency summaries, category-tagged bill payments, budgets, Safe-to-Spend, and JSON export", async () => {
      // 1. Add a PHP account and a USD account
      const phpAccRes = await app.request("/api/accounts", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: "BPI PHP",
          type: "bank",
          currency: "PHP",
          openingBalanceMinor: 200_000,
          isLiquid: true,
        }),
      });
      expect(phpAccRes.status).toBe(201);
      const phpAcc = AccountResponseSchema.parse(await phpAccRes.json()).account;

      const usdAccRes = await app.request("/api/accounts", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: "Wise USD",
          type: "bank",
          currency: "USD",
          openingBalanceMinor: 100_000,
          isLiquid: true,
        }),
      });
      expect(usdAccRes.status).toBe(201);
      const usdAcc = AccountResponseSchema.parse(await usdAccRes.json()).account;

      // 2. Log USD expense — must NOT leak into unfiltered PHP summary
      const usdTxRes = await app.request("/api/transactions", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          accountId: usdAcc.id,
          type: "expense",
          amountMinor: 5_000,
          occurredOn: "2027-01-03",
          note: "USD Cloud hosting",
        }),
      });
      expect(usdTxRes.status).toBe(201);

      // 3. Create expense category + budget for 2027-01
      const catRes = await app.request("/api/categories", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: "Utilities", kind: "expense" }),
      });
      expect(catRes.status).toBe(201);
      const utilCat = CategoryResponseSchema.parse(await catRes.json()).category;

      const budgetRes = await app.request("/api/budgets", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          categoryId: utilCat.id,
          month: "2027-01",
          limitMinor: 300_000,
          rollover: false,
        }),
      });
      expect(budgetRes.status).toBe(201);
      expect(BudgetResponseSchema.parse(await budgetRes.json()).budget.spentMinor).toBe(0);

      // 4. Create and pay recurring bill WITH the Utilities category
      const billRes = await app.request("/api/recurring-bills", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          accountId: phpAcc.id,
          name: "Fiber Internet",
          amountMinor: 169_900,
          nextDueDate: "2027-01-06",
        }),
      });
      expect(billRes.status).toBe(201);
      const bill = RecurringBillResponseSchema.parse(await billRes.json()).bill;

      const payRes = await app.request(`/api/recurring-bills/${bill.id}/pay`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          accountId: phpAcc.id,
          categoryId: utilCat.id,
          paidOn: "2027-01-06",
          recordTransaction: true,
        }),
      });
      expect(payRes.status).toBe(200);
      const paid = PayRecurringBillResponseSchema.parse(await payRes.json());
      expect(paid.transaction?.categoryId).toBe(utilCat.id);
      expect(paid.bill.nextDueDate).toBe("2027-02-06");

      // 5. Verify Budgets reflects the categorized bill payment
      const budgetsAfterRes = await app.request("/api/budgets?month=2027-01", {
        headers: { Cookie: sessionCookie },
      });
      expect(budgetsAfterRes.status).toBe(200);
      const budgetsAfter = BudgetsListResponseSchema.parse(await budgetsAfterRes.json());
      expect(budgetsAfter.totalSpentMinor).toBe(169_900);

      // 6. Verify unfiltered /api/transactions summary excludes USD expense
      const txListRes = await app.request("/api/transactions?month=2027-01", {
        headers: { Cookie: sessionCookie },
      });
      expect(txListRes.status).toBe(200);
      const txList = TransactionsListResponseSchema.parse(await txListRes.json());
      expect(txList.transactions.some((t) => t.accountCurrency === "USD")).toBe(true);
      expect(txList.summary.expenseMinor).toBe(169_900);

      // 7. Verify account-filtered /api/transactions summary returns USD expense
      const usdListRes = await app.request(
        `/api/transactions?month=2027-01&accountId=${usdAcc.id}`,
        { headers: { Cookie: sessionCookie } },
      );
      expect(usdListRes.status).toBe(200);
      const usdList = TransactionsListResponseSchema.parse(await usdListRes.json());
      expect(usdList.summary.expenseMinor).toBe(5_000);

      // 8. Verify JSON export contains all reconciled records without secrets
      const exportRes = await app.request("/api/export/json", {
        headers: { Cookie: sessionCookie },
      });
      expect(exportRes.status).toBe(200);
      const rawExportText = await exportRes.text();
      expect(rawExportText).not.toContain("passwordHash");
      expect(rawExportText).not.toContain("totpSecret");
      const exported = ExportJsonResponseSchema.parse(JSON.parse(rawExportText));
      expect(exported.accounts).toHaveLength(3);
      expect(exported.transactions).toHaveLength(2);
      expect(exported.recurringBills).toHaveLength(2);
      expect(exported.budgets).toHaveLength(1);
    });

    it("enforces strict Google OAuth sub binding via 0003_google_oauth.sql", async () => {
      const authRepo = createPgAuthRepository(pool);
      const originalSub = `sub-${randomUUID()}`;
      const first = await authRepo.findOrCreateGoogleUser({
        providerUserId: originalSub,
        email: googleTestEmail,
      });
      expect(first.isNew).toBe(true);
      expect(first.user.passwordHash).toBeNull();

      const sameSub = await authRepo.findOrCreateGoogleUser({
        providerUserId: originalSub,
        email: googleTestEmail.toUpperCase(),
      });
      expect(sameSub.isNew).toBe(false);
      expect(sameSub.user.id).toBe(first.user.id);

      await expect(
        authRepo.findOrCreateGoogleUser({
          providerUserId: `sub-conflict-${randomUUID()}`,
          email: googleTestEmail.toUpperCase(),
        }),
      ).rejects.toMatchObject({ code: "OAUTH_IDENTITY_CONFLICT" });

      const oidRes = await pool.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM oauth_identities WHERE user_id = $1",
        [first.user.id],
      );
      expect(Number(oidRes.rows[0]?.count ?? "0")).toBe(1);
    });

    it("cleans up counterparty transfer legs on account delete and prevents TOTP step replay", async () => {
      const authRepo = createPgAuthRepository(pool);
      const ledgerRepo = createPgLedgerRepository(pool);

      const user = await authRepo.createUser({
        email: `integrity-${randomUUID()}@example.com`,
        passwordHash: "hash-not-used-for-login",
      });
      try {
        const firstStepOk = await authRepo.consumeTotpStep(user.id, 58_894_240);
        const replayStepOk = await authRepo.consumeTotpStep(user.id, 58_894_240);
        const olderStepOk = await authRepo.consumeTotpStep(user.id, 58_894_239);
        const nextStepOk = await authRepo.consumeTotpStep(user.id, 58_894_241);
        expect(firstStepOk).toBe(true);
        expect(replayStepOk).toBe(false);
        expect(olderStepOk).toBe(false);
        expect(nextStepOk).toBe(true);

        const accA = await ledgerRepo.createAccount({
          userId: user.id,
          name: "Checking",
          type: "bank",
          currency: "PHP",
          openingBalanceMinor: 50_000,
          isLiquid: true,
        });
        const accB = await ledgerRepo.createAccount({
          userId: user.id,
          name: "Wallet",
          type: "e_wallet",
          currency: "PHP",
          openingBalanceMinor: 10_000,
          isLiquid: true,
        });

        await ledgerRepo.createTransfer({
          userId: user.id,
          fromAccountId: accA.id,
          toAccountId: accB.id,
          amountMinor: 5_000,
          occurredOn: "2027-01-10",
          note: "Rebalance",
        });

        const deleted = await ledgerRepo.deleteAccount(user.id, accA.id);
        expect(deleted).toBe(true);

        const remaining = await ledgerRepo.listTransactions({
          userId: user.id,
          limit: 50,
          offset: 0,
        });
        expect(remaining.totalCount).toBe(0);
        expect(remaining.hasMore).toBe(false);
        expect(remaining.transactions).toHaveLength(0);

        const expCat = await ledgerRepo.createCategory({
          userId: user.id,
          name: "Food",
          kind: "expense",
        });
        const negAdj = await ledgerRepo.createTransaction({
          userId: user.id,
          accountId: accB.id,
          categoryId: null,
          type: "adjustment",
          amountMinor: -500,
          occurredOn: "2027-01-11",
          note: "Rounding fix",
        });
        await expect(
          ledgerRepo.updateTransaction({
            userId: user.id,
            transactionId: negAdj.id,
            type: "expense",
          }),
        ).rejects.toMatchObject({ statusCode: 400 });

        const expTx = await ledgerRepo.createTransaction({
          userId: user.id,
          accountId: accB.id,
          categoryId: expCat.id,
          type: "expense",
          amountMinor: 1_000,
          occurredOn: "2027-01-12",
          note: "Lunch",
        });
        await expect(
          ledgerRepo.updateCategory({
            userId: user.id,
            categoryId: expCat.id,
            kind: "income",
          }),
        ).rejects.toMatchObject({ code: "CATEGORY_IN_USE" });

        const switched = await ledgerRepo.updateTransaction({
          userId: user.id,
          transactionId: expTx.id,
          type: "income",
        });
        expect(switched?.categoryId).toBeNull();
      } finally {
        await pool.query("DELETE FROM users WHERE id = $1", [user.id]);
      }
    });
  },
);
