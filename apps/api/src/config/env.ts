import { z } from "zod";

const BooleanStringSchema = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

const EnvSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    DATABASE_URL: z
      .string()
      .trim()
      .min(1, "DATABASE_URL is required")
      .refine(
        (value) =>
          value.startsWith("postgres://") || value.startsWith("postgresql://"),
        "DATABASE_URL must use postgres:// or postgresql:// scheme",
      ),
    DATABASE_SSL: BooleanStringSchema.default("true"),
    DATABASE_SSL_REJECT_UNAUTHORIZED: BooleanStringSchema.default("false"),
    DATABASE_CA_CERT: z.string().optional(),
    FRONTEND_ORIGIN: z
      .string()
      .trim()
      .url("FRONTEND_ORIGIN must be a valid origin URL")
      .transform((value) => new URL(value).origin)
      .default("http://localhost:5173"),
    SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
    COOKIE_SECURE: BooleanStringSchema.optional(),
    TOTP_ENCRYPTION_KEY: z
      .string()
      .trim()
      .min(32, "TOTP_ENCRYPTION_KEY must be at least 32 characters"),
  })
  .transform((data) => ({
    ...data,
    COOKIE_SECURE: data.COOKIE_SECURE ?? data.NODE_ENV === "production",
  }));

export type AppEnv = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}
