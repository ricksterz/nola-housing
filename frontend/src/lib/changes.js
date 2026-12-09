// A property's "Changes on the roll": what moved between refreshes, recorded by etl/changes.py
// (the same fields as the watchlist's snapshot). Each change is { date, field, old, new, tax_year }
// with values as text: whole dollars, "date|price" for a sale, the owner or zone as written.
// Owner names are null when the export left them out.

export const CHANGE_LABELS = {
  owner: "Owner on the roll",
  sale: "Sale on the roll",
  assessed: "Assessed value",
  market: "Assessor market value",
  exempt: "Exemptions (assessed)",
  zone: "FEMA flood zone",
};
const ORDER = ["owner", "sale", "assessed", "market", "exempt", "zone"];
const MONEY = new Set(["assessed", "market", "exempt"]);

const money = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** "2026-01-05|310000" → { date: "2026-01-05", price: 310000 }; either part may be missing. */
export function parseSale(v) {
  if (v == null) return null;
  const [date, price] = String(v).split("|");
  return { date: date || null, price: money(price) };
}

/** One change with its values read back: money as numbers (with the % move), a sale as
 *  { date, price }, owner and zone as text. Unknown fields are dropped (null). */
export function readChange(c) {
  if (!c || !CHANGE_LABELS[c.field]) return null;
  const out = { date: c.date, field: c.field, label: CHANGE_LABELS[c.field], taxYear: c.tax_year ?? null };
  if (MONEY.has(c.field)) {
    out.from = money(c.old);
    out.to = money(c.new);
    if (out.from && out.to != null) out.pct = ((out.to - out.from) / Math.abs(out.from)) * 100;
  } else if (c.field === "sale") {
    out.from = parseSale(c.old);
    out.to = parseSale(c.new);
  } else {
    out.from = c.old ?? null;
    out.to = c.new ?? null;
  }
  return out;
}

/** The timeline grouped by the date each change was seen, newest first: [{ date, items }]. */
export function changeTimeline(changes) {
  const byDate = new Map();
  for (const raw of changes || []) {
    const c = readChange(raw);
    if (!c?.date) continue;
    if (!byDate.has(c.date)) byDate.set(c.date, []);
    byDate.get(c.date).push(c);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([date, items]) => ({ date, items: items.sort((a, b) => ORDER.indexOf(a.field) - ORDER.indexOf(b.field)) }));
}
