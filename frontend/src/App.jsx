import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { getMacroSnapshot, getMeta, getScorecard, IS_STATIC } from "./api";
import ErrorBoundary from "./components/ErrorBoundary";
import { EVENTS, trackEvent, trackView } from "./lib/metrics";
import { FLOODLENS_URL, SCHOOLS_URL } from "./lib/links";
import { geoLabel, parseGeo } from "./lib/geo";
import { canonicalPath, paramsFromPath, pathFromParams } from "./lib/routes";
import Footer from "./components/Footer";
import MacroStrip from "./components/MacroStrip";
import About from "./views/About";
import Compare from "./views/Compare";
import Home from "./views/Home";
import Macro from "./views/Macro";
import Overview from "./views/Overview";
import Ownership from "./views/Ownership";
import Power from "./views/Power";
import Property from "./views/Property";
import Rank from "./views/Rank";
import Scorecard from "./views/Scorecard";
import Watchlist from "./views/Watchlist";
import Legal from "./views/Legal";
import { useWatchlist } from "./lib/watchlist";
import { startSync } from "./lib/sync";

const Atlas = lazy(() => import("./views/Atlas.jsx"));

const VIEWS = [
  ["home", "Home"],
  ["overview", "Market Overview"],
  ["scorecard", "ZIP Scorecard"],
  ["rank", "Rank ZIPs"],
  ["compare", "Compare"],
  ["macro", "Macro"],
  ["property", "Property Lookup"],
  ["ownership", "Ownership"],
  ["power", "AI & Power"],
  ["about", "About"],
  ["watchlist", "Watchlist"],
  ["terms", "Terms of Use"],
  ["privacy", "Privacy Policy"],
  ["atlas", "3D Atlas"],
];
// The main bar is home and the four things a reader comes for: an address, the market, schools,
// flood. Schools and Flood are the sister sites, opened in this tab: each carries a NOLA Atlas bar
// back here, so the browser's Back button and that bar both return.
// The market's own tabs ride in a second row while one of them is open. AI & Power and About
// stay one click away, from the home page's topic cards, a property's utilities row and the
// footer, instead of competing in the main bar.
const MARKET_TABS = [
  ["overview", "Overview"],
  ["scorecard", "ZIP Scorecard"],
  ["rank", "Rank ZIPs"],
  ["compare", "Compare"],
  ["ownership", "Ownership"],
  ["macro", "Macro"],
];
const MARKET_VIEWS = new Set(MARKET_TABS.map(([v]) => v));
// The market snapshot strip is market context: only on the market tabs that are about prices.
const STRIP_VIEWS = new Set(["overview", "scorecard", "compare", "macro"]);

const SITE = "https://nolaatlas.com";
const DEFAULT_TITLE = "NOLA Atlas — Look up any New Orleans or Metairie address";

// Title and canonical URL per view, so search engines index each tab and area as its own page
// (the paths etl/prerender.py builds). Only view and area count: a searched address, street or
// owner (q, street, owner) never goes in the canonical URL or the title, so property and owner
// pages fold into their tab's page.
function pageMeta(view, url, geos) {
  const geo = parseGeo(url.geo);
  const area = geo ? geoLabel(geo, geos) : null;
  const titles = {
    home: null,
    overview: area ? `${area} housing market` : "Housing market",
    scorecard: "ZIP Scorecard",
    rank: "Rank ZIPs by what matters to you",
    compare: "Compare areas",
    macro: "Macro trends",
    property: "Property Lookup",
    ownership: url.owner ? "Owner" : area ? `Who owns ${area}` : "Who owns New Orleans and Metairie",
    power: "AI data centers and power in Louisiana",
    about: "About and methodology",
    watchlist: "Your watchlist",
    terms: "Terms of Use",
    privacy: "Privacy Policy",
    atlas: "3D Atlas",
  };
  const canonicalGeo = view === "overview" || (view === "ownership" && !url.owner) ? url.geo : undefined;
  const path = pathFromParams({ view, geo: canonicalGeo }) || pathFromParams({ view }) || "/"; // no query: just the tab or area
  return { title: titles[view] ? `${titles[view]} · NOLA Atlas` : DEFAULT_TITLE, canonical: `${SITE}${path}` };
}

// Navigation state: the path's view and area ("/ownership/70130/"), then the query on top.
function readUrl() {
  // An old address for a page ("/atlas/") shows its current one ("/3d/"); the query and hash stay.
  const moved = canonicalPath(window.location.pathname);
  if (moved) history.replaceState(null, "", `${moved}${window.location.search}${window.location.hash}`);
  const p = new URLSearchParams(window.location.search);
  return { ...paramsFromPath(window.location.pathname), ...Object.fromEntries(p.entries()) };
}

export default function App() {
  const [url, setUrl] = useState(readUrl);
  // No view is the hub; an old home-page link with only an area ("/?geo=zip:70130") is a market page.
  const view = VIEWS.some(([v]) => v === url.view) ? url.view : url.geo ? "overview" : "home";
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || "dark");
  const [meta, setMeta] = useState(null);
  const [macro, setMacro] = useState(null);
  const [scorecard, setScorecard] = useState(null);
  const [error, setError] = useState(null);
  const saved = useWatchlist().list.length;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("theme", theme);
    } catch {
      /* private mode */
    }
  }, [theme]);

  useEffect(() => {
    const { title, canonical } = pageMeta(view, url, meta?.geos);
    document.title = title;
    document.querySelector('link[rel="canonical"]')?.setAttribute("href", canonical);
  }, [view, url, meta?.geos]);

  // One count per view opened, by view name only (lib/metrics.js).
  useEffect(() => {
    trackView(view);
  }, [view]);

  useEffect(() => {
    startSync(); // only does anything once the reader has turned watchlist sync on
    // The atlas loads its own files. Landing on it doesn't pull the market snapshot.
    if (paramsFromPath(window.location.pathname).view === "atlas") return;
    getMeta().then(setMeta);
    getMacroSnapshot().then(setMacro);
    getScorecard()
      .then(setScorecard)
      .catch((e) => setError(e.message));
    const onPop = () => setUrl(readUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // URL is the single source of truth for navigation state (view, geo, compare set...).
  function navigate(patch, { replace = false } = {}) {
    const next = { ...readUrl(), ...patch };
    for (const k of Object.keys(next)) if (next[k] == null || next[k] === "") delete next[k];
    const qs = new URLSearchParams(next).toString();
    const href = pathFromParams(next) || (qs ? `/?${qs}` : "/");
    if (replace) history.replaceState(null, "", href);
    else history.pushState(null, "", href);
    setUrl(next);
  }

  // The title is the way home: clear every view, area and search, and start at the top.
  function goHome(e) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // let the browser open a new tab
    e.preventDefault();
    history.pushState(null, "", "/");
    setUrl({});
    window.scrollTo({ top: 0 });
  }

  // The site name is the page's h1 except on home, whose h1 is its own question.
  const Brand = view === "home" ? "div" : "h1";
  const geos = meta?.geos || null;
  const ctx = useMemo(
    () => ({ theme, meta, geos, macro, scorecard, navigate, url }),
    [theme, meta, geos, macro, scorecard, url]
  );

  if (view === "atlas") {
    return (
      <div className="app-shell">
        <ErrorBoundary resetKey="atlas">
          <Suspense fallback={<AtlasBoot />}>
            <Atlas />
          </Suspense>
        </ErrorBoundary>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">Skip to content</a>
      {/* A slim bar on every page: the name (the way home), and on the data tabs their sources. */}
      <header className="topbar">
        <div className="topbar-inner">
          <Brand className="brand">
            <a className="brand-link" href="/" onClick={goHome} title="Home">
              NOLA Atlas<span className="accent">.</span>
            </a>
          </Brand>
          {/* The tagline only fits on the home page: on the data tabs the source chips and the
              snapshot badge leave it no room, and it truncated mid-word. */}
          {view === "home" && <span className="brand-tag">Who owns any address, how it floods, and which schools are near.</span>}
          <div className="topbar-tools">
            {view !== "home" && <SourceChips meta={meta} />}
            {view !== "home" && IS_STATIC && meta?.generated && (
              <span className="snapshot-badge">Snapshot · {meta.generated.slice(0, 10)}</span>
            )}
            <ThemeToggle theme={theme} onToggle={() => setTheme(theme === "dark" ? "light" : "dark")} />
          </div>
        </div>
      </header>
      <main id="main" className="container app-main" tabIndex={-1}>
        <nav className="btn-row nav-tabs" aria-label="Main navigation">
          <a className={`btn${view === "home" ? " is-active" : ""}`} href="/" onClick={goHome} aria-current={view === "home" ? "page" : undefined}>
            Home
          </a>
          <button
            className={`btn${view === "property" ? " is-active" : ""}`}
            onClick={() => navigate({ view: "property", owner: null, geo: null })}
            aria-current={view === "property" ? "page" : undefined}
          >
            Address
          </button>
          <button
            className={`btn${MARKET_VIEWS.has(view) ? " is-active" : ""}`}
            onClick={() => navigate({ view: "overview", owner: null, q: null, street: null })}
            aria-current={view === "overview" ? "page" : undefined}
          >
            Market
          </button>
          <a className="btn" href={SCHOOLS_URL} onClick={() => trackEvent(EVENTS.openSchools)}>
            Schools
          </a>
          <a className="btn" href={FLOODLENS_URL} onClick={() => trackEvent(EVENTS.openFloodLens)} title="FloodLens runs on a free host and can take up to a minute to wake on a first visit">
            Flood
          </a>
          {/* Only once something is saved (or the page is open), so the bar stays home and the four things a
              reader comes for until they've used it. */}
          {(saved > 0 || view === "watchlist") && (
            <button
              className={`btn${view === "watchlist" ? " is-active" : ""}`}
              onClick={() => navigate({ view: "watchlist", owner: null, q: null, street: null, geo: null })}
              aria-current={view === "watchlist" ? "page" : undefined}
            >
              {`Saved${saved ? ` · ${saved}` : ""}`}
            </button>
          )}
        </nav>
        {MARKET_VIEWS.has(view) && (
          <nav className="btn-row nav-tabs nav-tabs--sub" aria-label="Market data">
            {MARKET_TABS.map(([id, label]) => (
              <button
                key={id}
                className={`btn btn-sm${view === id ? " is-active" : ""}`}
                onClick={() => navigate({ view: id, owner: null, q: null, street: null })}
                aria-current={view === id ? "page" : undefined}
              >
                {label}
              </button>
            ))}
          </nav>
        )}
        {STRIP_VIEWS.has(view) && <MacroStrip ctx={ctx} />}

        {error && <div className="error">Could not load market data: {error}</div>}
        <ErrorBoundary resetKey={`${view}|${url.q || ""}`}>
          {view === "home" && <Home ctx={ctx} />}
          {view === "overview" && <Overview ctx={ctx} />}
          {view === "scorecard" && <Scorecard ctx={ctx} />}
          {view === "rank" && <Rank ctx={ctx} />}
          {view === "compare" && <Compare ctx={ctx} />}
          {view === "macro" && <Macro ctx={ctx} />}
          {view === "property" && <Property ctx={ctx} />}
          {view === "ownership" && <Ownership ctx={ctx} />}
          {view === "power" && <Power theme={theme} />}
          {view === "about" && <About ctx={ctx} />}
          {view === "watchlist" && <Watchlist ctx={ctx} />}
          {(view === "terms" || view === "privacy") && <Legal doc={view} />}
        </ErrorBoundary>
      </main>
      <Footer generated={meta?.generated} sources={meta?.sources} navigate={navigate} />
    </div>
  );
}

function AtlasBoot() {
  return (
    <div style={{ position: "fixed", inset: 0, background: "#07090f", color: "#e7eef8", display: "grid", placeItems: "center" }}>
      <p style={{ margin: 0, letterSpacing: "0.14em", textTransform: "uppercase", fontSize: 12 }}>Centering</p>
    </div>
  );
}

function SourceChips({ meta }) {
  if (!meta) return null;
  const s = meta.sources || {};
  const chips = [
    ["Redfin", s.redfin?.rows > 0, s.redfin?.latest_period && `to ${s.redfin.latest_period.slice(0, 7)}`],
    ["Zillow", s.zillow?.rows > 0, s.zillow?.latest_month && `to ${s.zillow.latest_month.slice(0, 7)}`],
    ["FRED", s.fred?.rows > 0, s.fred?.latest_date ? `to ${s.fred.latest_date}` : "pending"],
    ["Assessors", s.assessor?.parcels > 0, s.assessor?.parcels ? `${s.assessor.parcels.toLocaleString()} parcels` : "pending"],
  ];
  return (
    <div className="source-chips" aria-label="Data source status">
      {chips.map(([name, ok, note]) => (
        <span key={name} className="chip" title={ok ? "Loaded" : "Not loaded yet"}>
          <span className={`chip-dot ${ok ? "ok" : "pending"}`} />
          {name}
          {note && <span style={{ color: "var(--text-dimmer)" }}>{note}</span>}
        </span>
      ))}
    </div>
  );
}

function ThemeToggle({ theme, onToggle }) {
  const dark = theme === "dark";
  return (
    <button className="theme-toggle" onClick={onToggle} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Switch to light mode" : "Switch to dark mode"}>
      {dark ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
        </svg>
      )}
    </button>
  );
}
