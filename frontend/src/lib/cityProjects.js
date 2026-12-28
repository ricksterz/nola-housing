// What the City has planned near a New Orleans address: street work (road projects, with the pipes
// under them) and planning cases, from two citywide files (etl/load_city_projects.py). The matching
// happens here, so the address isn't sent anywhere.

import { titleCase } from "./names.js";
import { distanceM, fmtDistance } from "./nearby.js";

export const PROJECT_RADIUS_M = 150; // about 500 ft: the block and the next one over
export const STREET_WORK_SHOWN = 3;
export const PLANNING_SHOWN = 4;
export const ROADWORK_URL = "https://roadwork.nola.gov/";
export const PLANNING_URL = "https://data.nola.gov/d/xxb5-5azv";

const WORK = {
  "Full Reconstruction": "full street reconstruction",
  "Patch Mill/Overlay": "patching and repaving",
  "Patch Concrete": "concrete patching",
  "Incidental Road Repairs": "smaller road repairs",
  "Non-Paving Incidentals": "repairs other than paving",
  Streetscape: "streetscape work",
  "Bridge Replacement": "bridge replacement",
  "Bridge Rehabilitation": "bridge repairs",
  "Bridge Restoration": "bridge repairs",
};

// [what it is, what that means]
const KINDS = {
  Variance: ["Variance", "Asks for an exception to a zoning rule, such as height, parking or setbacks."],
  "Conditional Use": ["Conditional use", "Asks for a use the zoning allows only with City Council approval."],
  "Zoning Change": ["Zoning change", "Asks to change a lot's zoning district."],
  "Minor Subdivision": ["Lot line change", "Splits, joins or redraws lots (a minor subdivision)."],
  "Major Subdivision": ["Major subdivision", "Divides land into new lots."],
  "Design Review": ["Design review", "The City checks a project's design against the zoning rules."],
  "Appeal of Safety and Permits": ["Zoning appeal", "Contests a decision by the Department of Safety and Permits."],
  "Appeal of Short Term Rental": ["Short-term rental appeal", null],
  "NPP Notifications": ["Notice to neighbors", "The City listed the neighbors to tell about a possible project. An application may follow."],
};

const BODIES = { CPC: "City Planning Commission", BZA: "Board of Zoning Adjustments", DAC: "Design Advisory Committee" };

/** The City's workflow step with its boards spelled out. A notice to neighbors has none worth showing. */
function stepText(c) {
  if (!c.step || c.kinds.includes("NPP Notifications")) return null;
  return c.step.replace(/\b(CPC|BZA|DAC)\b/g, (b) => BODIES[b]);
}

const isoToday = () => new Date().toISOString().slice(0, 10);
const list = (words) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]);

/** Meters from a point to the nearest part of a line of [lng, lat] points. */
export function distanceToLine(lat, lng, line) {
  const k = Math.cos((lat * Math.PI) / 180); // so a degree east and a degree north are the same length
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [[ax, ay], [bx, by]] = [line[i - 1], line[i]];
    const [dx, dy] = [(bx - ax) * k, by - ay];
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((lng - ax) * k * dx + (lat - ay) * dy) / len2)) : 0;
    best = Math.min(best, distanceM(lat, lng, ay + t * (by - ay), ax + t * (bx - ax)));
  }
  return best;
}

/** "4323-4325 THALIA ST" -> { low: 4323, high: 4325, street: "THALIA ST" }; null without a number. */
export function addressParts(address) {
  const m = /^(\d+)[A-Z]?(?:\s*-\s*(\d+)[A-Z]?)?\s+(.+)$/.exec(String(address || "").toUpperCase().split(",")[0].trim());
  if (!m) return null;
  const low = Number(m[1]);
  return { low, high: Math.max(low, Number(m[2] || 0)), street: m[3] };
}

const overlaps = (a, b) => Boolean(a && b) && a.street === b.street && a.low <= b.high && b.low <= a.high;

const blockName = (b) => {
  const street = b.street ? titleCase(b.street) : "a nearby street";
  return b.low ? `${Math.floor(b.low / 100) * 100} block of ${street}` : street;
};

function workDone(b) {
  const pipes = b.pipes?.length ? `${list(b.pipes)} lines` : null;
  const work = WORK[b.work];
  if (work && pipes) return `${work}, with work on the ${pipes}`;
  return work || (pipes ? `work on the ${pipes}` : "work not described");
}

function when(project, formatDate, today) {
  const show = (d) => (/^\d{4}-/.test(d) ? formatDate(d) : d);
  if (project.phase === "Construction") {
    return ["Under construction", project.finish && `listed finish ${show(project.finish)}`].filter(Boolean).join(" · ");
  }
  if (!project.start || !project.finish || project.finish_by < today) return "Planned · no current dates listed";
  return `Planned · ${show(project.start)} to ${show(project.finish)}`;
}

/** One stat per project with a block near (lat, lng): the address's own block first, then work under
 *  way, then the nearest. `address` is the property's, as the roll writes it. */
export function streetWork(data, { lat, lng, address }, formatDate = (d) => d, today = isoToday()) {
  if (!data?.blocks || lat == null || lng == null) return [];
  const home = addressParts(address);
  const byProject = new Map();
  for (const b of data.blocks) {
    const d = distanceToLine(lat, lng, b.line);
    if (d > PROJECT_RADIUS_M) continue;
    const own = overlaps(home, { street: b.street, low: b.low, high: b.high });
    byProject.set(b.project, [...(byProject.get(b.project) || []), { ...b, d, own }]);
  }
  return [...byProject]
    .map(([at, blocks]) => {
      blocks.sort((a, b) => b.own - a.own || a.d - b.d);
      return { project: data.projects[at], blocks, first: blocks[0] };
    })
    .sort((a, b) => b.first.own - a.first.own || (b.project.phase === "Construction") - (a.project.phase === "Construction") || a.first.d - b.first.d)
    .map(({ project, blocks, first }) => {
      const where = first.own ? `This block (the ${blockName(first)})` : `The ${blockName(first)}, about ${fmtDistance(first.d)} away`;
      const late = project.phase === "Construction" && project.finish_by && project.finish_by < today;
      const more = blocks.length - 1;
      return {
        label: project.name,
        value: when(project, formatDate, today),
        note: [
          `${where}: ${workDone(first)}.`,
          more > 0 && `${more} more ${more === 1 ? "block" : "blocks"} nearby.`,
          late && "That finish date has passed, so the work may be late or already done.",
        ]
          .filter(Boolean)
          .join(" "),
        wide: true,
      };
    });
}

/** One stat per planning case near (lat, lng): this address first, then a hearing to come, then open
 *  cases, newest first. */
export function planningCases(data, { lat, lng, address }, formatDate = (d) => d, today = isoToday()) {
  if (!data?.cases || lat == null || lng == null) return [];
  const home = addressParts(address);
  return data.cases
    .map((c) => ({
      ...c,
      d: distanceM(lat, lng, c.lat, c.lng),
      own: c.addresses.some((a) => overlaps(home, addressParts(a))),
      upcoming: Boolean(c.open && c.hearing && c.hearing >= today),
    }))
    .filter((c) => c.own || c.d <= PROJECT_RADIUS_M)
    .sort((a, b) => b.own - a.own || b.upcoming - a.upcoming || b.open - a.open || b.filed.localeCompare(a.filed))
    .map((c) => {
      const kinds = c.kinds.map((k) => KINDS[k] || [k, null]);
      const others = c.addresses.length - 1;
      const at = `${titleCase(c.addresses[0])}${others > 0 ? ` and ${others} more` : ""}`;
      const step = stepText(c);
      return {
        label: `Case ${c.no}, filed ${formatDate(c.filed)}`,
        value: `${kinds.map(([name], i) => (i ? name.toLowerCase() : name)).join(" and ")} · ${c.own ? "this address" : `${at}, about ${fmtDistance(c.d)} away`}`,
        note: [
          ...kinds.map(([, meaning]) => meaning),
          `${c.open ? "Open" : "Closed"}.${step ? ` Latest step: ${step}.` : ""}`,
          c.result && `Latest result listed: ${c.result}.`,
          c.upcoming && `Hearing listed for ${formatDate(c.hearing)}, ${c.hearing_by}.`,
        ]
          .filter(Boolean)
          .join(" "),
        wide: true,
      };
    });
}

export const streetWorkNote = (data, formatDate = (d) => d) =>
  `From the City's street projects and the Sewerage & Water Board's, within about 500 feet, as of ${formatDate(data.as_of)}. Dates are the City's and often move.`;

export const planningNote = (data, formatDate = (d) => d) =>
  `From the City Planning Commission's list, within about 500 feet, filed in the last two years, as of ${formatDate(data.as_of)}. The list can lag, and hearing dates can move: check the agenda before you go.`;
