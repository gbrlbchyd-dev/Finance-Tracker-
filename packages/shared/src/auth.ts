import { z } from "zod";
import { CurrencyCodeSchema, IsoDateSchema } from "./iso.js";

export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Enter your email address.")
  .max(254, "Email address is too long.")
  .email("Enter an email address in the format you@example.com.");

export const PasswordSchema = z
  .string()
  .min(10, "Use at least 10 characters for your password.")
  .max(128, "Password must be 128 characters or fewer.");

export const TotpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Enter the 6-digit code from your authenticator app.");

export const RecoveryCodeSchema = z
  .string()
  .trim()
  .min(6, "Enter a valid recovery code.")
  .max(32, "Enter a valid recovery code.")
  .regex(/^[A-Za-z0-9-]+$/, "Recovery codes contain only letters, numbers, and hyphens.");

export const RegisterRequestSchema = z.object({
  email: EmailSchema,
  password: PasswordSchema,
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const LoginRequestSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1, "Enter your password.").max(128),
  totpCode: TotpCodeSchema.optional(),
  recoveryCode: RecoveryCodeSchema.optional(),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const AuthenticatedUserSchema = z.object({
  id: z.string().uuid(),
  email: EmailSchema,
  defaultCurrency: CurrencyCodeSchema,
  payCycleNextDate: IsoDateSchema.nullable(),
  totpEnabled: z.boolean(),
  hasPassword: z.boolean().default(true),
  onboardingCompletedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type AuthenticatedUser = z.infer<typeof AuthenticatedUserSchema>;

export const AuthProvidersResponseSchema = z.object({
  google: z.boolean(),
});
export type AuthProvidersResponse = z.infer<typeof AuthProvidersResponseSchema>;

export const GoogleMfaVerifyRequestSchema = z
  .object({
    totpCode: TotpCodeSchema.optional(),
    recoveryCode: RecoveryCodeSchema.optional(),
  })
  .refine(
    (data) => Boolean(data.totpCode || data.recoveryCode),
    "Enter a 6-digit authenticator code or a recovery code.",
  );
export type GoogleMfaVerifyRequest = z.infer<typeof GoogleMfaVerifyRequestSchema>;

export const MeResponseSchema = z.object({
  user: AuthenticatedUserSchema,
  needsOnboarding: z.boolean(),
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

export const LoginResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("authenticated"),
    user: AuthenticatedUserSchema,
    needsOnboarding: z.boolean(),
  }),
  z.object({
    status: z.literal("mfa_required"),
  }),
]);
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export const TotpSetupResponseSchema = z.object({
  secret: z.string().min(16),
  otpauthUri: z.string().startsWith("otpauth://totp/"),
  issuer: z.string().min(1),
  accountName: z.string().min(1),
});
export type TotpSetupResponse = z.infer<typeof TotpSetupResponseSchema>;

export const TotpVerifyRequestSchema = z.object({
  code: TotpCodeSchema,
});
export type TotpVerifyRequest = z.infer<typeof TotpVerifyRequestSchema>;

export const TotpVerifyResponseSchema = z.object({
  enabled: z.literal(true),
  verified: z.literal(true),
  recoveryCodes: z.array(z.string().min(1)).optional(),
});
export type TotpVerifyResponse = z.infer<typeof TotpVerifyResponseSchema>;

export const TotpDisableRequestSchema = z
  .object({
    password: z.string().max(128).optional(),
    totpCode: TotpCodeSchema.optional(),
    recoveryCode: RecoveryCodeSchema.optional(),
  })
  .refine(
    (data) => Boolean(data.totpCode || data.recoveryCode),
    "Enter a 6-digit authenticator code or a recovery code.",
  );
export type TotpDisableRequest = z.infer<typeof TotpDisableRequestSchema>;

export const OkResponseSchema = z.object({
  ok: z.literal(true),
});
export type OkResponse = z.infer<typeof OkResponseSchema>;

export const UpdateProfileRequestSchema = z
  .object({
    defaultCurrency: CurrencyCodeSchema.optional(),
    payCycleNextDate: IsoDateSchema.nullable().optional(),
  })
  .refine(
    (data) =>
      data.defaultCurrency !== undefined || data.payCycleNextDate !== undefined,
    "Provide at least one setting to update.",
  );
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;

export const ChangePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password.").max(128),
    newPassword: PasswordSchema,
    totpCode: TotpCodeSchema.optional(),
    recoveryCode: RecoveryCodeSchema.optional(),
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    message: "Choose a new password different from your current password.",
    path: ["newPassword"],
  });
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

export const DeleteAccountRequestSchema = z.object({
  password: z.string().max(128).optional(),
  confirmEmail: EmailSchema.optional(),
  totpCode: TotpCodeSchema.optional(),
  recoveryCode: RecoveryCodeSchema.optional(),
});
export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequestSchema>;
