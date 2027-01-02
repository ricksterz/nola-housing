// Address parsing for search: units, USPS-style abbreviations, and a trailing city/state/ZIP
// even when the reader left the commas out ("1300 Perdido St New Orleans LA 70112").
// Same rules as backend/queries.py (usps_style, strip_place_suffix, split_unit).

const STREET_TYPES = "ST|AVE|AV|BLVD|BL|DR|RD|LN|PL|CT|WAY|HWY|PKWY|PKY|CIR|TER|ROW|SQ|WALK|LOOP|TRCE|PLZ|CV|EXPY|PT|XING|ALY|TRL|BND|PATH";
const UNIT_WORD = /\s*(?:\b(?:UNIT|APT|APARTMENT|STE|SUITE)\b\.?|#)\s*([A-Z0-9][A-Z0-9-]*)/;
const BARE_UNIT = new RegExp(`^(\\d+[A-Z]?\\s.*\\b(?:${STREET_TYPES})\\b)\\s+([A-Z]?\\d+[A-Z]?(?:-\\d*[A-Z]?)?)$`);
const isUnitToken = (t) => /\d/.test(t) || /^[A-Z]$/.test(t);

// Written-out street types and directions to the roll's abbreviations ("417 South Solomon Street"
// -> "417 S SOLOMON ST"). Same rules as backend/queries.py usps_style.
export const USPS_TYPES = {
  STREET: "ST", AVENUE: "AVE", BOULEVARD: "BLVD", DRIVE: "DR", ROAD: "RD", LANE: "LN", PLACE: "PL", COURT: "CT",
  HIGHWAY: "HWY", PARKWAY: "PKWY", CIRCLE: "CIR", TERRACE: "TER", SQUARE: "SQ", TRACE: "TRCE", PLAZA: "PLZ",
  COVE: "CV", EXPRESSWAY: "EXPY", POINT: "PT", CROSSING: "XING", ALLEY: "ALY", TRAIL: "TRL", BEND: "BND",
};
const USPS_DIRECTIONS = { NORTH: "N", SOUTH: "S", EAST: "E", WEST: "W" };
const USPS_WORDS = {
  SAINT: "ST", FIRST: "1ST", SECOND: "2ND", THIRD: "3RD", FOURTH: "4TH", FIFTH: "5TH", SIXTH: "6TH",
  SEVENTH: "7TH", EIGHTH: "8TH", NINTH: "9TH", TENTH: "10TH", ELEVENTH: "11TH", TWELFTH: "12TH",
};
const isType = (w) => w in USPS_TYPES || Object.values(USPS_TYPES).includes(w);

// Longest first so "OLD METAIRIE" wins over "METAIRIE", and "NEW ORLEANS" is one place name.
// Only places this site covers: a Kenner or Chalmette suffix stays on, so a lookup there misses
// rather than opening a same-named street in Orleans or Metairie.
const PLACE_SUFFIXES = [
  "UNITED STATES OF AMERICA",
  "UNITED STATES",
  "OLD METAIRIE",
  "OLD JEFFERSON",
  "NEW ORLEANS",
  "RIVER RIDGE",
  "LOUISIANA",
  "METAIRIE",
  "HARAHAN",
  "USA",
  "LA",
];

export function uspsStyle(street) {
  let words = street.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[.,]/g, " ").replace(/\s+/g, " ").trim().split(" ");
  if (!words[0]) return street;
  const numbered = /^\d/.test(words[0]);
  if (numbered && words.length >= 4 && words.at(-1) in USPS_DIRECTIONS && isType(words.at(-2))) {
    words = [words[0], words.at(-1), ...words.slice(1, -1)];
  }
  if (words.length >= 3 && words.at(-1) in USPS_TYPES) words[words.length - 1] = USPS_TYPES[words.at(-1)];
  // A bare unit after a written-out type ("... PLACE 11B").
  else if (words.length >= 4 && words.at(-2) in USPS_TYPES && isUnitToken(words.at(-1))) words[words.length - 2] = USPS_TYPES[words.at(-2)];
  if (numbered && words.length >= 4 && words[1] in USPS_DIRECTIONS) words[1] = USPS_DIRECTIONS[words[1]];
  if (numbered) words = [words[0], ...words.slice(1).map((w) => USPS_WORDS[w] || w)];
  return words.join(" ");
}

/** Drop a trailing city, state, ZIP or country, with or without commas. Leaves the street. */
export function stripPlaceSuffix(text) {
  let s = String(text || "").toUpperCase().replace(/[;]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return s;
  const original = s;
  for (let i = 0; i < 6; i++) {
    const before = s;
    s = s.replace(/\s+\d{5}(?:-\d{4})?$/, "");
    for (const place of PLACE_SUFFIXES) {
      if (s === place) break;
      if (s.endsWith(` ${place}`)) {
        s = s.slice(0, -(place.length + 1)).trim();
        break;
      }
    }
    if (s === before) break;
  }
  return s || original;
}

/** "600 Port of New Orleans Pl, New Orleans, LA 70130 apt 11B" -> { street: "600 PORT OF NEW ORLEANS PL", unit: "11B" } */
export function parseAddress(q) {
  let text = (q || "").toUpperCase().replace(/\s+/g, " ").trim();
  // A leading "#" on a house number ("#1300 Perdido St") is punctuation, not a unit.
  text = text.replace(/^#\s*(?=\d)/, "");
  let unit = null;
  const m = UNIT_WORD.exec(text);
  if (m && m.index > 0 && isUnitToken(m[1])) {
    unit = m[1];
    text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`.replace(/\s+/g, " ").trim();
  }
  const head = text.split(/[,;]/)[0].trim();
  let street = uspsStyle(stripPlaceSuffix(head));
  if (!unit) {
    const b = BARE_UNIT.exec(street);
    if (b) [street, unit] = [b[1], b[2]];
  }
  return { street, unit };
}

/** True when a stored index address is the same street as the parsed query, including roll
 *  forms the query normalizer rewrites ("130 EAST POINT CT" vs "130 E POINT CT"). */
export function indexAddressEquals(stored, needle) {
  if (!stored || !needle) return false;
  if (stored === needle) return true;
  return uspsStyle(stored) === needle;
}

export function indexAddressStartsWith(stored, needle) {
  if (!stored || !needle) return false;
  if (stored.startsWith(needle)) return true;
  return uspsStyle(stored).startsWith(needle);
}

export function indexAddressIncludes(stored, needle) {
  if (!stored || !needle) return false;
  if (stored.includes(needle)) return true;
  return uspsStyle(stored).includes(needle);
}
