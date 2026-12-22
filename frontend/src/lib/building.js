// How a multi-unit building (a condo the roll files under another street, a handful of units)
// opens: the address the reader typed stays the heading, and a short list starts expanded.

/** Street line of a searched address beside the roll's address, or null when they're the same. */
export function filedAs(asked, filed) {
  const a = String(asked || "").split(",")[0].trim();
  const f = String(filed || "").split(",")[0].trim();
  if (!a || !f || a.toUpperCase() === f.toUpperCase()) return null;
  return { asked: a, filed: f };
}

// One owner, or a building small enough to scan without a tap, starts with its units open.
const EXPAND_UP_TO = 8;
export function expandUnitGroups(ownerCount, unitCount) {
  return ownerCount <= 1 || unitCount <= EXPAND_UP_TO;
}
