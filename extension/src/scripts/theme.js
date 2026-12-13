const THEME_STORAGE_KEY = "theme";

function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
}

function currentTheme() {
    return document.documentElement.getAttribute("data-theme")
        || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
}

browser.storage.local.get(THEME_STORAGE_KEY).then((result) => {
    applyTheme(result.theme || "dark");
});

document.addEventListener("DOMContentLoaded", () => {
    const toggle = document.getElementById("theme-toggle");
    if (!toggle) {
        return;
    }

    toggle.addEventListener("click", () => {
        const next = currentTheme() === "dark" ? "light" : "dark";
        applyTheme(next);
        browser.storage.local.set({ theme: next });
    });
});
