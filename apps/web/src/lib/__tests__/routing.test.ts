import { describe, expect, it } from "vitest";
import {
  buildPathForAppTab,
  buildPathForUnauthView,
  parseAppTabFromPath,
  parseUnauthViewFromPath,
} from "../routing";

describe("History API routing helpers", () => {
  it("maps authenticated paths to app tabs and normalizes slashes/case", () => {
    expect(parseAppTabFromPath("/")).toBe("overview");
    expect(parseAppTabFromPath("/overview/")).toBe("overview");
    expect(parseAppTabFromPath("/Transactions")).toBe("transactions");
    expect(parseAppTabFromPath("/accounts/")).toBe("accounts");
    expect(parseAppTabFromPath("/budgets")).toBe("budgets");
    expect(parseAppTabFromPath("/security")).toBe("security");
    expect(parseAppTabFromPath("/unknown/path")).toBe("overview");
  });

  it("builds canonical URLs for authenticated tabs", () => {
    expect(buildPathForAppTab("overview")).toBe("/");
    expect(buildPathForAppTab("transactions")).toBe("/transactions");
    expect(buildPathForAppTab("accounts")).toBe("/accounts");
    expect(buildPathForAppTab("budgets")).toBe("/budgets");
    expect(buildPathForAppTab("security")).toBe("/security");
  });

  it("maps unauthenticated routes including login/signup aliases", () => {
    expect(parseUnauthViewFromPath("/")).toBe("landing");
    expect(parseUnauthViewFromPath("/login")).toBe("login");
    expect(parseUnauthViewFromPath("/signin/")).toBe("login");
    expect(parseUnauthViewFromPath("/register")).toBe("register");
    expect(parseUnauthViewFromPath("/signup")).toBe("register");
    expect(parseUnauthViewFromPath("/forgot-password")).toBe("forgot-password");
    expect(parseUnauthViewFromPath("/reset-password/")).toBe("reset-password");
    expect(parseUnauthViewFromPath("/something-else")).toBe("landing");

    expect(buildPathForUnauthView("landing")).toBe("/");
    expect(buildPathForUnauthView("login")).toBe("/login");
    expect(buildPathForUnauthView("register")).toBe("/register");
    expect(buildPathForUnauthView("forgot-password")).toBe("/forgot-password");
    expect(buildPathForUnauthView("reset-password")).toBe("/reset-password");
  });
});
