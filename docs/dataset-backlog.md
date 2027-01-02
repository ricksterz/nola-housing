# Dataset expansion backlog

Planning only. This note inventories what NOLA Atlas already loads, which of those
tables reach a property report, and which unused (or partly used) open datasets
would help a buyer or renter decide on an address. Nothing here is an ingestion
plan to run yet: no loader, workflow, or site change is implied.

Checked 2 January 2027 against:

- `etl/` loaders and `frontend/src/views/Property.jsx`
- the published database (`nola_housing.duckdb` on the `data` release)
- live metadata and sample queries on data.nola.gov, Jefferson Parish GIS, and
  the other source pages named below

The site's promise is still the right filter: who owns the address, how it
floods, and which schools are near. Rank ZIPs stays off crime, school ratings,
and who lives in a ZIP (Fair Housing). Code cases stay off any ranking or score
of a place.

## What the site already ingests

The published file holds 305,870 parcels (144,894 Jefferson, 160,976 Orleans).
Refresh dates below are the latest `pulled_at` / `fetched_at` in that file.

### Parish rolls and geometry

| Table | Rows | Source | On the property report? |
|---|---|---|---|
| `assessor_parcels` / `parcel_market` | 305,870 | Jefferson: PAO GIS `PAO_MAP_2025/72` plus jpassessor.net overlay. Orleans: City Property Information parcels (`gis.nola.gov` `apps/property3/MapServer/15`) | Yes. Owner, address, legal, Jefferson assessed values and last sale. Orleans has owners and tax bills; no assessed values, year built, living area, or sale. |
| `assessor_parcels_raw` | 342,852 | Same pulls, full parsed payload | No. Provenance only. |
| `jefferson_roll` | 140,015 | Last jpassessor.net overlay | Indirectly: restored after the next GIS pull. |
| `assessed_value_history` | 305,870 | Built from the roll | Jefferson history chart, when values exist. |
| `address_points` | 224,901 | Orleans Tabular Address Points, [data.nola.gov/d/cym7-cw5z](https://data.nola.gov/d/cym7-cw5z) | Lookup only: opens the lot when the roll files the address under another street. |
| `parcel_flood` | 456,852 | FEMA NFHL | Yes. Zone on every placed parcel. Latest pull in the file is 28 Sep 2026; `source_status` recorded FEMA robots.txt blocking `/arcgis` on 13 Dec 2026. |
| `parcel_changes` | 28,989 | Diff of owner, sale, assessed (this snapshot) | Timeline of roll changes. Detected 11–31 Dec 2026. |

Jefferson coverage in the published roll: assessed value on every parcel; zoning
on 116,544; last sale date on 16,859; last sale price above $0 on 78,259 (when
the date is missing the report shows the price and says the date is not
published); `year_built`, `building_area`, and `land_area` empty. Orleans
coverage: owners and coordinates on every parcel; values, class, lot size, and
sales empty.
Mailing addresses are not stored.

### City of New Orleans records (weekly)

| Table | Rows | Source | On the property report? |
|---|---|---|---|
| `city_permits` | 352,103 | [Permits `rcm3-fn58`](https://data.nola.gov/d/rcm3-fn58), filed 2002-02-03 to 2026-12-28 | Timeline, latest ten. Type, dates, status, construction value. Descriptions, owner, applicant, and contractor are not requested. |
| `code_cases` | 184,108 | [All cases `u6yx-v2tw`](https://data.nola.gov/d/u6yx-v2tw), filed 2008-07-28 to 2026-12-28 | Open cases (15,103) get a card; closed cases go to the timeline (latest ten). |
| `code_case_details` | 13,288 | Violations [`3ehi-je3s`](https://data.nola.gov/d/3ehi-je3s); pipeline [`8pqz-ftzc`](https://data.nola.gov/d/8pqz-ftzc) | Open-case card: cited items, unpaid fees after a guilty finding, next hearing. |
| `str_licenses` | 15,209 | [STR licenses `en36-xvxg`](https://data.nola.gov/d/en36-xvxg) | Timeline, plus whether a license is in force (1,409 Issued). |
| `parcel_zoning` | 160,928 | Zoning [`bizp-xi7c`](https://data.nola.gov/d/bizp-xi7c); local historic districts [`vgpk-2scb`](https://data.nola.gov/d/vgpk-2scb) | Zoning and historic-review card. Overlay districts and individual landmarks are named as not shown. 51,346 parcels sit in a local historic district. |
| `parcel_building` | 112,560 | Footprints [`prh5-qsuf`](https://data.nola.gov/d/prh5-qsuf); new-construction permits | Building card: footprint on 109,002 lots; beds/baths/size when built on 6,351 homes. |
| `street_work` | 5,099 | Road projects [`u5mk-y9z4`](https://data.nola.gov/d/u5mk-y9z4); SWBNO pipe work [`bsnu-de3a`](https://data.nola.gov/d/bsnu-de3a); centerlines [`22q2-dqpb`](https://data.nola.gov/d/22q2-dqpb) | Street work nearby, Orleans only. |
| `planning_cases` | 970 | [Planning cases `xxb5-5azv`](https://data.nola.gov/d/xxb5-5azv), filed 2025-01-03 to 2026-12-23 | Planning cases nearby, Orleans only. Two-year window. |

### Market, cost, and sister sites

| Table / file | Source | Where it appears |
|---|---|---|
| `redfin_market`, `zillow_index`, `market_monthly` | Redfin Data Center, Zillow Research | Market tabs; property report ZIP context shows ZHVI, median sale price, and ZORI. |
| `fred_series`, `macro_index`, `macro_snapshot` | FRED | Macro tab. |
| `zip_tax_rate`, `zip_flood_cost` | ACS 2024; OpenFEMA NFIP policies (5 Oct 2025 – 5 Oct 2026) | Yearly tax + flood insurance on Jefferson reports; Rank ZIPs cost and flood-share inputs. |
| `frontend/public/data/schools.json` | School Finder list | Nearby public and private schools. |
| FloodLens live lookup + v4 tract layer | flood.nolaatlas.com | Flood card. |
| People link | people.nolaatlas.com | "Who lives in {ZIP}", ZIP only. |

Jefferson reports have no permits, code cases, STR licenses, building facts,
historic-district map, street work, or planning cases. Orleans reports have no
Assessor values or sales.

## Already ingested, under-used

These are the cheap wins: the rows are already in the published database or on a
layer the ETL already calls. Surfacing them is a display or field-list change,
not a new source.

1. **Demolition permits.** `city_permits` already holds 9,257 demolition and
   interior-demolition rows; 3,403 demolitions are still open. The timeline
   lists them as ordinary permits. A buyer asking "was this house torn down, or
   is a teardown next door?" has to scan the list.
2. **Permit `historicdistrict` and `zoning`.** The live permits table has a
   historic district on 101,147 rows. The loader does not request those fields.
   Useful as a cross-check against `parcel_zoning`, not as a second map.
3. **Jefferson lot size and overlay on PAO GIS.** Layer 72, already pulled for
   parcels, carries `SFT` on 162,192 of 192,313 features (sample values 3,000
   and 3,203 look like lot square feet, not living area), `FRONTAGE` on 17,683,
   and `OVERLAY` on 14,665 (`CPZ`, `CPZ-PED`, `CUD`, …). The published roll
   stores none of `land_area`, frontage, or overlay. Confirm `SFT` against a
   few jpassessor.net pages before labeling it.
4. **Jefferson last sale, already shown, still thin.** 78,259 parcels have a
   price above $0; 16,859 have a date. When the date is missing the report
   already says so. A conveyance index would fill the date; see candidate 8.
5. **Redfin negotiation fields.** Sale-to-list, share sold above list, days on
   market, and months of supply are on the Market tabs and Scorecard. The
   property report's ZIP strip shows only value, sale price, and rent.
6. **Closed code cases and older permits.** The page keeps the latest ten of
   each. Counts of older records are already exported; the list is not.
7. **Orleans parcel fields left off on purpose.** The City layer also has
   `USECD`, `PRPRTYDSCRP`, `ASS_SQFT`, and `ASS_DIMS`. Config leaves them out
   until their meaning is checked against Assessor pages. A live count of
   `USECD IS NOT NULL` returned 0 on 2 Jan 2027, so they may be empty on this
   layer anyway.
8. **Street work and planning cases** are exported citywide and matched in the
   browser. They do not appear on Jefferson reports, because the City files
   stop at the parish line.

## Candidate datasets

Ranked by fit with property reports for buyers and renters: value of the
question, quality of the public file, and effort. Effort: **S** a small table
and a card; **M** a new weekly loader, matching, and copy; **L** no bulk feed,
parish-by-parish access, or a privacy review before any display.

Licensing note used below: [City open data](https://datadriven.nola.gov/open-data/)
says portal data is free to use and share. Many data.nola.gov datasets carry
CC0; some, including Calls for Service, state no license on the dataset page.
Jefferson Parish GIS item records say digital products may not be redistributed
without written authorization, and the JeffMap disclaimer says the data is not
a survey. The site already republishes Jefferson parcel facts from that GIS, so
any new Jefferson layer needs the same check before a pull.

### 1. Orleans 311 service requests

- **Source:** [311 OPCD Calls (2012-Present)](https://data.nola.gov/d/2jgv-pqrq),
  Socrata `2jgv-pqrq`. Resolves. SODA:
  `https://data.nola.gov/resource/2jgv-pqrq.json`.
- **Update frequency:** Data last updated 1 Jan 2027. Sample on 2 Jan 2027
  included requests through 31 Dec 2026 (1,454 created since 25 Dec 2026). Treat
  as daily.
- **Coverage:** Orleans Parish. 1,057,962 rows with `date_created` from
  2019-01-01 to 2026-12-31. Address, lat/lng, request type and reason, status,
  responsible agency. No complainant name in the published columns.
- **Access:** Socrata API, CSV, GeoJSON.
- **Licensing / privacy:** CC0 on the dataset metadata. Keep named fields only.
  Do not add a free-text description if the City later publishes one. Match to
  the block or the parcel; a 311 pin is a request location, not a finding that
  the house is in violation. Property-maintenance requests (101,346) overlap
  code cases already on the report: show them as requests, not as cases.
- **Effort:** **M.** Same Socrata pattern as permits, but a million rows, so
  keep a rolling window (for example 24 months) and match by address or point.
  Drainage, street flooding, streetlights, trees, and noise are slices of this
  one table, not separate ingestions.
- **Question it answers:** "Has this block been calling in street flooding,
  potholes, dark streetlights, or blight?" Drainage and Roads/Drainage together
  are about 91,000 requests; reasons that mention flooding about 3,500. Noise
  ordinance complaints are only about 4,200, so noise is a thin slice of this
  table.

### 2. HDLC individual landmarks

- **Source:** [HDLC Landmarks](https://data.nola.gov/d/25e8-s5xx) (table
  `25e8-s5xx`; the catalog view `xj89-ed4a` resolves but its SODA rows come
  back empty). Resolves.
- **Update frequency:** Data last updated 25 Nov 2026. The description says
  updated when HDLC nominates or designates. Treat as irregular / as-needed.
- **Coverage:** Orleans Parish. 347 points: 284 Designated, 62 Nominated, 1
  Destroyed. Address, name, status, designation-report link.
- **Access:** Socrata API / CSV.
- **Licensing / privacy:** CC0. Building names and architects are public
  landmark facts, not resident names.
- **Effort:** **S.** 347 rows, address or point match, one line on the existing
  zoning card. The card already says an individual landmark can add review.
- **Question it answers:** "If I buy this house, does HDLC have to approve
  exterior work even though the lot is outside a historic district?"

### 3. Jefferson Parish capital projects

- **Source:** [Public_Works/Capital_Projects MapServer](https://jpgis.jeffparish.net/server/rest/services/Public_Works/Capital_Projects/MapServer).
  Resolves. Layers: Site Projects (195 points), Linear Projects (139 lines).
- **Update frequency:** No stated schedule. Linear-project `LAST_EDITED_DATE`
  samples fall on 4 Aug 2025; some site projects were last edited in 2023.
  Check again before relying on it.
- **Coverage:** Jefferson Parish. Project number, name, description, status
  (Design, Construction, …), cost, start/end quarter, council district.
  Includes drainage stations and road widening, including Metairie and the
  West Bank, not only the seven Atlas ZIPs.
- **Access:** ArcGIS REST query.
- **Licensing / privacy:** Jefferson GIS disclaimer and the redistribution
  notice on parish GIS items. Project descriptions do not name residents.
  Some end dates are already past while status is still Design or
  Construction, so the page should show status and the listed window, not
  treat the end quarter as done.
- **Effort:** **M.** Small tables, but a new parish, polyline matching to an
  address, and a license check. Fills the Metairie gap: Orleans street work
  already answers the same question on the other side of the line.
- **Question it answers:** "Is this Metairie street, or the drainage station
  that serves it, scheduled for construction?"

### 4. Orleans adjudication hearings (HDLC, VCC, STR, zoning)

- **Source:** [Adjudication Enforcement Detailed Hearings](https://data.nola.gov/d/uzyk-jrck),
  Socrata `uzyk-jrck`. Resolves.
- **Update frequency:** Data last updated 1 Jan 2027. Daily.
- **Coverage:** Orleans. 53,530 hearings; hearing dates from 2010-08-30 through
  future dates in 2027. Agencies include Code Enforcement (39,827), Safety and
  Permits (3,836), HDLC (2,949), VCC (2,294). Address and lat/lng.
- **Access:** Socrata API.
- **Licensing / privacy:** No license stated on the dataset; City open-data
  page says free to use and share. `case_history` is free text: do not request
  it. Do not name a person. Code-enforcement hearings largely duplicate
  `code_cases` already on the report. The new facts are HDLC, VCC, STR, and
  zoning adjudications.
- **Effort:** **M.** Filter to agencies the report does not already cover,
  match by address, and keep the same "never rank a place by cases" rule.
- **Question it answers:** "Has this historic building, or this short-term
  rental, been to an HDLC, VCC, or STR hearing?"

### 5. NOPD calls for service

- **Source:** yearly tables, current year
  [Calls for Service 2026](https://data.nola.gov/d/es9j-6y5d) (`es9j-6y5d`).
  Prior years include [2025 `4xwx-sfte`](https://data.nola.gov/d/4xwx-sfte) and
  [2024 `2zcj-b6ts`](https://data.nola.gov/d/2zcj-b6ts). All three resolve.
- **Update frequency:** 2026 table last updated 1 Jan 2027, with calls through
  31 Dec 2026 23:59. Daily during the year; a new dataset each January.
- **Coverage:** New Orleans. 345,029 calls in 2026. Block address, ZIP, beat,
  district, type, priority, timestamps. Coordinates removed for several sexual
  offense and related types. Juvenile call types removed.
- **Access:** Socrata API, one dataset per year.
- **Licensing / privacy:** No license stated on the 2026 dataset. NOPD's own
  disclaimer: preliminary classifications, not for comparison over time, no
  guarantee of accuracy. Addresses are block-level to protect victims. A
  property report must not turn this into a safety score, a Rank ZIPs input,
  or a neighborhood grade. Jefferson has no equivalent open calls table, so
  Orleans-only display would make the two parishes look unlike. Domestic
  disturbance and similar types need a decision about whether they belong on
  a home listing at all.
- **Effort:** **L.** Yearly dataset IDs, block matching, disclaimer copy, Fair
  Housing review, and no Jefferson counterpart. High reader demand, weak fit
  with the site's current rules.
- **Question it answers:** "Is this block noisy or busy with police calls at
  night?" Only as a count of published call types on the block, never as
  "safe" or "unsafe."

### 6. NORA inventory and NORA sales

- **Sources:** [NORA Uncommitted Property Inventory](https://data.nola.gov/d/5ktx-e9wc)
  (`5ktx-e9wc`, 234 rows, updated 18 Dec 2026) and
  [NORA Sold Properties](https://data.nola.gov/d/hpm5-48nj) (`hpm5-48nj`,
  5,626 rows, sales 1980-03-03 to 2026-09-29, updated 10 Nov 2026). Both
  resolve.
- **Update frequency:** Inventory about monthly in late 2026; sold list last
  updated November 2026. Neither is daily.
- **Coverage:** Orleans. Inventory is almost all vacant lots (233 vacant, 1
  structure), with GEOPIN. Sold list has address, GEOPIN, disposition channel,
  sale date; duplicate addresses exist where NORA sold a parcel again.
- **Access:** Socrata API.
- **Licensing / privacy:** CC0. No buyer names on the sold list.
- **Effort:** **S.** Tiny tables, GEOPIN match. Low share of lookups.
- **Question it answers:** "Is the empty lot next door in NORA's inventory, or
  did NORA sell this parcel?" Useful on a vacant-lot report; silent on most
  houses.

### 7. Jefferson Parish building permits and code cases

- **Sources checked:**
  - Online permitting: [jeffparish.gov Online Permit Portal](https://www.jeffparish.gov/1003/Online-Permit-Portal)
    (MGO Connect). The parish page returned 403 to this environment's fetch;
    search results describe an account login and address search, not a bulk
    file.
  - GIS "My Permit Now" map: [SCP/MPN MapServer](https://webmap.jeffparish.net/arcgis/rest/services/SCP/MPN/MapServer).
    Resolves. Layers are buildings, streets, parcels, inspector areas, soils,
    and FIRM — not a permit table. Address points on that map have
    `PERMIT_DATE`, but PZMAP_2024 Functions has a permit date on only 178 of
    179,104 points, mostly 2004.
  - Code maps: [CODE/CERVIS](https://eweb.jeffparish.net/arcgis/rest/services/CODE/CERVIS/MapServer)
    and [Code_Enforcement](https://webmap.jeffparish.net/arcgis/rest/services/CODE/Code_Enforcement/MapServer).
    Both resolve. Layers are basemap, parcels, zoning, and levee permit
    buffers. No case number, status, or violation fields.
  - Service requests: [jp-appserver.jeffparish.net service request](https://jp-appserver.jeffparish.net/servicerequest/jpSRequest.aspx)
    is a form for unincorporated Jefferson, not an open dataset. Kenner,
    Harahan, Gretna, and the other municipalities run their own desks.
- **Update frequency:** Unknown. No published bulk metadata.
- **Coverage:** Unincorporated Jefferson for parish permits and code; towns
  and cities separately. Metairie is unincorporated, so parish permits would
  cover the Atlas Jefferson ZIPs if a feed existed.
- **Access:** Interactive portal / map. No Socrata or permit FeatureServer
  found.
- **Licensing / privacy:** Portal terms and Jefferson GIS redistribution
  notice. Permit records would carry applicant names, as Orleans permits do.
- **Effort:** **L.** The buyer question is the right one; the public feed is
  not there. A scrape of MGO Connect would be a bulk pull from a parish site
  and needs a separate go-ahead. Asking Inspection and Code Enforcement for a
  file is the realistic path.
- **Question it answers:** "What work was permitted on this Metairie house,
  and are there open code cases?" Today the Jefferson report cannot say.

### 8. Orleans conveyance / sale records

- **Sources checked:**
  - Official index: [nola.gov land records](https://nola.gov/land-records/).
    Online images are a paid Clerk subscription ($20 / 24 hours, $100 /
    month, $700 / year). No bulk open API.
  - data.nola.gov catalog search for "conveyance" returned no dataset.
    "Sales" returned NORA sales, sheriff sales, and sales-tax revenue.
  - Jefferson Clerk: [mortgage and conveyance](https://jeffparishclerk.gov/mortgage-conveyance/)
    (403 from this environment) and JeffNet (paid images). LCRAA indexes are
    a search UI, not a bulk feed.
- **Update frequency:** Recorded as deeds are filed; no open refresh.
- **Coverage:** Would fill Orleans sale history, which the City parcel layer
  does not carry, and sale dates missing on most Jefferson parcels.
- **Access:** Paid search, in-person terminals, or a third-party republication.
- **Licensing / privacy:** Conveyance indexes name buyers and sellers. The
  site already treats owner names as public roll facts and does not store
  mailing addresses. A sale feed would add another set of person names and
  needs the same "not proof of ownership" care. Do not scrape The Lens or a
  clerk subscription.
- **Effort:** **L.** Highest value gap on Orleans reports (no sale at all),
  and no open bulk source.
- **Question it answers:** "When did this Orleans house last sell, and for
  how much?" The Assessor roll the site loads does not carry it.

## Why the top three

**311 first.** Buyers and renters already see FEMA's zone, and Orleans reports
already see permits and code cases. What they still cannot see is the block's
own recent complaints: street flooding after a storm, a dark light, a pile of
debris, a pothole. Those requests sit in one daily CC0 table with an address
and coordinates, and the same pull covers drainage, streetlights, trees, and
the thin noise slice. The work is matching and a time window, not a new
portal. Keep requests distinct from code cases, and do not treat a pin as a
violation.

**HDLC landmarks second.** The zoning card already warns that a landmark can
add review, then admits landmarks are not shown. The missing file is 347
public-domain points, updated when HDLC acts. Matching them is a small job
and it answers a renovation question the district map cannot: this one
building, even on a street with no local historic district.

**Jefferson capital projects third.** Half the site is Metairie, and those
reports have no street-work section at all. The parish GIS already publishes
a few hundred capital projects, including drainage and road jobs, on the same
ArcGIS pattern as the parcel layer. Status dates need a skeptical reading, and
the GIS license needs a check, but the question is the same one Orleans
readers already get: is this street about to be torn up?

Calls for service sit fifth on purpose. Readers ask the night-time question,
but NOPD says the file is preliminary and not for comparison, locations are
block-level, Rank ZIPs already refuses crime, and Jefferson has no twin
table. That is a policy decision before it is a loader.

## Checked and rejected

| Dataset | Why not |
|---|---|
| [BlightStatus Demolitions `e3wd-h7q2`](https://data.nola.gov/d/e3wd-h7q2) | Last updated 26 Nov 2019. Demolition permits already in `city_permits` are current through Dec 2026. |
| [Sheriff Sales `d52w-8nva`](https://data.nola.gov/d/d52w-8nva) | Last row update 16 Nov 2018. Includes defendant and plaintiff names. |
| [Catch Basin Cleanings `2zer-6wpb`](https://data.nola.gov/d/2zer-6wpb) | Metadata says updated nightly (17 Dec 2026), but the latest `mdate` is 2 Jan 2025, 38,033 rows have no date, and yearly counts fall from 19,054 (2017) to 2,062 (2024). The GIS maintenance service cited in search results was not found on `gis.nola.gov`. Street-flooding 311 is the live drainage signal. |
| [311 historic 2012–2018 `3iz8-nghx`](https://data.nola.gov/d/3iz8-nghx) | Frozen archive. The 2012-present OPCD table is the live file. |
| [Permit applications `aib5-en5t`](https://data.nola.gov/d/aib5-en5t) | Subset of permit types already in `rcm3-fn58`, and it includes free-text `descr`. |
| [Electronic Police Reports, e.g. 2025 `agqi-9adb`](https://data.nola.gov/d/agqi-9adb) | Offender and victim race, gender, and age. No 2026 table in the catalog on 2 Jan 2027; 2025 last updated 6 Jul 2026. Calls for service omit those person fields; they still sit poorly with Rank ZIPs and the Fair Housing rule. |
| [Streetlights `symk-y92t`](https://data.nola.gov/d/symk-y92t) / [Streetlights Other `i3e4-42kc`](https://data.nola.gov/d/i3e4-42kc) | Asset inventory (bulb type, pole condition), updated in bulk. A renter asking whether the block is dark is better served by 311 streetlight requests. |
| [Tree `pawn-vka7`](https://data.nola.gov/d/pawn-vka7) | Asset points for Parks and Parkways. Same reason: 311 Tree Service is the request record. |
| Noise as its own dataset | Catalog search for "noise" returned nothing. About 4,200 noise-ordinance rows live inside 311. |
| Orleans school attendance zones | NOLA Public Schools uses citywide choice, not neighborhood assignment. [School Board Districts `httk-ckrn`](https://data.nola.gov/d/httk-ckrn) are elected-board districts from 2012, last updated Oct 2024. Nearby schools from School Finder already answer "which schools are near." School ratings stay off Rank ZIPs. |
| Jefferson school attendance zones | [JP Schools Planning](https://www.jpschools.org/departments/operations/planning) publishes map images and a lookup, not a GIS download. Parish GIS has school *points* and School Board Districts, not attendance polygons. |
| [SWBNO Work Order Dashboard](https://swbno.org/Projects/WorkOrderDashboard) | Beta map, updated weekly, no bulk API found. Pipe work by block is already in `street_work` from `bsnu-de3a`. |
| [HDLC Solar Panel Review Area `ssrd-hdhv`](https://data.nola.gov/d/ssrd-hdhv) | Two polygons, last updated March 2025. Landmarks plus the existing district map cover the review question. |
| Road projects already loaded | [`u5mk-y9z4`](https://data.nola.gov/d/u5mk-y9z4) and SWBNO [`bsnu-de3a`](https://data.nola.gov/d/bsnu-de3a) are on Orleans reports. The gap is Jefferson, item 3 above. |
| Local historic districts already loaded | [`vgpk-2scb`](https://data.nola.gov/d/vgpk-2scb) is on the zoning card. The remaining hole is individual landmarks, item 2. |
| The Lens sales search | Third-party scrape of clerk records, with buyer and seller names. Not an official bulk source. |

## Suggested order if this backlog is picked up

1. Surface the under-used rows already loaded: demolition permits, Jefferson
   `SFT` / overlay after a meaning check, HDLC landmark flag once item 2 is
   loaded.
2. 311, rolling window, Orleans reports only.
3. HDLC landmarks.
4. Jefferson capital projects, after the GIS license check.
5. HDLC / VCC / STR adjudication hearings, filtered off the code cases already
   shown.
6. Stop. Calls for service, Jefferson permits, and clerk conveyances need a
   product or access decision first.

Any assessor or clerk bulk pull still needs a separate ask, as the repo rules
already say.
