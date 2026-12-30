import {
  BRAND,
  ExportDatasetSchema,
  ExportJsonResponseSchema,
  minorToPlainDecimal,
  type ExportDataset,
  type ExportJsonResponse,
} from "@finance-tracker/shared";
import { Hono } from "hono";
import type { AuthRepository } from "../lib/auth-types.js";
import { serializeCsv } from "../lib/csv.js";
import { AppError } from "../lib/errors.js";
import type { Slice5Repository } from "../lib/slice5-types.js";
import {
  createSessionAuthMiddleware,
  type AuthVariables,
} from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rate-limit.js";

function renderCsvForDataset(
  snapshot: ExportJsonResponse,
  dataset: ExportDataset,
): string {
  switch (dataset) {
    case "transactions":
      return serializeCsv(snapshot.transactions, [
        { header: "occurred_on", value: (t) => t.occurredOn },
        { header: "type", value: (t) => t.type },
        { header: "account_name", value: (t) => t.accountName },
        { header: "currency", value: (t) => t.accountCurrency },
        {
          header: "amount",
          value: (t) => minorToPlainDecimal(t.amountMinor, t.accountCurrency),
          trustedNumeric: true,
        },
        { header: "amount_minor", value: (t) => t.amountMinor, trustedNumeric: true },
        { header: "category_name", value: (t) => t.categoryName ?? "" },
        { header: "note", value: (t) => t.note ?? "" },
        { header: "transfer_pair_id", value: (t) => t.transferPairId ?? "" },
      ]);
    case "accounts":
      return serializeCsv(snapshot.accounts, [
        { header: "name", value: (a) => a.name },
        { header: "type", value: (a) => a.type },
        { header: "currency", value: (a) => a.currency },
        {
          header: "opening_balance",
          value: (a) => minorToPlainDecimal(a.openingBalanceMinor, a.currency),
          trustedNumeric: true,
        },
        {
          header: "current_balance",
          value: (a) => minorToPlainDecimal(a.currentBalanceMinor, a.currency),
          trustedNumeric: true,
        },
        { header: "is_liquid", value: (a) => a.isLiquid },
      ]);
    case "recurring_bills":
      return serializeCsv(snapshot.recurringBills, [
        { header: "name", value: (b) => b.name },
        { header: "status", value: (b) => b.status },
        { header: "currency", value: (b) => b.currency },
        {
          header: "amount",
          value: (b) => minorToPlainDecimal(b.amountMinor, b.currency),
          trustedNumeric: true,
        },
        { header: "due_day", value: (b) => b.dueDay, trustedNumeric: true },
        { header: "next_due_date", value: (b) => b.nextDueDate },
        {
          header: "remaining_installments",
          value: (b) => b.remainingInstallments ?? "",
          trustedNumeric: true,
        },
        { header: "account_name", value: (b) => b.accountName ?? "" },
      ]);
    case "budgets":
      return serializeCsv(snapshot.budgets, [
        { header: "month", value: (b) => b.month },
        { header: "category_name", value: (b) => b.categoryName },
        { header: "currency", value: (b) => b.currency },
        {
          header: "limit",
          value: (b) => minorToPlainDecimal(b.limitMinor, b.currency),
          trustedNumeric: true,
        },
        { header: "rollover", value: (b) => b.rollover },
      ]);
  }
}

export function createExportRoutes(options: {
  authRepo: AuthRepository;
  slice5Repo: Slice5Repository;
  cookieSecure: boolean;
  rateLimitMax?: number;
  now?: () => number;
}): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();
  const nowFn = options.now ?? (() => Date.now());
  const exportLimiter = createRateLimiter({
    keyPrefix: "export",
    max: options.rateLimitMax ?? 10,
    windowMs: 15 * 60 * 1000,
    keyFn: (c) => {
      const user = (c.get as (key: string) => unknown)("authUser") as
        | { id?: string }
        | undefined;
      return user?.id ?? "unknown";
    },
    now: options.now,
  });

  router.use(
    "*",
    createSessionAuthMiddleware({
      authRepo: options.authRepo,
      cookieSecure: options.cookieSecure,
      now: options.now,
    }),
  );
  router.use("*", exportLimiter.middleware);

  router.get("/json", async (c) => {
    const user = c.get("authUser");
    const exportedAt = new Date(nowFn()).toISOString();
    const dateStamp = exportedAt.slice(0, 10);
    const snapshot = await options.slice5Repo.getExportSnapshot(
      user.id,
      exportedAt,
    );
    const payload = ExportJsonResponseSchema.parse(snapshot);

    c.header(
      "Content-Disposition",
      `attachment; filename="${BRAND.slug}-backup-${dateStamp}.json"`,
    );
    c.header("Cache-Control", "no-store");
    return c.json(payload, 200);
  });

  router.get("/csv", async (c) => {
    const user = c.get("authUser");
    const rawDataset = c.req.query("dataset") || "transactions";
    const parsedDataset = ExportDatasetSchema.safeParse(rawDataset);
    if (!parsedDataset.success) {
      throw new AppError({
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message:
          "Choose a valid dataset: transactions, accounts, recurring_bills, or budgets.",
      });
    }

    const exportedAt = new Date(nowFn()).toISOString();
    const dateStamp = exportedAt.slice(0, 10);
    const snapshot = await options.slice5Repo.getExportSnapshot(
      user.id,
      exportedAt,
    );
    const csv = renderCsvForDataset(snapshot, parsedDataset.data);

    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header(
      "Content-Disposition",
      `attachment; filename="${BRAND.slug}-${parsedDataset.data}-${dateStamp}.csv"`,
    );
    c.header("Cache-Control", "no-store");
    return c.body(csv, 200);
  });

  return router;
}
