import { describe, expect, it } from "vitest";
import {
  AuthProvidersResponseSchema,
  AuthenticatedUserSchema,
  EmailSchema,
  ForgotPasswordRequestSchema,
  GoogleMfaVerifyRequestSchema,
  LoginRequestSchema,
  PasswordSchema,
  RecoveryCodeSchema,
  ResetPasswordRequestSchema,
  SecurityEventsListResponseSchema,
  SessionsListResponseSchema,
  TotpCodeSchema,
  TotpDisableRequestSchema,
  TotpRegenerateRecoveryCodesRequestSchema,
  UpdateProfileRequestSchema,
} from "../auth.js";

describe("auth schemas", () => {
  it("normalizes valid emails and rejects malformed ones", () => {
    expect(EmailSchema.parse("  User@Example.COM ")).toBe("user@example.com");
    expect(EmailSchema.safeParse("not-an-email").success).toBe(false);
  });

  it("enforces minimum password length on registration", () => {
    expect(PasswordSchema.safeParse("short").success).toBe(false);
    expect(PasswordSchema.parse("correct horse battery")).toBe(
      "correct horse battery",
    );
  });

  it("validates 6-digit TOTP codes and recovery codes", () => {
    expect(TotpCodeSchema.parse("042819")).toBe("042819");
    expect(TotpCodeSchema.safeParse("42819").success).toBe(false);
    expect(TotpCodeSchema.safeParse("abcdef").success).toBe(false);
    expect(RecoveryCodeSchema.parse("ABCD-EFGH-2345")).toBe("ABCD-EFGH-2345");
  });

  it("accepts login requests with optional MFA fields", () => {
    expect(
      LoginRequestSchema.parse({ email: "a@b.co", password: "secret" }),
    ).toEqual({ email: "a@b.co", password: "secret" });
  });

  it("requires either totpCode or recoveryCode to disable 2FA and allows passwordless Google accounts", () => {
    expect(
      TotpDisableRequestSchema.safeParse({ password: "secret" }).success,
    ).toBe(false);
    expect(
      TotpDisableRequestSchema.safeParse({
        password: "secret",
        totpCode: "123456",
      }).success,
    ).toBe(true);
    expect(
      TotpDisableRequestSchema.safeParse({
        totpCode: "123456",
      }).success,
    ).toBe(true);
  });

  it("validates auth providers, Google MFA verification, and hasPassword default", () => {
    expect(AuthProvidersResponseSchema.parse({ google: true })).toEqual({
      google: true,
      passwordReset: false,
    });
    expect(GoogleMfaVerifyRequestSchema.safeParse({}).success).toBe(false);
    expect(
      GoogleMfaVerifyRequestSchema.safeParse({ totpCode: "123456" }).success,
    ).toBe(true);
    expect(
      AuthenticatedUserSchema.parse({
        id: "11111111-1111-4111-8111-111111111111",
        email: "user@example.com",
        defaultCurrency: "PHP",
        payCycleNextDate: null,
        totpEnabled: false,
        onboardingCompletedAt: null,
        createdAt: "2026-12-27T00:00:00.000Z",
      }).hasPassword,
    ).toBe(true);
  });

  it("validates profile preference updates and rejects empty payloads", () => {
    expect(UpdateProfileRequestSchema.safeParse({}).success).toBe(false);
    expect(
      UpdateProfileRequestSchema.parse({ payCycleNextDate: "2027-01-15" }),
    ).toEqual({ payCycleNextDate: "2027-01-15" });
    expect(
      UpdateProfileRequestSchema.parse({ payCycleNextDate: null }),
    ).toEqual({ payCycleNextDate: null });
    expect(
      UpdateProfileRequestSchema.parse({ defaultCurrency: "usd" }),
    ).toEqual({ defaultCurrency: "USD" });
    expect(
      UpdateProfileRequestSchema.safeParse({ payCycleNextDate: "2027-02-30" })
        .success,
    ).toBe(false);
  });

  it("validates password reset, recovery regeneration, sessions, and security events", () => {
    expect(
      ForgotPasswordRequestSchema.parse({ email: "  Recover@Example.COM " }),
    ).toEqual({ email: "recover@example.com" });
    expect(
      ResetPasswordRequestSchema.safeParse({
        token: "too-short",
        newPassword: "a-valid-long-password",
      }).success,
    ).toBe(false);
    expect(
      ResetPasswordRequestSchema.parse({
        token: "a".repeat(43),
        newPassword: "a-valid-long-password",
      }).token,
    ).toHaveLength(43);

    expect(
      TotpRegenerateRecoveryCodesRequestSchema.safeParse({
        totpCode: "123456",
      }).success,
    ).toBe(true);
    expect(
      TotpRegenerateRecoveryCodesRequestSchema.safeParse({
        totpCode: "bad",
      }).success,
    ).toBe(false);

    expect(
      SessionsListResponseSchema.parse({
        sessions: [
          {
            id: "22222222-2222-4222-8222-222222222222",
            deviceLabel: "Chrome on macOS",
            ipHint: "203.0.113.0/24",
            createdAt: "2027-01-01T00:00:00.000Z",
            lastSeenAt: "2027-01-02T00:00:00.000Z",
            expiresAt: "2027-01-08T00:00:00.000Z",
            isCurrent: true,
          },
        ],
      }).sessions,
    ).toHaveLength(1);

    expect(
      SecurityEventsListResponseSchema.parse({
        events: [
          {
            id: "33333333-3333-4333-8333-333333333333",
            eventType: "password_reset_completed",
            deviceLabel: "Safari on iPhone",
            ipHint: null,
            createdAt: "2027-01-02T00:00:00.000Z",
          },
        ],
      }).events,
    ).toHaveLength(1);
  });
});
