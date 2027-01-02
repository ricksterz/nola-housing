import json
import re
from pathlib import Path

import pytest

from etl import prerender

FRONTEND = Path(__file__).resolve().parents[1] / "frontend"

# What a search result should say. The same title strings are in frontend/src/lib/pageMeta.js
# (the runtime document.title) and, for the home page, frontend/index.html. Titles stay at or
# under 65 characters; descriptions stay in the ~140–155 window Google shows.
SEARCH_TITLES = {
    "/": "New Orleans Property Search: Owner, Flood & Schools · NOLA Atlas",
    "/property/": "Search New Orleans Assessor Records by Address · NOLA Atlas",
    "/about/": "About NOLA Atlas: Assessor, Flood & Market Data Sources",
    "/ownership/orleans/": "Who Owns New Orleans? Orleans Parish Property Owners · NOLA Atlas",
    "/market/": "New Orleans Home Values & Median Home Prices by ZIP · NOLA Atlas",
    "/power/": "Data Centers in Louisiana: Projects, Power Plants & Bills",
}
SEARCH_DESCRIPTIONS = {
    "/": (
        "Free New Orleans & Metairie property search by address: the owner from public records, FEMA "
        "flood zone, nearby homes and schools, and home values by ZIP."
    ),
    "/property/": (
        "Search Orleans & Jefferson assessor records by address, owner or parcel number: owner, FEMA "
        "flood zone and nearby homes, plus assessed values in Jefferson."
    ),
    "/about/": (
        "A free, independent New Orleans property viewer built on Orleans & Jefferson assessor "
        "records, City data, FEMA flood zones, Redfin and Zillow."
    ),
    "/ownership/orleans/": (
        "Who owns New Orleans? Orleans Parish property owners from the Assessor's roll: "
        "individuals, organizations, public bodies, and who holds several properties."
    ),
    "/market/": (
        "New Orleans and Metairie home values and median sale prices by ZIP: typical value, "
        "rent, days on market and inventory, from Redfin and Zillow."
    ),
    "/power/": (
        "See Louisiana's AI data center projects, the power plants built for them, LPSC decisions, "
        "and what they could mean for New Orleans and Metairie bills."
    ),
}

SHELL = """<!doctype html>
<html lang="en">
  <head>
    <title>NOLA Atlas</title>
    <meta name="description" content="x" />
    <link rel="canonical" href="https://nolaatlas.com/" />
    <meta property="og:title" content="x" />
    <meta property="og:description" content="x" />
    <meta property="og:url" content="https://nolaatlas.com/" />
    <meta property="og:image" content="https://nolaatlas.com/og/default.png" />
    <meta property="og:image:alt" content="x" />
    <meta name="twitter:title" content="x" />
    <meta name="twitter:description" content="x" />
    <meta name="twitter:image" content="https://nolaatlas.com/og/default.png" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/assets/index.js"></script>
  </body>
</html>
"""

GEOS = [
    {"geo_level": "metro", "geo_id": "35380", "name": "New Orleans-Metairie, LA", "parish": None},
    {"geo_level": "county", "geo_id": "22051", "name": "Jefferson Parish", "parish": "jefferson"},
    {"geo_level": "zip", "geo_id": "70005", "name": "Old Metairie", "parish": "jefferson"},
    {"geo_level": "county", "geo_id": "22071", "name": "Orleans Parish", "parish": "orleans"},
    {"geo_level": "zip", "geo_id": "70130", "name": "French Quarter <& Lower Garden>", "parish": "orleans"},
]


def _area(records, org, gov, top):
    return {
        "records": records,
        "with_owner": records,
        "owners": records - 10,
        "by_kind": {"individual": records - org - gov, "organization": org, "government": gov},
        "by_holder_size": {"1": records - 20, "2-9": 15, "10+": 5},
        "top_owners_share": 0.02,
        "top_owners": top,
        "homestead_share": None,
    }


@pytest.fixture
def dist(tmp_path):
    (tmp_path / "data").mkdir()
    (tmp_path / "index.html").write_text(SHELL)
    (tmp_path / "data" / "meta.json").write_text(json.dumps({"geos": GEOS, "property_count": 305869}))
    rows = [
        {"geo_level": "metro", "geo_id": "35380", "median_sale_price": 355000, "price_month": "2026-05-01"},
        {
            "geo_level": "zip",
            "geo_id": "70130",
            "median_sale_price": 525000,
            "price_yoy_pct": 3.2,
            "zhvi": 439000,
        },
    ]
    (tmp_path / "data" / "scorecard.json").write_text(json.dumps({"rows": rows}))
    top = [
        ["city-of-new-orleans", "City of New Orleans", 37, "government"],
        ["sexton-gloria-m", "Sexton Gloria M", 2, "individual"],
    ]
    ownership = {f"{g['geo_level']}:{g['geo_id']}": _area(100, 30, 5, top) for g in GEOS}
    (tmp_path / "data" / "ownership.json").write_text(json.dumps(ownership))
    return tmp_path


def test_builds_a_page_per_tab_and_area_and_lists_them(dist):
    # hub, metro market, area markets, ownership, area ownership, tabs, legal, 3d atlas
    assert prerender.build(dist) == 1 + 1 + 4 + 1 + 4 + 7 + 2 + 1
    for path in (
        "market",
        "market/70130",
        "market/jefferson",
        "ownership/70005",
        "ownership/orleans",
        "scorecard",
        "rank",
        "power",
        "about",
        "3d",
    ):
        assert (dist / path / "index.html").exists(), path
    assert (dist / "atlas" / "index.html").exists()  # old 3D address: 200, then on to /3d/
    assert (dist / "atlas.html").exists()
    assert (dist / "404.html").read_text() == SHELL  # any other path opens the plain app
    sitemap = (dist / "sitemap.xml").read_text()
    assert "<loc>https://nolaatlas.com/ownership/70130/</loc>" in sitemap
    assert "<loc>https://nolaatlas.com/3d/</loc>" in sitemap
    assert "/atlas/" not in sitemap
    assert sitemap.count("<url>") == 21


def test_page_has_its_own_title_canonical_and_readable_content(dist):
    prerender.build(dist)
    page = (dist / "ownership" / "70130" / "index.html").read_text()
    assert "<title>Who owns 70130 · French Quarter &lt;&amp; Lower Garden&gt; · NOLA Atlas</title>" in page
    assert '<link rel="canonical" href="https://nolaatlas.com/ownership/70130/" />' in page
    assert '<meta property="og:url" content="https://nolaatlas.com/ownership/70130/" />' in page
    root = re.search(r'<div id="root">(.*)</div>', page, re.S).group(1)
    assert "<h1>Who owns 70130 · French Quarter &lt;&amp; Lower Garden&gt;</h1>" in root
    assert "City of New Orleans: 37 properties" in root
    assert "Sexton" not in root  # owner lists in pre-built pages name organizations and public bodies
    assert 'href="/market/70130/"' in root and 'href="/ownership/jefferson/"' in root
    market = (dist / "market" / "70130" / "index.html").read_text()
    assert "$525,000" in market and "+3.2%" in market


def test_every_page_carries_the_disclaimer(dist):
    prerender.build(dist)
    for page in dist.rglob("index.html"):
        if '<meta name="robots" content="noindex" />' in page.read_text():
            continue  # a personal page: the plain app, which shows the disclaimer in its footer
        root = re.search(r'<div id="root">(.*)</div>', page.read_text(), re.S).group(1)
        assert "not financial, legal, tax or insurance advice" in root, page
        assert "proof of ownership" in root and 'href="/about/"' in root, page
        assert '<a href="/rank/">Rank ZIPs</a>' in root, page


def _jsonld(page: str) -> dict:
    return json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>', page).group(1))


def _node(ld: dict, kind: str) -> dict:
    [node] = [n for n in ld["@graph"] if n["@type"] == kind]
    return node


def test_home_names_the_site_for_search(dist):
    prerender.build(dist)
    home = (dist / "index.html").read_text()
    ld = _jsonld(home)
    site = _node(ld, "WebSite")
    assert site["name"] == "NOLA Atlas" and site["url"] == "https://nolaatlas.com/"
    assert site["publisher"]["@id"] == "https://nolaatlas.com/#organization"
    assert _node(ld, "Organization")["@id"] == "https://nolaatlas.com/#organization"
    assert "<h1>NOLA Atlas</h1>" in home
    for link in (
        'href="/market/"',
        'href="/rank/"',
        'href="/power/"',
        "schools.nolaatlas.com",
        "flood.nolaatlas.com",
    ):
        assert link in home, link  # the hub links every topic
    assert '<a href="/rank/">Rank ZIPs</a>' in home


def test_metro_market_moves_to_market_and_power_page_lists_its_sources(dist):
    prerender.build(dist)
    market = (dist / "market" / "index.html").read_text()
    assert '<link rel="canonical" href="https://nolaatlas.com/market/" />' in market
    assert "<h1>New Orleans-Metairie, LA housing market</h1>" in market and "$355,000" in market
    assert "<h1>NOLA Atlas</h1>" not in market
    property_page = (dist / "property" / "index.html").read_text()
    assert "<h1>Property lookup for Jefferson and Orleans Parish</h1>" in property_page
    about = (dist / "about" / "index.html").read_text()
    assert "<h1>About NOLA Atlas</h1>" in about
    power = (dist / "power" / "index.html").read_text()
    assert "<h1>AI data centers and Louisiana's power grid</h1>" in power
    assert "Louisiana Public Service Commission" in power and 'href="https://www.wwno.org/' in power
    assert '<link rel="canonical" href="https://nolaatlas.com/power/" />' in power
    assert "Votes 4-1 to approve Entergy Louisiana" in power
    assert "scheduled to consider the seven-plant expansion" not in power


def test_a_changed_shell_fails_loudly(dist):
    (dist / "index.html").write_text(
        SHELL.replace('<link rel="canonical" href="https://nolaatlas.com/" />', "")
    )
    with pytest.raises(RuntimeError, match="canonical"):
        prerender.build(dist)


def test_each_page_gets_its_own_preview_image(dist):
    from PIL import Image

    prerender.build(dist)
    page = (dist / "market" / "70130" / "index.html").read_text()
    assert '<meta property="og:image" content="https://nolaatlas.com/og/market-70130.png" />' in page
    assert '<meta name="twitter:image" content="https://nolaatlas.com/og/market-70130.png" />' in page
    assert (
        '<meta name="twitter:title" content="70130 · French Quarter &lt;&amp; Lower Garden&gt; housing market'
        in page
    )
    for name in ("market-70130.png", "ownership-orleans.png", "home.png", "about.png", "default.png"):
        with Image.open(dist / "og" / name) as img:
            assert img.size == (1200, 630), name
    assert (dist / "og" / "default.png").read_bytes() == (dist / "og" / "home.png").read_bytes()


def test_rebuilding_an_already_built_site_starts_from_the_plain_app(dist):
    prerender.build(dist)
    assert prerender.build(dist) == 21
    assert (dist / "404.html").read_text() == SHELL
    assert (dist / "index.html").read_text().count('class="prerender"') == 1


def test_sale_prices_carry_their_vintage(dist):
    # Redfin's public feed stopped in May 2026: sale prices carry their vintage instead of
    # "updated monthly", on the page, in its description and on the preview card.
    assert prerender.source_line({"price_month": "2026-05-01"}) == (
        "Sale prices from Redfin through May 2026; Zillow values and rents updated monthly."
    )
    assert prerender.source_line({}) == "Sale prices from Redfin; Zillow values and rents updated monthly."
    assert prerender.source_line(None) == "Sale prices from Redfin; Zillow values and rents updated monthly."
    assert prerender.market_card({"median_sale_price": 355000, "price_month": "2026-05-01"})[0] == (
        "Median sale May 2026",
        "$355,000",
    )
    assert prerender.market_card({"median_sale_price": 355000})[0][0] == "Median sale"
    prerender.build(dist)
    home = (dist / "index.html").read_text()
    assert "Metro median sale price (May 2026): $355,000" in home
    market = (dist / "market" / "index.html").read_text()
    assert "Sale prices from Redfin through May 2026; Zillow values and rents updated monthly" in market
    assert "from Redfin and Zillow, updated monthly" not in market
    area = (dist / "market" / "70130" / "index.html").read_text()
    assert "Sale prices from Redfin; Zillow values and rents updated monthly" in area


def test_area_pages_describe_their_data_and_place_for_search(dist):
    prerender.build(dist)
    ld = _jsonld((dist / "market" / "70130" / "index.html").read_text())
    data = _node(ld, "Dataset")
    assert data["name"] == "70130 · French Quarter <& Lower Garden> housing market statistics"
    assert data["url"] == "https://nolaatlas.com/market/70130/"
    place = data["spatialCoverage"]
    assert place["address"]["postalCode"] == "70130"
    assert place["containedInPlace"]["name"] == "Orleans Parish, Louisiana"
    assert {s["name"] for s in data["isBasedOn"]} == {"Redfin Data Center", "Zillow Research"}
    assert data["creator"]["name"] == "NOLA Atlas"  # named in full: the home page's node isn't on this page
    crumbs = [i["item"] for i in _node(ld, "BreadcrumbList")["itemListElement"]]
    assert crumbs == [
        "https://nolaatlas.com/",
        "https://nolaatlas.com/market/",
        "https://nolaatlas.com/market/70130/",
    ]

    owners = _node(_jsonld((dist / "ownership" / "jefferson" / "index.html").read_text()), "Dataset")
    assert owners["spatialCoverage"] == {
        "@type": "AdministrativeArea",
        "name": "Jefferson Parish, Louisiana",
        "containedInPlace": {"@type": "State", "name": "Louisiana"},
    }
    assert [s["name"] for s in owners["isBasedOn"]] == ["Jefferson Parish Assessor"]
    # A script tag can't be closed early by text inside the data.
    assert (
        "</script>"
        not in (dist / "market" / "70130" / "index.html")
        .read_text()
        .split("ld+json")[1]
        .split("</script>")[0]
    )

    # Every other pre-built page at least says where it sits.
    about = _jsonld((dist / "about" / "index.html").read_text())
    assert [i["name"] for i in _node(about, "BreadcrumbList")["itemListElement"]] == [
        "NOLA Atlas",
        "About NOLA Atlas: Assessor, Flood & Market Data Sources",
    ]


def test_llms_txt_describes_the_site_and_lists_its_pages(dist):
    prerender.build(dist)
    text = (dist / "llms.txt").read_text()
    assert text.startswith("# NOLA Atlas\n\n> A free, independent reference for homes in New Orleans")
    assert "## Main pages" in text and "## Housing market by area" in text and "## Who owns each area" in text
    assert "- [Search New Orleans Assessor Records by Address](https://nolaatlas.com/property/): " in text
    assert (
        "(https://nolaatlas.com/market/70005/)" in text
        and "(https://nolaatlas.com/ownership/orleans/)" in text
    )
    assert "305,869 parcels and condo units" in text
    assert ".." not in text.replace("...", "")
    # Whole Markdown links, not bare hosts (CodeQL reads a host checked with `in` as URL sanitizing).
    assert "- [NOLA Atlas School Finder](https://schools.nolaatlas.com/): " in text
    assert "- [Sitemap](https://nolaatlas.com/sitemap.xml): " in text
    assert "/atlas/" not in text
    assert (
        "aren't proof of ownership" in text
        and "Nothing here is financial, legal, tax or insurance advice" in text
    )


def test_the_3d_atlas_is_its_own_indexable_page(dist):
    from PIL import Image

    prerender.build(dist)
    page = (dist / "3d" / "index.html").read_text()
    assert "<title>3D Atlas · NOLA Atlas</title>" in page
    assert (
        '<meta name="description" content="A three-dimensional map of New Orleans and Metairie: flood tracts '
        "from FloodLens (a model estimate, validated only inside FEMA A zones)" in page
    )
    assert '<link rel="canonical" href="https://nolaatlas.com/3d/" />' in page
    assert '<meta property="og:url" content="https://nolaatlas.com/3d/" />' in page
    assert '<meta property="og:title" content="3D Atlas · NOLA Atlas" />' in page
    desc = "A three-dimensional map of New Orleans and Metairie:"
    assert f'<meta property="og:description" content="{desc}' in page
    assert '<meta property="og:image" content="https://nolaatlas.com/og/3d.png" />' in page
    assert '<meta name="twitter:title" content="3D Atlas · NOLA Atlas" />' in page
    assert f'<meta name="twitter:description" content="{desc}' in page
    assert '<meta name="twitter:image" content="https://nolaatlas.com/og/3d.png" />' in page
    assert 'name="robots"' not in page  # indexable: no noindex
    assert "<h1>3D Atlas</h1>" in page
    assert 'href="/property/"' in page
    # Whole link, not a bare host (CodeQL reads a host checked with `in` as URL sanitizing).
    assert 'href="https://flood.nolaatlas.com/"' in page
    assert '<script type="module" src="/assets/index.js"></script>' in page  # the app still boots
    with Image.open(dist / "og" / "3d.png") as img:
        assert img.size == (1200, 630)
    text = (dist / "llms.txt").read_text()
    assert "- [3D Atlas](https://nolaatlas.com/3d/): " in text
    assert "validated only inside FEMA A zones" in text
    assert "/atlas/" not in text


def test_the_old_atlas_address_is_a_200_redirect_to_3d(dist):
    prerender.build(dist)
    for page in ((dist / "atlas" / "index.html").read_text(), (dist / "atlas.html").read_text()):
        assert '<link rel="canonical" href="https://nolaatlas.com/3d/" />' in page
        assert '<meta name="robots" content="noindex" />' in page
        assert '<meta http-equiv="refresh" content="0; url=/3d/" />' in page
        assert 'location.replace("/3d/" + location.search + location.hash)' in page
        assert '<a href="/3d/">/3d/</a>' in page
        assert '<div id="root">' not in page  # a redirect page, not a second copy of the app
    sitemap = (dist / "sitemap.xml").read_text()
    assert "/atlas/" not in sitemap and "/atlas<" not in sitemap
    assert "/atlas/" not in (dist / "llms.txt").read_text()


def test_the_watchlist_opens_from_a_bookmark_but_stays_out_of_search(dist):
    prerender.build(dist)
    page = (dist / "watchlist" / "index.html").read_text()
    assert "<title>Your watchlist · NOLA Atlas</title>" in page
    assert '<meta name="robots" content="noindex" />' in page
    assert '<link rel="canonical" href="https://nolaatlas.com/watchlist/" />' in page
    assert '<div id="root"></div>' in page  # the plain app: the list lives in the browser
    assert "/watchlist/" not in (dist / "sitemap.xml").read_text()
    assert "/watchlist/" not in (dist / "llms.txt").read_text()


def test_terms_and_privacy_pages_carry_the_full_text(dist):
    prerender.build(dist)
    terms = (dist / "terms" / "index.html").read_text()
    assert "<title>Terms of Use · NOLA Atlas</title>" in terms
    for clause in (
        "not a consumer reporting agency",
        "not an official flood zone determination",
        "to the fullest extent permitted by law",
        "Louisiana Civil Code article 2004",
        "governed by the laws of the State of Louisiana",
    ):
        assert clause.lower() in terms.lower(), clause
    privacy = (dist / "privacy" / "index.html").read_text()
    assert "<title>Privacy Policy · NOLA Atlas</title>" in privacy
    assert "never receive the addresses, names or parcel numbers you search for" in privacy
    assert "whether a page helped" in privacy
    assert "what data you wish we had" in privacy
    assert "hello@nolaatlas.com" in privacy
    for page in (terms, privacy):
        assert not re.search(r"\{[a-z_]+\}", page)  # every placeholder filled
    sitemap = (dist / "sitemap.xml").read_text()
    assert "/terms/</loc>" in sitemap and "/privacy/</loc>" in sitemap
    assert "/terms/" in (dist / "llms.txt").read_text()


def _built(dist, path: str) -> str:
    target = dist / "index.html" if path == "/" else dist / path.strip("/") / "index.html"
    return target.read_text()


def test_search_titles_and_descriptions_match_runtime(dist):
    # The pre-built page, the home shell and the title the app sets at runtime are one string,
    # so a crawler and a visitor see the same result title.
    prerender.build(dist)
    runtime = (FRONTEND / "src" / "lib" / "pageMeta.js").read_text()
    shell = (FRONTEND / "index.html").read_text()
    home_title = prerender.esc(SEARCH_TITLES["/"])
    home_desc = prerender.esc(SEARCH_DESCRIPTIONS["/"])
    assert f"<title>{home_title}</title>" in shell
    assert shell.count(f'content="{home_title}"') == 2  # og:title and twitter:title
    assert shell.count(f'content="{home_desc}"') == 3  # description, og and twitter
    for path, title in SEARCH_TITLES.items():
        assert len(title) <= 65, title
        assert title in runtime, path
        desc = SEARCH_DESCRIPTIONS[path]
        assert 140 <= len(desc) <= 155, (path, len(desc))
        # Orleans has no assessed values or yearly tax here, so neither is offered for every address.
        assert "yearly tax" not in desc, path
        assert "assessed value" not in desc or "in Jefferson" in desc, path
        page = _built(dist, path)
        esc_title, esc_desc = prerender.esc(title), prerender.esc(desc)
        for tag in (
            f"<title>{esc_title}</title>",
            f'<meta name="description" content="{esc_desc}" />',
            f'<meta property="og:title" content="{esc_title}" />',
            f'<meta property="og:description" content="{esc_desc}" />',
            f'<meta name="twitter:title" content="{esc_title}" />',
            f'<meta name="twitter:description" content="{esc_desc}" />',
        ):
            assert tag in page, (path, tag)
    assert _node(_jsonld(_built(dist, "/")), "WebSite")["description"] == SEARCH_DESCRIPTIONS["/"]
    # The Orleans wording is that parish only. Jefferson and a ZIP keep the area in the title.
    assert "<title>Who owns Jefferson Parish · NOLA Atlas</title>" in _built(dist, "/ownership/jefferson/")
    assert "<title>Who owns 70130 · French Quarter" in _built(dist, "/ownership/70130/")


def test_the_operator_is_named_only_once_registered():
    legal = json.loads(prerender.LEGAL.read_text())
    unregistered = {**legal, "operator": None, "operator_full": None, "contact": None}
    text = prerender.legal_fill(legal["terms"]["intro"] + " {owner} {parties} {same_operator}", unregistered)
    assert "independent project based in Louisiana" in text and "LLC" not in text
    registered = {
        **legal,
        "operator": "Example Labs LLC",
        "operator_full": "Example Labs LLC, a Louisiana limited liability company",
    }
    text = prerender.legal_fill(legal["terms"]["intro"] + " {parties}", registered)
    assert "is operated by Example Labs LLC, a Louisiana limited liability company" in text
    assert "Example Labs LLC and its members, managers and contributors" in text
    pages = prerender.legal_pages(registered)
    assert "mailto:hello@nolaatlas.com" in pages[0].body


def test_every_page_links_terms_and_privacy(dist):
    prerender.build(dist)
    page = (dist / "market" / "70130" / "index.html").read_text()
    assert 'href="/terms/"' in page and 'href="/privacy/"' in page
    assert "not a consumer reporting agency" in page
