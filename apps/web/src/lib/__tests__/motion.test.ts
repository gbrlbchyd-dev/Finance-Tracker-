import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MOTION_CONFIRM_HOLD_MS,
  MOTION_EXIT_MS,
  MOTION_ROW_EXIT_MS,
  MOTION_TAP_DELAY_MS,
  MOTION_TOAST_EXIT_MS,
  getEffectiveMotionDelay,
  prefersReducedMotion,
  runViewTransition,
  scrollIntoViewCalm,
} from "../motion.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubMatchMedia(matches: boolean): void {
  vi.stubGlobal("window", {
    matchMedia: vi.fn((query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? matches : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
}

describe("editorial motion helpers", () => {
  it("exports calm timing constants within editorial bounds", () => {
    expect(MOTION_EXIT_MS).toBeGreaterThanOrEqual(120);
    expect(MOTION_EXIT_MS).toBeLessThanOrEqual(180);
    expect(MOTION_TOAST_EXIT_MS).toBe(150);
    expect(MOTION_ROW_EXIT_MS).toBe(150);
    expect(MOTION_TAP_DELAY_MS).toBeGreaterThanOrEqual(60);
    expect(MOTION_TAP_DELAY_MS).toBeLessThanOrEqual(120);
    expect(MOTION_CONFIRM_HOLD_MS).toBe(1500);
  });

  it("collapses JS-scheduled delays to 0ms when reduced motion is enabled", () => {
    stubMatchMedia(false);
    expect(getEffectiveMotionDelay(150)).toBe(150);
    expect(getEffectiveMotionDelay(0)).toBe(0);

    stubMatchMedia(true);
    expect(getEffectiveMotionDelay(150)).toBe(0);
    expect(getEffectiveMotionDelay(90)).toBe(0);
  });

  it("detects prefers-reduced-motion safely across environments", () => {
    expect(prefersReducedMotion()).toBe(false);

    stubMatchMedia(true);
    expect(prefersReducedMotion()).toBe(true);

    stubMatchMedia(false);
    expect(prefersReducedMotion()).toBe(false);
  });

  it("uses auto scroll behavior when reduced motion is enabled and smooth otherwise", () => {
    const scrollIntoView = vi.fn();
    const mockEl = { scrollIntoView } as unknown as Element;

    stubMatchMedia(true);
    scrollIntoViewCalm(mockEl, "start");
    expect(scrollIntoView).toHaveBeenLastCalledWith({
      behavior: "auto",
      block: "start",
    });

    stubMatchMedia(false);
    scrollIntoViewCalm(mockEl, "center");
    expect(scrollIntoView).toHaveBeenLastCalledWith({
      behavior: "smooth",
      block: "center",
    });

    scrollIntoViewCalm(null);
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("bypasses startViewTransition when reduced motion is enabled", () => {
    stubMatchMedia(true);
    const startViewTransition = vi.fn();
    vi.stubGlobal("document", {
      startViewTransition,
      getElementById: vi.fn(() => null),
    });

    let updated = false;
    runViewTransition(() => {
      updated = true;
    });

    expect(updated).toBe(true);
    expect(startViewTransition).not.toHaveBeenCalled();
  });
});
