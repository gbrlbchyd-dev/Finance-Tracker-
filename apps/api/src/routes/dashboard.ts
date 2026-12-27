import {
  DashboardSummaryQuerySchema,
  DashboardSummaryResponseSchema,
} from "@finance-tracker/shared";
import { Hono } from "hono";
import type { AuthRepository } from "../lib/auth-types.js";
import type { DashboardRepository } from "../lib/dashboard-types.js";
import { AppError } from "../lib/errors.js";
import {
  createSessionAuthMiddleware,
  type AuthVariables,
} from "../middleware/auth.js";

function getUtcDateAndMonth(nowMs: number): { asOfDate: string; month: string } {
  const iso = new Date(nowMs).toISOString();
  return {
    asOfDate: iso.slice(0, 10),
    month: iso.slice(0, 7),
  };
}

export function createDashboardRoutes(options: {
  authRepo: AuthRepository;
  dashboardRepo: DashboardRepository;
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

  router.get("/summary", async (c) => {
    const user = c.get("authUser");
    const parsedQuery = DashboardSummaryQuerySchema.safeParse({
      month: c.req.query("month") || undefined,
      asOf: c.req.query("asOf") || undefined,
    });
    if (!parsedQuery.success) {
      throw new AppError({
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: "Invalid dashboard query parameters.",
      });
    }

    const defaults = getUtcDateAndMonth(nowFn());
    const summary = await options.dashboardRepo.getDashboardSummary({
      userId: user.id,
      month: parsedQuery.data.month ?? defaults.month,
      asOfDate: parsedQuery.data.asOf ?? defaults.asOfDate,
    });

    return c.json(DashboardSummaryResponseSchema.parse(summary), 200);
  });

  return router;
}
