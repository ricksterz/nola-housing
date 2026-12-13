// Rank ZIPs: the reader weighs a few housing facts, and each ZIP is scored on them in the browser.
// Nothing about the weights or the ranking leaves the page (the analytics see only the view name).
//
// Fair Housing: every criterion is about the homes, their cost, the market or FEMA's flood map.
// Nothing describes who lives in a ZIP (race, color, religion, sex, disability, family status,
// national origin, income), and crime and school ratings stay out: both stand in for those and
// would steer readers. Keep it that way when adding a criterion (CLAUDE.md, "Rank ZIPs").

import { annualTax } from "./costs.js";

export const MAX_WEIGHT = 5;

/** A year of tax (after the homestead exemption) and flood insurance on the ZIP's typical home. */
export function yearlyCost(z) {
  const price = z.row?.zhvi;
  const tax = z.costs?.tax;
  const flood = z.costs?.flood?.all?.median;
  if (!price || !tax || flood == null) return null;
  return Math.round(annualTax(tax, price, { homestead: true, exempt: z.exempt }) + flood);
}
const MISSING_PART = 50;

// value(zip) reads one ZIP's figure from its scorecard row and costs entry; better says which end
// wins. A ZIP without the figure sits that criterion out.
export const CRITERIA = [
  {
    key: "price",
    short: "Typical value",
    label: "Lower home prices",
    detail: "Typical home value (Zillow Home Value Index)",
    better: "low",
    value: (z) => z.row?.zhvi ?? null,
    format: "money",
  },
  {
    key: "cost",
    short: "Tax + flood insurance",
    label: "Lower tax and flood insurance for the price",
    detail:
      "A year of property tax on a typical home you live in (after the homestead exemption) plus the ZIP's median flood insurance premium, as a share of the home's value, so cheaper homes don't count twice",
    better: "low",
    // A share of the value, so it doesn't count cheaper homes twice; the dollars are shown alongside.
    value: (z) => {
      const yearly = yearlyCost(z);
      return yearly == null ? null : yearly / z.row.zhvi;
    },
    format: "costShare",
  },
  {
    key: "flood",
    short: "Flood map",
    label: "Less of the ZIP in FEMA high-risk flood zones",
    detail: "Share of properties the FEMA flood map puts in an A or V zone",
    better: "low",
    value: (z) => {
      const zones = z.costs?.zones;
      return zones?.properties > 0 ? zones.sfha / zones.properties : null;
    },
    format: "share",
  },
  {
    key: "trend",
    short: "12-month change",
    label: "Values rising",
    detail: "Typical home value, change over the last 12 months",
    better: "high",
    value: (z) => z.row?.zhvi_yoy_pct ?? null,
    format: "change",
  },
  {
    key: "choice",
    short: "Supply",
    label: "More homes to choose from",
    detail: "Months of supply: how long the homes for sale would last at the current pace of sales (Redfin)",
    better: "high",
    value: (z) => z.row?.months_supply ?? null,
    format: "months",
  },
  {
    key: "yield",
    short: "Gross yield",
    label: "Rent high for the price",
    detail: "Gross rent yield: a year of typical rent divided by the typical home value",
    better: "high",
    value: (z) => z.row?.gross_yield_pct ?? null,
    format: "pct",
  },
];

export const PRESETS = [
  { key: "home", label: "A home to live in", weights: { price: 4, cost: 4, flood: 4, trend: 1, choice: 2, yield: 0 } },
  { key: "rental", label: "A rental to buy", weights: { price: 3, cost: 3, flood: 2, trend: 2, choice: 1, yield: 5 } },
  { key: "even", label: "Everything equal", weights: { price: 3, cost: 3, flood: 3, trend: 3, choice: 3, yield: 3 } },
];
export const DEFAULT_WEIGHTS = PRESETS[0].weights;

/** The ZIPs to rank: each scorecard ZIP row with its costs entry. */
export function zipRows(scorecard, costs) {
  const exempt = costs?.homestead_exempt_value;
  return (scorecard?.rows || [])
    .filter((r) => r.geo_level === "zip")
    .map((row) => ({ zip: row.geo_id, name: row.name, parish: row.parish, row, costs: costs?.zips?.[row.geo_id] || null, exempt }));
}

/**
 * Score each ZIP 0–100 on the weighted criteria. A criterion's part is the ZIP's standing among the
 * ZIPs that have that figure (best = 100, worst = 0, ties share), so one extreme ZIP can't squash
 * the rest; the score is the weighted average of the parts. A weighted figure a ZIP doesn't have
 * counts as the middle (50), so a gap neither lifts nor sinks it, and is listed in `missing`.
 * Returned best first, with each criterion's value and part.
 */
export function rankZips(zips, weights) {
  const active = CRITERIA.filter((c) => (weights[c.key] || 0) > 0);
  const values = new Map(zips.map((z) => [z.zip, Object.fromEntries(CRITERIA.map((c) => [c.key, c.value(z)]))]));
  const parts = new Map(zips.map((z) => [z.zip, {}]));
  for (const c of CRITERIA) {
    const have = zips.map((z) => [z.zip, values.get(z.zip)[c.key]]).filter(([, v]) => v != null && Number.isFinite(v));
    for (const [zip, v] of have) {
      if (have.length < 2) {
        parts.get(zip)[c.key] = 50;
        continue;
      }
      let worse = 0;
      let ties = 0;
      for (const [other, w] of have) {
        if (other === zip) continue;
        if (w === v) ties += 1;
        else if (c.better === "low" ? w > v : w < v) worse += 1;
      }
      parts.get(zip)[c.key] = Math.round(((worse + ties / 2) / (have.length - 1)) * 100);
    }
  }
  const ranked = zips.map((z) => {
    const p = parts.get(z.zip);
    let sum = 0;
    let total = 0;
    const missing = [];
    for (const c of active) {
      if (p[c.key] == null) missing.push(c.key);
      sum += weights[c.key] * (p[c.key] ?? MISSING_PART);
      total += weights[c.key];
    }
    return { ...z, values: values.get(z.zip), parts: p, missing, score: total ? Math.round(sum / total) : null };
  });
  return ranked.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.zip.localeCompare(b.zip));
}

/** The weighted criteria a ZIP does best and worst on (part ≥ 67 / ≤ 33), heaviest first. */
export function standouts(result, weights) {
  const order = CRITERIA.filter((c) => (weights[c.key] || 0) > 0 && result.parts[c.key] != null).sort(
    (a, b) => weights[b.key] - weights[a.key]
  );
  return {
    strong: order.filter((c) => result.parts[c.key] >= 67).map((c) => c.key),
    weak: order.filter((c) => result.parts[c.key] <= 33).map((c) => c.key),
  };
}

/** Weights as a short URL value, in criteria order ("4-4-4-1-2-0"), and back (bad input → defaults). */
export function weightsToParam(weights) {
  return CRITERIA.map((c) => clamp(weights[c.key])).join("-");
}
export function weightsFromParam(param) {
  const bits = String(param || "").split("-");
  if (bits.length !== CRITERIA.length || bits.some((b) => !/^[0-5]$/.test(b))) return { ...DEFAULT_WEIGHTS };
  return Object.fromEntries(CRITERIA.map((c, i) => [c.key, clamp(Number(bits[i]))]));
}
const clamp = (v) => Math.max(0, Math.min(MAX_WEIGHT, Math.round(Number(v) || 0)));

/** A criterion's value as text: "$312K", "1.1% of value ($3,410 a year)", "18% high-risk", "+1.2%",
 * "4.1 months", "6.9%". ``z`` is the ZIP, for the dollars beside a share. */
export function formatValue(format, v, z = null) {
  if (v == null || !Number.isFinite(v)) return "no data";
  if (format === "costShare") {
    const dollars = z ? yearlyCost(z) : null;
    return `${(v * 100).toFixed(2)}% of value${dollars ? ` ($${dollars.toLocaleString("en-US")} a year)` : ""}`;
  }
  if (format === "money") return v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : `$${Math.round(v / 1000)}K`;
  if (format === "share") return `${Math.round(v * 100)}% high-risk`;
  if (format === "change") return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
  if (format === "months") return `${v.toFixed(1)} months`;
  if (format === "pct") return `${v.toFixed(1)}%`;
  return String(v);
}
