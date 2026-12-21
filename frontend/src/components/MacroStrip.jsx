import { useEffect, useRef, useState } from "react";
import { DEFAULT_GEO, PARISH_DEFAULT_ZIP, parseGeo, scopeForGeo } from "../lib/geo";
import { fmt, fmtCompactCurrency } from "../lib/theme";
import { monthsSince } from "../lib/rangeUtils";
import { SkeletonStats } from "./Skeleton";
import StatTile from "./StatTile";

const SCOPES = [
  { id: "22051", level: "county", label: "Metairie · Jefferson" },
  { id: "22071", level: "county", label: "New Orleans · Orleans" },
  { id: "35380", level: "metro", label: "Metro" },
];

export default function MacroStrip({ ctx }) {
  const { scorecard, macro, geos, navigate, url } = ctx;
  // On the market overview the ZIP card and this snapshot name the same parish. Elsewhere the
  // snapshot is its own control (those pages have no ZIP card to follow).
  const onOverview = url.view === "overview";
  const area = onOverview ? parseGeo(url.geo) || DEFAULT_GEO : null;
  const [scope, setScope] = useState(() => (area ? scopeForGeo(area, geos) : "22071"));
  const geoKey = `${url.view}|${url.geo || ""}`;
  const seenGeo = useRef(geoKey);
  useEffect(() => {
    if (!onOverview) return;
    const nextArea = parseGeo(url.geo) || DEFAULT_GEO;
    const next = scopeForGeo(nextArea, geos);
    const geoChanged = seenGeo.current !== geoKey;
    seenGeo.current = geoKey;
    // Metro is a choice on top of whatever ZIP is open. A new ZIP (or parish) leaves it.
    setScope((cur) => (!geoChanged && cur === "35380" ? cur : next));
  }, [onOverview, url.geo, geos, geoKey]);

  function selectScope(id) {
    setScope(id);
    if (!onOverview || id === "35380") return;
    const zip = PARISH_DEFAULT_ZIP[id];
    if (!zip || !area) return;
    // Already a ZIP in this parish: leave 70118 on Orleans instead of jumping back to the default.
    if (area.geo_level === "zip" && scopeForGeo(area, geos) === id) return;
    navigate({ geo: `zip:${zip}` });
  }
  const sc = SCOPES.find((s) => s.id === scope);
  const row = scorecard?.rows?.find((r) => r.geo_level === sc.level && r.geo_id === sc.id);
  const mortgage = macro?.mortgage_rate_30yr;
  const loading = !scorecard;

  const tiles = row
    ? [
        { label: "Median sale price", value: fmtCompactCurrency(row.median_sale_price), delta: row.price_yoy_pct, note: `Redfin · ${fmt.monthYear(row.price_month)}`, spark: row.spark_price, accent: true },
        { label: "Typical home value", value: fmtCompactCurrency(row.zhvi), delta: row.zhvi_yoy_pct, note: `Zillow ZHVI · ${fmt.monthYear(row.zhvi_month)}`, spark: row.spark_zhvi },
        { label: "Typical rent", value: row.zori != null ? `${fmt.currency(row.zori)}/mo` : "—", delta: row.zori_yoy_pct, note: row.zori_month ? `Zillow ZORI · ${fmt.monthYear(row.zori_month)}` : "not published" },
        { label: "Gross rent yield", value: fmt.pct(row.gross_yield_pct), note: "annual rent ÷ home value" },
        { label: "Homes sold", value: fmt.int(row.homes_sold), delta: row.sold_yoy_pct, note: "3-mo rolling window" },
        { label: "Median days on market", value: fmt.days(row.median_dom), delta: row.dom_yoy_delta != null ? (row.dom_yoy_delta / Math.max(1, row.median_dom - row.dom_yoy_delta)) * 100 : null, upIsGood: false },
        { label: "Active listings", value: fmt.int(row.active_listings), delta: row.active_yoy_pct, upIsGood: false, spark: row.spark_active },
        { label: "Months of supply", value: fmt.num(row.months_supply), note: "active ÷ monthly sales" },
        { label: "Sale $/sqft", value: row.price_psf != null ? `$${Math.round(row.price_psf)}` : "—", delta: row.psf_yoy_pct },
        { label: "Sale-to-list", value: fmt.pct(row.sale_to_list_ratio), note: `${fmt.pct(row.pct_price_drops, 0)} of listings cut price` },
      ]
    : [];

  return (
    <div className="panel">
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
        <div className="stat-label" style={{ marginBottom: 0 }}>Snapshot</div>
        <div className="seg" role="group" aria-label="Area">
          {SCOPES.map((s) => (
            <button key={s.id} className={`seg-btn${scope === s.id ? " is-active" : ""}`} onClick={() => selectScope(s.id)} aria-pressed={scope === s.id}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="stat-note" style={{ marginLeft: "auto" }}>
          30-yr mortgage:{" "}
          <b style={{ color: "var(--text-bright)" }}>{mortgage?.value != null ? fmt.pct(mortgage.value, 2) : "—"}</b>
          {mortgage?.date ? ` · Freddie Mac via FRED, ${mortgage.date}` : " · FRED refresh pending"}
        </div>
      </div>
      {row && monthsSince(row.price_month) > 2 && (
        <div className="stat-note" style={{ margin: "-6px 0 12px" }}>
          {`Redfin's public release ends at ${fmt.monthYear(row.price_month)} — sale-price figures lag the market.`}
        </div>
      )}
      {loading && (
        <div aria-busy="true">
          <span className="sr-only">Loading market snapshot</span>
          <SkeletonStats />
        </div>
      )}
      {!loading && !row && <div className="empty">No market rows for this area yet.</div>}
      {row && (
        <div className="stat-grid">
          {tiles.map((t) => (
            <StatTile key={t.label} {...t} />
          ))}
        </div>
      )}
    </div>
  );
}
