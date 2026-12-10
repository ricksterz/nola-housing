// Which look the maps' floating controls use. Glass (atlas/atlas-glass.css, glass.css) is the
// default; `?ui=classic` switches to the solid panels for this tab (it survives moving between
// pages) and `?ui=glass` switches back. The choice sets <html data-ui="glass"> or leaves it off,
// and the glass CSS is scoped under that. Readers who ask their system for less transparency or
// more contrast, and browsers without backdrop-filter, get the solid panels either way (the CSS
// checks for them).

const KEY = "nola-ui-preview";
export const DEFAULT_UI = "glass";
export const UIS = new Set(["glass", "classic"]);

/** The look this page should use: from the URL first, then this tab's memory, then the default. */
export function previewFrom(search, stored) {
  const asked = new URLSearchParams(search || "").get("ui");
  if (UIS.has(asked)) return asked;
  return UIS.has(stored) ? stored : DEFAULT_UI;
}

export function applyPreview(win = typeof window === "undefined" ? null : window) {
  if (!win) return null;
  let stored = null;
  try {
    stored = win.sessionStorage.getItem(KEY);
  } catch {
    /* blocked storage: the URL alone decides */
  }
  const asked = new URLSearchParams(win.location.search || "").get("ui");
  const ui = previewFrom(win.location.search, stored);
  try {
    // Remember only an explicit choice, so a change of default reaches everyone else.
    if (UIS.has(asked)) win.sessionStorage.setItem(KEY, asked);
    else if (!UIS.has(stored)) win.sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  if (ui === "glass") win.document.documentElement.dataset.ui = "glass";
  else delete win.document.documentElement.dataset.ui;
  return ui;
}
