import {
  AccountResponseSchema,
  AccountsListResponseSchema,
  CreateAccountRequestSchema,
  OkResponseSchema,
  UpdateAccountRequestSchema,
  UuidSchema,
} from "@finance-tracker/shared";
import { Hono } from "hono";
import type { AuthRepository } from "../lib/auth-types.js";
import { AppError } from "../lib/errors.js";
import type { LedgerRepository } from "../lib/ledger-types.js";
import { parseJsonBody } from "../lib/validation.js";
import {
  createSessionAuthMiddleware,
  type AuthVariables,
} from "../middleware/auth.js";

function parseId(raw: string): string {
  const parsed = UuidSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError({
      statusCode: 400,
      code: "INVALID_ID",
      message: "Invalid account identifier.",
    });
  }
  return parsed.data;
}

export function createAccountsRoutes(options: {
  authRepo: AuthRepository;
  ledgerRepo: LedgerRepository;
  cookieSecure: boolean;
  now?: () => number;
}): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();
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
    const accounts = await options.ledgerRepo.listAccounts(user.id);
    return c.json(AccountsListResponseSchema.parse({ accounts }), 200);
  });

  router.post("/", async (c) => {
    const user = c.get("authUser");
    const body = await parseJsonBody(c, CreateAccountRequestSchema);
    const account = await options.ledgerRepo.createAccount({
      userId: user.id,
      name: body.name,
      type: body.type,
      currency: body.currency ?? user.defaultCurrency,
      openingBalanceMinor: body.openingBalanceMinor,
      isLiquid: body.isLiquid ?? body.type !== "credit",
    });
    return c.json(AccountResponseSchema.parse({ account }), 201);
  });

  router.patch("/:id", async (c) => {
    const user = c.get("authUser");
    const accountId = parseId(c.req.param("id"));
    const body = await parseJsonBody(c, UpdateAccountRequestSchema);
    const account = await options.ledgerRepo.updateAccount({
      userId: user.id,
      accountId,
      name: body.name,
      type: body.type,
      openingBalanceMinor: body.openingBalanceMinor,
      isLiquid: body.isLiquid,
    });
    if (!account) {
      throw new AppError({
        statusCode: 404,
        code: "ACCOUNT_NOT_FOUND",
        message: "Account not found.",
      });
    }
    return c.json(AccountResponseSchema.parse({ account }), 200);
  });

  router.delete("/:id", async (c) => {
    const user = c.get("authUser");
    const accountId = parseId(c.req.param("id"));
    const deleted = await options.ledgerRepo.deleteAccount(user.id, accountId);
    if (!deleted) {
      throw new AppError({
        statusCode: 404,
        code: "ACCOUNT_NOT_FOUND",
        message: "Account not found.",
      });
    }
    return c.json(OkResponseSchema.parse({ ok: true }), 200);
  });

  return router;
}
