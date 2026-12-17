// The ZIP market figures an address report can show, and the path to that ZIP's market page.
// Figures come from the scorecard row when it has loaded (each series at its own latest month,
// with the year-over-year change) and otherwise from the parcel's joined market columns. A
// figure is included only when that value is actually present.

import { pathFromParams } from "./routes.js";

function finite(value) {
  const n = Number(value);
  return value == null || value === "" || !Number.isFinite(n) ? null : n;
}

/** Up to three ZIP figures: median home value, median sale price, typical rent. */
export function zipMarketFigures(parcel, row) {
  const home = finite(row?.zhvi ?? parcel?.zhvi);
  const sale = finite(row?.median_sale_price ?? parcel?.redfin_median_sale_price);
  const rent = finite(row?.zori ?? parcel?.zori);
  // Year-over-year and the month belong to the scorecard series, not to a parcel column that
  // happens to hold the same kind of number from a different month.
  const onRow = (key) => row != null && row[key] != null && row[key] !== "";
  const figures = [];
  if (home != null) {
    figures.push({
      key: "zhvi",
      label: "Median home value",
      value: home,
      yoy: onRow("zhvi") ? finite(row.zhvi_yoy_pct) : null,
      month: onRow("zhvi") ? row.zhvi_month || null : null,
      source: "Zillow ZHVI",
    });
  }
  if (sale != null) {
    figures.push({
      key: "sale",
      label: "Median sale price",
      value: sale,
      yoy: onRow("median_sale_price") ? finite(row.price_yoy_pct) : null,
      month: onRow("median_sale_price") ? row.price_month || null : null,
      source: "Redfin",
    });
  }
  if (rent != null) {
    figures.push({
      key: "rent",
      label: "Typical rent",
      value: rent,
      yoy: onRow("zori") ? finite(row.zori_yoy_pct) : null,
      month: onRow("zori") ? row.zori_month || null : null,
      source: "Zillow ZORI",
      per: "mo",
    });
  }
  return figures;
}

/** The market page for a ZIP (`/market/70115/`), or null when it isn't a ZIP. */
export function zipMarketPath(zip) {
  if (!/^\d{5}$/.test(zip || "")) return null;
  return pathFromParams({ view: "overview", geo: `zip:${zip}` });
}
