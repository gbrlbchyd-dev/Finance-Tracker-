import { describe, expect, it } from "vitest";
import {
  OnboardingCompleteRequestSchema,
  parseDecimalToMinor,
} from "../onboarding.js";

describe("parseDecimalToMinor", () => {
  it("parses exact minor units without floating-point drift", () => {
    expect(parseDecimalToMinor("19.99", "USD")).toBe(1999);
    expect(parseDecimalToMinor("1,250.5", "PHP")).toBe(125050);
    expect(parseDecimalToMinor("0", "PHP")).toBe(0);
    expect(parseDecimalToMinor("-450.25", "PHP")).toBe(-45025);
  });

  it("handles 0-decimal and 3-decimal ISO 4217 currencies", () => {
    expect(parseDecimalToMinor("1500", "JPY")).toBe(1500);
    expect(parseDecimalToMinor("1500.5", "JPY")).toBeNull();
    expect(parseDecimalToMinor("12.345", "KWD")).toBe(12345);
    expect(parseDecimalToMinor("12.3456", "KWD")).toBeNull();
  });

  it("rejects malformed strings", () => {
    expect(parseDecimalToMinor("", "PHP")).toBeNull();
    expect(parseDecimalToMinor("abc", "PHP")).toBeNull();
    expect(parseDecimalToMinor("10.123", "USD")).toBeNull();
  });
});

describe("OnboardingCompleteRequestSchema", () => {
  it("accepts a complete 3-step payload with optional bill", () => {
    const parsed = OnboardingCompleteRequestSchema.parse({
      defaultCurrency: "php",
      payCycleNextDate: "2027-01-15",
      account: {
        name: "GCash",
        type: "e_wallet",
        openingBalanceMinor: 125000,
      },
      recurringBill: {
        name: "Internet",
        amountMinor: 169900,
        nextDueDate: "2027-01-05",
        remainingInstallments: 12,
      },
    });
    expect(parsed.defaultCurrency).toBe("PHP");
    expect(parsed.recurringBill?.remainingInstallments).toBe(12);
  });

  it("accepts skipped recurringBill and rejects non-positive bill amounts", () => {
    expect(
      OnboardingCompleteRequestSchema.parse({
        defaultCurrency: "USD",
        payCycleNextDate: "2027-01-15",
        account: {
          name: "Checking",
          type: "bank",
          openingBalanceMinor: 0,
        },
        recurringBill: null,
      }).recurringBill,
    ).toBeNull();

    expect(
      OnboardingCompleteRequestSchema.safeParse({
        defaultCurrency: "USD",
        payCycleNextDate: "2027-01-15",
        account: {
          name: "Checking",
          type: "bank",
          openingBalanceMinor: 0,
        },
        recurringBill: {
          name: "Bad",
          amountMinor: 0,
          nextDueDate: "2027-01-05",
        },
      }).success,
    ).toBe(false);
  });
});
