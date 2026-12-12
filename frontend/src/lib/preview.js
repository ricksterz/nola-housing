// Which look the maps' floating controls use. Glass (atlas/atlas-glass.css, glass.css) is the
// default; `?ui=classic` switches to the solid panels for this tab (it survives moving between
// pages) and `?ui=glass` switches back. The choice sets <html data-ui="glass"> or leaves it off,
// and the glass CSS is scoped under that. Readers who ask their system for less transparency or
// more contrast get the solid panels either way: checked here, not in the CSS, because a media query
// naming a feature the browser doesn't know (Safari and Firefox don't know
// prefers-reduced-transparency) counts as false, which hid the glass from every iPhone. Browsers
// without backdrop-filter get the solid panels too (the CSS's @supports).

const KEY = "nola-ui-preview";
export const DEFAULT_UI = "glass";
export const UIS = new Set(["glass", "classic"]);

/** The look this page should use: from the URL first, then this tab's memory, then the default. */
export function previewFrom(search, stored) {
  const asked = new URLSearchParams(search || "").get("ui");
  if (UIS.has(asked)) return asked;
  return UIS.has(stored) ? stored : DEFAULT_UI;
}

// System settings that ask for solid panels. matchMedia answers false for a feature it doesn't
// know, so an unsupported setting simply doesn't count.
export const SOLID_QUERIES = ["(prefers-reduced-transparency: reduce)", "(prefers-contrast: more)"];

export function wantsSolid(win) {
  return SOLID_QUERIES.some((q) => {
    try {
      return Boolean(win.matchMedia?.(q).matches);
    } catch {
      return false;
    }
  });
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
  const root = win.document.documentElement;
  const set = () => {
    if (ui === "glass" && !wantsSolid(win)) root.dataset.ui = "glass";
    else delete root.dataset.ui;
  };
  set();
  // Follow the system setting if it changes while the page is open.
  for (const q of SOLID_QUERIES) {
    try {
      win.matchMedia?.(q).addEventListener?.("change", set);
    } catch {
      /* old browsers */
    }
  }
  return ui;
}
