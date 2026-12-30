import {
  CreateRecurringBillRequestSchema,
  OkResponseSchema,
  PayRecurringBillRequestSchema,
  PayRecurringBillResponseSchema,
  RecurringBillResponseSchema,
  RecurringBillsListResponseSchema,
  UpdateRecurringBillRequestSchema,
  UuidSchema,
} from "@finance-tracker/shared";
import { Hono } from "hono";
import type { AuthRepository } from "../lib/auth-types.js";
import type { DashboardRepository } from "../lib/dashboard-types.js";
import { AppError } from "../lib/errors.js";
import {
  executeIdempotent,
  parseIdempotencyKey,
  type IdempotencyStore,
} from "../lib/idempotency.js";
import { parseJsonBody } from "../lib/validation.js";
import {
  createSessionAuthMiddleware,
  type AuthVariables,
} from "../middleware/auth.js";

function parseBillId(raw: string): string {
  const parsed = UuidSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError({
      statusCode: 400,
      code: "INVALID_ID",
      message: "Invalid recurring bill identifier.",
    });
  }
  return parsed.data;
}

function getTodayIso(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function createRecurringBillsRoutes(options: {
  authRepo: AuthRepository;
  dashboardRepo: DashboardRepository;
  idempotencyStore?: IdempotencyStore;
  cookieSecure: boolean;
  now?: () => number;
}): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();
  const nowFn = options.now ?? (() => Date.now());

  router.use(
    "*",
    createSessionAuthMiddleware({
      authRepo: options.authRepo,
      cookieSecure: options.cookieSecure,
      now: options.now,
    }),
  );

  router.get("/", async (c) => {
    const user = c.get("authUser");
    const bills = await options.dashboardRepo.listRecurringBills(user.id);
    return c.json(RecurringBillsListResponseSchema.parse({ bills }), 200);
  });

  router.post("/", async (c) => {
    const user = c.get("authUser");
    const body = await parseJsonBody(c, CreateRecurringBillRequestSchema);
    const derivedDueDay = Number(body.nextDueDate.slice(8, 10));
    const bill = await options.dashboardRepo.createRecurringBill({
      userId: user.id,
      accountId: body.accountId ?? null,
      name: body.name,
      currency: body.currency ?? user.defaultCurrency,
      amountMinor: body.amountMinor,
      dueDay: body.dueDay ?? derivedDueDay,
      nextDueDate: body.nextDueDate,
      remainingInstallments: body.remainingInstallments ?? null,
    });
    return c.json(RecurringBillResponseSchema.parse({ bill }), 201);
  });

  router.patch("/:id", async (c) => {
    const user = c.get("authUser");
    const billId = parseBillId(c.req.param("id"));
    const body = await parseJsonBody(c, UpdateRecurringBillRequestSchema);
    const bill = await options.dashboardRepo.updateRecurringBill({
      userId: user.id,
      billId,
      accountId: body.accountId,
      name: body.name,
      amountMinor: body.amountMinor,
      dueDay: body.dueDay,
      nextDueDate: body.nextDueDate,
      remainingInstallments: body.remainingInstallments,
      status: body.status,
    });
    if (!bill) {
      throw new AppError({
        statusCode: 404,
        code: "BILL_NOT_FOUND",
        message: "Recurring bill not found.",
      });
    }
    return c.json(RecurringBillResponseSchema.parse({ bill }), 200);
  });

  router.delete("/:id", async (c) => {
    const user = c.get("authUser");
    const billId = parseBillId(c.req.param("id"));
    const deleted = await options.dashboardRepo.deleteRecurringBill(
      user.id,
      billId,
    );
    if (!deleted) {
      throw new AppError({
        statusCode: 404,
        code: "BILL_NOT_FOUND",
        message: "Recurring bill not found.",
      });
    }
    return c.json(OkResponseSchema.parse({ ok: true }), 200);
  });

  router.post("/:id/pay", async (c) => {
    const user = c.get("authUser");
    const billId = parseBillId(c.req.param("id"));
    const body = await parseJsonBody(c, PayRecurringBillRequestSchema);
    const paidOn = body.paidOn ?? getTodayIso(nowFn());
    const idempotencyKey = parseIdempotencyKey(c.req.header("idempotency-key"));

    const idempotentResult = await executeIdempotent({
      store: options.idempotencyStore,
      userId: user.id,
      key: idempotencyKey,
      method: "POST",
      path: `/api/recurring-bills/${billId}/pay`,
      requestPayload: {
        accountId: body.accountId ?? null,
        categoryId: body.categoryId ?? null,
        paidOn,
        expectedNextDueDate: body.expectedNextDueDate ?? null,
        recordTransaction: body.recordTransaction,
      },
      statusCode: 200,
      nowMs: nowFn(),
      execute: async () => {
        const result = await options.dashboardRepo.payRecurringBill({
          userId: user.id,
          billId,
          accountId: body.accountId,
          categoryId: body.categoryId,
          paidOn,
          expectedNextDueDate: body.expectedNextDueDate,
          recordTransaction: body.recordTransaction,
        });
        if (!result) {
          throw new AppError({
            statusCode: 404,
            code: "BILL_NOT_FOUND",
            message: "Recurring bill not found.",
          });
        }
        return PayRecurringBillResponseSchema.parse(result);
      },
    });

    if (idempotentResult.replayed) {
      c.header("Idempotent-Replayed", "true");
    }
    return c.json(
      PayRecurringBillResponseSchema.parse(idempotentResult.body),
      idempotentResult.statusCode as 200,
    );
  });

  return router;
}
