// Apply stored color-scheme preference before first paint (external script keeps CSP strict).
(() => {
  try {
    const stored = window.localStorage.getItem("color-scheme");
    const meta = document.querySelector('meta[name="color-scheme"]');
    const lightTheme = document.querySelector('meta[name="theme-color"][data-theme-color="light"]');
    const darkTheme = document.querySelector('meta[name="theme-color"][data-theme-color="dark"]');

    if (stored === "light" || stored === "dark") {
      if (meta) meta.setAttribute("content", stored);
      if (lightTheme) lightTheme.setAttribute("media", stored === "light" ? "all" : "not all");
      if (darkTheme) darkTheme.setAttribute("media", stored === "dark" ? "all" : "not all");
    } else {
      if (meta) meta.setAttribute("content", "light dark");
      if (lightTheme) lightTheme.setAttribute("media", "(prefers-color-scheme: light)");
      if (darkTheme) darkTheme.setAttribute("media", "(prefers-color-scheme: dark)");
    }
  } catch {
    // Ignore storage access errors in restricted privacy contexts.
  }
})();
