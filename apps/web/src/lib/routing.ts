export type AppTab =
  | "overview"
  | "transactions"
  | "accounts"
  | "budgets"
  | "security";

export type UnauthRouteView = "landing" | "login" | "register";

const TAB_TO_PATH: Record<AppTab, string> = {
  overview: "/",
  transactions: "/transactions",
  accounts: "/accounts",
  budgets: "/budgets",
  security: "/security",
};

const PATH_TO_TAB = new Map<string, AppTab>([
  ["/", "overview"],
  ["/overview", "overview"],
  ["/transactions", "transactions"],
  ["/accounts", "accounts"],
  ["/budgets", "budgets"],
  ["/security", "security"],
]);

const UNAUTH_TO_PATH: Record<UnauthRouteView, string> = {
  landing: "/",
  login: "/login",
  register: "/register",
};

function normalizePath(pathname: string): string {
  const trimmed = pathname.trim().replace(/\/+$/, "");
  return trimmed.length === 0 ? "/" : trimmed.toLowerCase();
}

export function parseAppTabFromPath(pathname: string): AppTab {
  return PATH_TO_TAB.get(normalizePath(pathname)) ?? "overview";
}

export function buildPathForAppTab(tab: AppTab): string {
  return TAB_TO_PATH[tab];
}

export function parseUnauthViewFromPath(pathname: string): UnauthRouteView {
  const normalized = normalizePath(pathname);
  if (normalized === "/login" || normalized === "/signin") {
    return "login";
  }
  if (normalized === "/register" || normalized === "/signup") {
    return "register";
  }
  return "landing";
}

export function buildPathForUnauthView(view: UnauthRouteView): string {
  return UNAUTH_TO_PATH[view];
}
