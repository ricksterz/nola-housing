// An Orleans property's City records (etl/load_city_records.py): building permits, code-enforcement
// cases and short-term rental licenses from data.nola.gov, newest first. The export carries at most
// ten of each and the full count in `counts`. Owners, applicants, contractors and STR operators are
// never in the data, nor the permits' free-text descriptions.

export const CITY_DATASETS = {
  permits: "https://data.nola.gov/d/rcm3-fn58",
  cases: "https://data.nola.gov/d/u6yx-v2tw",
  rentals: "https://data.nola.gov/d/en36-xvxg",
};

/** "6 - Case Closed" → "Case closed"; "X - Processing" → "Processing". */
export function stageLabel(stage) {
  if (!stage) return null;
  const text = String(stage).replace(/^\s*[\dX]+\s*-\s*/i, "").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : null;
}

/** How a case's latest hearing ended, in plain words, or null when there was none to report. */
export function hearingLabel(result) {
  if (!result) return null;
  const text = String(result).replace(/\s+/g, " ").trim();
  if (/^result pending$/i.test(text) || /^reset$/i.test(text)) return null;
  return text.replace(/^Found Guilty$/i, "Guilty");
}

/** The kinds that have records, with how many are shown and how many there are. */
export function cityKinds(city) {
  if (!city) return [];
  return ["permits", "cases", "rentals"]
    .map((kind) => {
      const items = Array.isArray(city[kind]) ? city[kind] : [];
      const total = Math.max(city.counts?.[kind] ?? 0, items.length);
      return { kind, items, total, more: total - items.length };
    })
    .filter((k) => k.items.length > 0);
}

/** Whether any short-term rental license here is in force (issued and not yet expired) on `today`. */
export function activeRental(city, today = new Date().toISOString().slice(0, 10)) {
  return (city?.rentals || []).some((r) => /^issued$/i.test(r.status || "") && (!r.expires || r.expires >= today));
}
