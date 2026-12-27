import {
  OnboardingCompleteRequestSchema,
  OnboardingCompleteResponseSchema,
} from "@finance-tracker/shared";
import { Hono } from "hono";
import { toAuthenticatedUser, type AuthRepository } from "../lib/auth-types.js";
import type { Logger } from "../lib/logger.js";
import type { OnboardingRepository } from "../lib/onboarding-types.js";
import { parseJsonBody } from "../lib/validation.js";
import {
  createSessionAuthMiddleware,
  type AuthVariables,
} from "../middleware/auth.js";

export interface OnboardingRouteOptions {
  authRepo: AuthRepository;
  onboardingRepo: OnboardingRepository;
  cookieSecure: boolean;
  logger: Logger;
  now?: () => number;
}

export function createOnboardingRoutes(
  options: OnboardingRouteOptions,
): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();
  const requireAuth = createSessionAuthMiddleware({
    authRepo: options.authRepo,
    cookieSecure: options.cookieSecure,
    now: options.now,
  });

  router.use("*", requireAuth);

  router.post("/complete", async (c) => {
    const authUser = c.get("authUser");
    const body = await parseJsonBody(c, OnboardingCompleteRequestSchema);

    const accountCurrency = body.account.currency ?? body.defaultCurrency;
    const isLiquid = body.account.isLiquid ?? body.account.type !== "credit";

    const recurringBill = body.recurringBill
      ? {
          name: body.recurringBill.name,
          amountMinor: body.recurringBill.amountMinor,
          nextDueDate: body.recurringBill.nextDueDate,
          dueDay:
            body.recurringBill.dueDay ??
            Number(body.recurringBill.nextDueDate.slice(8, 10)),
          remainingInstallments:
            body.recurringBill.remainingInstallments ?? null,
        }
      : null;

    const result = await options.onboardingRepo.completeOnboarding({
      userId: authUser.id,
      defaultCurrency: body.defaultCurrency,
      payCycleNextDate: body.payCycleNextDate,
      account: {
        name: body.account.name,
        type: body.account.type,
        currency: accountCurrency,
        openingBalanceMinor: body.account.openingBalanceMinor,
        isLiquid,
      },
      recurringBill,
    });

    options.logger.info("Onboarding completed", {
      requestId: c.get("requestId"),
      userId: authUser.id,
      hasRecurringBill: recurringBill !== null,
    });

    const payload = OnboardingCompleteResponseSchema.parse({
      user: toAuthenticatedUser(result.user),
      needsOnboarding: false,
      account: result.account,
      recurringBill: result.recurringBill,
    });
    return c.json(payload, 200);
  });

  return router;
}
