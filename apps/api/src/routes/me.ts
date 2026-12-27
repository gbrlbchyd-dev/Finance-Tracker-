import {
  MeResponseSchema,
  UpdateProfileRequestSchema,
} from "@finance-tracker/shared";
import { Hono } from "hono";
import {
  toAuthenticatedUser,
  type AuthRepository,
} from "../lib/auth-types.js";
import { AppError } from "../lib/errors.js";
import { parseJsonBody } from "../lib/validation.js";
import {
  createSessionAuthMiddleware,
  type AuthVariables,
} from "../middleware/auth.js";

export function createMeRoute(options: {
  authRepo: AuthRepository;
  cookieSecure: boolean;
  now?: () => number;
}): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();
  const requireAuth = createSessionAuthMiddleware({
    authRepo: options.authRepo,
    cookieSecure: options.cookieSecure,
    now: options.now,
  });

  router.use("*", requireAuth);

  router.get("/", (c) => {
    const user = c.get("authUser");
    const payload = MeResponseSchema.parse({
      user: toAuthenticatedUser(user),
      needsOnboarding: !user.onboardingCompletedAt,
    });
    return c.json(payload, 200);
  });

  router.patch("/", async (c) => {
    const user = c.get("authUser");
    const body = await parseJsonBody(c, UpdateProfileRequestSchema);
    const updated = await options.authRepo.updateUserProfile({
      userId: user.id,
      defaultCurrency: body.defaultCurrency,
      payCycleNextDate: body.payCycleNextDate,
    });
    if (!updated) {
      throw new AppError({
        statusCode: 404,
        code: "USER_NOT_FOUND",
        message: "Account profile not found.",
      });
    }
    const payload = MeResponseSchema.parse({
      user: toAuthenticatedUser(updated),
      needsOnboarding: !updated.onboardingCompletedAt,
    });
    return c.json(payload, 200);
  });

  return router;
}
