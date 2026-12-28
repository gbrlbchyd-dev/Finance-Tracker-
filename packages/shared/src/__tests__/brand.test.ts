import { describe, expect, it } from "vitest";
import { BRAND } from "../brand.js";

describe("BRAND configuration", () => {
  it("defines Paymargin identity and filename-safe slug", () => {
    expect(BRAND.name).toBe("Paymargin");
    expect(BRAND.totpIssuer).toBe("Paymargin");
    expect(BRAND.tagline.length).toBeGreaterThan(0);
    expect(BRAND.description.length).toBeGreaterThan(0);
    expect(BRAND.slug).toMatch(/^[a-z0-9-]+$/);
  });

  it("records Sanzo Wada Combination No. 199 hex swatches", () => {
    expect(BRAND.palette.combinationNumber).toBe(199);
    expect(BRAND.palette.swatches).toHaveLength(3);
    for (const swatch of BRAND.palette.swatches) {
      expect(swatch.name.length).toBeGreaterThan(0);
      expect(swatch.hex).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });
});
