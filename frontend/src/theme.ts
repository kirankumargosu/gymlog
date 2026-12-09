export type Theme = "dark" | "light" | "ocean" | "forest" | "ember" | "lavender";
const LAST_THEME_KEY = "gymlog-last-theme";

export function isTheme(value: string): value is Theme {
  return value === "dark"
    || value === "light"
    || value === "ocean"
    || value === "forest"
    || value === "ember"
    || value === "lavender";
}

export function getThemeLogoPath(theme: Theme) {
  return `/images/logo/gosu-gym-${theme}.png`;
}

export function getLastTheme(): Theme {
  const savedTheme = localStorage.getItem(LAST_THEME_KEY);
  return savedTheme && isTheme(savedTheme) ? savedTheme : "light";
}

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(LAST_THEME_KEY, theme);
  window.dispatchEvent(new CustomEvent("gymlog:theme-change", { detail: theme }));
}
