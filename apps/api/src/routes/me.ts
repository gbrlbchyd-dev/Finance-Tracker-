import { MeResponseSchema } from "@finance-tracker/shared";
import { Hono } from "hono";
import {
  toAuthenticatedUser,
  type AuthRepository,
} from "../lib/auth-types.js";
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

  return router;
}
