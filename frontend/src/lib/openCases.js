// The report's "Open City cases": an Orleans property's code-enforcement cases the City hasn't
// closed, with what it cited, the fees it lists as unpaid and the next hearing
// (etl/load_case_details.py). Closed cases stay in the timeline.

import { hearingLabel, stageLabel } from "./cityRecords.js";

const CITED_SHOWN = 8;
export const CODE_ENFORCEMENT_URL = "https://nola.gov/next/code-enforcement/home/";

const money = (n) => `$${Number(n).toLocaleString("en-US")}`;

/** "weeds and plant growth, sanitation, roof and 3 more". */
export function citedText(cited, shown = CITED_SHOWN) {
  if (!cited?.length) return null;
  if (cited.length <= shown + 1) {
    return cited.length > 1 ? `${cited.slice(0, -1).join(", ")} and ${cited.at(-1)}` : cited[0];
  }
  return `${cited.slice(0, shown).join(", ")} and ${cited.length - shown} more`;
}

/** One stat ({ label, value, note, wide }) per open case, newest first. `today` is YYYY-MM-DD. */
export function openCases(city, formatDate = (d) => d, today = new Date().toISOString().slice(0, 10)) {
  return (city?.cases || [])
    .filter((c) => c.open === true)
    .map((c) => {
      const hearing = hearingLabel(c.hearing_result);
      const cited = citedText(c.cited);
      const upcoming = c.next_hearing && c.next_hearing >= today;
      return {
        label: `Case ${c.no}${c.filed ? `, filed ${formatDate(c.filed)}` : ""}`,
        value: [`Stage: ${(stageLabel(c.stage) || "not stated").toLowerCase()}`, c.unpaid && `${money(c.unpaid)} listed as unpaid`]
          .filter(Boolean)
          .join(" · "),
        note: [
          cited && `Cited for ${cited}.`,
          hearing && `Hearing${c.hearing ? ` ${formatDate(c.hearing)}` : ""}: ${hearing}.`,
          upcoming && `Next hearing ${formatDate(c.next_hearing)}.`,
          c.status_date && c.status_date <= today && `Last action ${formatDate(c.status_date)}.`,
        ]
          .filter(Boolean)
          .join(" "),
        wide: true,
      };
    });
}

/** The note under the section: what the figures are and what they don't prove. */
export function openCasesNote(city, formatDate = (d) => d) {
  const owed = (city?.cases || []).some((c) => c.open === true && c.unpaid);
  return [
    `From the City's code-enforcement records${city?.as_of ? ` as of ${formatDate(city.as_of)}` : ""}, matched by lot.`,
    "A case is about the property, not a person, and can predate the current owner. Some violations may be fixed already.",
    owed && "Unpaid fines can be added to the property's tax bill as a lien. The amount can be out of date.",
    "Confirm the case and any balance with the City before you buy.",
  ]
    .filter(Boolean)
    .join(" ");
}
