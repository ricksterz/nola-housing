import { useEffect, useRef, useState } from "react";
import { getNearbyRows } from "../api";
import { NEAR_RADIUS_M, fmtDistance, nearestHomes } from "../lib/nearby";
import { EVENTS, trackEvent } from "../lib/metrics";
import { fmt, seriesColor } from "../lib/theme";

// OpenStreetMap's standard tiles: free with attribution and no API key, fine for a site this size
// under the OSMF tile usage policy. There's no dark variant, so dark mode inverts them in CSS
// (.nearby-map--dark), which keeps streets and labels legible.
const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const LIST_COUNT = 12;
const LIST_FIRST = 4; // shown before "Show more"
const HINT_MS = 1600;

function touchPoint(touches) {
  let x = 0;
  let y = 0;
  for (const t of touches) {
    x += t.clientX;
    y += t.clientY;
  }
  return { x: x / touches.length, y: y / touches.length };
}

// One finger scrolls the page. Two fingers pan; pinch zoom stays Leaflet's. A one-finger drag
// shows the hint. Mouse dragging is left on when the primary pointer is a mouse.
function bindCooperativeTouch(map, onHint) {
  const el = map.getContainer();
  let last = null;
  let start = null;
  const onStart = (e) => {
    if (e.touches.length >= 2) {
      start = null;
      return;
    }
    const t = e.touches[0];
    start = { x: t.clientX, y: t.clientY, hinted: false };
    last = null;
  };
  const onMove = (e) => {
    if (e.touches.length >= 2) {
      if (e.cancelable) e.preventDefault();
      const c = touchPoint(e.touches);
      if (last) map.panBy([last.x - c.x, last.y - c.y], { animate: false });
      last = c;
      return;
    }
    if (!start || start.hinted) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (dx * dx + dy * dy > 144) {
      start.hinted = true;
      onHint();
    }
  };
  const onEnd = (e) => {
    if (e.touches.length < 2) last = null;
    if (e.touches.length === 0) start = null;
  };
  el.addEventListener("touchstart", onStart, { passive: true });
  el.addEventListener("touchmove", onMove, { passive: false });
  el.addEventListener("touchend", onEnd);
  el.addEventListener("touchcancel", onEnd);
  return () => {
    el.removeEventListener("touchstart", onStart);
    el.removeEventListener("touchmove", onMove);
    el.removeEventListener("touchend", onEnd);
    el.removeEventListener("touchcancel", onEnd);
  };
}

function homeLine(h) {
  return [
    fmtDistance(h.d),
    h.assessed ? `assessed ${fmt.currency(h.assessed)}` : null,
    h.sale ? `last sale ${fmt.currency(h.sale)}` : null,
    h.zone ? `zone ${h.zone}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

// Popup built with DOM calls, not an HTML string: street names are data.
function popupContent(h, onPick) {
  const box = document.createElement("div");
  const title = document.createElement("div");
  title.className = "map-popup-title";
  title.textContent = h.street;
  const sub = document.createElement("div");
  sub.className = "map-popup-sub";
  sub.textContent = homeLine(h);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "link-button";
  btn.textContent = "View this home";
  btn.addEventListener("click", () => onPick(h.street));
  box.append(title, sub, btn);
  return box;
}

/**
 * Map of one parcel and the homes around it, plus a list of the nearest ones. Key it by parcel so
 * each address gets a fresh map. Leaflet is loaded on demand, only when a property is open.
 */
export default function NearbyMap({ p, theme, onPick }) {
  const el = useRef(null);
  const leaflet = useRef(null); // { L, map, layer }
  const [homes, setHomes] = useState(null);
  const [mapFailed, setMapFailed] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [hint, setHint] = useState(false);
  const hintTimer = useRef(null);
  useEffect(() => () => clearTimeout(hintTimer.current), []);
  // Popups are built once per marker; they call the latest onPick through this ref.
  const pickRef = useRef(onPick);
  useEffect(() => {
    pickRef.current = onPick;
  }, [onPick]);

  useEffect(() => {
    let cancelled = false;
    getNearbyRows(p.lat, p.lng)
      .then((rows) => !cancelled && setHomes(nearestHomes(rows, p.lat, p.lng, { selfKey: p.site_address_norm })))
      .catch(() => !cancelled && setHomes([]));
    return () => {
      cancelled = true;
    };
  }, [p.lat, p.lng, p.site_address_norm]);

  useEffect(() => {
    let cancelled = false;
    let unbind = () => {};
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")])
      .then(([mod]) => {
        if (cancelled || !el.current) return;
        const L = mod.default || mod;
        // Touch: one finger scrolls the page (dragging off). A mouse still drags.
        const map = L.map(el.current, { center: [p.lat, p.lng], zoom: 17, scrollWheelZoom: false, dragging: !coarse });
        L.tileLayer(TILE_URL, { attribution: ATTRIBUTION, maxZoom: 19 }).addTo(map);
        if (coarse) {
          unbind = bindCooperativeTouch(map, () => {
            setHint(true);
            clearTimeout(hintTimer.current);
            hintTimer.current = setTimeout(() => setHint(false), HINT_MS);
          });
        }
        leaflet.current = { L, map, layer: L.layerGroup().addTo(map) };
        setMapReady(true);
      })
      .catch(() => !cancelled && setMapFailed(true));
    return () => {
      cancelled = true;
      unbind();
      leaflet.current?.map.remove();
      leaflet.current = null;
    };
    // The map is created once per parcel (the component is keyed by it).
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const lf = leaflet.current;
    if (!mapReady || !lf || !homes) return;
    const { L, layer } = lf;
    layer.clearLayers();
    const nearColor = seriesColor(0, theme);
    // SVG fill attributes don't resolve CSS variables, so read the theme's gold directly.
    const gold = getComputedStyle(document.documentElement).getPropertyValue("--gold").trim() || "#d4953a";
    for (const h of homes) {
      L.circleMarker([h.lat, h.lng], { radius: 6, color: "#fff", weight: 1, fillColor: nearColor, fillOpacity: 0.85 })
        .bindPopup(() => popupContent(h, (street) => pickRef.current(street)))
        .addTo(layer);
    }
    L.circleMarker([p.lat, p.lng], { radius: 10, color: "#fff", weight: 2, fillColor: gold, fillOpacity: 1 })
      .bindTooltip("This home", { direction: "top", offset: [0, -8] })
      .addTo(layer);
  }, [mapReady, homes, theme, p.lat, p.lng]);

  const nearest = (homes || []).slice(0, LIST_COUNT);
  const listed = showAll ? nearest : nearest.slice(0, LIST_FIRST);
  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">Map &amp; nearby homes</h2>
          <div className="panel-subtitle">
            Parcels within {fmtDistance(NEAR_RADIUS_M)}. Tap a dot for its details. Assessed values are tax values, not
            prices.
          </div>
        </div>
        <a className="btn" href={`https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`} target="_blank" rel="noreferrer" onClick={() => trackEvent(EVENTS.googleMaps)}>
          Google Maps ↗
        </a>
      </div>
      {mapFailed ? (
        <div className="empty">The map couldn't load. The nearby list below still works.</div>
      ) : (
        <div className="nearby-map-frame">
          <div ref={el} className={`nearby-map${theme === "dark" ? " nearby-map--dark" : ""}`} role="region" aria-label="Map of this home and nearby homes" />
          <div className={`map-gesture-hint${hint ? " is-on" : ""}`} role="status" aria-live="polite">
            {hint ? "Use two fingers to move the map" : ""}
          </div>
        </div>
      )}
      {homes === null ? (
        <ul className="nearby-list" aria-busy="true" aria-label="Finding nearby homes">
          {Array.from({ length: LIST_FIRST }, (_, i) => (
            <li key={i} className="nearby-pending">
              <span className="skeleton-line skeleton-line--value" />
              <span className="skeleton-line skeleton-line--note" />
            </li>
          ))}
        </ul>
      ) : listed.length ? (
        <ul className="nearby-list">
          {listed.map((h) => (
            <li key={h.key}>
              <button type="button" className="nearby-item" onClick={() => onPick(h.street)}>
                <span className="nearby-street">{h.street}</span>
                <span className="nearby-sub">{homeLine(h)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {homes && nearest.length > LIST_FIRST && (
        <button type="button" className="link-button nearby-more" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>
          {showAll ? "Show fewer" : `Show ${nearest.length - LIST_FIRST} more nearby homes`}
        </button>
      )}
      {homes && !listed.length && (
        <div className="stat-note" style={{ marginTop: 10 }}>No other parcels on record within {fmtDistance(NEAR_RADIUS_M)}.</div>
      )}
    </div>
  );
}
