// Design previews that stay off for everyone unless asked for. `?ui=glass` turns the glass
// preview on for this tab (it survives moving between pages); `?ui=classic` turns it off. It sets
// <html data-ui="glass">, and the preview's CSS is scoped under that, so without it the site is
// exactly as before.

const KEY = "nola-ui-preview";
export const PREVIEWS = new Set(["glass"]);

/** The preview this page should show: from the URL first, then this tab's memory. */
export function previewFrom(search, stored) {
  const asked = new URLSearchParams(search || "").get("ui");
  if (asked === "classic") return null;
  if (PREVIEWS.has(asked)) return asked;
  return PREVIEWS.has(stored) ? stored : null;
}

export function applyPreview(win = typeof window === "undefined" ? null : window) {
  if (!win) return null;
  let stored = null;
  try {
    stored = win.sessionStorage.getItem(KEY);
  } catch {
    /* blocked storage: the URL alone decides */
  }
  const ui = previewFrom(win.location.search, stored);
  try {
    if (ui) win.sessionStorage.setItem(KEY, ui);
    else win.sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  if (ui) win.document.documentElement.dataset.ui = ui;
  else delete win.document.documentElement.dataset.ui;
  return ui;
}
