// Light / dark chrome. PORTED from app/js/app.js 8924-8941 (`applyTheme`, the `btn-theme` click handler)
// and the pre-paint script in app/label_app.html: `html[data-theme="dark"]` is the one switch, the light
// theme is the bare `:root` block (so `delete dataset.theme`, never `data-theme="light"`), and the choice
// is remembered in localStorage under the app's own key. The tokens are label.css's (app.css's dark block).
//   NEW (labeller): the same switch also sets the `dark` class, which is what Chakra v3's semantic tokens
//   (the sliders, selects and segmented controls of the left panel) key off.
// Light is the default and the OS preference is NOT followed, as the deployed app (a dark OS would
// otherwise silently recolour a labelling instrument).
export type Theme = "light" | "dark";
export const THEME_KEY = "recover-labels:theme";

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function applyTheme(t: Theme): void {
  const root = document.documentElement;
  if (t === "dark") root.dataset.theme = "dark";
  else delete root.dataset.theme;
  root.classList.toggle("dark", t === "dark");
  root.classList.toggle("light", t !== "dark");
}

export function setTheme(t: Theme): void {
  applyTheme(t);
  try { localStorage.setItem(THEME_KEY, t); }
  catch { /* private mode: the choice lasts the session */ }
}

/** Called once before React renders (main.tsx) so the first paint is already the right theme. */
export function initTheme(): void {
  let saved: string | null = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch { /* private mode */ }
  applyTheme(saved === "dark" ? "dark" : "light");
}
