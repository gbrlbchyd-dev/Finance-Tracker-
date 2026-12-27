// Apply stored color-scheme preference before first paint (external script keeps CSP strict).
(() => {
  try {
    const stored = window.localStorage.getItem("color-scheme");
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (!meta) return;
    if (stored === "light" || stored === "dark") {
      meta.setAttribute("content", stored);
    } else {
      meta.setAttribute("content", "light dark");
    }
  } catch {
    // Ignore storage access errors in restricted privacy contexts.
  }
})();
