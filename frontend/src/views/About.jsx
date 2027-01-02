import Collapsible from "../components/Collapsible";

const n = (v) => (v == null ? "—" : Number(v).toLocaleString());

export default function About({ ctx }) {
  const meta = ctx.meta;
  const rw = meta?.refresh_windows;
  const a = meta?.sources?.assessor || {};
  const parcels = a.by_parish?.jefferson ?? a.parcels ?? 0;
  const orleansParcels = a.by_parish?.orleans || 0;
  const fl = meta?.floodlens;
  const orleansFallback = a.source_by_parish?.orleans === "bulk:socrata";
  const geocoded = a.geocoded ?? null;
  const pulled = (a.fetched_by_parish?.jefferson || a.fetched_at || "").slice(0, 10) || null;
  const costs = meta?.sources?.costs || {};
  const flood = meta?.sources?.flood || {};
  const flooded = flood.parcels || 0;
  const floodPulled = flood.pulled_at ? flood.pulled_at.slice(0, 10) : null;

  return (
    <div>
      <div className="panel">
        <h1 className="page-title panel-title">About</h1>
        <p className="text-block">
          NOLA Atlas is a free, independent reference for homes in New Orleans and Metairie: parcel records,
          flood risk, how an assessment compares, the monthly cost of buying in each ZIP, and home values, rents and
          market trends for 24 residential ZIPs in Jefferson and Orleans Parish. It is built by a
          local resident, not a brokerage, on public data, and refreshes automatically: market feeds monthly, parcel
          records on each parish assessor's calendar.
        </p>
        <p className="text-block">
          Nothing here is an appraisal, a comparative market analysis, or advice. Use it to understand your ZIP's
          market, then talk to a licensed professional about a specific home.
        </p>
      </div>

      <div className="panel">
        <h2 className="panel-title">What each view shows</h2>
        <ul className="text-list">
          <li><strong>Home</strong> — four ways in: Homes (this site's market and property tabs), Schools (<a href="https://schools.nolaatlas.com/">School Finder</a>), Flood (<a href="https://flood.nolaatlas.com/">FloodLens</a>) and AI &amp; Power. School Finder and FloodLens are separate sites by the same builder, with their own sources and methods.</li>
          <li><strong>Market Overview</strong> — one area at a time: home value (Zillow ZHVI) vs. median sale price (Redfin), rent (ZORI), days on market, listings pipeline, inventory, months of supply, $/sqft and negotiation metrics. Every chart has a table view.</li>
          <li><strong>ZIP Scorecard</strong> — all 24 ZIPs side by side with the latest reading, year-over-year change and a 24-month price sparkline. Cell shading is a single blue ramp for magnitude and blue/red for change. Below it: gross rent yield (rent vs. buy) and the true monthly cost of the median sale: loan, property tax, homeowners and flood insurance.</li>
          <li><strong>Rank ZIPs</strong> — weigh six housing facts from 0 to 5 (lower home prices, lower tax and flood insurance for the price (a year of both on a typical home, as a share of its value), less of the ZIP in FEMA high-risk flood zones, values rising, more homes for sale, rent high for the price) and the ZIPs are ranked on them in your browser. A ZIP scores 0–100 on each by where it stands among the ZIPs shown; a figure it lacks counts as the middle. It leaves out who lives in a ZIP, crime and school ratings, which stand in for the groups the Fair Housing Act protects. The weights ride in the page address so a ranking can be shared; nothing is sent anywhere.</li>
          <li><strong>Compare</strong> — overlay up to six areas on one metric, optionally indexed to 100 so growth can be compared across very different price levels, with small multiples underneath.</li>
          <li><strong>Macro</strong> — metro vs. parish indexes, the 30-year mortgage rate, FHFA house price indexes and realtor.com listing series for the MSA.</li>
          <li><strong>Property Lookup</strong> — parcel records from the parish assessor (owner, assessed value, exemptions, value history, legal description), the FEMA flood zone, a map of the homes around it and the ZIP's market context. Share (or Copy link) sends the page for that address.{orleansParcels ? " Orleans parcels have no assessed values yet — see Methodology." : " Currently Jefferson Parish only — see Methodology."}</li>
          <li><strong>Ownership</strong> — who owns each ZIP and parish by owner type (individuals, organizations, public bodies), the largest owners, and an owner page for anyone with two or more records. Names are matched as written on the rolls; see "Is the owner shown correct?" below.</li>
          <li><strong>AI &amp; Power</strong> — a hand-kept tracker of AI data centers in Louisiana, the power plants built or approved to serve them, the Public Service Commission decisions and what they could mean for bills. Every item links its source; where the two sides of the bill question disagree, both are given, attributed. Pending cases change, so check the linked filings.</li>
          <li><strong>3D Atlas</strong> — flood color is FloodLens&apos;s census-tract score inside FEMA A zones. Market height is typical home value by ZIP. Close in, dots are assessed value. Map tiles come from OpenFreeMap.</li>
        </ul>
      </div>

      <div className="panel">
        <h2 className="panel-title">Data sources & cadence</h2>
        <ul className="text-list">
          <li><strong>Redfin Data Center</strong> — county, metro and ZIP market trackers (median sale price, homes sold, DOM, inventory, price drops, sale-to-list). Monthly.</li>
          <li><strong>Zillow Research</strong> — ZHVI (typical home value) and ZORI (typical asking rent) at metro, parish and ZIP level. Monthly.</li>
          <li><strong>FRED</strong> — Freddie Mac 30-year rate, FHFA all-transactions HPI for the New Orleans–Metairie MSA (quarterly) and for Jefferson and Orleans Parish (annual), realtor.com listing series. Monthly.</li>
          <li><strong>Jefferson Parish Assessor</strong> — the Assessor's Office public GIS parcel-ownership layer, pulled daily through the Aug 15 – Sep 30 inspection and certification period{rw?.jefferson ? ` (window ${rw.jefferson.start} – ${rw.jefferson.end})` : ""}, then monthly on the 18th.{parcels ? ` ${n(parcels)} parcels${pulled ? `, last pulled ${pulled}` : ""}.` : ""}</li>
          <li>
            <strong>City of New Orleans parcels</strong> — for Orleans Parish.{" "}
            {orleansFallback
              ? `Currently from the City's open-data parcels on data.nola.gov (${n(orleansParcels)} parcels: parcel ID, site address and lot size), because the City's Property Information parcels layer, which adds owners and the Assessor's tax bill numbers, isn't answering queries; the next successful pull from it replaces these records.`
              : `Parcel ID, the Assessor's tax bill number, site address and owners from the City's public Property Information parcels layer, pulled twice a week.${orleansParcels ? ` ${n(orleansParcels)} parcels.` : " Not loaded yet."}`}{" "}
            Assessed values aren't published as open data anywhere; see Methodology.
          </li>
          <li><strong>City of New Orleans open data</strong> — building permits, code-enforcement cases and short-term rental licenses for Orleans properties (data.nola.gov, public domain), matched to each parcel by tax bill, lot or address. Names and contact details on those records aren&apos;t kept. Weekly.</li>
          <li><strong>City of New Orleans open code-enforcement cases</strong> — the violations cited, fees listed as unpaid and next hearing for cases the City hasn&apos;t closed (data.nola.gov, public domain). Weekly.</li>
          <li><strong>City of New Orleans zoning and historic district maps</strong> — the zoning district and local historic district of each Orleans property (data.nola.gov), placed by the lot&apos;s center point. Weekly.</li>
          <li><strong>City of New Orleans building outlines</strong> — the footprint of the largest building on an Orleans lot (data.nola.gov, public domain). For homes built since 2012, bedrooms, bathrooms and size come from the City&apos;s new-construction permits. Weekly.</li>
          <li><strong>City of New Orleans street work and planning cases</strong> — street projects by block, the Sewerage &amp; Water Board&apos;s pipe work on them, and variances, conditional uses, zoning changes and similar cases (data.nola.gov). Matched to the address in your browser. Weekly.</li>
          <li><strong>U.S. Census Bureau</strong> — ZIP Code Tabulation Area boundaries, used to place parcels in a ZIP, and American Community Survey 5-year estimates of property taxes paid and home values, used for each ZIP's effective tax rate. Checked monthly, updated when a new 5-year release comes out.</li>
          <li><strong>OpenFEMA NFIP policies</strong> — flood insurance policies in force by ZIP, used for typical flood insurance cost. Monthly.</li>
          <li><strong>OpenStreetMap</strong> — the base map on a property page (© OpenStreetMap contributors). The dots on it are Assessor parcels, placed by each lot's center point.</li>
          <li><strong>FloodLens</strong> — which census tracts fall in FloodLens's top fifth inside FEMA high-risk zones, from its claims backtest{fl?.generated ? ` (updated ${fl.generated})` : ""}; see Methodology.</li>
          <li><strong>AI &amp; Power tracker</strong> — news reports, company releases and Louisiana Public Service Commission dockets, compiled and checked by hand; each figure links its source.</li>
          <li><strong>FEMA National Flood Hazard Layer</strong> — effective flood zones, placed on each parcel. Monthly.{flooded ? ` ${n(flooded)} parcels${floodPulled ? `, last pulled ${floodPulled}` : ""}.` : ""}</li>
        </ul>
      </div>

      <Collapsible title="Methodology & assumptions" defaultOpen>
        <div className="faq-item">
          <div className="faq-q">Parcel records</div>
          <ul className="text-list">
            <li>Jefferson Parish records come from the Assessor's "Parcel Ownership" GIS layer: owner, site address, land, building and assessed value, exemption, subdivision and legal description, as published. We don't edit values.</li>
            <li>For co-owned parcels the Assessor splits the owner across two fields: the first ends in "&amp;" and the co-owner's name starts the mailing-address line. The co-owner's name is joined back on; the mailing address itself isn't kept or shown. Where no co-owner name can be separated, the card says "&amp; co-owner".</li>
            <li>"How this assessment compares" ranks a parcel's assessed value among similar parcels: the same zoning code (or both unpublished) and both with or both without a building value on the roll, so a house is never compared with a store or an empty lot. (Some exempt properties, such as churches, carry no building value and are grouped with lots.) Two groups: its 50 nearest similar parcels, no farther than about a quarter mile (400 m), and similar parcels in the same subdivision; a group with fewer than 8 isn't shown. It shows where the parcel falls, the median and middle half, and the land and building values side by side. The Assessor doesn't publish living area or condition for Jefferson, so this compares values, not value per square foot. The implied market value is assessed value ÷ 10%, Louisiana's residential assessment ratio.</li>
            <li>Nearby homes are other parcels within about a quarter mile (400 m) of the lot's center point, nearest first, with their assessed value (a tax value, not a price), last qualified sale price when the Assessor publishes one, and flood zone.</li>
            <li>Records are labeled with the year they were pulled. The values are whatever roll the Assessor has published to that layer, which may lag a newly certified roll.</li>
            <li>Orleans Parish records come from the City's parcel layer, which carries the Assessor's owner, address and tax bill but no values. The Assessor's own site sits behind a bot challenge, so it isn't pulled automatically. Orleans cards show no assessed values yet, and the assessment comparison appears only for Jefferson.</li>
          </ul>
        </div>
        <div className="faq-item">
          <div className="faq-q">Addresses, city and ZIP</div>
          <ul className="text-list">
            <li>The Assessor's layer doesn't include a usable city or ZIP. We place each parcel by the center of its lot and match it against Census ZIP Code Tabulation Area boundaries (2010 vintage) for the 24 ZIPs this site covers.{geocoded != null && parcels ? ` ${n(geocoded)} of ${n(parcels)} Jefferson parcels fall inside them.` : ""}</li>
            <li>Parcels outside those ZIPs (the West Bank, Kenner and other parts of the parish this site doesn't cover) show the street address only. We don't guess a ZIP.</li>
            <li>Tabulation areas approximate USPS delivery areas. A parcel right on a boundary can be assigned to the neighboring ZIP.</li>
            <li>The city is the USPS city for that ZIP (70005 → Metairie, 70123 → Harahan), not a neighborhood name.</li>
            <li>When several parcels share one street address (condo units, or the same address in both parishes), each still has its own page: the address suggestions list them all, marked with the city or parcel number, and a parcel number opens one directly.</li>
          </ul>
        </div>
        <div className="faq-item">
          <div className="faq-q">Assessed value, market value and exemptions</div>
          <ul className="text-list">
            <li>Assessed value is set by the Assessor for tax purposes. Louisiana assesses land and homes at 10% of fair market value and commercial buildings at 15%, so assessed × 10 gives the Assessor's market value only for a home. A Jefferson home's report shows that figure, marked ≈ (a home here is zoned residential or, with no zoning on the roll, has a homestead exemption); other parcels show no market value. It is the Assessor's value for tax purposes, not an appraisal or a price.</li>
            <li>Exemptions are shown as published. The standard homestead exemption is $7,500 of assessed value ($75,000 of market value). For tax-exempt owners such as churches and nonprofits, the figure can equal the full assessed value.</li>
            <li>Fields the source doesn't carry, such as year built, living area and sale date, are left off the record rather than shown blank.</li>
          </ul>
        </div>
        <div className="faq-item">
          <div className="faq-q">Open code-enforcement cases in New Orleans</div>
          <ul className="text-list">
            <li>A case is open when the City's full case list says so. Its separate list of active cases still shows many that the full list says were closed, so we don't use its open or closed flag.</li>
            <li>The violations are everything cited over the life of the case, so some may be fixed. The City closes a case once any judgment is paid and the violations are fixed, and some have stayed open for ten years or more.</li>
            <li>Unpaid fees are shown only when the latest hearing ended in a guilty finding. They are the City's figure on the day we loaded it, not a payoff amount. Unpaid fines can be added to the property's tax bill as a lien, so confirm the balance with Code Enforcement.</li>
            <li>No open case here doesn't mean there is none: a case the City filed without a lot number, or against another lot, isn't matched.</li>
          </ul>
        </div>
        <div className="faq-item">
          <div className="faq-q">Building size and rooms in New Orleans</div>
          <ul className="text-list">
            <li>A footprint is the ground a building covers, seen from above. It isn't living area: it leaves out upper floors and can include porches.</li>
            <li>The City's outlines carry no date and miss much of what was built or torn down in recent years, so a lot with a demolition or new-construction permit since 2019 shows no footprint.</li>
            <li>Bedrooms, bathrooms and size appear only for homes built since 2012, once the City has signed off the new-construction permit. They are what the permit states, not a measurement.</li>
            <li>We leave out the bedroom counts on renovation permits. Checked against the same home's building permit, about half were different: many list only the rooms being worked on.</li>
            <li>Lots shared by several parcels, such as condo buildings, show neither, because the figures cover the whole building.</li>
          </ul>
        </div>
        <div className="faq-item">
          <div className="faq-q">Street work and planning cases in New Orleans</div>
          <ul className="text-list">
            <li>We show what is within about 500 feet in a straight line. "This block" means the address's house number falls inside the block's own numbers on the City's street map.</li>
            <li>Street work covers projects the City lists as planned or under construction. Many planned projects have no dates, and the City can leave one listed as under construction after its finish date.</li>
            <li>Planning cases are those filed in the last two years (one year for notices to neighbors), because the City's list never closes many old ones. Changes to the rules for the whole city aren't shown.</li>
            <li>A hearing date shows only once a case is past its first review and the date falls on the weekday that board meets, because the City's list also holds internal deadlines. Confirm it on the board's agenda.</li>
            <li>We don't load the City's description of a case, which can name people, or the staff handling it.</li>
          </ul>
        </div>
        <div className="faq-item">
          <div className="faq-q">Sale price, zoning and historic districts</div>
          <ul className="text-list">
            <li>The Assessor publishes the last recorded sale price and whether it was a qualified (arm's-length) sale, but not the sale date. We show the price with that flag. Family transfers, donations and successions often record nominal prices and are usually not qualified.</li>
            <li>A $0 price means no sale price is on record, so nothing is shown.</li>
            <li>In Jefferson, zoning is the parish zoning code as published by the Assessor. Check with the parish planning department before relying on it for a permit or a use.</li>
            <li>In Orleans, zoning and the local historic district come from the City's maps, matched to the center of the lot, so a lot on a district line can differ. The link beside the zoning code opens the article of the City's zoning ordinance that lists what the district allows. Overlay and interim zoning districts, National Register districts and individually designated landmarks aren't shown.</li>
            <li>In a full-control historic district the Historic District Landmarks Commission reviews exterior changes that can be seen from the street. In Uptown, Carrollton, Mid-City and Parkview's partial-control areas it reviews demolition only. Other partial-control areas have their own rules, so the report says to ask. In the French Quarter the Vieux Carré Commission reviews all exterior work.</li>
          </ul>
        </div>
        <div className="faq-item">
          <div className="faq-q">Flood zones</div>
          <ul className="text-list">
            <li>Each parcel's lot center is matched against FEMA's effective flood hazard zones. The Assessor's own flood field is filled in for only a small share of parcels and never has a base flood elevation, so we don't use it.</li>
            <li>Zones A and V (including AE and VE) are special flood hazard areas: a 1% or greater chance of flooding each year. Lenders require flood insurance there on federally backed mortgages.</li>
            <li>Zone X covers moderate-risk areas (0.2% annual chance) and areas FEMA credits with reduced risk because of levees. Levee-protected isn't flood-proof, and FEMA reports more than 20% of flood insurance claims come from outside high-risk areas.</li>
            <li>These are effective maps only; preliminary or pending map changes aren't included. Polygons are simplified to about 1 meter, and a lot is placed by its center, so a parcel on a zone line or a large lot spanning two zones can differ from its official determination.</li>
            <li>A map zone isn't a flood-risk score, an elevation certificate or an insurance quote. Premiums under FEMA's current rating depend on the building, not just the zone.</li>
            <li>
              FloodLens (a flood-risk model built alongside this site) appears two ways. In a FEMA A zone, the flood card shows its 0–100 score under the FEMA zone, labeled as a model estimate validated only inside A zones. Outside them the score is one small line saying it is untested there, and where FloodLens has too little data it gives no score. A-zone parcels also get its top-fifth tract flag.
              {fl?.rates
                ? ` Its backtest against FEMA flood insurance claims found one result that holds up: inside A zones, census tracts in FloodLens's top fifth filed claims at about ${Math.round(fl.rates.top_vs_rest)}× the rate of the other A-zone tracts (${fl.rates.per_1000_policy_years[5].toFixed(1)} vs ${fl.rates.rest.toFixed(1)} claims per 1,000 insured homes a year, ${fl.window}). The lower four fifths had similar rates, so they aren't ranked; a parcel is either in a top-fifth tract or it isn't flagged.`
                : ""}{" "}
              The test was specified before the results were known{fl?.pre_registered ? ` (a claim rate ${fl.pre_registered.top_vs_bottom.toFixed(1)} times as high in the top fifth as the bottom, ${fl.pre_registered.claims.toLocaleString()} claims, ${fl.pre_registered.window})` : ""} and is rechecked monthly. In Zone X the same test was inconclusive, so no FloodLens flag appears there. Claims data is by census tract, so this describes an area, not a house.
            </li>
          </ul>
        </div>
        <div className="faq-item">
          <div className="faq-q">Indicative value</div>
          <p className="text-block">Living area × the ZIP's Redfin median sale price per square foot, shown as the 25th–75th percentile of the last 12 months. It needs a living area and a covered ZIP. Jefferson's parcel layer has no living area, so this estimate doesn't appear for Jefferson parcels today. It's a market-level figure, not an appraisal: condition, lot, flood elevation and renovations aren't considered.</p>
        </div>
        <div className="faq-item">
          <div className="faq-q">Market data</div>
          <ul className="text-list">
            <li>Redfin figures are rolling three-month measures by sale month. ZIPs with only a few sales a month swing more.</li>
            <li>ZHVI is Zillow's smoothed, seasonally adjusted typical value for mid-tier homes (roughly the 35th–65th percentile). ZORI is a smoothed typical asking rent, published only where there are enough listings.</li>
            <li>Year-over-year compares the latest month with the same month a year earlier.</li>
          </ul>
        </div>
        <div className="faq-item">
          <div className="faq-q">Monthly cost to own, by ZIP (Scorecard)</div>
          <ul className="text-list">
            <li>Principal and interest: a 30-year fixed loan at the rate and down payment you set. The rate starts at the latest Freddie Mac weekly average.</li>
            <li>Property tax: starts from what owner-occupants in the ZIP report paying: total real estate taxes ÷ the total value of their homes, from the Census American Community Survey 5-year estimates{costs.tax_acs_year ? ` (${costs.tax_acs_year - 4}–${costs.tax_acs_year})` : ""}. Nearly all of those owners get Louisiana's homestead exemption on the first $75,000 of value ($7,500 assessed), so that exemption is backed out for every owner-occupied home to get the ZIP's rate on full value.</li>
            <li>A home you'll live in ("I'll live here", the default) is taxed at that rate on the price minus $75,000. A rental or second home gets no homestead exemption and is taxed on the full price, typically $500–$900 a year more here. The rate is an estimate: owners report their own home values and taxes, millage differs within a ZIP (in Harahan, for example, city taxes are added and the homestead exemption doesn't cover them), and senior, veteran and disability exemptions aren't modeled. It's applied to the price you enter, which assumes the home is eventually assessed near that price.</li>
            <li>Flood insurance: the median yearly cost (premium plus fees and surcharges) of single-family, one-year NFIP policies in the ZIP that took effect{costs.flood_period_start ? ` between ${costs.flood_period_start.slice(0, 10)} and ${costs.flood_period_end.slice(0, 10)}` : " in the last 12 months"}, from FEMA's OpenFEMA policy data. The Scorecard uses all policies in the ZIP. A ZIP or zone class with fewer than 20 policies isn't published.</li>
            <li>Existing NFIP policies are still stepping up to full-risk rates (for most primary homes, increases are capped at 18% a year), so a brand-new policy can cost more than the median. NFIP policies can usually be assumed by a buyer. NFIP building coverage tops out at $250,000; private or excess flood coverage costs extra.</li>
            <li>Homeowners (wind and fire) insurance: your estimate. There's no public ZIP-level source. The starting value sits inside the range 2026 insurance-comparison sites publish for Louisiana (about $2,900–$7,300 a year, depending on the source and coverage) and isn't a quote.</li>
            <li>Not included: HOA or condo dues, mortgage insurance on loans with less than 20% down, and maintenance.</li>
            <li>On a property, the price starts at the ZIP's latest median sale price, since the Assessor publishes no market value. The panel appears only for parcels placed in one of the covered ZIPs, because the tax and flood figures are by ZIP.</li>
          </ul>
        </div>
        <div className="faq-item">
          <div className="faq-q">Searching</div>
          <ul className="text-list">
            <li>An address, starting with the house number ("420 Bonnabel"), suggests matching addresses.</li>
            <li>A street name ("Bonnabel", "n causeway") suggests streets. Pick one to see every parcel on it, grouped by block.</li>
            <li>A parcel or tax bill number (7 or more digits) finds that parcel. This is the only way to reach the Jefferson parcels the Assessor lists with no street address, and units that share an address with another parcel.</li>
            <li>Apartments and condos: add the unit ("714 Fairfax Dr apt 122", "#122", "unit 122", "ste D", even after the ZIP). A building's address lists every unit on record, and each unit has its own page. Units come from the address or the condo's legal description; Orleans units come from the City's Property Information parcels layer.</li>
            <li>If an address has no record, the closest house numbers on that street are offered instead.</li>
          </ul>
        </div>
      </Collapsible>

      <Collapsible title="Frequently asked questions" defaultOpen>
        <div className="faq-item">
          <div className="faq-q">Why do Zillow's value and Redfin's median sale price disagree?</div>
          <p className="text-block">ZHVI estimates the typical value of <em>all</em> homes in an area, smoothed and seasonally adjusted. Redfin's median sale price is only the homes that actually sold in a rolling three-month window, so it swings with the mix of what sold. Read ZHVI for level and trend, Redfin for what the market is clearing at right now.</p>
        </div>
        <div className="faq-item">
          <div className="faq-q">What is gross rent yield?</div>
          <p className="text-block">Typical annual rent divided by typical home value, before taxes, insurance, vacancy and upkeep. It is a quick rent-vs-buy gauge across ZIPs, not a return forecast — flood insurance alone can move the real number a lot in this region.</p>
        </div>
        <div className="faq-item">
          <div className="faq-q">Why is a ZIP missing rent data?</div>
          <p className="text-block">Zillow publishes ZORI only where it has enough rental listings; a couple of ZIPs fall below that threshold.</p>
        </div>
        <div className="faq-item">
          <div className="faq-q">Where do the parcel records come from?</div>
          <p className="text-block">Jefferson: the Jefferson Parish Assessor's public GIS parcel layer, pulled daily during the assessment period and monthly the rest of the year. Orleans: the City of New Orleans' Property Information parcels layer, which carries the Orleans Parish Assessor's owners and tax bills, pulled twice a week. Owner names, addresses and assessed values are public record in Louisiana and are published by the Assessors.</p>
        </div>
        <div className="faq-item">
          <div className="faq-q">Can I search by owner name?</div>
          <p className="text-block">Yes. Type a name in Property Lookup in either order ("Gloria Sexton" or "Sexton Gloria"), or a company, church or agency. An owner with several properties opens an owner page listing all of them on a map; an owner with one opens that property. The Ownership tab shows who owns each ZIP and parish.</p>
        </div>
        <div className="faq-item">
          <div className="faq-q">What does the site track?</div>
          <p className="text-block">Which tabs are opened and which features are used (for example, that an owner-name search ran or a school link was opened), counted with Google Analytics and Cloudflare Web Analytics. A property report also counts the parish and ZIP, how the page was opened, and whether this browser has opened a report before; sharing a report counts the share method. The addresses, names and parcel numbers you search for are never sent to them, and Google Analytics is told to skip ad personalization. With a property open, its map point goes to FloodLens, a separate flood-risk service by the same builder, to read the flood details for that spot. FloodLens logs each lookup for its own usage counts, with the point rounded to about a kilometer, the flood details it returned, your browser type, and your IP address stored only as a keyed hash. Opening School Finder or FloodLens from that report puts the address in the link, so those sites can link back here. Google Analytics sets cookies; Cloudflare Web Analytics doesn't. Cloudflare's bot protection sets two more and watches how the page is used, such as pointer movement and the timing of typing, but not which keys you press, according to Cloudflare. If you use the light or dark button, one more cookie remembers that choice here and on People. Browsers that send Global Privacy Control aren't counted by Google Analytics. Your watchlist (the addresses, ZIP codes and owners you save) is kept in this browser only and never sent anywhere; that you saved something is counted, never what. Its "Copy link" puts the list in the part of the link after "#", which browsers don't send to any server: it goes only where you paste it. If you turn on sync, the list is encrypted in your browser with your sync code before a copy is stored on this site's server; the code never leaves your devices, so the server can't read the list. Lists nobody syncs for 400 days are deleted, and "Delete synced copy" removes one at once. Weekly alerts, if you turn them on, store only your browser's push address on that server: the alert itself is worked out on your device, from the site's public list of recent changes and your saved items. A page may ask whether it helped; if you answer, we receive the yes or no, any notes you type (what you were deciding, and what data you wish we had), which site and page path it came from, and on a property report the parish, the ZIP and the report lookup, never your name or email. The same card can appear on FloodLens, School Finder and People. The full answer is in the <a href="/privacy/">Privacy Policy</a>.</p>
        </div>
        <div className="faq-item">
          <div className="faq-q">Is the owner shown correct?</div>
          <p className="text-block">It's the name on the Assessor's roll at the time of the last pull, shown as published and not verified. Rolls lag sales and inheritances and can contain errors. Properties are grouped by the name exactly as written, so two people with the same name share a page and one owner spelled two ways gets two. It isn't a title search or proof of ownership: the Clerk of Court's conveyance records are the official record, and corrections go to the Assessor's office.</p>
        </div>
        <div className="faq-item">
          <div className="faq-q">My address isn't found. Why?</div>
          <p className="text-block">{`It may be ${orleansParcels ? "" : "in Orleans Parish (not loaded yet), "}outside the ZIPs this site covers, listed with no street address, or sharing a street address with another parcel. Try starting with the house number and just the first part of the street name, or search the street name alone or the parcel or tax bill number.`}</p>
        </div>
      </Collapsible>
    </div>
  );
}
