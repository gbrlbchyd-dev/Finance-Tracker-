export type ThemePreference = "system" | "light" | "dark";

const STORAGE_KEY = "color-scheme";

function getColorSchemeMeta(): HTMLMetaElement | null {
  return document.querySelector('meta[name="color-scheme"]');
}

function syncThemeMeta(preference: ThemePreference): void {
  const meta = getColorSchemeMeta();
  if (meta) {
    meta.setAttribute("content", preference === "system" ? "light dark" : preference);
  }
  const lightTheme = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"][data-theme-color="light"]',
  );
  const darkTheme = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"][data-theme-color="dark"]',
  );
  if (preference === "light") {
    lightTheme?.setAttribute("media", "all");
    darkTheme?.setAttribute("media", "not all");
  } else if (preference === "dark") {
    lightTheme?.setAttribute("media", "not all");
    darkTheme?.setAttribute("media", "all");
  } else {
    lightTheme?.setAttribute("media", "(prefers-color-scheme: light)");
    darkTheme?.setAttribute("media", "(prefers-color-scheme: dark)");
  }
}

export function getStoredTheme(): ThemePreference {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (value === "light" || value === "dark") {
      return value;
    }
  } catch {
    // Ignore storage access errors in restricted privacy contexts.
  }
  return "system";
}

export function applyThemePreference(preference: ThemePreference): void {
  syncThemeMeta(preference);

  try {
    if (preference === "system") {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, preference);
    }
  } catch {
    // Theme still applies for the current session even if persistence fails.
  }
}

export function subscribeToThemeStorage(
  onChange: (preference: ThemePreference) => void,
): () => void {
  const handler = (event: StorageEvent): void => {
    if (event.key !== STORAGE_KEY && event.key !== null) {
      return;
    }
    const next = getStoredTheme();
    syncThemeMeta(next);
    onChange(next);
  };

  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}

export function resolveEffectiveTheme(
  preference: ThemePreference,
): "light" | "dark" {
  if (preference === "light" || preference === "dark") {
    return preference;
  }
  if (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }
  return "light";
}
