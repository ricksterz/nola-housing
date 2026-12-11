// A property's timeline: every dated record this site has for it, in one list, newest first.
// - Building permits, code-enforcement cases and short-term rental licenses (Orleans, the City's
//   open data: lib/cityRecords.js), each on the date it was filed or issued.
// - Changes on the Assessor's roll and FEMA's map between refreshes (lib/changes.js), on the date
//   this site first saw them.
// - A sale whose date the roll publishes.
// Items keep their source record (`record`), so the page words each kind its own way.

import { readChange } from "./changes.js";

export const TIMELINE_KINDS = {
  permit: "Permits",
  case: "Code cases",
  rental: "Rental licenses",
  roll: "Roll changes",
  sale: "Sales",
};
const KIND_ORDER = Object.keys(TIMELINE_KINDS);
const CITY_KIND = { permits: "permit", cases: "case", rentals: "rental" };

const cityDate = {
  permit: (r) => r.filed || r.issued || r.status_date,
  case: (r) => r.filed || r.status_date,
  rental: (r) => r.issued || r.applied,
};

/** All of a property's dated records as [{ date, kind, record }], newest first. Records without a
 *  date are left out (the City lists a few). */
export function buildTimeline(data) {
  const items = [];
  const city = data?.city;
  for (const [key, kind] of Object.entries(CITY_KIND)) {
    for (const record of city?.[key] || []) {
      const date = cityDate[kind](record);
      if (date) items.push({ date, kind, record });
    }
  }
  for (const raw of data?.changes || []) {
    const change = readChange(raw);
    if (change?.date) items.push({ date: change.date, kind: "roll", record: change });
  }
  const p = data?.parcel;
  // A sale the roll dates, unless a roll change already records that same sale.
  const saleSeen = items.some((i) => i.kind === "roll" && i.record.field === "sale" && i.record.to?.date === p?.last_sale_date);
  if (p?.last_sale_date && !saleSeen) {
    items.push({ date: p.last_sale_date, kind: "sale", record: { price: p.last_sale_price ?? null } });
  }
  return items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)));
}

/** The kinds present, in a fixed order, with how many of each the timeline holds and how many more
 *  the City has that the page doesn't carry (it keeps the latest ten of each). */
export function timelineKinds(items, city) {
  const counts = {};
  for (const i of items) counts[i.kind] = (counts[i.kind] || 0) + 1;
  return KIND_ORDER.filter((k) => counts[k]).map((kind) => {
    const key = Object.keys(CITY_KIND).find((k) => CITY_KIND[k] === kind);
    const total = key ? Math.max(city?.counts?.[key] ?? 0, counts[kind]) : counts[kind];
    return { kind, label: TIMELINE_KINDS[kind], shown: counts[kind], more: total - counts[kind] };
  });
}

/** Items grouped by year, newest first: [{ year, items }]. */
export function byYear(items) {
  const groups = [];
  for (const item of items) {
    const year = item.date.slice(0, 4);
    if (groups.at(-1)?.year !== year) groups.push({ year, items: [] });
    groups.at(-1).items.push(item);
  }
  return groups;
}
