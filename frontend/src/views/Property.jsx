import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Line, LineChart } from "recharts";
import { getCityProjects, getOwnershipCosts, getPropertyLookup, getStreet, getTrend, markCutOff, parcelQuery, suggestOwners, suggestStreets, unitRecordLabel } from "../api";
import AddressSearch from "../components/AddressSearch";
import ChartPanel from "../components/ChartPanel";
import PageHeading from "../components/PageHeading";
import { EVENTS, analyticsEnabled, trackEvent } from "../lib/metrics";
import { noteLookup, paramsFromReport, reportLookupKey } from "../lib/lookupStats";
import { markLookupSource, peekLookupSource, takeLookupSource } from "../lib/lookupSource";
import ShareReportButton from "../components/ShareReportButton";
import { floodInfo } from "../lib/flood";
import { CITY_DATASETS, activeRental, hearingLabel, stageLabel } from "../lib/cityRecords";
import { TIMELINE_KINDS, buildTimeline, byYear, timelineKinds } from "../lib/timeline";
import { subdivisionName, titleCase } from "../lib/names";
import { assessorMarket, yearlyCost } from "../lib/costs";
import { utilityFor } from "../lib/power";
import { floodLensLink, peopleLink } from "../lib/links";
import { wakeFloodLens } from "../lib/floodlens";
import FloodLensDetails from "../components/FloodLensDetails";
import NearbySchools from "../components/NearbySchools";
import AssessmentComparison from "../components/AssessmentComparison";
import NearbyMap from "../components/NearbyMap";
import WatchButton from "../components/WatchButton";
import ReportFeedback from "../components/ReportFeedback";
import StatTile from "../components/StatTile";
import Table from "../components/Table";
import { Frame, currencyAxis, lineProps } from "../components/charts";
import { monthLabel } from "../lib/rangeUtils";
import { fmt, fmtCompactCurrency, seriesColor } from "../lib/theme";
import { expandUnitGroups, filedAs } from "../lib/building";
import { zipMarketFigures, zipMarketPath } from "../lib/zipMarket";
import { PLANNING_SHOWN, PLANNING_URL, ROADWORK_URL, STREET_WORK_SHOWN, planningCases, planningNote, streetWork, streetWorkNote } from "../lib/cityProjects";
import { CODE_ENFORCEMENT_URL, openCases, openCasesNote } from "../lib/openCases";
import { buildingFacts, buildingSource } from "../lib/buildingFacts";
import { zoningStats } from "../lib/zoning";
import { readRecent, rememberSearch } from "../lib/recentSearches";

// Streets as examples: they open a street's list of addresses, so no one's home is the demo.
const STREET_EXAMPLES = ["Magazine St", "Metairie Rd", "Esplanade Ave"];

// What goes in the search box and the URL for a parcel: its address, or its parcel number when it
// has no street address or shares one with another parcel (the export marks those with `lookup`).
function parcelQueryText(parcel, lookup) {
  return lookup || parcel.full_address || `Parcel ${parcel.parcel_id}`;
}

// The same for any lookup result: a parcel page, or a building's list of units.
function queryText(d) {
  if (d.asked) return d.asked;
  return d.parcel ? parcelQueryText(d.parcel, d.lookup) : d.building.full;
}

export default function Property({ ctx }) {
  const { meta, theme, navigate, url, scorecard } = ctx;
  const [address, setAddress] = useState(url.q || "");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(Boolean(url.q));
  const [error, setError] = useState(null);
  const [trend, setTrend] = useState(null);
  const [street, setStreet] = useState(null); // { name, count, cities, entries } for a street list
  const count = meta?.property_count ?? null;
  const boxRef = useRef(null);
  const searchSeq = useRef(0);
  const [recent, setRecent] = useState(readRecent);

  // FloodLens sleeps when idle; start waking it while the reader is still typing.
  useEffect(() => wakeFloodLens(), []);

  // Load the address in the URL: on arrival, and again when Back/Forward changes it. A search
  // rewrites q to the full address it found, which then matches and doesn't search twice.
  useEffect(() => {
    if (url.q && (!data || url.q !== queryText(data))) search(url.q);
  }, [url.q]); // eslint-disable-line react-hooks/exhaustive-deps

  // A street list in the URL (?street=bonnabel-blvd), shown when no single address is. What's on
  // screen follows the URL (showStreet / showParcel below), so Back and Forward just work.
  useEffect(() => {
    if (!url.street || url.q) return;
    let cancelled = false;
    getStreet(url.street)
      .then((st) => {
        if (cancelled) return;
        setStreet(st);
        setAddress(st.name);
        setRecent(rememberSearch({ kind: "street", id: st.slug, label: st.name }));
      })
      .catch((e) => !cancelled && setError({ message: e.message, nearby: [] }));
    return () => {
      cancelled = true;
    };
  }, [url.street, url.q]);
  const showStreet = Boolean(url.street && !url.q && street?.slug === url.street);
  const showParcel = Boolean(data && url.q);
  const showLookup = !url.q && !url.street;

  useEffect(() => {
    const zip = data?.parcel?.zip_code;
    if (!zip) return;
    getTrend("zip", zip).then((t) => setTrend(t.series)).catch(() => setTrend(null));
  }, [data]);

  // A nearby home picked from the map or list: open it and bring the search box back into view,
  // keeping the previous home in history so Back returns to it.
  function reportSource() {
    if (showStreet) {
      const prior = peekLookupSource();
      return prior === "sample" || prior === "recent" || prior === "atlas" ? prior : "street";
    }
    if (data?.building && !data?.parcel) return "building";
    return "nearby";
  }

  function pickNearby(street) {
    setAddress(street);
    search(street, { push: true, source: reportSource() });
    boxRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function openStreet(slug, { replace = false, label } = {}) {
    setError(null);
    if (label) setRecent(rememberSearch({ kind: "street", id: slug, label }));
    navigate({ street: slug, q: null }, { replace });
  }

  function countReport(d, entrySource) {
    const key = reportLookupKey(d);
    if (!key) return;
    const flags = noteLookup(key, { enabled: analyticsEnabled() });
    trackEvent(EVENTS.propertyLookup, {
      params: paramsFromReport(d, { entrySource, repeat: flags.repeat, daysSince: flags.daysSince }),
    });
  }

  async function search(addr = address, { push = false, source } = {}) {
    if (!addr.trim()) return;
    const seq = ++searchSeq.current;
    const entrySource = source || peekLookupSource() || "url";
    // A street name with no house number opens that street's list; otherwise an owner's name
    // opens their owner page (or their one property).
    // A name that arrived in the URL (from the home page's box) is replaced by the page it opens,
    // so Back doesn't land on the name and send the reader straight forward again.
    if (!parcelQuery(addr) && !/^\d/.test(addr.trim())) {
      const replace = !push && url.q === addr;
      const [best] = await suggestStreets(addr, 1);
      if (seq !== searchSeq.current) return;
      if (best) {
        trackEvent(EVENTS.searchStreet);
        openStreet(best.slug, { replace, label: best.name || addr.trim() });
        return;
      }
      const [owner] = await suggestOwners(addr, 1);
      if (seq !== searchSeq.current) return;
      if (owner) trackEvent(EVENTS.searchOwner);
      if (owner?.kind === "owner") {
        takeLookupSource();
        markLookupSource("search");
        navigate({ view: "ownership", owner: owner.slug, q: null, street: null }, { replace });
        return;
      }
      if (owner) addr = owner.address;
    }
    const counted = parcelQuery(addr) ? EVENTS.searchParcel : EVENTS.searchAddress;
    setLoading(true);
    setError(null);
    setData(null);
    setTrend(null);
    getPropertyLookup(addr)
      .then((d) => {
        if (seq !== searchSeq.current) return;
        trackEvent(counted);
        if (d.building && !d.parcel) trackEvent(EVENTS.openBuilding);
        takeLookupSource();
        countReport(d, entrySource);
        setData(d);
        // Show the full "street, city, LA zip" once we know it — the search key stays the
        // plain street address (getPropertyLookup strips anything after the first comma).
        const full = queryText(d);
        setAddress(full);
        setRecent(rememberSearch({ kind: "q", id: full, label: full }));
        navigate({ q: full, street: null }, { replace: !push });
      })
      .catch((e) => {
        if (seq !== searchSeq.current) return;
        takeLookupSource();
        trackEvent(EVENTS.searchMiss);
        setError({ message: e.message, nearby: e.nearby || [] });
      })
      .finally(() => {
        if (seq === searchSeq.current) setLoading(false);
      });
  }

  function pick(a) {
    if (a.kind === "street") {
      trackEvent(EVENTS.searchStreet);
      markLookupSource("search");
      openStreet(a.slug, { label: a.full || a.address });
      return;
    }
    if (a.kind === "owner") {
      trackEvent(EVENTS.searchOwner);
      markLookupSource("search");
      navigate({ view: "ownership", owner: a.slug, q: null, street: null });
      return;
    }
    setAddress(a.full);
    search(a.address, { push: Boolean(url.street), source: "search" });
  }

  function openExample(q) {
    setAddress(q);
    markLookupSource("sample");
    search(q, { source: "sample" });
  }

  function openRecent(item) {
    if (item.kind === "street") {
      setAddress(item.label);
      markLookupSource("recent");
      openStreet(item.id, { label: item.label });
      return;
    }
    setAddress(item.id);
    search(item.id, { source: "recent" });
  }

  return (
    <div>
      {!showParcel && !showStreet && <PageHeading>Property lookup</PageHeading>}
      {count === 0 && (
        <div className="empty" style={{ marginBottom: 16 }}>
          <b>Parcel records are not loaded yet.</b> The assessor leg pulls Jefferson Parish and Orleans Parish
          records on the parishes' own calendars — Orleans during its Jul 15 – Aug 15 open-rolls window and
          Jefferson after the Aug 15 – Sep 15 inspection period — probing each parish's official bulk data first
          and only then batch-pulling the public search sites under a strict rate limit. Once a pull has run,
          search any street address here for owner, assessed and market value, value history and the ZIP's
          market context.
        </div>
      )}
      {count !== 0 && (
        <div className="num no-print" style={{ fontSize: 12, color: "var(--text-dimmer)", marginBottom: 10, minHeight: 18 }}>
          {count > 0 ? `${count.toLocaleString()} parcels available` : "\u00a0"}
        </div>
      )}

      <AddressSearch value={address} onChange={setAddress} onPick={pick} onSubmit={(text) => search(text, { source: "search" })} loading={loading} boxRef={boxRef} selectOnFocus={showParcel || showStreet} />

      {error && (
        <div className="error">
          {error.message}
          {error.nearby.length > 0 && (
            <div className="btn-row" style={{ marginTop: 10, marginBottom: 0 }}>
              {error.nearby.map((a) => (
                <button key={a.address} type="button" className="btn" onClick={() => pick({ ...a, full: a.full || a.label })}>
                  {a.label || a.full.split(",")[0]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {showStreet && <StreetList street={street} onPick={pickNearby} />}
      {loading && !showParcel && !showStreet && <ReportSkeleton />}
      {showParcel && data.building && !data.parcel && <BuildingView building={data.building} notice={data.notice} asked={data.asked} onPick={pickNearby} />}
      {showParcel && data.parcel && <ParcelCard data={data} trend={trend} theme={theme} navigate={navigate} onPick={pickNearby} floodlensSummary={meta?.floodlens} scorecard={scorecard} />}
      {showLookup && !loading && count !== 0 && (
        <div className="property-empty">
          <p className="property-empty-lede">
            Look up any New Orleans or Metairie address: who owns it, how it floods, and which schools are near.
          </p>
          <div className="home-examples">
            <span>Try a street:</span>
            {STREET_EXAMPLES.map((ex) => (
              <button key={ex} type="button" className="link-button" onClick={() => openExample(ex)}>
                {ex}
              </button>
            ))}
          </div>
          {recent.length > 0 && (
            <div className="home-examples">
              <span>Recent:</span>
              {recent.map((item) => (
                <button key={`${item.kind}:${item.id}`} type="button" className="link-button" onClick={() => openRecent(item)}>
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function cityOf(full) {
  return (full || "").split(",")[1]?.trim() || "";
}

function blockLabel(block) {
  const [city, hundred] = block.includes(" · ") ? block.split(" · ") : ["", block];
  const n = Number(hundred);
  return `${city ? `${city} · ` : ""}${n === 0 ? "1–99" : `${n.toLocaleString()} block`}`;
}

function FloodCardSkeleton() {
  return (
    <div className="flood-card" aria-busy="true">
      <span className="sr-only">Loading flood zone</span>
      <span className="skeleton-line skeleton-line--label" />
      <span className="skeleton-line skeleton-line--title" style={{ marginTop: 8 }} />
      <span className="skeleton-line" style={{ height: 48, marginTop: 8 }} />
      <div className="flood-tiles" style={{ marginTop: 10 }} aria-hidden="true">
        {["Ground elevation", "Levee", "Storm surge", "Past claims"].map((label) => (
          <div key={label} className="flood-tile flood-tile--pending">
            <div className="skeleton-line skeleton-line--label" />
            <div className="skeleton-bar" />
            <div className="skeleton-bar skeleton-bar--short" />
          </div>
        ))}
      </div>
    </div>
  );
}

function ReportSkeleton() {
  return (
    <div className="property-report" aria-busy="true">
      <span className="sr-only">Loading property report</span>
      <div className="panel">
        <span className="skeleton-line" style={{ height: 26, width: "72%" }} />
        <span className="skeleton-line skeleton-line--note" style={{ marginTop: 10 }} />
        <span className="skeleton-line" style={{ height: 48, marginTop: 16 }} />
        <div style={{ marginTop: 16 }}>
          <FloodCardSkeleton />
        </div>
        <div className="stat-grid" style={{ marginTop: 18 }} aria-hidden="true">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="skeleton-stat">
              <span className="skeleton-line skeleton-line--label" />
              <span className="skeleton-line skeleton-line--value" />
            </div>
          ))}
        </div>
      </div>
      <div className="panel" aria-hidden="true">
        <h2 className="panel-title">Schools near this address</h2>
        <ul className="school-list">
          {Array.from({ length: 4 }, (_, i) => (
            <li key={i} className="school-row school-row--pending">
              <span className="skeleton-line skeleton-line--value" />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// The units on one lot share its flood zone. The building file carries it once the export does;
// until then the first unit's page is the same point, and a skeleton holds the card's height.
function SharedLot({ building, address }) {
  const embedded = building.lot?.flood_zone ? building.lot : null;
  const [lot, setLot] = useState(embedded);
  const [pending, setPending] = useState(!embedded && Boolean(building.units?.length));
  useEffect(() => {
    if (embedded || !building.units?.length) return undefined;
    let live = true;
    getPropertyLookup(`Parcel ${building.units[0].parcel_id}`)
      .then((doc) => {
        if (!live) return;
        const p = doc?.parcel;
        if (!p?.flood_zone) return;
        const sameSpot =
          building.lat == null ||
          (p.lat != null && Math.abs(p.lat - building.lat) < 0.002 && Math.abs(p.lng - building.lng) < 0.002);
        if (!sameSpot) return;
        setLot({
          flood_zone: p.flood_zone,
          flood_zone_subtype: p.flood_zone_subtype,
          flood_sfha: p.flood_sfha,
          zip_code: p.zip_code,
          nfhl_pulled_at: p.nfhl_pulled_at,
        });
      })
      .catch(() => {})
      .finally(() => live && setPending(false));
    return () => {
      live = false;
    };
  }, [building, embedded]);
  if (pending) return <FloodCardSkeleton />;
  if (!lot?.flood_zone) return null;
  const p = {
    ...lot,
    lat: building.lat,
    lng: building.lng,
    parish: building.parish,
    full_address: building.full,
  };
  return (
    <div className="shared-lot">
      <p className="stat-note" style={{ margin: "0 0 8px", color: "var(--text)" }}>
        Same for every unit on this lot.
      </p>
      <FloodZone p={p} floodlens={null} floodlensSummary={null} address={address} />
    </div>
  );
}

// A condo or apartment building: every unit on record at one address (and any lot or common-area
// parcel there), each opening its own page. An alias ("1300 Perdido St", filed as 1227 Poydras)
// keeps the address the reader typed as the heading.
function BuildingView({ building, notice, asked, onPick }) {
  const units = building.units.filter((u) => u.unit);
  const other = building.units.filter((u) => !u.unit);
  const [street, ...rest] = building.full.split(",");
  const alias = filedAs(asked, street);
  const place = alias ? alias.asked : street;
  const count = units.length || other.length;
  return (
    <>
    <div className="panel">
      <div className="parcel-header">
        <div>
          <h1 className="parcel-address">{alias ? alias.asked : building.full}</h1>
          <div className="parcel-sub">
            {alias && <div className="parcel-filed">{`Filed as ${alias.filed}`}</div>}
            {`${building.parish === "jefferson" ? "Jefferson Parish" : "Orleans Parish"} · ${count.toLocaleString()} unit${count === 1 ? "" : "s"} on record`}
          </div>
        </div>
        <div className="parcel-actions">
          <ShareReportButton address={asked || building.full} />
        </div>
      </div>
      {notice && <div className="stat-note" style={{ margin: "0 0 10px", color: "var(--text)" }}>{notice}</div>}
      <SharedLot building={building} address={asked || building.full} />
      {units.length > 0 ? (
        <>
          <div className="stat-section-title">Units at {place}</div>
          <div className="street-numbers">
            {units.map((u) => (
              <button key={u.parcel_id} type="button" className="btn street-number" title={u.full} onClick={() => onPick(`Parcel ${u.parcel_id}`)}>
                {`Unit ${u.unit}`}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="stat-section-title">{`${other.length} units at ${place}`}</div>
          {!notice && <div className="stat-note" style={{ marginBottom: 6 }}>The City's records don't number these units; each is its own tax bill. Find yours by owner or tax bill.</div>}
          <UnitDirectory records={other} onPick={onPick} />
        </>
      )}
      {units.length > 0 && other.length > 0 && (
        <>
          <div className="stat-section-title" style={{ marginTop: 16 }}>Also at this address</div>
          <div className="street-numbers">
            {other.map((u) => (
              <button key={u.parcel_id} type="button" className="btn street-number" onClick={() => onPick(`Parcel ${u.parcel_id}`)}>
                {`Lot / common area · Parcel ${u.parcel_id}`}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="method-note" style={{ marginTop: 12 }}>
        <span>{`Each unit is its own record on the Assessor's roll${rest.length ? `, all at ${street}` : ""}. Units are read from the address or the condo's legal description, so a unit the roll doesn't number may be missing.`}</span>
      </div>
    </div>
    <ReportFeedback key={asked || building.full} slug={asked || building.full} parish={building.parish} zip={building.lot?.zip_code} />
    </>
  );
}

// Units the roll doesn't number (Orleans condos): one row per owner, A–Z, since a name is what
// people know. An owner with several units shows the count and opens to their tax bills. A dense
// grid with a filter, so a 90-unit building fits on a phone screen or two.
function groupUnits(records) {
  const groups = [];
  const byOwner = new Map();
  for (const u of records) {
    const key = (u.owner || "").toUpperCase().replace(/\s+/g, " ").trim() || `~${u.parcel_id}`;
    if (!byOwner.has(key)) {
      byOwner.set(key, { key, label: unitRecordLabel(u).split(" · ").slice(1).join(" · ") || "Owner not listed", units: [] });
      groups.push(byOwner.get(key));
    }
    byOwner.get(key).units.push(u);
  }
  groups.sort((a, b) => (a.key.startsWith("~") - b.key.startsWith("~")) || a.label.localeCompare(b.label));
  for (const g of groups) g.units.sort((a, b) => String(a.tax_bill).localeCompare(String(b.tax_bill)));
  return groups;
}

function UnitDirectory({ records, onPick }) {
  const [query, setQuery] = useState("");
  const groups = groupUnits(records);
  // A single owner, or a short list, starts open: the reader shouldn't have to tap just to see the units.
  const [open, setOpen] = useState(() =>
    expandUnitGroups(groups.length, records.length) ? new Set(groups.filter((g) => g.units.length > 1).map((g) => g.key)) : new Set(),
  );
  function toggleGroup(key) {
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  const words = query.toUpperCase().split(/\s+/).filter(Boolean);
  const shown = words.length
    ? groups.filter((g) => words.every((w) => g.key.includes(w) || g.units.some((u) => String(u.tax_bill || u.parcel_id).includes(w))))
    : groups;
  const unitCount = shown.reduce((n, g) => n + g.units.length, 0);
  const multi = groups.filter((g) => g.units.length > 1).length;
  const bill = (u) => (u.tax_bill ? `Tax bill ${u.tax_bill}` : `Parcel ${u.parcel_id}`);
  return (
    <>
      {records.length > 8 && (
        <input
          className="search-input unit-filter"
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            trackEvent(EVENTS.filterUnits, { once: true });
          }}
          placeholder="Filter by owner name or tax bill"
          aria-label="Filter units by owner name or tax bill"
          autoComplete="off"
          spellCheck={false}
        />
      )}
      <div className="stat-note" style={{ margin: "6px 0 0" }}>
        {query ? `${unitCount} of ${records.length} units match` : `${groups.length} owner${groups.length === 1 ? "" : "s"}${multi ? ` · ${multi} own more than one unit here` : ""}`}
      </div>
      <div className="unit-grid">
        {shown.map((g) =>
          g.units.length === 1 ? (
            <button key={g.key} type="button" className="unit-cell" onClick={() => onPick(`Parcel ${g.units[0].parcel_id}`)}>
              <span className="unit-owner">{g.label}</span>
              <span className="unit-bill">{bill(g.units[0])}</span>
            </button>
          ) : (
            <div key={g.key} className={`unit-group${open.has(g.key) ? " unit-group--open" : ""}`}>
              <button type="button" className="unit-cell" aria-expanded={open.has(g.key)} onClick={() => toggleGroup(g.key)}>
                <span className="unit-owner">{g.label}</span>
                <span className="unit-count">{`${g.units.length} units`}</span>
              </button>
              {open.has(g.key) && (
                <div className="unit-group-bills">
                  {g.units.map((u) => (
                    <button key={u.parcel_id} type="button" className="btn street-number" onClick={() => onPick(`Parcel ${u.parcel_id}`)}>
                      {bill(u)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ),
        )}
      </div>
    </>
  );
}

// Every parcel on one street, grouped by hundred-block, so a street name is enough to find a home.
function StreetList({ street, onPick }) {
  // A street name found in more than one city (Jefferson and Orleans both have some) is listed
  // city by city, so two different streets don't interleave.
  const byCity = street.cities.includes(",");
  const blocks = [];
  const sorted = [...street.entries].sort((a, b) => (byCity ? cityOf(a[2]).localeCompare(cityOf(b[2])) : 0) || a[0] - b[0]);
  for (const [number, address, full, parcel] of sorted) {
    const block = `${byCity ? `${cityOf(full)} · ` : ""}${Math.floor(number / 100) * 100}`;
    if (!blocks.length || blocks[blocks.length - 1][0] !== block) blocks.push([block, []]);
    // A second parcel at the same address carries its parcel ID, so it opens that parcel.
    blocks[blocks.length - 1][1].push({ label: address.split(" ")[0], address, full, lookup: parcel || address, key: parcel || address });
  }
  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <h1 className="page-title panel-title">{street.name}</h1>
          <div className="panel-subtitle">{`${street.count.toLocaleString()} parcels${street.cities ? ` · ${street.cities}` : ""}. Pick a house number.`}</div>
        </div>
      </div>
      {blocks.map(([block, homes]) => (
        <div key={block} className="street-block">
          <div className="street-block-label">{blockLabel(block)}</div>
          <div className="street-numbers">
            {homes.map((h) => (
              <button key={h.key} type="button" className="btn street-number" title={h.full || h.address} onClick={() => onPick(h.lookup)}>
                {h.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// Assessor style is "LAST,FIRST M & CO OWNER" with no space after the comma. A trailing "&" means
// the record names a co-owner the Assessor didn't publish in the name field.
export function ownerName(raw) {
  const s = titleCase(String(raw).replace(/\s*&\s*/g, " & "));
  return s.endsWith("&") ? `${s.slice(0, -1).trim()} & co-owner` : markCutOff(s);
}

// The browser's print dialog, which also saves a PDF. The print layout (index.css @media print)
// drops the site's chrome and the interactive parts and opens the collapsed sections.
function PrintButton() {
  return (
    <button
      type="button"
      className="btn"
      onClick={() => {
        trackEvent(EVENTS.printReport);
        window.print();
      }}
    >
      Print or save PDF
    </button>
  );
}

// What moved on the Assessor's roll (and FEMA's map) between refreshes, newest first. Dates are when
// a change was first seen here; the record starts with the first refresh that kept one.
function changeText(c) {
  const arrow = (a, b) => (a != null && b != null ? `${a} → ${b}` : b ?? a ?? "");
  if (c.field === "owner") return c.to == null ? "The owner on the roll changed" : arrow(c.from && ownerName(c.from), ownerName(c.to));
  if (c.field === "sale") {
    const { date, price } = c.to || {};
    const was = c.from?.price != null && c.from.price !== price ? ` (was ${fmt.currency(c.from.price)})` : "";
    return `${date ? `${fmt.date(date)} · ` : ""}${price != null ? fmt.currency(price) : "price not published"}${was}`;
  }
  if (c.field === "zone") return arrow(c.from, c.to);
  const pct = c.pct != null ? ` (${c.pct > 0 ? "+" : ""}${c.pct.toFixed(1)}%)` : "";
  const year = c.taxYear ? `, tax year ${c.taxYear}` : "";
  return `${arrow(fmt.currency(c.from), fmt.currency(c.to))}${pct}${year}`;
}

// One line for each City record (lib/cityRecords.js): a permit's type, status and value; a case's
// stage, first inspection and latest hearing; a rental license's type, unit, status and term.
function cityText(kind, r) {
  const parts = [];
  if (kind === "permit") {
    parts.push(r.type || "Permit", r.status, r.value ? fmt.currency(r.value) : null);
  } else if (kind === "case") {
    const hearing = hearingLabel(r.hearing_result);
    const stage = stageLabel(r.stage);
    // "Closed · Case closed" says it twice: the stage alone does when it's the closed one.
    parts.push(r.open ? "Open" : r.open === false && !/closed/i.test(stage || "") ? "Closed" : null, stage);
    if (r.inspection) parts.push(`inspection: ${r.inspection}`);
    if (hearing) parts.push(`hearing${r.hearing ? ` ${fmt.date(r.hearing)}` : ""}: ${hearing}`);
  } else {
    const span = r.issued ? `${fmt.date(r.issued)} to ${r.expires ? fmt.date(r.expires) : "—"}` : null;
    parts.push(r.type || "Short-term rental", r.unit ? `Unit ${r.unit}` : null, r.status, span);
  }
  return parts.filter(Boolean).join(" · ");
}

// ["permits", "code cases"] → "Permits and code cases" (capitalized when it starts a sentence).
function listText(words, start = false) {
  const text = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0] || "";
  return start ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

const KIND_BADGE = { permit: "Permit", case: "Code case", rental: "Rental license", roll: "Roll", sale: "Sale" };
const KIND_DATASET = { permit: "permits", case: "cases", rental: "rentals" };
const TIMELINE_FIRST = 12;

function timelineText(item) {
  if (item.kind === "roll") return `${item.record.label}: ${changeText(item.record)}`;
  if (item.kind === "sale") return `Sold${item.record.price ? ` for ${fmt.currency(item.record.price)}` : ""} (Assessor's roll)`;
  return cityText(item.kind, item.record);
}

// Every dated record for the property in one list (lib/timeline.js): the City's permits, code cases
// and rental licenses, changes on the roll between refreshes, and a dated sale. A filter narrows it to
// one kind; the notes under it say where each kind comes from and what it does and doesn't mean.
function Timeline({ data }) {
  const items = buildTimeline(data);
  const kinds = timelineKinds(items, data.city);
  const [only, setOnly] = useState(null);
  const [all, setAll] = useState(false);
  // A printed report carries the whole timeline, not the first twelve of one kind. flushSync so
  // the browser lays the page out after React has rendered every item.
  useEffect(() => {
    const expand = () => {
      flushSync(() => {
        setOnly(null);
        setAll(true);
      });
    };
    window.addEventListener("beforeprint", expand);
    return () => window.removeEventListener("beforeprint", expand);
  }, []);
  if (items.length === 0) return null;
  const shownKinds = new Set(kinds.map((k) => k.kind));
  const filtered = only ? items.filter((i) => i.kind === only) : items;
  const visible = all ? filtered : filtered.slice(0, TIMELINE_FIRST);
  const city = data.city;
  const fromCity = ["permit", "case", "rental"].filter((k) => shownKinds.has(k));
  const pick = (kind) => {
    setOnly(kind);
    setAll(false);
  };
  return (
    <div className="panel">
      <h2 className="panel-title">Timeline</h2>
      <div className="panel-subtitle">Everything dated on file for this property, newest first.</div>
      {kinds.length > 1 && (
        <div className="seg timeline-filter no-print" role="group" aria-label="Show in the timeline">
          <button type="button" className={`seg-btn${only == null ? " is-active" : ""}`} aria-pressed={only == null} onClick={() => pick(null)}>
            {`All ${items.length}`}
          </button>
          {kinds.map((k) => (
            <button key={k.kind} type="button" className={`seg-btn${only === k.kind ? " is-active" : ""}`} aria-pressed={only === k.kind} onClick={() => pick(k.kind)}>
              {`${k.label} ${k.shown}`}
            </button>
          ))}
        </div>
      )}
      <ol className="timeline">
        {byYear(visible).map((g) => (
          <li key={g.year}>
            <h3 className="timeline-year">{g.year}</h3>
            <ul>
              {g.items.map((item, n) => (
                <li key={`${item.kind}-${item.record.no || item.record.field || n}-${item.date}`}>
                  <span className="timeline-date">{fmt.date(item.date)}</span>
                  <span className={`timeline-kind timeline-kind--${item.kind}`}>{KIND_BADGE[item.kind]}</span>
                  <span className="timeline-text">{timelineText(item)}</span>
                  {item.record.no && <span className="timeline-no">{item.record.no}</span>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
      {filtered.length > TIMELINE_FIRST && (
        <button type="button" className="link-button no-print" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${filtered.length}`}
        </button>
      )}
      <div className="timeline-notes">
        {fromCity.length > 0 && (
          <p className="stat-note">
            {`${listText(fromCity.map((k) => TIMELINE_KINDS[k].toLowerCase()), true)} are the City of New Orleans' records${city?.as_of ? ` as of ${fmt.date(city.as_of)}` : ""}, matched to this parcel by tax bill, lot or address; on a lot with several units (a condo building) they cover the whole lot. `}
            {kinds
              .filter((k) => k.more > 0)
              .map((k) => `${k.more.toLocaleString()} earlier ${k.label.toLowerCase()} aren't listed here. `)
              .join("")}
            {shownKinds.has("case") && "A code case is about the property's condition and can predate its current owner. "}
            {shownKinds.has("rental") &&
              `${activeRental(city) ? "A short-term rental license here is in force now" : "No short-term rental license here is in force now"}; a license is for the address, not proof it is rented. `}
            City datasets:{" "}
            {fromCity.map((k, i) => (
              <span key={k}>
                {i > 0 && " · "}
                <a href={CITY_DATASETS[KIND_DATASET[k]]} target="_blank" rel="noreferrer">
                  {`${TIMELINE_KINDS[k].toLowerCase()} ↗`}
                </a>
              </span>
            ))}
            . Names and contact details on them aren&apos;t shown.
          </p>
        )}
        {shownKinds.has("roll") && (
          <p className="stat-note">
            {`Roll changes are what moved on the Assessor's roll or FEMA's flood map between this site's refreshes${data.changes_since ? `, recorded since ${fmt.date(data.changes_since)}` : ""}: the date is when the change was first seen here, not when it happened. The roll is not proof of ownership.`}
          </p>
        )}
      </div>
    </div>
  );
}

// The Jefferson Assessor publishes a sale price and whether it was a qualified (arm's-length)
// sale, but not the sale date. $0 means none recorded; family transfers and successions carry
// nominal prices, which is exactly why the qualified flag has to travel with the number.
// The Assessor's market value read back from a Jefferson home's assessed value (÷ 10%). Only for
// homes: zoned residential, or with no zoning on the roll but a homestead exemption. A commercial
// building is assessed at 15%, so the same arithmetic would overstate it.
export function lastSale(p) {
  if (p.last_sale_date) {
    return { label: "Last sale", value: `${fmt.date(p.last_sale_date)} · ${fmt.currency(p.last_sale_price)}` };
  }
  if (!(p.last_sale_price > 0)) return { label: "Last sale", value: null };
  const note =
    p.last_sale_qualified === true
      ? "Qualified sale · date not published"
      : p.last_sale_qualified === false
        ? "Not a qualified (arm's-length) sale · date not published"
        : "Date not published";
  return { label: "Last sale price", value: fmt.currency(p.last_sale_price), note };
}

// FloodLens's one validated signal, inside FEMA A zones only: whether the parcel's census tract is
// in its top fifth, where claim rates ran ~3x the other high-risk tracts. The lower four fifths
// had similar rates, so they get no ranking. See etl/build_floodlens_tracts.py.
function FloodLensNote({ flag, summary }) {
  if (!flag || !summary?.rates) return null;
  const r = summary.rates;
  const rates = r.per_1000_policy_years;
  const lower = [1, 2, 3, 4].map((q) => rates[q]).filter((v) => v != null);
  const top = flag.quintile === 5;
  return (
    <div className={`floodlens-note${top ? " floodlens-note--top" : ""}`}>
      <div className="floodlens-title">
        {top ? "FloodLens: one of the highest-claim areas in the high-risk zone" : "FloodLens: not flagged within the high-risk zone"}
      </div>
      <div className="flood-detail">
        {top
          ? `This census tract is in FloodLens's top fifth of high-risk-zone tracts. Homes there filed flood insurance claims at about ${Math.round(r.top_vs_rest)}× the rate of other high-risk-zone tracts: ${rates[5].toFixed(1)} vs ${r.rest.toFixed(1)} claims per 1,000 insured homes a year (${summary.window}).`
          : `Not in FloodLens's top fifth. The other high-risk-zone tracts had similar claim rates (${Math.min(...lower).toFixed(1)}–${Math.max(...lower).toFixed(1)} per 1,000 insured homes a year), so they aren't ranked further.`}
      </div>
    </div>
  );
}

// How the tract flag above was tested, for the flood card's "Details and sources".
function floodLensMethod(summary) {
  const pre = summary?.pre_registered;
  if (!pre || !summary.rates) return null;
  return (
    <p>
      {`Census tract flag: tested before the results were known, FloodLens ${pre.model.replace("FloodLens ", "")} found a claim rate ${pre.top_vs_bottom.toFixed(1)} times as high in its top fifth of high-risk-zone tracts as in its bottom fifth (${pre.claims.toLocaleString()} claims, ${pre.window}); rechecked monthly, latest ${summary.rates.top_vs_bottom.toFixed(1)} times. An area measure from census tracts, not a rating of this house. `}
      <a href="https://flood.nolaatlas.com/about.html">How it was tested →</a>
    </p>
  );
}

function FloodZone({ p, floodlens, floodlensSummary, address }) {
  const f = floodInfo(p);
  if (!f) return null;
  const aZone = /^A/i.test(p.flood_zone || "");
  // The FEMA source and the tract test's method fold into FloodLens's "Details and sources".
  const notes = (
    <>
      <p>
        {`FEMA flood zone: National Flood Hazard Layer, effective maps${p.nfhl_pulled_at ? `, pulled ${p.nfhl_pulled_at.slice(0, 10)}` : ""}. Placed by the lot's center point. A map zone, not an elevation certificate or an insurance quote.`}
      </p>
      {aZone && floodlens && floodLensMethod(floodlensSummary)}
    </>
  );
  return (
    <div className={`flood-card flood-card--${f.tone}`}>
      <div className="flood-zone">
        Flood zone {p.flood_zone}
        {p.flood_sfha ? " · special flood hazard area" : ""}
      </div>
      <div className="flood-title">{f.title}</div>
      {f.detail && <div className="flood-detail">{f.detail}</div>}
      {aZone && <FloodLensNote flag={floodlens} summary={floodlensSummary} />}
      {p.lat != null && p.lng != null ? (
        <FloodLensDetails key={`${p.lat},${p.lng}`} p={p} notes={notes} address={address || p.full_address} />
      ) : (
        <>
          <div className="method-note" style={{ marginTop: 6 }}>{notes}</div>
          {(address || p.full_address) && (
            <div className="method-note" style={{ marginTop: 6 }}>
              Drainage, levees and storm surge for this address:{" "}
              <a href={floodLensLink(address || p.full_address)} onClick={() => trackEvent(EVENTS.openFloodLens)}>
                open it in FloodLens →
              </a>{" "}
              FloodLens runs on a free host and can take up to a minute to wake on a first visit.
            </div>
          )}
        </>
      )}
    </div>
  );
}

const FLOOD_GROUP = { sfha: "in high-risk (A/V) zones", other: "outside high-risk zones" };

// Property tax plus flood insurance a year, only where the roll and the ZIP's rates allow it
// (lib/costs.js yearlyCost): Orleans has no assessed values yet, so it gets no line.
function yearlyCostStat(p, y) {
  if (!y) return { label: "Yearly tax + flood insurance", value: null };
  const years = `Census ACS ${y.acsYear - 4}–${y.acsYear}`;
  const exempted = y.taxable < p.assessed_val;
  const rate = `about ${y.mills.toFixed(0)} mills, ${p.zip_code}'s rate from what owner-occupants there report paying (${years})`;
  const tax = !y.taxable
    ? "No property tax: the roll exempts all of the assessed value."
    : `Property tax ≈ ${fmt.currency(y.tax)}: the ${fmt.currency(y.taxable)} assessed value ${exempted ? "left after exemptions" : "(no exemptions on the roll)"} × ${rate}.`;
  const flood = y.flood
    ? ` Flood insurance ≈ ${fmt.currency(y.flood.median)}: the median NFIP premium for ${p.zip_code} policies ${FLOOD_GROUP[y.flood.group]} (middle half ${fmt.currency(y.flood.p25)}–${fmt.currency(y.flood.p75)}).`
    : " No flood insurance figure for this parcel's zone here.";
  return {
    label: y.flood ? "Yearly tax + flood insurance" : "Yearly property tax",
    value: `≈ ${fmt.currency(y.total)}/yr`,
    wide: true,
    note: `${tax}${flood} Estimates, not a tax bill or an insurance quote${exempted ? "; an owner without these exemptions pays more tax" : ""}.`,
    terms: true,
  };
}

// Every stat is { label, value } with value already null when there's nothing to show — a
// section renders only if at least one of its stats survived, so the card never shows a wall
// of "—" placeholders for fields this data source simply doesn't carry (Jefferson's assessor
// feed has no year built, living area or sale history, for instance).
// Where a card's record comes from. Orleans comes from the City's parcel layer, which carries the
// Assessor's owner, address and tax bill but no values.
const OWNER_CAVEAT = "The owner is the name on the roll, not verified and not proof of ownership.";
function sourceNote(p) {
  const pulled = p.fetched_at ? ` · pulled ${p.fetched_at.slice(0, 10)}` : "";
  if (p.parish === "orleans" && p.source_kind === "bulk:socrata")
    return `Source: City of New Orleans open-data parcels (data.nola.gov): parcel number, address and lot${pulled}. Owners and tax bill numbers come from the City's Property Information parcels layer, which isn't answering right now; the next pull from it adds them. Assessed values aren't published, so none are shown for Orleans yet.`;
  if (p.parish === "orleans")
    return `Source: City of New Orleans parcel layer: owner, address and tax bill from the Assessor's roll${pulled}. The City doesn't publish assessed values, so none are shown for Orleans yet. ${OWNER_CAVEAT}`;
  const placed = p.zip_code ? " City and ZIP are placed from the parcel's location." : "";
  return `Source: Jefferson Parish Assessor, as published${pulled}.${placed} Assessed value is the tax value, not a market price. ${OWNER_CAVEAT}`;
}

function ParcelCard({ data, trend, theme, navigate, onPick, floodlensSummary, scorecard }) {
  const p = data.parcel;
  const [costs, setCosts] = useState(null);
  useEffect(() => {
    let live = true;
    getOwnershipCosts().then((c) => live && setCosts(c));
    return () => {
      live = false;
    };
  }, []);
  // New Orleans only; matched to this address here, so it isn't sent anywhere.
  const [[roads, planning], setCityProjects] = useState([null, null]);
  useEffect(() => {
    if (p.parish !== "orleans") return undefined;
    let live = true;
    getCityProjects().then((d) => live && setCityProjects(d));
    return () => {
      live = false;
    };
  }, [p.parish]);
  const yearly = yearlyCost(p, costs);
  const v = data.valuation;
  const address = p.full_address || `Parcel ${p.parcel_id}`;
  const alias = filedAs(data.asked, address);
  const utility = utilityFor(p.parish);
  const hasAddress = Boolean(p.full_address);
  // exempt_val is every exemption combined (homestead, veterans', religious, public...). A parcel
  // exempt in full carries $0 land and building on Jefferson's roll, which would read as worthless.
  const fullyExempt = p.exempt_val > 0 && p.assessed_val > 0 && p.exempt_val >= p.assessed_val;
  const zeroedByExemption = fullyExempt && !p.land_val && !p.bld_val;
  // Jefferson's roll carries assessed amounts only: land, building and total are each 10% of the
  // Assessor's market value for a home (15% for a commercial building). Read back for homes.
  const market = assessorMarket(p);
  const atMarket = (v) => (market && v ? `≈ ${fmt.currency(v * 10)} at market value` : null);

  const sections = [
    [
      "Valuation",
      [
        {
          label: "Assessor market value",
          value: p.tot_mkt_val ? fmt.currency(p.tot_mkt_val) : market ? `≈ ${fmt.currency(market)}` : null,
          note: market && "The assessed value × 10. Louisiana taxes a home on 10% of the Assessor's market value, last reappraised for 2024.",
        },
        {
          label: "Assessed value",
          value: p.assessed_val != null ? fmt.currency(p.assessed_val) : null,
          note:
            p.parish === "jefferson" && !p.tot_mkt_val
              ? market
                ? "10% of the Assessor's market value: the base for property tax, not a price."
                : "The base for property tax, not a price: 10% of the Assessor's market value for land and homes, 15% for commercial buildings."
              : null,
        },
        {
          label: p.parish === "jefferson" ? "Land (assessed)" : "Land value",
          value: p.land_val != null && !zeroedByExemption ? fmt.currency(p.land_val) : null,
          note: atMarket(p.land_val),
        },
        {
          label: p.parish === "jefferson" ? "Building (assessed)" : "Building value",
          value: p.bld_val != null && !zeroedByExemption ? fmt.currency(p.bld_val) : null,
          note: atMarket(p.bld_val),
        },
        { label: "Homestead exemption", value: p.homestead_exempt_val ? fmt.currency(p.homestead_exempt_val) : null },
        {
          label: "Exemptions",
          value: p.exempt_val ? `${fmt.currency(p.exempt_val)}${fullyExempt ? " · fully exempt" : ""}` : null,
          note: fullyExempt
            ? "All of the assessed value is exempt from property tax, as for religious, school, nonprofit or public property or a fully disabled veteran's home. The roll lists no separate land or building value for it."
            : "Every exemption on the roll combined. Louisiana's homestead exemption covers the first $7,500 of assessed value.",
        },
        { label: "Taxable value", value: p.taxable_val != null ? fmt.currency(p.taxable_val) : null },
        yearlyCostStat(p, yearly),
      ],
    ],
    [
      "Property",
      [
        { label: "Year built", value: p.year_built ? fmt.raw(p.year_built) : null },
        { label: "Living area", value: p.building_area ? `${fmt.int(p.building_area)} sq ft` : null },
        { label: "Lot", value: p.land_area ? `${fmt.int(p.land_area)} sq ft` : null },
        { label: "Property class", value: p.property_class || null },
        { label: "Subdivision", value: p.subdivision ? subdivisionName(p.subdivision) : null },
        { label: "Zoning", value: p.zoning || null, note: "Parish zoning code" },
      ],
    ],
    [
      "Ownership",
      [
        {
          label: "Owner",
          value: p.owner_name ? ownerName(p.owner_name) : null,
          wide: true,
          note: p.owner_name && (
            <>
              {/* How current the name is: the roll changes only once a sale or succession is
                  recorded, so it can still name a former or late owner. */}
              <span className="owner-asof">
                {`${p.fetched_at ? `On the Assessor's roll as of ${fmt.date(p.fetched_at.slice(0, 10))}. ` : ""}The roll changes only once a sale or succession is recorded, so it can still name a former or late owner.`}
              </span>
              {/* An owner with other properties on the rolls links to all of them. */}
              {data.owner && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    trackEvent(EVENTS.ownerLinkFromProperty);
                    navigate({ view: "ownership", owner: data.owner.slug, q: null, street: null });
                  }}
                >
                  {`${data.owner.name} has ${(data.owner.count - 1).toLocaleString()} other propert${data.owner.count === 2 ? "y" : "ies"} on the rolls · See all`}
                </button>
              )}
            </>
          ),
        },
        lastSale(p),
        { label: "Tax bill #", value: p.tax_bill_number || null },
      ],
    ],
  ]
    .map(([title, items]) => [title, items.filter((s) => s.value)])
    .filter(([, items]) => items.length > 0);

  // An Orleans parcel has no assessed values to show, so the Valuation section filters itself
  // out entirely; say so where the section would be instead of leaving the gap unexplained.
  const hasValuation = sections.some(([title]) => title === "Valuation");

  // Years with no values at all (every Orleans year, until the Assessor's roll is loaded) aren't history.
  const history = (data.value_history || [])
    .filter((h) => ["land_val", "bld_val", "tot_mkt_val", "assessed_val"].some((k) => h[k] != null))
    .map((h) => ({ ...h, monthLabel: String(h.tax_year) }));
  const timelineItems = buildTimeline(data);
  const implied = trend && v ? trend.filter((d) => d.zhvi != null).map((d, _, arr) => ({ monthLabel: monthLabel(d.month), month: d.month, implied: Math.round((d.zhvi / arr[arr.length - 1].zhvi) * v.est_mid) })) : [];

  // The numbers most readers came for, in one row under the address; the flood card follows.
  const zone = floodInfo(p);
  const keyStats = [
    sections.find(([t]) => t === "Valuation")?.[1].find((s) => s.label === "Assessor market value") && {
      label: "Assessor market value",
      value: p.tot_mkt_val ? fmt.currency(p.tot_mkt_val) : `≈ ${fmt.currency(market)}`,
      sub: p.tot_mkt_val ? "Assessor's roll" : "assessed value × 10",
    },
    yearly && {
      label: yearly.flood ? "Tax + flood insurance" : "Property tax",
      value: `≈ ${fmt.currency(yearly.total)}/yr`,
      sub: yearly.flood ? `tax ${fmt.currency(yearly.tax)} + flood ${fmt.currency(yearly.flood.median)}` : "estimate, not a bill",
    },
  ].filter(Boolean);
  const valuation = sections.find(([t]) => t === "Valuation");
  const breakdown = valuation && valuation[1].filter((s) => s.label !== "Assessor market value");

  const statGrid = (items) => (
    <div className="stat-grid">
      {items.map((s) => (
        <div key={s.label} className={`stat${s.wide ? " stat--wide" : ""}`}>
          <div className="stat-label">{s.label}</div>
          <div className="stat-value">{s.value}</div>
          {(s.note || s.link) && (
            <div className="stat-sub">
              {s.note}
              {s.terms && <> See the <a href="/terms/">Terms of Use</a>.</>}
              {s.link && (
                <>
                  {" "}
                  <a href={s.link.href} target="_blank" rel="noreferrer">{`${s.link.text} ↗`}</a>
                </>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
  // `shown` folds the items past it under "N more".
  const renderSection = ([title, items], { untitled = false, id, footnote, shown = items.length } = {}) => (
    <div key={title} id={id} className={`stat-section${id ? " report-anchor" : ""}`}>
      {!untitled && <div className="stat-section-title">{title}</div>}
      {statGrid(items.slice(0, shown))}
      {items.length > shown && (
        <details className="report-more">
          <summary>{`${items.length - shown} more nearby`}</summary>
          {statGrid(items.slice(shown))}
        </details>
      )}
      {footnote && <div className="method-note" style={{ marginTop: 10 }}>{footnote}</div>}
    </div>
  );

  // Scroll to a section and move keyboard focus there; no smooth scroll for reduced motion.
  const jumpTo = (id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    el.focus({ preventScroll: true });
  };
  // Section jumps for a long report; each target only if it renders.
  const reportAddress = parcelQueryText(p, data.lookup);
  const marketRow = scorecard?.rows?.find((r) => r.geo_level === "zip" && String(r.geo_id) === String(p.zip_code));
  const marketFigures = zipMarketFigures(p, marketRow);
  const marketPath = zipMarketPath(p.zip_code);
  const showMarket = Boolean(marketPath || marketFigures.length);
  const cases = openCases(data.city, fmt.date);
  const structure = buildingFacts(data.structure, fmt.date);
  const zoning = zoningStats(data.zoning);
  const here = { lat: p.lat, lng: p.lng, address: p.site_address };
  const works = streetWork(roads, here, fmt.date);
  const plans = planningCases(planning, here, fmt.date);
  const jumps = [
    ["report-flood", "Flood", Boolean(zone)],
    ["report-cases", "Open cases", cases.length > 0],
    ["report-building", "Building", structure.length > 0],
    ["report-zoning", "Zoning", zoning.length > 0],
    ["report-street-work", "Street work", works.length > 0],
    ["report-planning", "Planning", plans.length > 0],
    ["report-market", "Market", showMarket],
    ["report-schools", "Schools", true],
    ["report-compare", "Compare", Boolean(data.comparison && p.assessed_val)],
    ["report-map", "Map", p.lat != null && p.lng != null],
    ["report-timeline", "Timeline", timelineItems.length > 0],
    ["report-history", "History", history.length > 0],
  ].filter(([, , on]) => on);

  function openZipMarket(e) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigate({ view: "overview", geo: `zip:${p.zip_code}`, q: null, street: null, owner: null });
  }

  // Printing opens the collapsed sections (valuation breakdown, comparison and flood details) and
  // closes them again afterwards, so the paper copy has everything the page can show.
  const reportRef = useRef(null);
  useEffect(() => {
    let opened = [];
    // beforeprint can fire twice for one print (Chrome's own PDF does), so add to the list, never replace it.
    const open = () => {
      const closed = [...(reportRef.current?.querySelectorAll("details:not([open])") || [])];
      for (const d of closed) d.open = true;
      opened = [...opened, ...closed];
    };
    const close = () => {
      for (const d of opened) d.open = false;
      opened = [];
    };
    window.addEventListener("beforeprint", open);
    window.addEventListener("afterprint", close);
    return () => {
      window.removeEventListener("beforeprint", open);
      window.removeEventListener("afterprint", close);
    };
  }, []);
  const printedOn = new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });

  return (
    <div className="property-report" ref={reportRef}>
      {/* Only on paper: what this is, when it was printed, and where to find it again. */}
      <div className="print-only print-head">
        <strong>NOLA Atlas</strong> · Property report · printed {printedOn}
        <span className="print-url">{typeof window === "undefined" ? "" : window.location.href}</span>
      </div>
      <nav className="report-jumps" aria-label="Jump to a section">
        {jumps.map(([id, label]) => (
          <a key={id} href={`#${id}`} onClick={(e) => { e.preventDefault(); jumpTo(id); }}>
            {label}
          </a>
        ))}
      </nav>
      <div className="panel">
        <div className="parcel-header">
          <div>
            <h1 className="parcel-address">{alias?.asked || address}</h1>
            <div className="parcel-sub">
              {alias && <div className="parcel-filed">{`Filed as ${alias.filed}`}</div>}
              {`${p.parish === "jefferson" ? "Jefferson Parish" : "Orleans Parish"} · ${p.tax_bill_number && p.tax_bill_number === p.parcel_id ? "Tax bill" : "Parcel"} ${p.parcel_id}${hasAddress ? "" : ` · No street address listed${p.city ? ` · ${p.city}` : ""}`}`}
            </div>
          </div>
          <div className="parcel-actions">
            {data.building && (
              <button type="button" className="btn" onClick={() => onPick(data.building.full)}>
                {`All units at ${data.building.full.split(",")[0]}`}
              </button>
            )}
            <WatchButton type="property" id={parcelQueryText(p, data.lookup)} label={address} record={p} />
            <ShareReportButton address={parcelQueryText(p, data.lookup)} />
            <PrintButton />
          </div>
        </div>
        {data.notice && <div className="stat-note" style={{ margin: "0 0 10px", color: "var(--text)" }}>{data.notice}</div>}
        {/* What it's worth first, then how it floods, then the rest of the record. */}
        {keyStats.length > 0 && (
          <dl className="key-stats">
            {keyStats.map((k) => (
              <div key={k.label} className="key-stat">
                <dt>{k.label}</dt>
                <dd>
                  {k.value}
                  <span>{k.sub}</span>
                </dd>
              </div>
            ))}
          </dl>
        )}
        {breakdown && breakdown.length > 0 && (
          <details className="report-more" id="report-value">
            <summary>Valuation breakdown and tax math</summary>
            {renderSection(valuation, { untitled: true })}
          </details>
        )}
        {p.parish === "orleans" && !hasValuation && (
          <div className="stat-section">
            <div className="stat-section-title">Valuation</div>
            <div className="stat-note">
              No assessed values or sale history here yet: the City's parcel layer this site loads doesn't carry them. The Orleans Parish
              Assessor shows each parcel's assessed value on{" "}
              <a href="https://nolaassessor.com/" target="_blank" rel="noreferrer">
                nolaassessor.com ↗
              </a>
            </div>
          </div>
        )}
        <div id="report-flood" className="report-anchor">
          <FloodZone p={p} floodlens={data.floodlens} floodlensSummary={floodlensSummary} address={reportAddress} />
        </div>
        {sections.filter(([title]) => title !== "Valuation").map((sec) => renderSection(sec))}
        {cases.length > 0 &&
          renderSection([`Open City case${cases.length === 1 ? "" : "s"}`, cases], {
            id: "report-cases",
            footnote: (
              <>
                {openCasesNote(data.city, fmt.date)}{" "}
                <a href={CODE_ENFORCEMENT_URL} target="_blank" rel="noreferrer">
                  City Code Enforcement ↗
                </a>
              </>
            ),
          })}
        {structure.length > 0 &&
          renderSection(["Building", structure], {
            id: "report-building",
            footnote: buildingSource(data.structure),
          })}
        {zoning.length > 0 &&
          renderSection(["Zoning and historic review", zoning], {
            id: "report-zoning",
            footnote: `From the City's zoning and historic district maps, placed by the lot's center, pulled ${data.zoning.as_of}. Overlay districts can add rules that aren't shown here. Confirm with the City before you buy, build or change a use.`,
          })}
        {works.length > 0 &&
          renderSection(["Street work nearby", works], {
            id: "report-street-work",
            shown: STREET_WORK_SHOWN,
            footnote: (
              <>
                {streetWorkNote(roads, fmt.date)}{" "}
                <a href={ROADWORK_URL} target="_blank" rel="noreferrer">
                  City RoadWork map ↗
                </a>
              </>
            ),
          })}
        {plans.length > 0 &&
          renderSection(["Planning cases nearby", plans], {
            id: "report-planning",
            shown: PLANNING_SHOWN,
            footnote: (
              <>
                {planningNote(planning, fmt.date)}{" "}
                <a href={PLANNING_URL} target="_blank" rel="noreferrer">
                  City planning cases ↗
                </a>
              </>
            ),
          })}
        {!showMarket && p.zip_code && !scorecard && (
          <div className="stat-section" aria-busy="true">
            <div className="stat-section-title">ZIP market context</div>
            <div className="stat-grid" aria-hidden="true">
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i} className="skeleton-stat">
                  <span className="skeleton-line skeleton-line--label" />
                  <span className="skeleton-line skeleton-line--value" />
                </div>
              ))}
            </div>
          </div>
        )}
        {showMarket && (
          <div id="report-market" className="report-anchor stat-section">
            <div className="stat-section-title">ZIP market context</div>
            {marketFigures.length > 0 && (
              <div className="stat-grid">
                {marketFigures.map((f) => (
                  <StatTile
                    key={f.key}
                    label={f.label}
                    value={f.per ? `${fmt.currency(f.value)}/${f.per}` : fmtCompactCurrency(f.value)}
                    delta={f.yoy}
                    note={[f.source, f.month ? fmt.monthYear(f.month) : null].filter(Boolean).join(" · ")}
                  />
                ))}
              </div>
            )}
            {marketPath && (
              <a className="report-market-link" href={marketPath} onClick={openZipMarket}>
                {`See the ${p.zip_code} market →`}
              </a>
            )}
            {p.zip_code && (
              <a className="report-market-link report-people-link" href={peopleLink(p.zip_code)} onClick={() => trackEvent(EVENTS.openPeople)}>
                {`Who lives in ${p.zip_code} →`}
              </a>
            )}
          </div>
        )}
        {utility && (
          <div className="stat-note report-line">
            {`Electricity: ${utility.utility}, rates set by the ${utility.regulator}. `}
            <button type="button" className="link-button" onClick={() => navigate({ view: "power" })}>
              AI data centers and your bill →
            </button>
          </div>
        )}
        {p.legal_description && (
          <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--border-alt)", color: "var(--text-dimmer)", fontSize: 12, overflowWrap: "anywhere" }}>
            Legal: {titleCase(p.legal_description)}
          </div>
        )}
        <div className="method-note" style={{ marginTop: 10 }}>
          <span>{sourceNote(p)}</span>{" "}
          <button type="button" className="link-button" onClick={() => navigate({ view: "about", q: null })}>
            How this data works
          </button>
        </div>
      </div>

      {/* After the record and how it floods (the card above): which schools are near, the
          assessment check, the neighbors. A mortgage calculator isn't here: most parcels aren't
          for sale, and the ZIP Scorecard compares the cost of buying by ZIP. */}
      <div id="report-schools" className="report-anchor">
        <NearbySchools key={`schools-${p.parcel_id}`} p={p} address={reportAddress} />
      </div>
      <div id="report-compare" className="report-anchor">
        <AssessmentComparison key={`compare-${p.parcel_id}`} p={p} comparison={data.comparison} />
      </div>
      {p.lat != null && p.lng != null && (
        <div id="report-map" className="report-anchor">
          <NearbyMap key={`map-${p.parcel_id}`} p={p} theme={theme} onPick={onPick} />
        </div>
      )}

      {v && (
        <div className="panel panel--gold">
          <h2 className="panel-title panel-title--gold">Indicative market value</h2>
          <div className="range-stats">
            <div><div className="stat-label">Low</div><div className="range-stat-value">{fmt.currency(v.est_low)}</div></div>
            <div><div className="stat-label">Mid</div><div className="range-stat-value range-stat-value--mid">{fmt.currency(v.est_mid)}</div></div>
            <div><div className="stat-label">High</div><div className="range-stat-value">{fmt.currency(v.est_high)}</div></div>
            {p.tot_mkt_val && <div><div className="stat-label">Assessor market value</div><div className="range-stat-value range-stat-value--ref">{fmt.currency(p.tot_mkt_val)}</div></div>}
          </div>
          <div className="method-note">
            {fmt.int(v.sqft_used)} sq ft × the ZIP's Redfin median sale price per square foot over the last {v.months_used} months
            (25th / 50th / 75th percentile ≈ ${v.ppsf_low} / ${v.ppsf_mid} / ${v.ppsf_high} per sq ft, as of {fmt.monthYear(v.as_of)}).
            A market-level indicator scaled to this home's size — not a professional appraisal; condition, lot and renovations are not considered.
            See the <a href="/terms/">Terms of Use</a>.
          </div>
        </div>
      )}

      <div id="report-timeline" className="report-anchor" />
      <Timeline key={`timeline-${p.parcel_id}`} data={data} />

      <div id="report-history" className="report-anchor" />
      {history.length > 1 && (
        <ChartPanel title="Assessed value history" subtitle="From the assessor's roll, by tax year" rows={history} columns={[{ key: "tax_year", label: "Tax year" }, { key: "tot_mkt_val", label: "Market", type: "currency" }, { key: "assessed_val", label: "Assessed", type: "currency" }]} height={200}>
          <LineChart data={history}>
            <Frame yFormat="currency" yAxis={currencyAxis} series={2} />
            <Line {...lineProps} dataKey="tot_mkt_val" name="Market value" stroke={seriesColor(0, theme)} />
            <Line {...lineProps} dataKey="assessed_val" name="Assessed value" stroke={seriesColor(1, theme)} />
          </LineChart>
        </ChartPanel>
      )}
      {history.length === 1 && (
        <div className="panel">
          <h2 className="panel-title">Assessed value history</h2>
          <Table columns={[{ key: "tax_year", label: "Tax year" }, { key: "land_val", label: "Land", type: "currency" }, { key: "bld_val", label: "Building", type: "currency" }, { key: "tot_mkt_val", label: "Market", type: "currency" }, { key: "assessed_val", label: "Assessed", type: "currency" }]} rows={history} label="Assessed value history by tax year" />
        </div>
      )}

      {implied.length > 0 && (
        <ChartPanel title="Implied value history" subtitle="Mid estimate scaled by the ZIP's Zillow home value index" rows={implied} columns={[{ key: "month", label: "Month", type: "monthYear" }, { key: "implied", label: "Implied", type: "currency" }]} height={200}>
          <LineChart data={implied}>
            <Frame yFormat="currency" yAxis={currencyAxis} series={1} />
            <Line {...lineProps} dataKey="implied" name="Implied value" stroke={seriesColor(0, theme)} />
          </LineChart>
        </ChartPanel>
      )}

      <ReportFeedback key={parcelQueryText(p, data.lookup)} slug={parcelQueryText(p, data.lookup)} parish={p.parish} zip={p.zip_code} />
    </div>
  );
}
