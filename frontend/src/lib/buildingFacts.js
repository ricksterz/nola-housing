// The report's "Building" facts for an Orleans parcel, from the City's building outlines and
// new-construction permits (etl/load_buildings.py). The roll the City publishes has no building
// details. Jefferson's year built and living area, where known, are fields on its roll instead.

const count = (n) => Number(n).toLocaleString("en-US");

/** The section's stats ({ label, value, note }), or [] when the City's data has nothing usable.
 *  `formatDate` turns "2015-06-09" into the page's date style. */
export function buildingFacts(structure, formatDate = (d) => d) {
  if (!structure) return [];
  const { home, footprint, others } = structure;
  const both = home?.two_family ? "For the two-family building as filed, normally both units together." : null;
  return [
    home && {
      label: "New home signed off",
      value: formatDate(home.finished),
      note: `The City's last sign-off on new-construction permit ${home.permit}. It can come after the building was done.`,
    },
    home?.beds && { label: "Bedrooms when built", value: count(home.beds), note: both },
    home?.baths && { label: "Bathrooms when built", value: count(home.baths), note: both },
    home?.sqft && {
      label: "Size when built",
      value: `${count(home.sqft)} sq ft`,
      note: "As stated on the permit, not measured. Later changes aren't included.",
    },
    footprint && {
      label: others ? "Largest building's footprint" : "Building footprint",
      value: `≈ ${count(footprint)} sq ft`,
      note: `The ground it covers, seen from above. Not living area: it leaves out upper floors and can include porches.${
        others ? ` The City's map shows ${count(others)} other structure${others === 1 ? "" : "s"} on the lot.` : ""
      }`,
    },
  ].filter(Boolean);
}

/** Where the section's figures come from, naming only the sources it used. */
export function buildingSource({ home, footprint, as_of }) {
  const from = [
    home && "new-construction permits",
    footprint && "building outlines, which carry no date and can miss recent work",
  ].filter(Boolean);
  return `From the City's ${from.join(" and ")} (pulled ${as_of}). Check the figures yourself before you rely on them.`;
}
