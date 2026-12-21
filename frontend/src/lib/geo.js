// Geography helpers. The authoritative list comes from meta.json (exported by the
// ETL); these constants only shape the UI when meta has not loaded yet.
export const METRO = { geo_level: "metro", geo_id: "35380", name: "New Orleans–Metairie metro" };

// Market opens on an Orleans ZIP: the snapshot above the card defaults to New Orleans · Orleans,
// and 70005 (Old Metairie) is Jefferson. These match etl/config.py ZIPS_BY_PARISH; geos win when
// they've loaded, and this set covers the gap before meta.json arrives.
const JEFFERSON_ZIPS = new Set(["70001", "70002", "70003", "70005", "70006", "70121", "70123"]);
export const DEFAULT_GEO = { geo_level: "zip", geo_id: "70115" };
// Snapshot scope id → a ZIP inside that parish, used when the reader switches parishes.
export const PARISH_DEFAULT_ZIP = { 22051: "70005", 22071: "70115" };

/** Snapshot scope ("22071" Orleans, "22051" Jefferson, "35380" metro) for a market area. */
export function scopeForGeo(geo, geos) {
  if (!geo) return "22071";
  if (geo.geo_level === "metro") return "35380";
  if (geo.geo_level === "county") return String(geo.geo_id);
  if (geo.geo_level === "zip") {
    const id = String(geo.geo_id);
    const found = geos?.find((g) => g.geo_level === "zip" && String(g.geo_id) === id);
    if (found?.parish === "jefferson") return "22051";
    if (found?.parish === "orleans") return "22071";
    return JEFFERSON_ZIPS.has(id) ? "22051" : "22071";
  }
  return "22071";
}

export function parseGeo(s) {
  if (!s) return null;
  const [level, id] = s.split(":");
  return level && id ? { geo_level: level, geo_id: id } : null;
}

export function geoKey(g) {
  return `${g.geo_level}:${g.geo_id}`;
}

export function geoLabel(g, geos) {
  const found = geos?.find((x) => x.geo_level === g.geo_level && x.geo_id === g.geo_id);
  if (g.geo_level === "zip") return `${g.geo_id}${found?.name ? ` · ${found.name}` : ""}`;
  return found?.name || g.geo_id;
}
