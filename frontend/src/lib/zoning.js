// The report's "Zoning and historic review" facts for an Orleans parcel, from the City's zoning and
// local historic district maps (etl/load_zoning.py). Jefferson's zoning code is a field on the roll.

const HDLC = "Historic District Landmarks Commission";
const DEMOLITION_URL = "https://nola.gov/next/hdlc/topics/demolition-review/";
const GUIDELINES_URL = "https://nola.gov/nola/media/HDLC/Guidelines/01-Introduction.pdf";
const VCC_URL = "https://nola.gov/next/vieux-carre-commission/home/";

// The partial-control districts the HDLC describes as demolition review only. The others (Garden
// District, Tremé, Esplanade Ridge) were set up by their own ordinances, so the page doesn't say
// which work they cover.
const DEMOLITION_ONLY = new Set(["Uptown", "Carrollton", "Mid-City", "Parkview"]);

/** Where the zoning ordinance lists what a district allows. */
export function articleUrl(article) {
  return Number.isInteger(article) ? `https://czo.nola.gov/article-${article}/` : null;
}

/** What the City reviews in a local historic district: { value, note, link: { href, text } }. */
export function historicReview({ district, control, body }) {
  if (!district) {
    return {
      value: "Not in one",
      note: "By the City's map. A building designated as a landmark on its own still needs review for exterior work.",
    };
  }
  if (body === "VCC") {
    return {
      value: `${district} (French Quarter)`,
      note: "The Vieux Carré Commission must approve all exterior work, even where it can't be seen from the street.",
      link: { href: VCC_URL, text: "Vieux Carré Commission" },
    };
  }
  if (control === "Full") {
    return {
      value: `${district} · full control`,
      note: `The City's ${HDLC} reviews exterior changes that can be seen from the street, and demolition.`,
      link: { href: GUIDELINES_URL, text: "HDLC guidelines" },
    };
  }
  if (control === "Partial" && DEMOLITION_ONLY.has(district)) {
    return {
      value: `${district} · partial control`,
      note: `The City's ${HDLC} reviews demolition here, including removing large parts of a building, but not other exterior work.`,
      link: { href: DEMOLITION_URL, text: "What counts as demolition" },
    };
  }
  return {
    value: control ? `${district} · ${control.toLowerCase()} control` : district,
    note: `The City's ${HDLC} reviews some work here, less than in a full-control district. Ask it what applies before you start.`,
    link: { href: DEMOLITION_URL, text: "HDLC demolition review" },
  };
}

/** The section's stats ({ label, value, note, link }), or [] when the City's maps have nothing here. */
export function zoningStats(zoning) {
  if (!zoning) return [];
  const url = articleUrl(zoning.article);
  return [
    zoning.zone && {
      label: "Zoning",
      value: zoning.zone,
      note: zoning.name ? `${zoning.name}.` : null,
      link: url && { href: url, text: "Allowed uses, height and setbacks" },
    },
    { label: "Local historic district", ...historicReview(zoning) },
  ].filter(Boolean);
}
