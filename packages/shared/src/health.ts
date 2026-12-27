import { z } from "zod";

export const DatabaseHealthSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("connected"),
    latencyMs: z.number().int().nonnegative(),
  }),
  z.object({
    status: z.literal("unreachable"),
  }),
]);

export const HealthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.literal("finance-tracker-api"),
  timestamp: z.string().datetime(),
  database: DatabaseHealthSchema,
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ApiErrorResponseSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    requestId: z.string().min(1).optional(),
  }),
});

export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
