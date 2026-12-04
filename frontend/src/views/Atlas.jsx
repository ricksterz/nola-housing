import { useCallback, useEffect, useRef, useState } from "react";
import tractsUrl from "../../../etl/data/floodlens_tracts.geojson?url";
import { mountAtlas } from "../atlas/mountAtlas.js";
import { FLOODLENS_URL, SCHOOLS_URL } from "../lib/links.js";
import "../atlas/atlas.css";
import {
  CITY_CARD,
  MODE_LABEL,
  PLACES,
  QUINTILE_COLOR,
  formatCoords,
  formatScore,
  prefersReducedMotion,
  quintileLabel,
  stepPlace,
  webglSupported,
} from "../lib/atlas.js";

const HINT = "Drag to look · it coasts, then drifts · ↑↓ places";

export default function Atlas() {
  const sceneRef = useRef(null);
  const apiRef = useRef(null);
  const pendingRef = useRef(null);
  const bridge = useRef({
    onSelect: () => {},
    onMode: () => {},
    onTract: () => {},
    onProblem: () => {},
    onFar: () => {},
    onFlood: () => {},
  });
  const [webgl] = useState(webglSupported);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState("focus");
  const [selectedId, setSelectedId] = useState(null);
  const [tract, setTract] = useState(null);
  const [problem, setProblem] = useState("");
  const [far, setFar] = useState(true);
  const [floodOn, setFloodOn] = useState(true);
  const [floodState, setFloodState] = useState("loading");

  const choose = useCallback((id) => {
    setSelectedId(id);
    setTract(null);
    const place = PLACES.find((item) => item.id === id);
    const run = () => apiRef.current?.showPlace(place);
    if (apiRef.current) run();
    else pendingRef.current = run;
  }, []);

  const showCity = useCallback(() => {
    setSelectedId(null);
    setTract(null);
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
    sink.onMode = setMode;
    sink.onTract = setTract;
    sink.onProblem = setProblem;
    sink.onFar = setFar;
    sink.onFlood = setFloodState;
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

  useEffect(() => {
    apiRef.current?.setFlood(floodOn);
  }, [floodOn, ready]);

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

  return (
    <>
    {/* The same bar as FloodLens and School Finder: the way back to the rest of the site. */}
    <nav className="atlas-bar" aria-label="NOLA Atlas sites">
      <a className="atlas-bar-home" href="/">NOLA Atlas</a>
      <a href="/property/">Address</a>
      <a href="/market/">Market</a>
      <a href={SCHOOLS_URL}>Schools</a>
      <a href={FLOODLENS_URL}>Flood</a>
    </nav>
    <main className="atlas-stage" data-globe={far && webgl ? "true" : "false"}>
      <a className="skip-link" href="#atlas-places">Skip to places</a>
      <div className="atlas-scene">
        <div ref={sceneRef} className="atlas-map" role="region" aria-label="Three-dimensional map of New Orleans" />
        {!webgl && (
          <p className="atlas-fallback">This browser has no WebGL, so the city stays a list. The places below still open.</p>
        )}
        {problem && <p className="atlas-problem" role="status">{problem}</p>}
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
        <p className="atlas-status" data-mode={mode}>{webgl ? MODE_LABEL[mode] || "Centering" : "List only"}</p>
      </header>
      {tract && (
        <aside className="atlas-tract" aria-label="Flood tract">
          <p className="atlas-eyebrow">FloodLens · model estimate</p>
          <h2>{`Census tract ${tract.geoid}`}</h2>
          <p className="atlas-coords">{`${quintileLabel(tract.quintile)} within FEMA A zones · score ${formatScore(tract.score)}`}</p>
          <p className="atlas-note">Validated only inside FEMA A zones. The height is exaggerated so the pattern reads on a flat city. It is not water depth or a flood-zone determination.</p>
          <button type="button" className="atlas-tract-close" onClick={() => setTract(null)}>Close tract</button>
        </aside>
      )}
      <aside className="atlas-sheet" aria-label="Featured places">
        <div className="atlas-sheet-card">
          <div className="atlas-sheet-body">
            <p className="atlas-eyebrow">{card.area}</p>
            <h2 className="atlas-place-title" key={card.id}>{card.name}</h2>
            <p className="atlas-coords">{formatCoords(card.lat, card.lng)}</p>
            <p className="atlas-note">{card.blurb}</p>
            <p className="atlas-hint">{hint}</p>
            <FloodLegend on={floodOn} state={floodState} disabled={!webgl || floodState === "error"} onToggle={() => setFloodOn((value) => !value)} />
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

function FloodLegend({ on, state, disabled, onToggle }) {
  const note = state === "error"
    ? "Flood tracts didn't load. The score is a FloodLens model estimate for FEMA A zones only."
    : "Model estimate, FEMA A zones only. Height is exaggerated, not water depth.";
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
