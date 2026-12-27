import type { ContentfulStatusCode } from "hono/utils/http-status";

export class AppError extends Error {
  public readonly statusCode: ContentfulStatusCode;
  public readonly code: string;
  public readonly exposeMessage: boolean;

  constructor(options: {
    statusCode: ContentfulStatusCode;
    code: string;
    message: string;
    exposeMessage?: boolean;
    cause?: unknown;
  }) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "AppError";
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.exposeMessage = options.exposeMessage ?? options.statusCode < 500;
  }
}
