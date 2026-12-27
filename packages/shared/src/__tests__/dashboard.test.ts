import { describe, expect, it } from "vitest";
import {
  advanceDueDateByOneMonth,
  daysBetweenIsoDates,
  getRecentMonths,
} from "../dashboard.js";

describe("dashboard date helpers", () => {
  it("advances due dates across month boundaries and clamps to month end", () => {
    expect(advanceDueDateByOneMonth("2027-01-31", 31)).toBe("2027-02-28");
    expect(advanceDueDateByOneMonth("2027-02-28", 31)).toBe("2027-03-31");
    expect(advanceDueDateByOneMonth("2028-01-31", 31)).toBe("2028-02-29");
    expect(advanceDueDateByOneMonth("2026-12-15", 15)).toBe("2027-01-15");
  });

  it("computes exact UTC day differentials", () => {
    expect(daysBetweenIsoDates("2026-12-27", "2027-01-15")).toBe(19);
    expect(daysBetweenIsoDates("2027-01-15", "2027-01-15")).toBe(0);
    expect(daysBetweenIsoDates("2027-01-15", "2027-01-12")).toBe(-3);
  });

  it("returns chronological recent months across year boundaries", () => {
    expect(getRecentMonths("2027-02", 4)).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
  });
});
