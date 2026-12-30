import {
  CreateTransactionRequestSchema,
  CreateTransferRequestSchema,
  OkResponseSchema,
  TransactionListQuerySchema,
  TransactionResponseSchema,
  TransactionsListResponseSchema,
  TransferResponseSchema,
  UpdateTransactionRequestSchema,
  UuidSchema,
} from "@finance-tracker/shared";
import { Hono } from "hono";
import type { AuthRepository } from "../lib/auth-types.js";
import { AppError } from "../lib/errors.js";
import {
  executeIdempotent,
  parseIdempotencyKey,
  type IdempotencyStore,
} from "../lib/idempotency.js";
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
      message: "Invalid transaction identifier.",
    });
  }
  return parsed.data;
}

export function createTransactionsRoutes(options: {
  authRepo: AuthRepository;
  ledgerRepo: LedgerRepository;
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
    const parsedQuery = TransactionListQuerySchema.safeParse({
      accountId: c.req.query("accountId") || undefined,
      month: c.req.query("month") || undefined,
      type: c.req.query("type") || undefined,
      q: c.req.query("q") || undefined,
      limit: c.req.query("limit") || undefined,
      offset: c.req.query("offset") || undefined,
    });
    if (!parsedQuery.success) {
      throw new AppError({
        statusCode: 400,
        code: "INVALID_QUERY",
        message:
          parsedQuery.error.issues[0]?.message ?? "Invalid filter parameters.",
      });
    }

    const result = await options.ledgerRepo.listTransactions({
      userId: user.id,
      accountId: parsedQuery.data.accountId,
      month: parsedQuery.data.month,
      type: parsedQuery.data.type,
      q: parsedQuery.data.q,
      limit: parsedQuery.data.limit,
      offset: parsedQuery.data.offset,
    });
    return c.json(TransactionsListResponseSchema.parse(result), 200);
  });

  router.post("/", async (c) => {
    const user = c.get("authUser");
    const body = await parseJsonBody(c, CreateTransactionRequestSchema);
    const idempotencyKey = parseIdempotencyKey(c.req.header("idempotency-key"));

    const idempotentResult = await executeIdempotent({
      store: options.idempotencyStore,
      userId: user.id,
      key: idempotencyKey,
      method: "POST",
      path: "/api/transactions",
      requestPayload: body,
      statusCode: 201,
      nowMs: nowFn(),
      execute: async () => {
        const transaction = await options.ledgerRepo.createTransaction({
          userId: user.id,
          accountId: body.accountId,
          categoryId: body.categoryId ?? null,
          type: body.type,
          amountMinor: body.amountMinor,
          occurredOn: body.occurredOn,
          note: body.note ?? null,
        });
        return TransactionResponseSchema.parse({ transaction });
      },
    });

    if (idempotentResult.replayed) {
      c.header("Idempotent-Replayed", "true");
    }
    return c.json(
      TransactionResponseSchema.parse(idempotentResult.body),
      idempotentResult.statusCode as 201,
    );
  });

  router.post("/transfer", async (c) => {
    const user = c.get("authUser");
    const body = await parseJsonBody(c, CreateTransferRequestSchema);
    const idempotencyKey = parseIdempotencyKey(c.req.header("idempotency-key"));

    const idempotentResult = await executeIdempotent({
      store: options.idempotencyStore,
      userId: user.id,
      key: idempotencyKey,
      method: "POST",
      path: "/api/transactions/transfer",
      requestPayload: body,
      statusCode: 201,
      nowMs: nowFn(),
      execute: async () => {
        const transfer = await options.ledgerRepo.createTransfer({
          userId: user.id,
          fromAccountId: body.fromAccountId,
          toAccountId: body.toAccountId,
          amountMinor: body.amountMinor,
          occurredOn: body.occurredOn,
          note: body.note ?? null,
        });
        return TransferResponseSchema.parse(transfer);
      },
    });

    if (idempotentResult.replayed) {
      c.header("Idempotent-Replayed", "true");
    }
    return c.json(
      TransferResponseSchema.parse(idempotentResult.body),
      idempotentResult.statusCode as 201,
    );
  });

  router.patch("/:id", async (c) => {
    const user = c.get("authUser");
    const transactionId = parseId(c.req.param("id"));
    const body = await parseJsonBody(c, UpdateTransactionRequestSchema);
    const transaction = await options.ledgerRepo.updateTransaction({
      userId: user.id,
      transactionId,
      accountId: body.accountId,
      categoryId: body.categoryId,
      type: body.type,
      amountMinor: body.amountMinor,
      occurredOn: body.occurredOn,
      note: body.note,
    });
    if (!transaction) {
      throw new AppError({
        statusCode: 404,
        code: "TRANSACTION_NOT_FOUND",
        message: "Transaction not found.",
      });
    }
    return c.json(TransactionResponseSchema.parse({ transaction }), 200);
  });

  router.delete("/:id", async (c) => {
    const user = c.get("authUser");
    const transactionId = parseId(c.req.param("id"));
    const deleted = await options.ledgerRepo.deleteTransaction(
      user.id,
      transactionId,
    );
    if (!deleted) {
      throw new AppError({
        statusCode: 404,
        code: "TRANSACTION_NOT_FOUND",
        message: "Transaction not found.",
      });
    }
    return c.json(OkResponseSchema.parse({ ok: true }), 200);
  });

  return router;
}
