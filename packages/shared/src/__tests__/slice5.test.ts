import { describe, expect, it } from "vitest";
import { computeBudgetMetrics, getPreviousMonth } from "../slice5.js";

describe("getPreviousMonth", () => {
  it("steps back within the same year", () => {
    expect(getPreviousMonth("2026-12")).toBe("2026-11");
    expect(getPreviousMonth("2026-03")).toBe("2026-02");
  });

  it("wraps across year boundaries", () => {
    expect(getPreviousMonth("2027-01")).toBe("2026-12");
  });
});

describe("computeBudgetMetrics", () => {
  it("computes under-budget metrics without rollover", () => {
    expect(
      computeBudgetMetrics({
        limitMinor: 1_000_000,
        spentMinor: 250_000,
        prevLimitMinor: 1_000_000,
        prevSpentMinor: 600_000,
        rollover: false,
      }),
    ).toEqual({
      carryoverMinor: 0,
      effectiveLimitMinor: 1_000_000,
      remainingMinor: 750_000,
      utilizationPct: 25,
    });
  });

  it("carries over positive unspent remainder when rollover is enabled", () => {
    expect(
      computeBudgetMetrics({
        limitMinor: 1_000_000,
        spentMinor: 700_000,
        prevLimitMinor: 1_000_000,
        prevSpentMinor: 600_000,
        rollover: true,
      }),
    ).toEqual({
      carryoverMinor: 400_000,
      effectiveLimitMinor: 1_400_000,
      remainingMinor: 700_000,
      utilizationPct: 50,
    });
  });

  it("clamps negative previous-month balance to zero carryover", () => {
    expect(
      computeBudgetMetrics({
        limitMinor: 500_000,
        spentMinor: 500_000,
        prevLimitMinor: 500_000,
        prevSpentMinor: 800_000,
        rollover: true,
      }),
    ).toEqual({
      carryoverMinor: 0,
      effectiveLimitMinor: 500_000,
      remainingMinor: 0,
      utilizationPct: 100,
    });
  });

  it("reports negative remaining and >100% when over budget", () => {
    expect(
      computeBudgetMetrics({
        limitMinor: 100_000,
        spentMinor: 125_000,
        rollover: false,
      }),
    ).toEqual({
      carryoverMinor: 0,
      effectiveLimitMinor: 100_000,
      remainingMinor: -25_000,
      utilizationPct: 125,
    });
  });

  it("handles zero-limit edge cases safely", () => {
    expect(
      computeBudgetMetrics({
        limitMinor: 0,
        spentMinor: 0,
        rollover: false,
      }),
    ).toEqual({
      carryoverMinor: 0,
      effectiveLimitMinor: 0,
      remainingMinor: 0,
      utilizationPct: 0,
    });

    expect(
      computeBudgetMetrics({
        limitMinor: 0,
        spentMinor: 1_000,
        rollover: false,
      }),
    ).toEqual({
      carryoverMinor: 0,
      effectiveLimitMinor: 0,
      remainingMinor: -1_000,
      utilizationPct: 100,
    });
  });
});
