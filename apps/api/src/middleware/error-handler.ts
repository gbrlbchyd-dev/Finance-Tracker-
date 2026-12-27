import { ApiErrorResponseSchema } from "@finance-tracker/shared";
import type { ErrorHandler, NotFoundHandler } from "hono";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
import type { AppVariables } from "./request-logger.js";

export function createNotFoundHandler(): NotFoundHandler<{
  Variables: AppVariables;
}> {
  return (c) => {
    const requestId = c.get("requestId");
    const payload = ApiErrorResponseSchema.parse({
      error: {
        code: "NOT_FOUND",
        message: "The requested endpoint does not exist.",
        requestId,
      },
    });
    return c.json(payload, 404);
  };
}

export function createErrorHandler(
  logger: Logger,
): ErrorHandler<{ Variables: AppVariables }> {
  return (err, c) => {
    const requestId = c.get("requestId");

    if (err instanceof AppError) {
      const payload = ApiErrorResponseSchema.parse({
        error: {
          code: err.code,
          message: err.exposeMessage
            ? err.message
            : "Something went wrong on our side. Please try again.",
          requestId,
        },
      });
      return c.json(payload, err.statusCode);
    }

    logger.error("Unhandled request error", {
      requestId,
      method: c.req.method,
      path: c.req.path,
      error: err,
    });

    const payload = ApiErrorResponseSchema.parse({
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong on our side. Please try again.",
        requestId,
      },
    });
    return c.json(payload, 500);
  };
}
