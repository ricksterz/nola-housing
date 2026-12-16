import { geoLabel, parseGeo } from "./geo.js";
import { pathFromParams } from "./routes.js";

const SITE = "https://nolaatlas.com";
const BRAND = " · NOLA Atlas";

// These six match etl/prerender.py exactly (tests/test_prerender.py checks both, and
// frontend/test/pageMeta.test.js checks the function). They lead with the words people
// search — property search, assessor, property viewer, home values, who owns, data centers —
// and stay at or under 65 characters.
const HOME_TITLE = "New Orleans Property Search: Owner, Flood & Schools · NOLA Atlas";
const MARKET_TITLE = "New Orleans Home Values & Median Home Prices by ZIP · NOLA Atlas";
const PROPERTY_TITLE = "New Orleans Assessor Property Search by Address · NOLA Atlas";
const ORLEANS_OWNERS_TITLE = "Who Owns New Orleans? Orleans Parish Property Owners · NOLA Atlas";
const POWER_TITLE = "Louisiana AI Data Centers & Power Plants Tracker · NOLA Atlas";
const ABOUT_TITLE = "About NOLA Atlas: Assessor, Flood & Market Data Sources";

// Title and canonical URL per view, so search engines index each tab and area as its own page
// (the paths etl/prerender.py builds). Only view and area count: a searched address, street or
// owner (q, street, owner) never goes in the canonical URL or the title, so property and owner
// pages fold into their tab's page.
export function pageMeta(view, url, geos) {
  const geo = parseGeo(url.geo);
  const area = geo ? geoLabel(geo, geos) : null;
  const titled = (stem) => `${stem}${BRAND}`;
  // Orleans Parish only. Other parishes and ZIPs keep "Who owns {area}".
  const orleansParish = geo?.geo_level === "county" && geo.geo_id === "22071";
  const titles = {
    home: HOME_TITLE,
    overview: area ? titled(`${area} housing market`) : MARKET_TITLE,
    scorecard: titled("ZIP Scorecard"),
    rank: titled("Rank ZIPs by what matters to you"),
    compare: titled("Compare areas"),
    macro: titled("Macro trends"),
    property: PROPERTY_TITLE,
    ownership: url.owner
      ? titled("Owner")
      : orleansParish
        ? ORLEANS_OWNERS_TITLE
        : titled(area ? `Who owns ${area}` : "Who owns New Orleans and Metairie"),
    power: POWER_TITLE,
    about: ABOUT_TITLE,
    watchlist: titled("Your watchlist"),
    terms: titled("Terms of Use"),
    privacy: titled("Privacy Policy"),
    atlas: titled("3D Atlas"),
  };
  const canonicalGeo = view === "overview" || (view === "ownership" && !url.owner) ? url.geo : undefined;
  const path = pathFromParams({ view, geo: canonicalGeo }) || pathFromParams({ view }) || "/"; // no query: just the tab or area
  return { title: titles[view] || HOME_TITLE, canonical: `${SITE}${path}` };
}
