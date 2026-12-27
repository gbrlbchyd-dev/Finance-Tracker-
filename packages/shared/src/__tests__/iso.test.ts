import { describe, expect, it } from "vitest";
import {
  CurrencyCodeSchema,
  IsoDateSchema,
  IsoMonthSchema,
  getCurrencyMinorUnits,
} from "../iso.js";

describe("ISO 4217 helpers", () => {
  it("normalizes valid 3-letter currency codes", () => {
    expect(CurrencyCodeSchema.parse("php")).toBe("PHP");
    expect(CurrencyCodeSchema.parse(" usd ")).toBe("USD");
  });

  it("rejects invalid currency codes", () => {
    expect(CurrencyCodeSchema.safeParse("US").success).toBe(false);
    expect(CurrencyCodeSchema.safeParse("US1").success).toBe(false);
  });

  it("returns exact minor-unit decimal precision including 0-decimal currencies", () => {
    expect(getCurrencyMinorUnits("PHP")).toBe(2);
    expect(getCurrencyMinorUnits("JPY")).toBe(0);
    expect(getCurrencyMinorUnits("KWD")).toBe(3);
    expect(getCurrencyMinorUnits("XYZ")).toBe(2);
  });
});

describe("ISO 8601 schemas", () => {
  it("accepts valid calendar dates including leap days", () => {
    expect(IsoDateSchema.parse("2026-12-27")).toBe("2026-12-27");
    expect(IsoDateSchema.parse("2024-02-29")).toBe("2024-02-29");
  });

  it("rejects nonexistent calendar dates", () => {
    expect(IsoDateSchema.safeParse("2026-02-30").success).toBe(false);
    expect(IsoDateSchema.safeParse("2025-02-29").success).toBe(false);
    expect(IsoDateSchema.safeParse("2026-13-01").success).toBe(false);
    expect(IsoDateSchema.safeParse("27-12-2026").success).toBe(false);
  });

  it("validates YYYY-MM months", () => {
    expect(IsoMonthSchema.parse("2026-01")).toBe("2026-01");
    expect(IsoMonthSchema.safeParse("2026-00").success).toBe(false);
    expect(IsoMonthSchema.safeParse("2026-13").success).toBe(false);
  });
});
