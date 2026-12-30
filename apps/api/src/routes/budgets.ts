import {
  BudgetListQuerySchema,
  BudgetResponseSchema,
  BudgetsListResponseSchema,
  CreateBudgetRequestSchema,
  OkResponseSchema,
  UpdateBudgetRequestSchema,
  UuidSchema,
} from "@finance-tracker/shared";
import { Hono } from "hono";
import type { AuthRepository } from "../lib/auth-types.js";
import { AppError } from "../lib/errors.js";
import type { Slice5Repository } from "../lib/slice5-types.js";
import { parseJsonBody } from "../lib/validation.js";
import {
  createSessionAuthMiddleware,
  type AuthVariables,
} from "../middleware/auth.js";

function parseBudgetId(raw: string): string {
  const parsed = UuidSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError({
      statusCode: 400,
      code: "INVALID_ID",
      message: "Invalid budget identifier.",
    });
  }
  return parsed.data;
}

function getCurrentMonthIso(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 7);
}

export function createBudgetsRoutes(options: {
  authRepo: AuthRepository;
  slice5Repo: Slice5Repository;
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
    const parsedQuery = BudgetListQuerySchema.safeParse({
      month: c.req.query("month") || undefined,
    });
    if (!parsedQuery.success) {
      throw new AppError({
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: "Invalid month filter. Use YYYY-MM format.",
      });
    }
    const month = parsedQuery.data.month ?? getCurrentMonthIso(nowFn());
    const result = await options.slice5Repo.listBudgets(user.id, month);
    return c.json(BudgetsListResponseSchema.parse(result), 200);
  });

  router.post("/", async (c) => {
    const user = c.get("authUser");
    const body = await parseJsonBody(c, CreateBudgetRequestSchema);
    const budget = await options.slice5Repo.createBudget({
      userId: user.id,
      categoryId: body.categoryId,
      month: body.month,
      currency: body.currency ?? user.defaultCurrency,
      limitMinor: body.limitMinor,
      rollover: body.rollover,
    });
    return c.json(BudgetResponseSchema.parse({ budget }), 201);
  });

  router.patch("/:id", async (c) => {
    const user = c.get("authUser");
    const budgetId = parseBudgetId(c.req.param("id"));
    const body = await parseJsonBody(c, UpdateBudgetRequestSchema);
    const budget = await options.slice5Repo.updateBudget({
      userId: user.id,
      budgetId,
      limitMinor: body.limitMinor,
      rollover: body.rollover,
    });
    if (!budget) {
      throw new AppError({
        statusCode: 404,
        code: "BUDGET_NOT_FOUND",
        message: "Budget not found.",
      });
    }
    return c.json(BudgetResponseSchema.parse({ budget }), 200);
  });

  router.delete("/:id", async (c) => {
    const user = c.get("authUser");
    const budgetId = parseBudgetId(c.req.param("id"));
    const deleted = await options.slice5Repo.deleteBudget(user.id, budgetId);
    if (!deleted) {
      throw new AppError({
        statusCode: 404,
        code: "BUDGET_NOT_FOUND",
        message: "Budget not found.",
      });
    }
    return c.json(OkResponseSchema.parse({ ok: true }), 200);
  });

  return router;
}
