// The light/dark choice, shared with People (people.nolaatlas.com) through one cookie on
// nolaatlas.com: localStorage is separate for each site. With no choice, the
// device's setting decides. The cookie is set only when the reader uses the theme button, and the
// Privacy Policy says so. index.html reads it before
// first paint, and nola-people's site/common.js writes the same one: change all three together.
export function readThemeChoice(cookies) {
  return /(?:^|; )atlas_theme=(light|dark)(?:;|$)/.exec(cookies)?.[1] ?? null;
}

export function themeCookie(theme, hostname) {
  const shared = hostname === "nolaatlas.com" || hostname.endsWith(".nolaatlas.com");
  // Elsewhere (localhost, preview hosts) it stays on that host, where a nolaatlas.com cookie is refused.
  return `atlas_theme=${theme}; Path=/; Max-Age=31536000; SameSite=Lax${shared ? "; Domain=nolaatlas.com; Secure" : ""}`;
}

export function saveThemeChoice(theme) {
  try {
    document.cookie = themeCookie(theme, window.location.hostname);
  } catch {
    /* cookies blocked */
  }
}

// Each visit extends a choice already made: Safari drops cookies set by scripts after 7 days.
export function renewThemeChoice() {
  try {
    const saved = readThemeChoice(document.cookie);
    if (saved) saveThemeChoice(saved);
  } catch {
    /* cookies blocked */
  }
}
