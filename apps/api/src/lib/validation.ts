import type { Context } from "hono";
import type { z } from "zod";
import { AppError } from "./errors.js";

export async function parseJsonBody<T extends z.ZodTypeAny>(
  c: Context,
  schema: T,
): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError({
      statusCode: 400,
      code: "INVALID_JSON",
      message: "Request body must be valid JSON.",
    });
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    throw new AppError({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: firstIssue?.message ?? "Please check your input and try again.",
    });
  }

  return parsed.data;
}
