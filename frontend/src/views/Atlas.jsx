import { useCallback, useEffect, useRef, useState } from "react";
import tractsUrl from "../../../etl/data/floodlens_tracts.geojson?url";
import zipsUrl from "../../../etl/data/zip_boundaries.geojson?url";
import { getNearbyRows, getOwner, getPropertyLookup, getScorecard, recordQuery, suggestOwners } from "../api";
import { mountAtlas } from "../atlas/mountAtlas.js";
import AddressSearch from "../components/AddressSearch";
import { assessorMarket } from "../lib/costs.js";
import { FLOODLENS_3D_URL, SCHOOLS_3D_URL } from "../lib/links.js";
import { titleCase } from "../lib/names.js";
import { markLookupSource } from "../lib/lookupSource.js";
import { fmt } from "../lib/theme.js";
import "../atlas/atlas.css";
import "../atlas/atlas-glass.css"; // the default look; ?ui=classic for solid (lib/preview.js)
import {
  atlasLayerFromSearch,
  atlasLayerHref,
  CITY_CARD,
  MARKET_COLOR,
  PARCEL_BREAKS,
  PARCEL_COLOR,
  PARCEL_NO_VALUE,
  PLACES,
  QUINTILE_COLOR,
  fifthBreaks,
  floodLens3dUrl,
  formatCoords,
  formatScore,
  marketPageUrl,
  ownerCollection,
  ownerPageUrl,
  ownershipPageUrl,
  parcelCollection,
  prefersReducedMotion,
  propertyReportUrl,
  quintileLabel,
  stepPlace,
  webglSupported,
  zipMarketCollection,
} from "../lib/atlas.js";

const HINT = "Drag to look · it coasts, then drifts · ↑↓ places · zoom in close for parcels";

export default function Atlas() {
  const sceneRef = useRef(null);
  const apiRef = useRef(null);
  const pendingRef = useRef(null);
  const openRecordRef = useRef(null);
  const bridge = useRef({
    onSelect: () => {},
    onMode: () => {},
    onTract: () => {},
    onZip: () => {},
    onParcel: () => {},
    onNeedParcels: () => {},
    onProblem: () => {},
    onFar: () => {},
    onFlood: () => {},
    onOwnerPoint: () => {},
  });
  const [webgl] = useState(webglSupported);
  const [ready, setReady] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  // What the right-hand card shows: a tract, a ZIP, a searched property or a parcel dot.
  const [detail, setDetail] = useState(null);
  const [layer, setLayer] = useState(() => atlasLayerFromSearch(window.location.search));
  const [marketBreaks, setMarketBreaks] = useState(null);
  const [address, setAddress] = useState("");
  const [searching, setSearching] = useState(false);
  const [problem, setProblem] = useState("");
  // The owner whose properties are on the map (search by owner name), kept while one of them is open.
  const [owner, setOwner] = useState(null);
  const [far, setFar] = useState(true);
  const [floodOn, setFloodOn] = useState(true);
  const [floodState, setFloodState] = useState("loading");

  const choose = useCallback((id) => {
    setSelectedId(id);
    setDetail(null);
    const place = PLACES.find((item) => item.id === id);
    const run = () => apiRef.current?.showPlace(place);
    if (apiRef.current) run();
    else pendingRef.current = run;
  }, []);

  const showCity = useCallback(() => {
    setSelectedId(null);
    setDetail(null);
    const run = () => apiRef.current?.showCity();
    if (apiRef.current) run();
    else pendingRef.current = run;
  }, []);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    if (!webgl || !sceneRef.current) return undefined;
    const sink = bridge.current;
    sink.onSelect = choose;
    sink.onMode = () => {};
    sink.onTract = (t) => setDetail(t ? { kind: "tract", ...t } : null);
    sink.onZip = (z) => setDetail({ kind: "zip", ...z });
    sink.onParcel = (parcel) => setDetail({ kind: "parcel", ...parcel });
    sink.onNeedParcels = ({ lat, lng }) => {
      getNearbyRows(lat, lng)
        .then((rows) => apiRef.current?.setParcels(parcelCollection(rows)))
        .catch(() => {});
    };
    sink.onProblem = setProblem;
    sink.onFar = setFar;
    sink.onFlood = setFloodState;
    sink.onOwnerPoint = (point) => openRecordRef.current?.(point);
    let dead = false;
    let api;
    mountAtlas(sceneRef.current, sink, { tractsUrl, reducedMotion: prefersReducedMotion() })
      .then((next) => {
        if (dead) {
          next.destroy();
          return;
        }
        api = next;
        apiRef.current = next;
        setReady(true);
      })
      .catch((err) => {
        if (!dead) setProblem(err?.message || "The map couldn't start.");
      });
    return () => {
      dead = true;
      api?.destroy();
      apiRef.current = null;
    };
  }, [choose, webgl]);

  useEffect(() => {
    if (!ready) return;
    const job = pendingRef.current;
    pendingRef.current = null;
    job?.();
  }, [ready]);

  useEffect(() => {
    apiRef.current?.setActive(selectedId);
  }, [selectedId, ready]);

  // A green pin over the one property the card is about (a searched address, a parcel dot, or one
  // of an owner's properties); none for a tract, a ZIP or an owner's whole list.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const at = detail?.kind === "property" ? detail.p : detail?.kind === "parcel" ? detail : null;
    if (at && Number.isFinite(at.lat) && Number.isFinite(at.lng)) api.setPin(at.lng, at.lat);
    else api.clearPin();
    // On a phone the card covers the top of the map and the sheet the bottom; with a card open the
    // sheet shrinks to its search box (CSS), and the map aims at the gap between them, so the pin or
    // an owner's green dots land where they can be seen.
    const phone = !window.matchMedia?.("(min-width: 800px)").matches;
    const card = document.querySelector(".atlas-tract");
    const sheet = document.querySelector(".atlas-sheet");
    const scene = sceneRef.current;
    if (!phone || !detail || !card || !sheet || !scene) {
      api.setViewPadding(null);
      return;
    }
    const box = scene.getBoundingClientRect();
    const top = Math.max(0, card.getBoundingClientRect().bottom - box.top + 12);
    const bottom = Math.max(0, box.bottom - sheet.getBoundingClientRect().top + 12);
    api.setViewPadding({ top, bottom, left: 0, right: 0 });
    if (at && Number.isFinite(at.lat) && Number.isFinite(at.lng)) api.showPoint(at.lng, at.lat);
    else if (detail.kind === "owner") api.refitOwner();
  }, [detail, ready]);

  useEffect(() => {
    apiRef.current?.setFlood(floodOn);
  }, [floodOn, ready]);

  useEffect(() => {
    apiRef.current?.setLayer(layer);
  }, [layer, ready]);

  // Back and Forward between /3d/ and /3d/?layer=market, including a link opened from FloodLens.
  useEffect(() => {
    const sync = () => setLayer(atlasLayerFromSearch(window.location.search));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  // The market layer: the site's own ZIP outlines and latest ZIP market rows.
  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    Promise.all([fetch(zipsUrl).then((r) => r.json()), getScorecard()])
      .then(([zips, scorecard]) => {
        if (!live) return;
        const data = zipMarketCollection(zips, scorecard?.rows);
        const breaks = fifthBreaks(data.features.map((f) => f.properties.zhvi));
        setMarketBreaks(breaks);
        apiRef.current?.setMarket(data, breaks);
      })
      .catch(() => live && setMarketBreaks(false));
    return () => {
      live = false;
    };
  }, [ready]);

  function clearOwner() {
    setOwner(null);
    apiRef.current?.clearOwner();
  }

  // A searched address flies to its parcel and opens its card. Text that isn't an address is tried as
  // an owner's name: one owner shows their properties on the map, several are offered to pick from.
  async function lookup(text, { fromOwner = false } = {}) {
    const query = String(text || "").trim();
    if (!query) return;
    setSearching(true);
    setProblem("");
    if (!fromOwner) clearOwner();
    try {
      const doc = await getPropertyLookup(query);
      const p = doc?.parcel;
      if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) {
        markLookupSource("atlas");
        window.location.href = propertyReportUrl(query);
        return;
      }
      setSelectedId(null);
      setDetail({ kind: "property", p, query: p.full_address || query });
      apiRef.current?.showPoint(p.lng, p.lat);
    } catch (err) {
      const owners = fromOwner ? [] : await suggestOwners(query, 8).catch(() => []);
      if (owners.length === 1) pick(owners[0]);
      else if (owners.length > 1) {
        setSelectedId(null);
        setDetail({ kind: "owners", query, choices: owners });
      } else setProblem(err?.message || "That address wasn't found.");
    } finally {
      setSearching(false);
    }
  }

  // Every property of an owner (owners/<slug>.json) on the map, with the list in the card.
  async function showOwner(slug) {
    setSearching(true);
    setProblem("");
    try {
      const found = await getOwner(slug);
      const points = ownerCollection(found.records);
      setOwner(found);
      setSelectedId(null);
      setDetail({ kind: "owner", owner: found, placed: points.features.length });
      apiRef.current?.showOwner(points);
    } catch (err) {
      setProblem(err?.message || "That owner couldn't be loaded.");
    } finally {
      setSearching(false);
    }
  }

  // One of the owner's properties, from the card's list or a gold dot on the map.
  function openRecord(record) {
    setAddress(record.label);
    lookup(recordQuery(record.slug, record.label), { fromOwner: true });
  }
  // The map's click handler is bound once; it reaches the latest openRecord through this ref.
  useEffect(() => {
    openRecordRef.current = openRecord;
  });

  function pick(s) {
    if (s.kind === "owner") {
      setAddress(s.full);
      showOwner(s.slug);
    } else if (s.kind === "owner-record") {
      // An owner with one property: its record key is in `address`, the owner's name in `full`.
      setAddress(s.full);
      lookup(s.address);
    } else if (s.kind === "street") {
      markLookupSource("atlas");
      window.location.href = `/property/?${new URLSearchParams({ street: s.slug })}`;
    }
    else {
      const query = s.slug ? recordQuery(s.slug, s.full || s.address) : s.full || s.address;
      setAddress(s.full || s.address);
      lookup(query);
    }
  }

  // Closing a property opened from an owner goes back to the owner; closing the owner clears the map.
  function closeDetail() {
    if (owner && detail?.kind !== "owner") {
      setDetail({ kind: "owner", owner, placed: ownerCollection(owner.records).features.length });
      return;
    }
    if (detail?.kind === "owner") clearOwner();
    setDetail(null);
  }

  useEffect(() => {
    function onKey(event) {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const index = PLACES.findIndex((place) => place.id === selectedId);
        const next = stepPlace(index, event.key === "ArrowDown" ? 1 : -1, PLACES.length);
        choose(PLACES[next].id);
        document.getElementById(`place-${PLACES[next].id}`)?.scrollIntoView({ block: "nearest" });
      } else if (event.key === "Escape") {
        event.preventDefault();
        showCity();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [choose, selectedId, showCity]);

  const card = PLACES.find((place) => place.id === selectedId) || CITY_CARD;
  const hint = webgl ? (selectedId ? `${HINT} · esc for the city` : HINT) : "This browser can't draw the 3D map. The places still open here.";

  // The bar stays on this page: Address is the address search, Market is the market layer.
  // A modified click keeps the real href, so it can open in a new tab.
  function showLayer(next, { focusSearch = false } = {}) {
    const href = atlasLayerHref(window.location.search, next);
    const here = `${window.location.pathname}${window.location.search}`;
    if (here !== href) history.pushState(null, "", href);
    setLayer(next);
    if (focusSearch) document.getElementById("atlas-address-input")?.focus();
  }
  function onBarClick(event, next, focusSearch) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    showLayer(next, { focusSearch });
  }

  return (
    <>
    {/* Same labels and order as FloodLens and School Finder. On this page each item opens its
        3D view: home leaves for the 2D site, Address stays here, Market is this map's market
        layer, Schools is School Finder's 3D page, Flood is FloodLens's 3D page. */}
    <nav className="atlas-bar" aria-label="NOLA Atlas sites">
      <a className="atlas-bar-home" href="/">NOLA Atlas</a>
      <a href="/3d/" aria-current={layer !== "market" ? "page" : undefined} onClick={(e) => onBarClick(e, "flood", true)}>Address</a>
      <a href="/3d/?layer=market" aria-current={layer === "market" ? "page" : undefined} onClick={(e) => onBarClick(e, "market", false)}>Market</a>
      <a href={SCHOOLS_3D_URL}>Schools</a>
      <a href={FLOODLENS_3D_URL}>Flood</a>
    </nav>
    <main className="atlas-stage" data-globe={far && webgl ? "true" : "false"} data-detail={detail ? "true" : "false"}>
      <a className="skip-link" href="#atlas-places">Skip to places</a>
      <div className="atlas-scene">
        <div ref={sceneRef} className="atlas-map" role="region" aria-label="Three-dimensional map of New Orleans" />
        {!webgl && (
          <p className="atlas-fallback">This browser has no WebGL, so the city stays a list. The places below still open.</p>
        )}
        {problem && (
          <p className="atlas-problem" role="status">
            <span>{problem}</span>
            <button type="button" className="atlas-problem-x" aria-label="Dismiss" onClick={() => setProblem("")}>
              ×
            </button>
          </p>
        )}
      </div>
      <div className="atlas-vignette" aria-hidden="true" />
      <div className="atlas-atmosphere" aria-hidden="true" />
      <header className="atlas-topbar">
        <div className="atlas-brand-block">
          <div className="atlas-brand-row">
            <Compass />
            <h1 className="atlas-brand">3D Atlas</h1>
          </div>
          <p className="atlas-tag">A living atlas of the city</p>
        </div>
      </header>
      {detail && <DetailCard detail={detail} owner={owner} onClose={closeDetail} onPick={pick} onOpenRecord={openRecord} />}
      <aside className="atlas-sheet" aria-label="Featured places">
        <div className="atlas-sheet-card">
          <div className="atlas-sheet-body">
            <div className="atlas-search">
              <AddressSearch value={address} onChange={setAddress} onPick={pick} onSubmit={lookup} loading={searching} idPrefix="atlas-address" />
            </div>
            <p className="atlas-eyebrow">{card.area}</p>
            <h2 className="atlas-place-title" key={card.id}>{card.name}</h2>
            <p className="atlas-coords">{formatCoords(card.lat, card.lng)}</p>
            <p className="atlas-note">{card.blurb}</p>
            <p className="atlas-hint">{hint}</p>
            <div className="atlas-layers" role="group" aria-label="Map layer">
              {[
                ["flood", "Flood"],
                ["market", "Market"],
              ].map(([id, label]) => (
                <button key={id} type="button" aria-pressed={layer === id} disabled={!webgl || (id === "market" && marketBreaks === false)} onClick={() => showLayer(id)}>
                  {label}
                </button>
              ))}
            </div>
            {layer === "flood" ? (
              <FloodLegend on={floodOn} state={floodState} disabled={!webgl || floodState === "error"} onToggle={() => setFloodOn((value) => !value)} />
            ) : (
              <MarketLegend breaks={marketBreaks} />
            )}
            <ParcelLegend />
            <p className="atlas-disclaimer">
              General information only, not financial, legal, tax, or insurance advice, and not an official FEMA determination. Sources and limits are on <a href="/about/">About</a>, <a href="/terms/">Terms</a>, and <a href="/privacy/">Privacy</a>.
            </p>
          </div>
          <ul id="atlas-places" className="atlas-place-list" aria-label="Places">
            {PLACES.map((place) => {
              const active = place.id === selectedId;
              return (
                <li key={place.id}>
                  <button
                    type="button"
                    id={`place-${place.id}`}
                    className="atlas-place"
                    data-active={active ? "true" : "false"}
                    aria-current={active ? "true" : undefined}
                    onClick={() => choose(place.id)}
                  >
                    <span className="atlas-dot" aria-hidden="true" />
                    <span>
                      <span className="atlas-city">{place.name}</span>
                      <span className="atlas-region">{place.area}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </aside>
    </main>
    </>
  );
}

const OWNER_LIST_MAX = 60;

function DetailCard({ detail, owner, onClose, onPick, onOpenRecord }) {
  // At the top of every card, and sticky, so it stays reachable however long the card is.
  const closeX = (
    <button type="button" className="atlas-card-x" aria-label={owner && detail.kind !== "owner" ? "Back to the owner's properties" : "Close"} onClick={onClose}>
      ×
    </button>
  );
  const close = owner && detail.kind !== "owner" ? (
    <button type="button" className="atlas-tract-close" onClick={onClose}>
      {`← All ${owner.count.toLocaleString()} properties of ${owner.name}`}
    </button>
  ) : (
    <button type="button" className="atlas-tract-close" onClick={onClose}>
      Close
    </button>
  );
  if (detail.kind === "owner") {
    const o = detail.owner;
    const records = o.records || [];
    const unplaced = records.length - detail.placed;
    return (
      <aside className="atlas-tract" aria-label="Owner">
        {closeX}
        <p className="atlas-eyebrow">Owner · Assessor&apos;s rolls</p>
        <h2>{o.name}</h2>
        <p className="atlas-coords">
          {`${o.count.toLocaleString()} propert${o.count === 1 ? "y" : "ies"} on the rolls, green on the map${unplaced > 0 ? ` (${unplaced} without a location)` : ""}`}
        </p>
        <ul className="atlas-owner-list" aria-label={`Properties of ${o.name}`}>
          {records.slice(0, OWNER_LIST_MAX).map((r) => (
            <li key={r.slug}>
              <button type="button" onClick={() => onOpenRecord(r)}>
                {r.label}
              </button>
            </li>
          ))}
        </ul>
        {records.length > OWNER_LIST_MAX && <p className="atlas-note">{`And ${(records.length - OWNER_LIST_MAX).toLocaleString()} more on the owner's page.`}</p>}
        <p className="atlas-note">Matched by the name on the roll: not verified and not proof of ownership.</p>
        <div className="atlas-detail-links">
          <a href={ownerPageUrl(o.slug)}>The owner&apos;s page →</a>
          {close}
        </div>
      </aside>
    );
  }
  if (detail.kind === "owners") {
    return (
      <aside className="atlas-tract" aria-label="Owners">
        {closeX}
        <p className="atlas-eyebrow">Owners on the rolls</p>
        <h2>{`Names matching “${detail.query}”`}</h2>
        <ul className="atlas-owner-list">
          {detail.choices.map((c) => (
            <li key={c.slug || c.address}>
              <button type="button" onClick={() => onPick(c)}>
                <span className="atlas-owner-name">{c.full}</span>
                <span className="atlas-owner-sub">{c.sub}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="atlas-note">Names as they appear on the roll, not proof of ownership.</p>
        <div className="atlas-detail-links">{close}</div>
      </aside>
    );
  }
  if (detail.kind === "tract") {
    return (
      <aside className="atlas-tract" aria-label="Flood tract">
        {closeX}
        <p className="atlas-eyebrow">FloodLens · model estimate</p>
        <h2>{`Census tract ${detail.geoid}`}</h2>
        <p className="atlas-coords">{`${quintileLabel(detail.quintile)} within FEMA A zones · score ${formatScore(detail.score)}`}</p>
        <p className="atlas-note">Validated only inside FEMA A zones. The height is exaggerated so the pattern reads on a flat city. It is not water depth or a flood-zone determination.</p>
        <div className="atlas-detail-links">
          {Number.isFinite(detail.lat) && <a href={floodLens3dUrl(detail.lat, detail.lng)}>Drains, levees and surge here in FloodLens 3D →</a>}
          {close}
        </div>
      </aside>
    );
  }
  if (detail.kind === "zip") {
    return (
      <aside className="atlas-tract" aria-label="ZIP market">
        {closeX}
        <p className="atlas-eyebrow">Market · Zillow and Redfin</p>
        <h2>{`ZIP ${detail.zip}`}</h2>
        <dl className="atlas-facts">
          <dt>Typical home value</dt>
          <dd>{`${fmt.currency(detail.zhvi)} · ${fmt.signedPct(detail.zhvi_yoy_pct)} in a year (Zillow, ${fmt.monthYear(detail.zhvi_month)})`}</dd>
          {detail.median_sale_price != null && (
            <>
              <dt>Median sale price</dt>
              <dd>{`${fmt.currency(detail.median_sale_price)} (Redfin, ${fmt.monthYear(detail.price_month)})`}</dd>
            </>
          )}
          {detail.zori != null && (
            <>
              <dt>Typical rent</dt>
              <dd>{`${fmt.currency(detail.zori)}/mo`}</dd>
            </>
          )}
          {detail.months_supply != null && (
            <>
              <dt>Months of supply</dt>
              <dd>{fmt.num(detail.months_supply)}</dd>
            </>
          )}
        </dl>
        <p className="atlas-note">Height and color are the typical home value, a smoothed index across every home, not an appraisal.</p>
        <div className="atlas-detail-links">
          <a href={marketPageUrl(detail.zip)}>The ZIP's market →</a>
          <a href={ownershipPageUrl(detail.zip)}>Who owns it →</a>
          {close}
        </div>
      </aside>
    );
  }
  if (detail.kind === "property") {
    const p = detail.p;
    const market = assessorMarket(p);
    return (
      <aside className="atlas-tract" aria-label="Property">
        {closeX}
        <p className="atlas-eyebrow">{`Property · ${p.parish === "orleans" ? "Orleans" : "Jefferson"} Parish Assessor's roll`}</p>
        <h2>{p.full_address || detail.query}</h2>
        <dl className="atlas-facts">
          <dt>Owner on the roll</dt>
          <dd>{p.owner_name ? titleCase(p.owner_name) : "—"}</dd>
          <dt>Assessed value</dt>
          <dd>
            {p.assessed_val > 0
              ? `${fmt.currency(p.assessed_val)}${market ? ` · ≈ ${fmt.currency(market)} at the Assessor's market value` : ""}`
              : "Not published for this parcel"}
          </dd>
          <dt>FEMA flood zone</dt>
          <dd>{p.flood_zone || "—"}</dd>
        </dl>
        <p className="atlas-note">The green pin marks it on the map. The owner is the name on the roll, not verified and not proof of ownership.</p>
        {p.flood_zone && <p className="atlas-note">Map zone, not an official determination.</p>}
        <div className="atlas-detail-links">
          <a href={propertyReportUrl(detail.query)} onClick={() => markLookupSource("atlas")}>Open the property report →</a>
          {close}
        </div>
      </aside>
    );
  }
  return (
    <aside className="atlas-tract" aria-label="Parcel">
        {closeX}
      <p className="atlas-eyebrow">Parcel · Assessor's roll</p>
      <h2>{detail.label}</h2>
      <dl className="atlas-facts">
        <dt>Assessed value</dt>
        <dd>{detail.assessed >= 0 ? fmt.currency(detail.assessed) : "Not published (Orleans has no assessed values yet)"}</dd>
        {detail.zone && (
          <>
            <dt>FEMA flood zone</dt>
            <dd>{detail.zone}</dd>
          </>
        )}
      </dl>
      {detail.zone && <p className="atlas-note">Map zone, not an official determination.</p>}
      <div className="atlas-detail-links">
        <a href={propertyReportUrl(detail.label)} onClick={() => markLookupSource("atlas")}>Open the property report →</a>
        {close}
      </div>
    </aside>
  );
}

function MarketLegend({ breaks }) {
  if (breaks === false) return <p className="atlas-legend-note">Market data didn't load.</p>;
  if (!breaks) return <p className="atlas-legend-note">Loading market data…</p>;
  const labels = [`under ${fmt.compact(breaks[0])}`, ...breaks.slice(0, 3).map((b, i) => `${fmt.compact(b)}–${fmt.compact(breaks[i + 1])}`), `${fmt.compact(breaks[3])}+`];
  return (
    <div className="atlas-legend">
      <p className="atlas-legend-title">Typical home value by ZIP</p>
      <div className="atlas-swatches" aria-hidden="true">
        {MARKET_COLOR.map((color, i) => (
          <span key={color} className="atlas-swatch">
            <i style={{ background: color }} />
            <span>{labels[i]}</span>
          </span>
        ))}
      </div>
      <p className="atlas-legend-note">Zillow Home Value Index, fifths of the 24 ZIPs. Tap a ZIP for its market.</p>
    </div>
  );
}

function ParcelLegend() {
  const labels = [`under ${fmt.compact(PARCEL_BREAKS[0])}`, ...PARCEL_BREAKS.slice(0, 3).map((b, i) => `${fmt.compact(b)}–${fmt.compact(PARCEL_BREAKS[i + 1])}`), `${fmt.compact(PARCEL_BREAKS[3])}+`];
  return (
    <div className="atlas-legend">
      <p className="atlas-legend-title">Parcels, close in: assessed value</p>
      <div className="atlas-swatches" aria-hidden="true">
        {PARCEL_COLOR.map((color, i) => (
          <span key={color} className="atlas-swatch">
            <i style={{ background: color }} />
            <span>{labels[i]}</span>
          </span>
        ))}
        <span className="atlas-swatch">
          <i style={{ background: PARCEL_NO_VALUE }} />
          <span>none</span>
        </span>
      </div>
      <p className="atlas-legend-note">The tax value on the roll (10% of market for a home). Orleans publishes none yet.</p>
    </div>
  );
}

function FloodLegend({ on, state, disabled, onToggle }) {
  const note = state === "error"
    ? "Flood tracts didn't load. The score is a FloodLens model estimate for FEMA A zones only."
    : "FloodLens model estimate for the census tract, validated only inside FEMA A zones and untested elsewhere. It describes the tract, not one house. Height is exaggerated, not water depth or a flood-zone determination.";
  return (
    <div className="atlas-legend">
      <div className="atlas-legend-row">
        <p className="atlas-legend-title">FloodLens score</p>
        <button type="button" className="atlas-flood-toggle" onClick={onToggle} disabled={disabled} aria-pressed={on}>
          {on ? "Hide relief" : "Show relief"}
        </button>
      </div>
      <div className="atlas-swatches" aria-hidden="true">
        {Object.entries(QUINTILE_COLOR).map(([quintile, color]) => (
          <span key={quintile} className="atlas-swatch">
            <i style={{ background: color }} />
            <span>{quintile === "1" ? "1 lower" : quintile === "5" ? "5 higher" : quintile}</span>
          </span>
        ))}
      </div>
      <p className="atlas-legend-note">{note}</p>
    </div>
  );
}

function Compass() {
  return (
    <svg className="atlas-compass" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z" />
    </svg>
  );
}
