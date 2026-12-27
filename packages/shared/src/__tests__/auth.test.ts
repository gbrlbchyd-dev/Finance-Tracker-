import { describe, expect, it } from "vitest";
import {
  EmailSchema,
  LoginRequestSchema,
  PasswordSchema,
  RecoveryCodeSchema,
  TotpCodeSchema,
  TotpDisableRequestSchema,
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

  it("requires either totpCode or recoveryCode to disable 2FA", () => {
    expect(
      TotpDisableRequestSchema.safeParse({ password: "secret" }).success,
    ).toBe(false);
    expect(
      TotpDisableRequestSchema.safeParse({
        password: "secret",
        totpCode: "123456",
      }).success,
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
});
