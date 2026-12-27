import {
  CategoriesListResponseSchema,
  CategoryResponseSchema,
  CreateCategoryRequestSchema,
  OkResponseSchema,
  UpdateCategoryRequestSchema,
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
      message: "Invalid category identifier.",
    });
  }
  return parsed.data;
}

export function createCategoriesRoutes(options: {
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
    const categories = await options.ledgerRepo.listCategories(user.id);
    return c.json(CategoriesListResponseSchema.parse({ categories }), 200);
  });

  router.post("/", async (c) => {
    const user = c.get("authUser");
    const body = await parseJsonBody(c, CreateCategoryRequestSchema);
    const category = await options.ledgerRepo.createCategory({
      userId: user.id,
      name: body.name,
      kind: body.kind,
    });
    return c.json(CategoryResponseSchema.parse({ category }), 201);
  });

  router.patch("/:id", async (c) => {
    const user = c.get("authUser");
    const categoryId = parseId(c.req.param("id"));
    const body = await parseJsonBody(c, UpdateCategoryRequestSchema);
    const category = await options.ledgerRepo.updateCategory({
      userId: user.id,
      categoryId,
      name: body.name,
      kind: body.kind,
    });
    if (!category) {
      throw new AppError({
        statusCode: 404,
        code: "CATEGORY_NOT_FOUND",
        message: "Category not found.",
      });
    }
    return c.json(CategoryResponseSchema.parse({ category }), 200);
  });

  router.delete("/:id", async (c) => {
    const user = c.get("authUser");
    const categoryId = parseId(c.req.param("id"));
    const deleted = await options.ledgerRepo.deleteCategory(
      user.id,
      categoryId,
    );
    if (!deleted) {
      throw new AppError({
        statusCode: 404,
        code: "CATEGORY_NOT_FOUND",
        message: "Category not found.",
      });
    }
    return c.json(OkResponseSchema.parse({ ok: true }), 200);
  });

  return router;
}
