// Page addresses. "/" is the hub (Homes, Schools, Flood, Data center power). Tabs and areas have
// real paths ("/ownership/70130/", "/market/jefferson/", the metro market at "/market/"),
// which the deploy pre-builds as HTML for search engines (etl/prerender.py, which uses the same
// paths: keep the two in step). Anything else rides as a query on its tab's path: a property
// lookup is "/property/?q=...", an owner page "/ownership/?owner=...". Those paths are also where
// the link-preview Worker runs (cloudflare/link-previews). Old "/?view=..." links still work.

const PARISH_SLUG = { 22051: "jefferson", 22071: "orleans" };
const SLUG_PARISH = { jefferson: "22051", orleans: "22071" };
// The 3D view is pre-built at /3d/ (etl/prerender.py), like the other tabs. /atlas/, where it
// first lived, is a static 200 page that sends visitors and crawlers to /3d/; if the app still
// loads there, it replaces the URL with /3d/. Any other unknown path opens the app shell (404.html).
const TAB_PATHS = new Set(["scorecard", "rank", "compare", "macro", "property", "ownership", "power", "about", "watchlist", "terms", "privacy", "atlas"]);
// A tab whose address isn't its name: the 3D view lives at /3d/, like FloodLens's flood.nolaatlas.com/3d.
const VIEW_PATH = { atlas: "3d" };
// Addresses that open a tab: its own path, plus /atlas/, where the 3D view first lived.
const PATH_VIEW = { "3d": "atlas", atlas: "atlas" };
// Tabs that show one area; elsewhere the area isn't part of the page, so it's left off.
const AREA_VIEWS = new Set(["overview", "ownership"]);

function areaFromSlug(slug) {
  if (/^\d{5}$/.test(slug)) return `zip:${slug}`;
  return SLUG_PARISH[slug] ? `county:${SLUG_PARISH[slug]}` : undefined;
}

// "zip:70130" -> "70130", "county:22051" -> "jefferson", the metro -> null (the default area),
// anything else -> undefined (no path for it).
function slugFromArea(geo) {
  const [level, id] = (geo || "").split(":");
  if (level === "metro") return null;
  if (level === "zip" && /^\d{5}$/.test(id)) return id;
  if (level === "county") return PARISH_SLUG[id];
  return undefined;
}

/** { view, geo } a path stands for; {} for "/" (the hub) or a path the app doesn't know. */
export function paramsFromPath(pathname) {
  const [first, second] = (pathname || "/").split("/").filter(Boolean);
  if (!first) return {};
  if (first === "market" && !second) return { view: "overview" };
  if ((first === "market" || first === "ownership") && second) {
    const geo = areaFromSlug(second);
    return geo ? { view: first === "market" ? "overview" : "ownership", geo } : {};
  }
  const view = PATH_VIEW[first] || first;
  return TAB_PATHS.has(view) && !second ? { view } : {};
}

/** The address a path should show, when it's an old one for the same page ("/atlas/" -> "/3d/");
 * null when the path is already right. */
export function canonicalPath(pathname) {
  const params = paramsFromPath(pathname);
  if (!params.view || params.geo) return null;
  const path = pathFromParams({ view: params.view });
  return path && path !== pathname ? path : null;
}

/** The URL for a page's parameters: its path, plus any other parameters as a query. Null for a
 * view or area that has no path (the caller falls back to "/?view=..."). */
export function pathFromParams(params) {
  const view = params.view || "home";
  const extra = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (k !== "view" && k !== "geo" && v != null && v !== "") extra.set(k, v);
  const query = extra.toString() ? `?${extra}` : "";
  if (view === "home") return `/${query}`;
  if (!AREA_VIEWS.has(view)) return TAB_PATHS.has(view) ? `/${VIEW_PATH[view] || view}/${query}` : null;
  const slug = params.geo ? slugFromArea(params.geo) : null;
  if (slug === undefined) return null;
  if (view === "overview") return `${slug ? `/market/${slug}/` : "/market/"}${query}`;
  return `${slug ? `/ownership/${slug}/` : "/ownership/"}${query}`;
}
