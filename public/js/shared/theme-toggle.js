(function initThemeToggle() {
  const STORAGE_KEY = "akh_theme";

  function getSavedTheme() {
    try {
      return localStorage.getItem(STORAGE_KEY) === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  }

  function applyTheme(theme) {
    const isDark = theme === "dark";
    if (isDark) {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    try {
      localStorage.setItem(STORAGE_KEY, isDark ? "dark" : "light");
    } catch { /* ignore */ }
    syncButtons(isDark);
  }

  function syncButtons(isDark) {
    document.querySelectorAll("[data-theme-toggle]").forEach(btn => {
      btn.textContent = isDark ? "☀️ Light" : "🌙 Dark";
      btn.title = isDark ? "Switch to Light Mode (Atlassian White & Blue)" : "Switch to Dark Mode (Atlassian Black & Blue)";
      btn.setAttribute("aria-pressed", String(isDark));
    });
  }

  function makeToggleBtn(extraStyle = "") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn sm";
    btn.setAttribute("data-theme-toggle", "1");
    if (extraStyle) btn.setAttribute("style", extraStyle);
    btn.onclick = () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      applyTheme(next);
    };
    return btn;
  }

  function mountToggle() {
    if (document.querySelector("[data-theme-toggle]")) {
      syncButtons(document.documentElement.getAttribute("data-theme") === "dark");
      return;
    }

    const topHost =
      document.querySelector(".topbar-right") ||
      document.querySelector(".top-actions") ||
      document.querySelector(".topbar-actions") ||
      document.querySelector(".top-right");

    if (topHost) {
      topHost.insertBefore(makeToggleBtn(), topHost.firstChild);
    } else {
      // Login page or standalone page without topbar
      const floating = makeToggleBtn(
        "position:fixed;top:16px;right:18px;z-index:99;padding:7px 13px;border-radius:8px;font-size:12px"
      );
      document.body.appendChild(floating);
    }

    syncButtons(document.documentElement.getAttribute("data-theme") === "dark");
  }

  // Apply saved theme immediately before paint
  applyTheme(getSavedTheme());

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountToggle);
  } else {
    mountToggle();
  }
})();
