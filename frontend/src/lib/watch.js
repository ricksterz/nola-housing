// Atlas Watch: what the site-wide "what changed" feed (data/changes.json, written by
// etl/changes.py Feed) says about a saved list. The feed holds [lookup, field, date, zip] rows and
// no names or values; the matching happens here, in the browser, so nothing about the list leaves
// it. No React: the push service worker reuses this.

export const FEED_FIELDS = {
  owner: ["new owner", "new owners"],
  sale: ["sale", "sales"],
  assessed: ["assessed value change", "assessed value changes"],
  market: ["market value change", "market value changes"],
  exempt: ["exemption change", "exemption changes"],
  zone: ["flood zone change", "flood zone changes"],
};
const ORDER = Object.keys(FEED_FIELDS);

const day = (iso) => (typeof iso === "string" ? iso.slice(0, 10) : null);

function shiftDays(isoDay, days) {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Rows of a feed as objects, dropping anything malformed. */
export function feedRows(feed) {
  const rows = Array.isArray(feed?.items) ? feed.items : [];
  return rows
    .filter((r) => Array.isArray(r) && typeof r[0] === "string" && FEED_FIELDS[r[1]] && typeof r[2] === "string")
    .map(([id, field, date, zip]) => ({ id, field, date, zip: zip || null }));
}

/**
 * What moved for a saved list over the `days` before the feed's last update:
 *   homes  [{ id, label, fields, date }]  saved properties that moved after they were saved
 *   zips   [{ id, label, counts, total }] activity in saved ZIPs, by field
 * `since` is the first day counted; `after` (a feed date an alert already covered) moves it later.
 * Empty lists when the feed has nothing.
 */
export function watchDigest(feed, list, { days = 30, after = null } = {}) {
  const updated = day(feed?.updated);
  if (!updated) return { since: null, updated: null, homes: [], zips: [] };
  let since = shiftDays(updated, days - 1);
  if (feed.from && feed.from > since) since = feed.from;
  // Only what came after an earlier alert's feed date.
  if (after && shiftDays(after, -1) > since) since = shiftDays(after, -1);
  const rows = feedRows(feed).filter((r) => r.date >= since && r.date <= updated);

  const homes = [];
  for (const it of list.filter((i) => i.type === "property")) {
    const saved = day(it.savedAt) || "";
    const mine = rows.filter((r) => r.id === it.id && r.date >= saved);
    if (!mine.length) continue;
    const fields = ORDER.filter((f) => mine.some((r) => r.field === f));
    homes.push({ id: it.id, label: it.label, fields, date: mine.reduce((a, r) => (r.date > a ? r.date : a), "") });
  }

  const zips = [];
  for (const it of list.filter((i) => i.type === "zip")) {
    const counts = {};
    for (const r of rows) if (r.zip === it.id) counts[r.field] = (counts[r.field] || 0) + 1;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    if (total) zips.push({ id: it.id, label: it.label, counts, total });
  }
  return { since, updated, homes, zips };
}

/** "3 sales · 2 new owners" for a ZIP's counts, in a fixed order. */
export function countsText(counts) {
  return ORDER.filter((f) => counts[f])
    .map((f) => `${counts[f]} ${FEED_FIELDS[f][counts[f] === 1 ? 0 : 1]}`)
    .join(" · ");
}

/** "new owner, sale" for a home's fields. */
export function fieldsText(fields) {
  return fields.map((f) => FEED_FIELDS[f][0]).join(", ");
}

/** One line for a notification: the homes first, then the busiest ZIP. Null when nothing moved. */
export function digestLine(digest) {
  const parts = [];
  const { homes, zips } = digest;
  if (homes.length === 1) parts.push(`${homes[0].label}: ${fieldsText(homes[0].fields)}`);
  else if (homes.length > 1) parts.push(`${homes.length} saved homes changed on the roll`);
  if (zips.length) {
    const top = zips.reduce((a, z) => (z.total > a.total ? z : a));
    parts.push(`${top.label}: ${countsText(top.counts)}`);
  }
  return parts.length ? parts.join(". ") : null;
}

/**
 * What a weekly alert says, from the feed, the saved list and the feed date the last alert
 * covered (null for the first). Browsers require every push to show a notification, so when none
 * of the saved items moved it says that plainly.
 */
export function alertFor(feed, list, lastUpdated = null) {
  const digest = watchDigest(feed, list, { days: 30, after: lastUpdated });
  const line = digestLine(digest);
  const n = digest.homes.length + digest.zips.length;
  return {
    title: line ? `NOLA Atlas: ${n === 1 ? "1 saved item" : `${n} saved items`} changed` : "NOLA Atlas: new data",
    body: line || "The Assessor's roll and FEMA's flood map were updated. Nothing you saved changed.",
    updated: digest.updated,
    changed: Boolean(line),
  };
}
