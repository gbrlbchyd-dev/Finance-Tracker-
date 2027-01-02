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
  ImportBackupResponseSchema,
  LoginResponseSchema,
  MeResponseSchema,
  OkResponseSchema,
  OnboardingCompleteResponseSchema,
  PayRecurringBillResponseSchema,
  RecurringBillResponseSchema,
  RevokeSessionsResponseSchema,
  SecurityEventsListResponseSchema,
  SessionsListResponseSchema,
  TotpSetupResponseSchema,
  TransactionResponseSchema,
  TransactionsListResponseSchema,
  TransferResponseSchema,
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
import { deriveEncryptionKey, hashSessionToken } from "../lib/crypto.js";
import { createPgIdempotencyStore } from "../lib/idempotency.js";
import type { Logger } from "../lib/logger.js";
import type { PasswordResetMailer } from "../lib/mailer.js";
import { generateTotpCode } from "../lib/totp.js";
import { createPgRateLimitStore } from "../middleware/rate-limit.js";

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
          idempotencyStore: createPgIdempotencyStore(pool),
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
      const usdTx = TransactionResponseSchema.parse(await usdTxRes.json()).transaction;

      // 2b. Reject moving a USD entry into a PHP account without conversion
      const crossCurrencyMoveRes = await app.request(
        `/api/transactions/${usdTx.id}`,
        {
          method: "PATCH",
          headers: {
            Origin: ORIGIN,
            Cookie: sessionCookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ accountId: phpAcc.id }),
        },
      );
      expect(crossCurrencyMoveRes.status).toBe(400);
      const crossCurrencyErr = ApiErrorResponseSchema.parse(
        await crossCurrencyMoveRes.json(),
      );
      expect(crossCurrencyErr.error.code).toBe("CURRENCY_MISMATCH");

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

      // 6. Verify unfiltered /api/transactions summary excludes USD expense and groups both currencies
      const txListRes = await app.request("/api/transactions?month=2027-01", {
        headers: { Cookie: sessionCookie },
      });
      expect(txListRes.status).toBe(200);
      const txList = TransactionsListResponseSchema.parse(await txListRes.json());
      expect(txList.transactions.some((t) => t.accountCurrency === "USD")).toBe(true);
      expect(txList.summary.expenseMinor).toBe(169_900);
      expect(txList.summariesByCurrency).toEqual([
        {
          currency: "PHP",
          incomeMinor: 0,
          expenseMinor: 169_900,
          adjustmentMinor: 0,
          netCashflowMinor: -169_900,
        },
        {
          currency: "USD",
          incomeMinor: 0,
          expenseMinor: 5_000,
          adjustmentMinor: 0,
          netCashflowMinor: -5_000,
        },
      ]);

      // 7. Verify account-filtered /api/transactions summary returns USD expense
      const usdListRes = await app.request(
        `/api/transactions?month=2027-01&accountId=${usdAcc.id}`,
        { headers: { Cookie: sessionCookie } },
      );
      expect(usdListRes.status).toBe(200);
      const usdList = TransactionsListResponseSchema.parse(await usdListRes.json());
      expect(usdList.summary.expenseMinor).toBe(5_000);
      expect(usdList.summariesByCurrency).toEqual([
        {
          currency: "USD",
          incomeMinor: 0,
          expenseMinor: 5_000,
          adjustmentMinor: 0,
          netCashflowMinor: -5_000,
        },
      ]);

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

    it("enforces idempotency keys, bill schedule locking, search/transfer filters, backup restore, password change, and self-service account deletion", async () => {
      const lifecycleEmail = `lifecycle-${randomUUID()}@example.test`;
      const initialPassword = "first strong passphrase 123";
      const updatedPassword = "second strong passphrase 456";

      // Register dedicated user
      const regRes = await app.request("/api/auth/register", {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/json" },
        body: JSON.stringify({ email: lifecycleEmail, password: initialPassword }),
      });
      expect(regRes.status).toBe(201);
      const cookie = extractSessionCookie(regRes);

      try {
        // 1. Create two PHP accounts
        const accARes = await app.request("/api/accounts", {
          method: "POST",
          headers: { Origin: ORIGIN, Cookie: cookie, "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Main Bank",
            type: "bank",
            currency: "PHP",
            openingBalanceMinor: 500_000,
            isLiquid: true,
          }),
        });
        expect(accARes.status).toBe(201);
        const accA = AccountResponseSchema.parse(await accARes.json()).account;

        const accBRes = await app.request("/api/accounts", {
          method: "POST",
          headers: { Origin: ORIGIN, Cookie: cookie, "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Pocket Wallet",
            type: "e_wallet",
            currency: "PHP",
            openingBalanceMinor: 50_000,
            isLiquid: true,
          }),
        });
        expect(accBRes.status).toBe(201);
        const accB = AccountResponseSchema.parse(await accBRes.json()).account;

        // 2. Idempotency replay + 409 mismatch on POST /api/transactions
        const idemKey = `idem-${randomUUID()}`;
        const txPayload = {
          accountId: accA.id,
          type: "expense",
          amountMinor: 12_500,
          occurredOn: "2027-02-01",
          note: "Espresso Beans",
        };
        const tx1Res = await app.request("/api/transactions", {
          method: "POST",
          headers: {
            Origin: ORIGIN,
            Cookie: cookie,
            "Content-Type": "application/json",
            "Idempotency-Key": idemKey,
          },
          body: JSON.stringify(txPayload),
        });
        expect(tx1Res.status).toBe(201);
        const tx1 = TransactionResponseSchema.parse(await tx1Res.json()).transaction;

        const txReplayRes = await app.request("/api/transactions", {
          method: "POST",
          headers: {
            Origin: ORIGIN,
            Cookie: cookie,
            "Content-Type": "application/json",
            "Idempotency-Key": idemKey,
          },
          body: JSON.stringify(txPayload),
        });
        expect(txReplayRes.status).toBe(201);
        const txReplay = TransactionResponseSchema.parse(await txReplayRes.json()).transaction;
        expect(txReplay.id).toBe(tx1.id);

        const txConflictRes = await app.request("/api/transactions", {
          method: "POST",
          headers: {
            Origin: ORIGIN,
            Cookie: cookie,
            "Content-Type": "application/json",
            "Idempotency-Key": idemKey,
          },
          body: JSON.stringify({ ...txPayload, amountMinor: 99_900 }),
        });
        expect(txConflictRes.status).toBe(409);
        expect(ApiErrorResponseSchema.parse(await txConflictRes.json()).error.code).toBe(
          "IDEMPOTENCY_KEY_REUSED",
        );

        // 3. Create paired transfer and verify server-side type=transfer + q search
        const transferRes = await app.request("/api/transactions/transfer", {
          method: "POST",
          headers: { Origin: ORIGIN, Cookie: cookie, "Content-Type": "application/json" },
          body: JSON.stringify({
            fromAccountId: accA.id,
            toAccountId: accB.id,
            amountMinor: 25_000,
            occurredOn: "2027-02-02",
            note: "Weekend topup",
          }),
        });
        expect(transferRes.status).toBe(201);
        TransferResponseSchema.parse(await transferRes.json());

        const filteredTransfersRes = await app.request(
          "/api/transactions?month=2027-02&type=transfer&q=topup",
          { headers: { Cookie: cookie } },
        );
        expect(filteredTransfersRes.status).toBe(200);
        const filteredTransfers = TransactionsListResponseSchema.parse(
          await filteredTransfersRes.json(),
        );
        expect(filteredTransfers.totalCount).toBe(2);
        expect(filteredTransfers.transactions.every((t) => t.type.startsWith("transfer_"))).toBe(
          true,
        );

        // 4. Recurring bill payment sets recurringBillId & rejects stale expectedNextDueDate
        const billRes = await app.request("/api/recurring-bills", {
          method: "POST",
          headers: { Origin: ORIGIN, Cookie: cookie, "Content-Type": "application/json" },
          body: JSON.stringify({
            accountId: accA.id,
            name: "Water Utility",
            amountMinor: 45_000,
            nextDueDate: "2027-02-05",
          }),
        });
        expect(billRes.status).toBe(201);
        const bill = RecurringBillResponseSchema.parse(await billRes.json()).bill;

        const stalePayRes = await app.request(`/api/recurring-bills/${bill.id}/pay`, {
          method: "POST",
          headers: { Origin: ORIGIN, Cookie: cookie, "Content-Type": "application/json" },
          body: JSON.stringify({
            accountId: accA.id,
            paidOn: "2027-02-05",
            expectedNextDueDate: "2027-01-05",
            recordTransaction: true,
          }),
        });
        expect(stalePayRes.status).toBe(409);
        expect(ApiErrorResponseSchema.parse(await stalePayRes.json()).error.code).toBe(
          "BILL_SCHEDULE_CHANGED",
        );

        const goodPayRes = await app.request(`/api/recurring-bills/${bill.id}/pay`, {
          method: "POST",
          headers: { Origin: ORIGIN, Cookie: cookie, "Content-Type": "application/json" },
          body: JSON.stringify({
            accountId: accA.id,
            paidOn: "2027-02-05",
            expectedNextDueDate: "2027-02-05",
            recordTransaction: true,
          }),
        });
        expect(goodPayRes.status).toBe(200);
        const goodPay = PayRecurringBillResponseSchema.parse(await goodPayRes.json());
        expect(goodPay.transaction?.recurringBillId).toBe(bill.id);

        // 5. Export JSON snapshot -> preview import -> commit import into a fresh account
        const snapshotRes = await app.request("/api/export/json", {
          headers: { Cookie: cookie },
        });
        expect(snapshotRes.status).toBe(200);
        const snapshot = ExportJsonResponseSchema.parse(await snapshotRes.json());

        const previewRes = await app.request("/api/export/import", {
          method: "POST",
          headers: { Origin: ORIGIN, Cookie: cookie, "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "preview", backup: snapshot }),
        });
        expect(previewRes.status).toBe(200);
        const preview = ImportBackupResponseSchema.parse(await previewRes.json());
        expect(preview.mode).toBe("preview");
        expect(preview.skipped.transactions).toBe(snapshot.transactions.length);

        // Import into a clean second user to verify atomic transfer-pair restore
        const restoreEmail = `restore-${randomUUID()}@example.test`;
        const restoreReg = await app.request("/api/auth/register", {
          method: "POST",
          headers: { Origin: ORIGIN, "Content-Type": "application/json" },
          body: JSON.stringify({ email: restoreEmail, password: initialPassword }),
        });
        expect(restoreReg.status).toBe(201);
        const restoreCookie = extractSessionCookie(restoreReg);
        try {
          const commitRes = await app.request("/api/export/import", {
            method: "POST",
            headers: { Origin: ORIGIN, Cookie: restoreCookie, "Content-Type": "application/json" },
            body: JSON.stringify({ mode: "commit", backup: snapshot }),
          });
          expect(commitRes.status).toBe(200);
          const committed = ImportBackupResponseSchema.parse(await commitRes.json());
          expect(committed.imported.accounts).toBe(2);
          expect(committed.imported.transactions).toBe(snapshot.transactions.length);
        } finally {
          await pool.query("DELETE FROM users WHERE lower(email) = lower($1)", [restoreEmail]);
        }

        // 6. Change password succeeds, rotates current session, and new password authenticates
        const userRowRes = await pool.query<{ id: string }>(
          "SELECT id FROM users WHERE lower(email) = lower($1)",
          [lifecycleEmail],
        );
        const lifecycleUserId = userRowRes.rows[0]?.id ?? "";
        expect(lifecycleUserId).not.toBe("");

        const pwRes = await app.request("/api/me/password", {
          method: "POST",
          headers: { Origin: ORIGIN, Cookie: cookie, "Content-Type": "application/json" },
          body: JSON.stringify({
            currentPassword: initialPassword,
            newPassword: updatedPassword,
          }),
        });
        expect(pwRes.status).toBe(200);
        const rotatedCookie = extractSessionCookie(pwRes);
        expect(rotatedCookie).not.toBe(cookie);
        expect((await app.request("/api/me", { headers: { Cookie: cookie } })).status).toBe(401);

        const reloginRes = await app.request("/api/auth/login", {
          method: "POST",
          headers: { Origin: ORIGIN, "Content-Type": "application/json" },
          body: JSON.stringify({ email: lifecycleEmail, password: updatedPassword }),
        });
        expect(reloginRes.status).toBe(200);

        const sessionsRes = await app.request("/api/me/sessions", {
          headers: { Cookie: rotatedCookie },
        });
        expect(sessionsRes.status).toBe(200);
        const sessionsBody = SessionsListResponseSchema.parse(await sessionsRes.json());
        expect(sessionsBody.sessions).toHaveLength(2);
        expect(sessionsBody.sessions.some((s) => s.isCurrent)).toBe(true);
        const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        expect(sessionsBody.sessions.every((s) => uuidRe.test(s.id))).toBe(true);

        const revokeRes = await app.request("/api/me/sessions/revoke-others", {
          method: "POST",
          headers: { Origin: ORIGIN, Cookie: rotatedCookie },
        });
        expect(revokeRes.status).toBe(200);
        expect(RevokeSessionsResponseSchema.parse(await revokeRes.json()).revokedCount).toBe(1);

        const eventsRes = await app.request("/api/me/security-events", {
          headers: { Cookie: rotatedCookie },
        });
        expect(eventsRes.status).toBe(200);
        const eventsBody = SecurityEventsListResponseSchema.parse(await eventsRes.json());
        const eventTypes = new Set(eventsBody.events.map((e) => e.eventType));
        expect(eventTypes.has("password_changed")).toBe(true);
        expect(eventTypes.has("sessions_revoked")).toBe(true);
        expect(eventTypes.has("export_downloaded")).toBe(true);

        // 7. Self-service account deletion cascades across all user tables & clears cookie
        const delRes = await app.request("/api/me", {
          method: "DELETE",
          headers: { Origin: ORIGIN, Cookie: rotatedCookie, "Content-Type": "application/json" },
          body: JSON.stringify({ password: updatedPassword }),
        });
        expect(delRes.status).toBe(200);
        expect(OkResponseSchema.parse(await delRes.json())).toEqual({ ok: true });

        for (const [table, col, val] of [
          ["users", "id", lifecycleUserId],
          ["sessions", "user_id", lifecycleUserId],
          ["password_reset_tokens", "user_id", lifecycleUserId],
          ["security_events", "user_id", lifecycleUserId],
        ] as const) {
          const checkDeleted = await pool.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count FROM ${table} WHERE ${col} = $1`,
            [val],
          );
          expect(Number(checkDeleted.rows[0]?.count ?? "0")).toBe(0);
        }
      } finally {
        await pool.query("DELETE FROM users WHERE lower(email) = lower($1)", [lifecycleEmail]);
      }
    });

    it("persists rate_limit_buckets, atomic password_reset_tokens, full session revocation, and 2FA preservation (0006/0007)", async () => {
      const rateLimitStore = createPgRateLimitStore(pool);
      const bucketKey = `ci:rl:${randomUUID()}`;
      const baseNow = Date.now();

      // 1. rate_limit_buckets increments inside window and resets once expired
      try {
        const hit1 = await rateLimitStore.increment(bucketKey, 60_000, baseNow);
        expect(hit1.count).toBe(1);
        const hit2 = await rateLimitStore.increment(bucketKey, 60_000, baseNow + 10_000);
        expect(hit2.count).toBe(2);
        const hitReset = await rateLimitStore.increment(
          bucketKey,
          60_000,
          baseNow + 61_000,
        );
        expect(hitReset.count).toBe(1);
      } finally {
        await pool.query("DELETE FROM rate_limit_buckets WHERE bucket_key = $1", [
          bucketKey,
        ]);
      }

      // 2. Password reset lifecycle against real PostgreSQL with 2FA enabled
      let currentNow = baseNow;
      const resetEmail = `reset-${randomUUID()}@example.test`;
      const initialPassword = "initial reset passphrase 123";
      const nextPassword = "updated reset passphrase 456";
      const sentResets: Array<{ to: string; resetUrl: string }> = [];
      const mailer: PasswordResetMailer = {
        async sendPasswordResetEmail(input) {
          sentResets.push({ to: input.to, resetUrl: input.resetUrl });
        },
        async sendOAuthOnlyRecoveryNotice() {
          // Unused in password-user flow
        },
      };

      const resetApp = createApp({
        checkDatabase: () => checkDatabaseHealth(pool),
        logger: createSilentLogger(),
        auth: {
          authRepo: createPgAuthRepository(pool),
          rateLimitStore,
          mailer,
          frontendOrigin: ORIGIN,
          cookieSecure: false,
          sessionTtlHours: 24,
          totpEncryptionKey: deriveEncryptionKey(
            "ci-integration-test-key-at-least-32-chars",
          ),
          now: () => currentNow,
          rateLimitMax: {
            register: 20,
            login: 20,
            twoFactor: 20,
            forgotPassword: 20,
            resetPassword: 20,
          },
        },
      });

      try {
        const regRes = await resetApp.request("/api/auth/register", {
          method: "POST",
          headers: { Origin: ORIGIN, "Content-Type": "application/json" },
          body: JSON.stringify({ email: resetEmail, password: initialPassword }),
        });
        expect(regRes.status).toBe(201);
        const cookie = extractSessionCookie(regRes);
        const userId = MeResponseSchema.parse(await regRes.json()).user.id;

        // Enable TOTP 2FA (password required for step-up)
        const setupRes = await resetApp.request("/api/auth/2fa/setup", {
          method: "POST",
          headers: {
            Origin: ORIGIN,
            Cookie: cookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ password: initialPassword }),
        });
        expect(setupRes.status).toBe(200);
        const setup = TotpSetupResponseSchema.parse(await setupRes.json());

        const verifyRes = await resetApp.request("/api/auth/2fa/verify", {
          method: "POST",
          headers: {
            Origin: ORIGIN,
            Cookie: cookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ code: generateTotpCode(setup.secret, currentNow) }),
        });
        expect(verifyRes.status).toBe(200);

        // Request reset email and verify only SHA-256 hash is stored in DB
        const forgotRes = await resetApp.request("/api/auth/forgot-password", {
          method: "POST",
          headers: { Origin: ORIGIN, "Content-Type": "application/json" },
          body: JSON.stringify({ email: resetEmail }),
        });
        expect(forgotRes.status).toBe(200);
        expect(OkResponseSchema.parse(await forgotRes.json())).toEqual({ ok: true });
        expect(sentResets).toHaveLength(1);
        const resetUrl = sentResets[0]?.resetUrl ?? "";
        expect(resetUrl).toContain("/reset-password#token=");
        const rawToken = decodeURIComponent(resetUrl.split("#token=")[1] ?? "");

        const tokenRow = await pool.query<{ token_hash: string; used_at: Date | null }>(
          "SELECT token_hash, used_at FROM password_reset_tokens WHERE user_id = $1",
          [userId],
        );
        expect(tokenRow.rows).toHaveLength(1);
        expect(tokenRow.rows[0]?.token_hash).toBe(hashSessionToken(rawToken));
        expect(tokenRow.rows[0]?.used_at).toBeNull();

        // Consume token atomically
        const resetOkRes = await resetApp.request("/api/auth/reset-password", {
          method: "POST",
          headers: { Origin: ORIGIN, "Content-Type": "application/json" },
          body: JSON.stringify({ token: rawToken, newPassword: nextPassword }),
        });
        expect(resetOkRes.status).toBe(200);
        expect(OkResponseSchema.parse(await resetOkRes.json())).toEqual({ ok: true });

        // Replay must fail
        const replayRes = await resetApp.request("/api/auth/reset-password", {
          method: "POST",
          headers: { Origin: ORIGIN, "Content-Type": "application/json" },
          body: JSON.stringify({
            token: rawToken,
            newPassword: "another reset passphrase 789",
          }),
        });
        expect(replayRes.status).toBe(400);

        // Existing session must be revoked
        const oldMe = await resetApp.request("/api/me", {
          headers: { Cookie: cookie },
        });
        expect(oldMe.status).toBe(401);

        // Next login with new password still requires TOTP 2FA
        currentNow += 30_000;
        const loginChallengeRes = await resetApp.request("/api/auth/login", {
          method: "POST",
          headers: { Origin: ORIGIN, "Content-Type": "application/json" },
          body: JSON.stringify({ email: resetEmail, password: nextPassword }),
        });
        expect(loginChallengeRes.status).toBe(200);
        expect(LoginResponseSchema.parse(await loginChallengeRes.json()).status).toBe(
          "mfa_required",
        );

        // Security events persisted in PG
        const eventsRes = await pool.query<{ event_type: string }>(
          "SELECT event_type FROM security_events WHERE user_id = $1",
          [userId],
        );
        const types = new Set(eventsRes.rows.map((r) => r.event_type));
        expect(types.has("totp_enabled")).toBe(true);
        expect(types.has("password_reset_requested")).toBe(true);
        expect(types.has("password_reset_completed")).toBe(true);
      } finally {
        await pool.query("DELETE FROM users WHERE lower(email) = lower($1)", [
          resetEmail,
        ]);
      }
    });
  },
);
