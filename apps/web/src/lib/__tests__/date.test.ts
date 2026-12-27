import { describe, expect, it } from "vitest";
import {
  getLocalDateIso,
  getLocalMonthIso,
  getLocalSuggestedDateIso,
} from "../date.js";

describe("local date helpers", () => {
  it("formats local calendar date and month without UTC shift", () => {
    const sample = new Date(2026, 11, 27, 0, 15, 0);
    expect(getLocalDateIso(sample)).toBe("2026-12-27");
    expect(getLocalMonthIso(sample)).toBe("2026-12");
  });

  it("advances across month and year boundaries cleanly", () => {
    const sample = new Date(2026, 11, 27, 0, 15, 0);
    expect(getLocalSuggestedDateIso(7, sample)).toBe("2027-01-03");
    expect(getLocalSuggestedDateIso(14, sample)).toBe("2027-01-10");
  });
});
