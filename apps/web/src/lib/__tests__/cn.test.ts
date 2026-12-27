import { describe, expect, it } from "vitest";
import { cn } from "../cn";

describe("cn utility", () => {
  it("merges conditional classes and resolves Tailwind conflicts", () => {
    const includeMuted = false;
    expect(cn("px-2 py-2", includeMuted && "text-muted-foreground", "px-4")).toBe(
      "py-2 px-4",
    );
  });
});
