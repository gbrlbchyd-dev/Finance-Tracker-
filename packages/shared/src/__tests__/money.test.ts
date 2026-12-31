import { describe, expect, it } from "vitest";
import { getCurrencyMinorUnits } from "../iso.js";
import {
  calculateAccountBalance,
  calculateMonthlyCashflow,
  calculateSafeToSpend,
  formatMinor,
  getAmountInputMode,
  minorToPlainDecimal,
  parseToMinor,
} from "../money.js";

describe("parseToMinor & minorToPlainDecimal", () => {
  it("handles 2-decimal, 0-decimal (JPY), and 3-decimal (KWD) currencies accurately", () => {
    expect(parseToMinor("19.99", "USD")).toBe(1999);
    expect(parseToMinor("1,234.50", "PHP")).toBe(123450);
    expect(parseToMinor("0.10", "PHP")).toBe(10);
    expect(parseToMinor("2500", "JPY")).toBe(2500);
    expect(parseToMinor("2500.5", "JPY")).toBeNull();
    expect(parseToMinor("12.345", "KWD")).toBe(12345);
    expect(parseToMinor("12.3456", "KWD")).toBeNull();
    expect(parseToMinor("-500.75", "PHP")).toBe(-50075);
    expect(parseToMinor("-0", "PHP")).toBe(0);
    expect(parseToMinor("10.001", "USD")).toBeNull();
  });

  it("derives minor units dynamically for unlisted ISO currencies via Intl fallback", () => {
    expect(getCurrencyMinorUnits("CLP")).toBe(0);
    expect(getCurrencyMinorUnits("ISK")).toBe(0);
    expect(getCurrencyMinorUnits("PHP")).toBe(2);
    expect(getCurrencyMinorUnits("KWD")).toBe(3);
  });

  it("round-trips editable plain decimals", () => {
    expect(minorToPlainDecimal(125050, "PHP")).toBe("1250.50");
    expect(minorToPlainDecimal(-4505, "USD")).toBe("-45.05");
    expect(minorToPlainDecimal(5, "PHP")).toBe("0.05");
    expect(minorToPlainDecimal(2500, "JPY")).toBe("2500");
    expect(minorToPlainDecimal(12345, "KWD")).toBe("12.345");
  });
});

describe("getAmountInputMode", () => {
  it("returns text for signed adjustments, numeric for zero-decimal currencies, and decimal otherwise", () => {
    expect(getAmountInputMode("PHP", true)).toBe("text");
    expect(getAmountInputMode("JPY", true)).toBe("text");
    expect(getAmountInputMode("JPY", false)).toBe("numeric");
    expect(getAmountInputMode("PHP", false)).toBe("decimal");
    expect(getAmountInputMode("USD", false)).toBe("decimal");
    expect(getAmountInputMode("KWD", false)).toBe("decimal");
  });
});

describe("formatMinor", () => {
  it("formats minor units with exact ISO 4217 precision", () => {
    const jpy = formatMinor(2500, "JPY", "en-US");
    expect(jpy).toContain("2,500");
    expect(jpy).not.toContain(".");

    const usd = formatMinor(-1999, "USD", "en-US");
    expect(usd).toContain("19.99");
    expect(usd).toContain("-");

    const kwd = formatMinor(12345, "KWD", "en-US");
    expect(kwd).toContain("12.345");

    const usdCode = formatMinor(1999, "USD", { locale: "en-PH", showCode: true });
    expect(usdCode).toContain("USD");
    expect(usdCode).toContain("19.99");

    const negPhpCode = formatMinor(-50025, "PHP", { locale: "en-PH", showCode: true });
    expect(negPhpCode).toContain("PHP");
    expect(negPhpCode).toContain("500.25");
    expect(negPhpCode).toContain("-");
  });
});

describe("calculateAccountBalance", () => {
  it("adds income/transfer_in/signed adjustments and subtracts expense/transfer_out", () => {
    const balance = calculateAccountBalance(100_000, [
      { type: "income", amountMinor: 50_000 },
      { type: "expense", amountMinor: 20_000 },
      { type: "transfer_out", amountMinor: 15_000 },
      { type: "transfer_in", amountMinor: 5_000 },
      { type: "adjustment", amountMinor: -2_500 },
      { type: "adjustment", amountMinor: 1_000 },
    ]);
    expect(balance).toBe(118_500);
  });
});

describe("calculateMonthlyCashflow", () => {
  it("excludes transfers and month-boundary entries while including signed adjustments", () => {
    const result = calculateMonthlyCashflow(
      [
        { type: "income", amountMinor: 300_000, occurredOn: "2027-01-01" },
        { type: "expense", amountMinor: 120_000, occurredOn: "2027-01-31" },
        { type: "transfer_out", amountMinor: 50_000, occurredOn: "2027-01-15" },
        { type: "transfer_in", amountMinor: 50_000, occurredOn: "2027-01-15" },
        { type: "adjustment", amountMinor: -5_000, occurredOn: "2027-01-20" },
        { type: "income", amountMinor: 999_999, occurredOn: "2026-12-31" },
        { type: "expense", amountMinor: 999_999, occurredOn: "2027-02-01" },
      ],
      "2027-01",
    );
    expect(result).toEqual({
      month: "2027-01",
      incomeMinor: 300_000,
      expenseMinor: 120_000,
      adjustmentMinor: -5_000,
      netCashflowMinor: 175_000,
    });
  });
});

describe("calculateSafeToSpend", () => {
  it("reserves active bills due strictly before next payday and ignores paused/completed", () => {
    const result = calculateSafeToSpend({
      liquidBalanceMinor: 500_000,
      nextPaydayDate: "2027-01-15",
      asOfDate: "2027-01-05",
      upcomingBills: [
        { amountMinor: 50_000, nextDueDate: "2027-01-02", status: "active" }, // overdue
        { amountMinor: 100_000, nextDueDate: "2027-01-14", status: "active" }, // day before payday
        { amountMinor: 75_000, nextDueDate: "2027-01-15", status: "active" }, // on payday -> excluded
        { amountMinor: 40_000, nextDueDate: "2027-01-10", status: "paused" },
        { amountMinor: 30_000, nextDueDate: "2027-01-10", status: "completed" },
      ],
    });
    expect(result).toEqual({
      liquidBalanceMinor: 500_000,
      reservedBillsMinor: 150_000,
      safeToSpendMinor: 350_000,
      dueBillsCount: 2,
    });
  });

  it("can exclude overdue bills when includeOverdue is false and returns full balance when payday is null", () => {
    const noOverdue = calculateSafeToSpend({
      liquidBalanceMinor: 200_000,
      nextPaydayDate: "2027-01-15",
      asOfDate: "2027-01-05",
      includeOverdue: false,
      upcomingBills: [
        { amountMinor: 50_000, nextDueDate: "2027-01-04", status: "active" },
        { amountMinor: 25_000, nextDueDate: "2027-01-05", status: "active" },
      ],
    });
    expect(noOverdue.reservedBillsMinor).toBe(25_000);
    expect(noOverdue.safeToSpendMinor).toBe(175_000);

    const noPayday = calculateSafeToSpend({
      liquidBalanceMinor: 200_000,
      nextPaydayDate: null,
      upcomingBills: [
        { amountMinor: 50_000, nextDueDate: "2027-01-05", status: "active" },
      ],
    });
    expect(noPayday.reservedBillsMinor).toBe(0);
    expect(noPayday.safeToSpendMinor).toBe(200_000);
  });
});
