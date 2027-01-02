"""Read-side queries over nola_housing.duckdb shared by the API routers and the static export.

Everything is keyed by the normalized (geo_level, geo_id) the ETL produces:
zip -> 5-digit ZIP, county -> parish FIPS, metro -> CBSA 35380.
"""

import json
import math
import re
import unicodedata
from datetime import date

from etl import changes, config, load_zoning

TREND_COLUMNS = [
    "month",
    "redfin_median_sale_price",
    "redfin_homes_sold",
    "redfin_median_dom",
    "redfin_active_listings",
    "redfin_new_listings",
    "redfin_pending_sales",
    "redfin_months_supply",
    "redfin_median_sale_price_psf",
    "redfin_sale_to_list_ratio",
    "redfin_pct_sold_above_list",
    "redfin_pct_price_drops",
    "redfin_pct_off_market_2wk",
    "zhvi",
    "zori",
]

ZIP_NAMES = {
    "70001": "Metairie",
    "70002": "Metairie",
    "70003": "Metairie",
    "70005": "Old Metairie",
    "70006": "Metairie",
    "70121": "Old Jefferson",
    "70123": "Harahan / River Ridge",
    "70112": "CBD / Tulane-Gravier",
    "70113": "Central City",
    "70114": "Algiers",
    "70115": "Uptown / Garden District",
    "70116": "Marigny / Tremé",
    "70117": "Bywater / Upper 9th",
    "70118": "Carrollton / Uptown",
    "70119": "Mid-City / Bayou St. John",
    "70122": "Gentilly",
    "70124": "Lakeview / Lakeshore",
    "70125": "Broadmoor / Gert Town",
    "70126": "Gentilly East",
    "70127": "New Orleans East",
    "70128": "New Orleans East",
    "70129": "Village de l'Est",
    "70130": "French Quarter / Lower Garden",
    "70131": "Algiers / English Turn",
}


def _rows(con, sql, params=()):
    cur = con.execute(sql, params)
    cols = [c[0] for c in cur.description]
    out = []
    for row in cur.fetchall():
        rec = {}
        for k, v in zip(cols, row, strict=True):
            if v is None:
                continue
            rec[k] = v.isoformat() if hasattr(v, "isoformat") else v
        out.append(rec)
    return out


def _table_exists(con, name):
    return (
        con.execute("SELECT COUNT(*) FROM information_schema.tables WHERE table_name = ?", [name]).fetchone()[
            0
        ]
        > 0
    )


def geo_name(geo_level: str, geo_id: str) -> str:
    if geo_level == "zip":
        return ZIP_NAMES.get(geo_id, f"ZIP {geo_id}")
    if geo_level == "county":
        return config.PARISHES[config.FIPS_TO_PARISH[geo_id]]["name"]
    return config.CBSA_NAME


def geos() -> list[dict]:
    """Every geography the app exposes, in display order."""
    out = [{"geo_level": "metro", "geo_id": config.CBSA_CODE, "name": config.CBSA_NAME, "parish": None}]
    for parish, meta in config.PARISHES.items():
        out.append({"geo_level": "county", "geo_id": meta["fips"], "name": meta["name"], "parish": parish})
        for z in config.ZIPS_BY_PARISH[parish]:
            out.append({"geo_level": "zip", "geo_id": z, "name": ZIP_NAMES.get(z, z), "parish": parish})
    return out


def trend(con, geo_level: str, geo_id: str) -> dict:
    cols = ", ".join(TREND_COLUMNS)
    series = _rows(
        con,
        f"SELECT {cols} FROM market_monthly WHERE geo_level = ? AND geo_id = ? ORDER BY month",
        [geo_level, geo_id],
    )
    return {"geo_level": geo_level, "geo_id": geo_id, "name": geo_name(geo_level, geo_id), "series": series}


def compare(con) -> dict:
    return {"geos": {g["geo_id"]: trend(con, g["geo_level"], g["geo_id"])["series"] for g in geos()}}


_SCORECARD_SQL = """
WITH m AS (
    SELECT geo_level, geo_id, month,
           redfin_median_sale_price AS price, redfin_homes_sold AS sold, redfin_median_dom AS dom,
           redfin_active_listings AS active, redfin_months_supply AS mos,
           redfin_median_sale_price_psf AS psf, redfin_sale_to_list_ratio AS stl,
           redfin_pct_price_drops AS drops, redfin_new_listings AS new_listings, zhvi, zori
    FROM market_monthly
),
latest AS (
    SELECT geo_level, geo_id, MAX(month) FILTER (WHERE price IS NOT NULL) AS price_month,
           MAX(month) FILTER (WHERE zhvi IS NOT NULL) AS zhvi_month,
           MAX(month) FILTER (WHERE zori IS NOT NULL) AS zori_month
    FROM m GROUP BY 1, 2
),
cur AS (
    SELECT l.geo_level, l.geo_id, l.price_month, l.zhvi_month, l.zori_month,
           p.price, p.sold, p.dom, p.active, p.mos, p.psf, p.stl, p.drops, p.new_listings,
           z.zhvi, r.zori
    FROM latest l
    LEFT JOIN m p ON p.geo_level = l.geo_level AND p.geo_id = l.geo_id AND p.month = l.price_month
    LEFT JOIN m z ON z.geo_level = l.geo_level AND z.geo_id = l.geo_id AND z.month = l.zhvi_month
    LEFT JOIN m r ON r.geo_level = l.geo_level AND r.geo_id = l.geo_id AND r.month = l.zori_month
),
prior AS (
    SELECT c.geo_level, c.geo_id,
           p.price AS price_yago, p.sold AS sold_yago, p.dom AS dom_yago, p.active AS active_yago,
           p.psf AS psf_yago, z.zhvi AS zhvi_yago, r.zori AS zori_yago
    FROM cur c
    LEFT JOIN m p ON p.geo_level = c.geo_level AND p.geo_id = c.geo_id
                 AND p.month = c.price_month - INTERVAL 12 MONTH
    LEFT JOIN m z ON z.geo_level = c.geo_level AND z.geo_id = c.geo_id
                 AND z.month = c.zhvi_month - INTERVAL 12 MONTH
    LEFT JOIN m r ON r.geo_level = c.geo_level AND r.geo_id = c.geo_id
                 AND r.month = c.zori_month - INTERVAL 12 MONTH
),
spark AS (
    SELECT geo_level, geo_id,
           list(price ORDER BY month)
               FILTER (WHERE price IS NOT NULL AND month >= current_date - INTERVAL 24 MONTH) AS spark_price,
           list(zhvi ORDER BY month)
               FILTER (WHERE zhvi IS NOT NULL AND month >= current_date - INTERVAL 24 MONTH) AS spark_zhvi,
           list(active ORDER BY month)
               FILTER (WHERE active IS NOT NULL AND month >= current_date - INTERVAL 24 MONTH) AS spark_active
    FROM m GROUP BY 1, 2
)
SELECT c.geo_level, c.geo_id, g.parish_fips, g.cbsa,
       c.price_month, c.zhvi_month, c.zori_month,
       c.price AS median_sale_price,
       CASE WHEN p.price_yago > 0 THEN (c.price / p.price_yago - 1) * 100 END AS price_yoy_pct,
       c.zhvi, CASE WHEN p.zhvi_yago > 0 THEN (c.zhvi / p.zhvi_yago - 1) * 100 END AS zhvi_yoy_pct,
       c.zori, CASE WHEN p.zori_yago > 0 THEN (c.zori / p.zori_yago - 1) * 100 END AS zori_yoy_pct,
       CASE WHEN c.zhvi > 0 AND c.zori > 0 THEN c.zori * 12.0 / c.zhvi * 100 END AS gross_yield_pct,
       c.sold AS homes_sold,
       CASE WHEN p.sold_yago > 0 THEN (c.sold / p.sold_yago - 1) * 100 END AS sold_yoy_pct,
       c.dom AS median_dom, c.dom - p.dom_yago AS dom_yoy_delta,
       c.active AS active_listings,
       CASE WHEN p.active_yago > 0 THEN (c.active / p.active_yago - 1) * 100 END AS active_yoy_pct,
       c.new_listings, c.mos AS months_supply, c.psf AS price_psf,
       CASE WHEN p.psf_yago > 0 THEN (c.psf / p.psf_yago - 1) * 100 END AS psf_yoy_pct,
       c.stl AS sale_to_list_ratio, c.drops AS pct_price_drops,
       s.spark_price, s.spark_zhvi, s.spark_active
FROM cur c
LEFT JOIN prior p USING (geo_level, geo_id)
LEFT JOIN spark s USING (geo_level, geo_id)
LEFT JOIN geo_dim g USING (geo_level, geo_id)
ORDER BY c.geo_level, c.geo_id
"""


def scorecard(con) -> dict:
    rows = _rows(con, _SCORECARD_SQL)
    parish_of = {g["geo_id"]: g["parish"] for g in geos()}
    for r in rows:
        r["name"] = geo_name(r["geo_level"], r["geo_id"])
        r["parish"] = parish_of.get(r["geo_id"])
        for k in ("spark_price", "spark_zhvi", "spark_active"):
            r[k] = [round(v) for v in (r.get(k) or [])]
        for k, v in list(r.items()):
            if isinstance(v, float):
                r[k] = round(v, 2)
    return {"rows": rows}


def macro_index(con) -> list[dict]:
    if not _table_exists(con, "macro_index"):
        return []
    return _rows(con, "SELECT * FROM macro_index WHERE date >= '2000-01-01' ORDER BY date")


def macro_snapshot(con) -> dict:
    """Latest per-series values as stored by the FRED loader (Houston macro.json shape)."""
    if not _table_exists(con, "macro_snapshot"):
        return {}
    row = con.execute("SELECT snapshot FROM macro_snapshot ORDER BY fetched_at DESC LIMIT 1").fetchone()
    return json.loads(row[0]) if row else {}


# Longest first so "OLD METAIRIE" wins over "METAIRIE". Only places this site covers: a Kenner
# or Chalmette suffix stays on, so a lookup there misses rather than opening a same-named street.
_PLACE_SUFFIXES = (
    "UNITED STATES OF AMERICA",
    "UNITED STATES",
    "OLD METAIRIE",
    "OLD JEFFERSON",
    "NEW ORLEANS",
    "RIVER RIDGE",
    "LOUISIANA",
    "METAIRIE",
    "HARAHAN",
    "USA",
    "LA",
)
# Whitespace is collapsed before this runs, so a single leading space is enough and avoids
# polynomial backtracking on a long run of spaces (CodeQL).
_ZIP_TAIL = re.compile(r" \d{5}(?:-\d{4})?$")


def strip_place_suffix(addr: str) -> str:
    """Drop a trailing city, state, ZIP or country, with or without commas. Leaves the street."""
    s = re.sub(r"\s+", " ", (addr or "").replace(";", " ").strip().upper())
    if not s:
        return s
    original = s
    for _ in range(6):
        before = s
        s = _ZIP_TAIL.sub("", s)
        for place in _PLACE_SUFFIXES:
            if s == place:
                break
            if s.endswith(f" {place}"):
                s = s[: -(len(place) + 1)].strip()
                break
        if s == before:
            break
    return s or original


def normalize_address(addr: str) -> str:
    addr = re.split(r"[,;]", addr, maxsplit=1)[0]  # tolerate "street, city, state zip"
    addr = strip_place_suffix(addr)  # and the same suffix typed without commas
    return re.sub(r"\s+", " ", addr.strip().upper())


def slugify(address: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", address.strip().lower()).strip("-")


_ORDINAL = re.compile(r"^(\d+)(st|nd|rd|th)$", re.IGNORECASE)


def _title_case_address(s: str) -> str:
    """str.title() capitalizes after every non-letter, so "2ND AVE" -> "2Nd Ave"; keep
    ordinal suffixes lowercase ("2nd Ave") since that's the only address-specific case
    naive title-casing gets wrong here."""
    words = []
    for w in s.split(" "):
        m = _ORDINAL.match(w)
        words.append(m.group(1) + m.group(2).lower() if m else w.title())
    return " ".join(words)


def full_address(parcel: dict) -> str:
    """Title-cased street, plus city/state/ZIP when the geocoded fields are known."""
    addr = _title_case_address(parcel.get("site_address") or parcel.get("site_address_norm") or "")
    city = parcel.get("city")
    zip_code = parcel.get("zip_code")
    if city and zip_code:
        return f"{addr}, {city}, LA {zip_code}"
    if city:
        return f"{addr}, {city}, LA"
    return addr


# ---------------------------------------------------------------------------
# Units: condos and apartments
# ---------------------------------------------------------------------------
# A unit can sit in the site address ("2600 BELLE CHASSE HWY #203", "1965 ... UNIT 179", "7015
# JEFFERSON HWY STE D"), trail the street as a bare token ("600 PORT OF NEW ORLEANS PL 11B", how
# parcel layers often write condos), or only appear in a condo's legal description ("PARK PLACE
# CONDO UNIT 108 PLUS AN UNDIV ..."). Same rules as frontend/src/api.js parseUnit.
_UNIT_WORD = re.compile(r"\s*(?:\b(?:UNIT|APT|APARTMENT|STE|SUITE|NO)\b\.?|#)\s*([A-Z0-9][A-Z0-9-]*)\s*$")
_STREET_TYPES = (
    "ST|AVE|AV|BLVD|BL|DR|RD|LN|PL|CT|WAY|HWY|PKWY|PKY|CIR|TER|ROW|SQ|WALK|LOOP|TRCE|PLZ|CV|EXPY|"
    "PT|XING|ALY|TRL|BND|PATH"
)
_BARE_UNIT = re.compile(rf"^(.*\b(?:{_STREET_TYPES})\b)\s+([A-Z]?\d+[A-Z]?(?:-\d*[A-Z]?)?)$")
_CONDO_WORD = re.compile(r"\bCONDO(?:MINIUM)?S?\b")  # not "CONDON", a surname
_CONDO_UNIT = re.compile(r"\b(?:UNIT|UN|SUITE|APT)\s*(?:NO\.?\s*)?#?\s*([A-Z0-9][A-Z0-9-]*)")


def _is_unit_token(t: str) -> bool:
    """A unit label has a digit ("11B", "203", "230C") or is a single letter ("D")."""
    return any(ch.isdigit() for ch in t) or (len(t) == 1 and t.isalpha())


def split_unit(address: str | None, legal: str | None = None) -> tuple[str | None, str | None]:
    """("714 FAIRFAX DR", "122") from an address and/or a condo legal description; the unit is
    None for a whole building or lot. Addresses are normalized (upper case, single spaces)."""
    addr = re.sub(r"\s+", " ", (address or "").strip().upper()) or None
    if addr:
        m = _UNIT_WORD.search(addr)
        if m and _is_unit_token(m.group(1)) and m.start() > 0:
            return addr[: m.start()].strip(), m.group(1)
        m = _BARE_UNIT.match(addr)
        if m and split_house_number(m.group(1)):
            return m.group(1), m.group(2)
    legal_u = (legal or "").upper()
    if _CONDO_WORD.search(legal_u):
        for m in _CONDO_UNIT.finditer(legal_u):
            if _is_unit_token(m.group(1)):
                return addr, m.group(1)
    return addr, None


# Written-out street types and directions, as the City's address list and people type them, to the
# tax roll's abbreviations ("417 South Solomon Street" -> "417 S SOLOMON ST"). Only the last word
# (the street type) and a direction right after the house number are touched, so a street named
# for one of these words ("100 COURT ST", "100 NORTH ST") keeps its name. Same table as
# frontend/src/api.js USPS_TYPES.
USPS_TYPES = {
    "STREET": "ST",
    "AVENUE": "AVE",
    "BOULEVARD": "BLVD",
    "DRIVE": "DR",
    "ROAD": "RD",
    "LANE": "LN",
    "PLACE": "PL",
    "COURT": "CT",
    "HIGHWAY": "HWY",
    "PARKWAY": "PKWY",
    "CIRCLE": "CIR",
    "TERRACE": "TER",
    "SQUARE": "SQ",
    "TRACE": "TRCE",
    "PLAZA": "PLZ",
    "COVE": "CV",
    "EXPRESSWAY": "EXPY",
    "POINT": "PT",
    "CROSSING": "XING",
    "ALLEY": "ALY",
    "TRAIL": "TRL",
    "BEND": "BND",
}
USPS_DIRECTIONS = {"NORTH": "N", "SOUTH": "S", "EAST": "E", "WEST": "W"}
USPS_WORDS = {
    "SAINT": "ST",
    "FIRST": "1ST",
    "SECOND": "2ND",
    "THIRD": "3RD",
    "FOURTH": "4TH",
    "FIFTH": "5TH",
    "SIXTH": "6TH",
    "SEVENTH": "7TH",
    "EIGHTH": "8TH",
    "NINTH": "9TH",
    "TENTH": "10TH",
    "ELEVENTH": "11TH",
    "TWELFTH": "12TH",
}


def _plain_letters(text: str) -> str:
    """Accents dropped ("Dupré" -> "Dupre"), including text that was decoded as Latin-1 when it
    was UTF-8 ("DuprÃ©", as some City files have it)."""
    try:
        text = text.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        pass
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()


def usps_style(address: str | None) -> str | None:
    """Upper-case street address in the tax roll's style: street type and direction abbreviated,
    a trailing direction moved up front ("5724 Louis Prima Drive West" -> "5724 W LOUIS PRIMA
    DR"), "Saint" and ordinal words shortened, periods, commas and accents dropped. For a street
    address only: a comma before the city would be dropped too."""
    text = _plain_letters(address or "").upper().replace(".", " ").replace(",", " ")
    words = re.sub(r"\s+", " ", text).strip().split(" ")
    if not words or not words[0]:
        return None
    numbered = words[0][:1].isdigit()
    if (
        numbered
        and len(words) >= 4
        and words[-1] in USPS_DIRECTIONS
        and words[-2] in {*USPS_TYPES, *USPS_TYPES.values()}
    ):
        words = [words[0], words[-1], *words[1:-1]]
    if len(words) >= 3 and words[-1] in USPS_TYPES:
        words[-1] = USPS_TYPES[words[-1]]
    if numbered and len(words) >= 4 and words[1] in USPS_DIRECTIONS:
        words[1] = USPS_DIRECTIONS[words[1]]
    if numbered:
        words = [words[0], *(USPS_WORDS.get(w, w) for w in words[1:])]
    return " ".join(words)


def unit_address(building_full: str, unit: str) -> str:
    """ "714 Fairfax Dr, Gretna, LA 70056" + "122" -> "714 Fairfax Dr Unit 122, Gretna, LA 70056"."""
    street, _, rest = building_full.partition(",")
    return f"{street} Unit {unit}" + (f",{rest}" if rest else "")


_HOUSE_NUMBER = re.compile(r"^(\d+)[A-Z]?(?:-\d+[A-Z]?)?\s+(.+)$")


def split_house_number(address: str) -> tuple[int, str] | None:
    """ "418 BONNABEL BLVD" -> (418, "BONNABEL BLVD"); None when there's no leading number."""
    m = _HOUSE_NUMBER.match((address or "").strip().upper())
    return (int(m.group(1)), m.group(2)) if m else None


def closest_on_street(entries: list, number: int, limit: int = 4) -> list:
    """Nearest house numbers first, the same side of the street (parity) winning ties.
    ``entries`` are [number, address, full] rows for one street. Keep in step with
    frontend/src/api.js closestOnStreet."""
    ranked = sorted(entries, key=lambda e: (abs(e[0] - number), (e[0] - number) % 2, e[0]))
    return [{"address": e[1], "full": e[2]} for e in ranked[:limit]]


# ---------------------------------------------------------------------------
# Assessment comparison: a parcel's assessed value against similar parcels
# ---------------------------------------------------------------------------
# "Similar" = same zoning code (or both unpublished) and the same improved/vacant status, so a
# house is never ranked against a vacant lot or a store. Two groups: the COMPARE_NEAREST closest
# similar parcels (no farther than COMPARE_RADIUS_M), and similar parcels in the same
# subdivision. The Assessor publishes no living area or condition for Jefferson, so these are
# value comparisons, not value per square foot.
COMPARE_RADIUS_M = 400
COMPARE_NEAREST = 50
COMPARE_MIN_PARCELS = 8
_COMPARE_CELL_DEG = 0.005  # grid for the neighbor join; 3x3 cells always cover the radius

_COMPARE_BASE = """
    SELECT parcel_id, lat, lng, assessed_val AS a, land_val AS l, bld_val AS b,
           coalesce(nullif(trim(zoning), ''), '?') AS z, coalesce(bld_val, 0) > 0 AS improved,
           nullif(trim(subdivision), '') AS s,
           floor(lat / {cell})::INT AS cy, floor(lng / {cell})::INT AS cx
    FROM parcel_market
    WHERE assessed_val > 0 AND lat IS NOT NULL AND lng IS NOT NULL
"""

# Aggregates over a "pairs" relation: one row per (parcel, comparable) with the parcel's own
# assessed value (xa) next to the comparable's assessed, land and building values (a, l, b).
_COMPARE_STATS = """
    SELECT parcel_id, count(*) AS n,
           quantile_cont(a, [0.1, 0.25, 0.5, 0.75, 0.9]) AS aq,
           quantile_cont(l, [0.25, 0.5, 0.75]) AS lq,
           quantile_cont(b, [0.25, 0.5, 0.75]) AS bq,
           avg(CASE WHEN a < xa THEN 1.0 WHEN a = xa THEN 0.5 ELSE 0.0 END) AS below,
           {extra}
    FROM pairs GROUP BY parcel_id HAVING count(*) >= {min_n}
"""
_DISTANCE_M = (
    "sqrt(power((y.lng - x.lng) * cos(radians(x.lat)) * 111320, 2) + power((y.lat - x.lat) * 111320, 2))"
)


def assessment_comparisons(con, parcel_id: str | None = None) -> dict[str, dict]:
    """{parcel_id: {"nearby": {...}, "subdivision": {...}, "zoning": ..., "improved": ...}} for every
    parcel (the static export) or one (the API). Groups under COMPARE_MIN_PARCELS are dropped."""
    if not _table_exists(con, "parcel_market"):
        return {}
    base = _COMPARE_BASE.format(cell=_COMPARE_CELL_DEG)
    only = "AND x.parcel_id = ?" if parcel_id else ""
    params = [parcel_id] if parcel_id else []
    similar = "y.z = x.z AND y.improved = x.improved AND y.parcel_id <> x.parcel_id"
    nearby = con.execute(
        f"""
        WITH p AS ({base}),
        offsets AS (SELECT * FROM range(-1, 2) dy(dy), range(-1, 2) dx(dx)),
        probe AS (SELECT x.*, x.cy + o.dy AS ny, x.cx + o.dx AS nx FROM p x, offsets o),
        pairs AS (
            SELECT x.parcel_id, x.a AS xa, y.a, y.l, y.b, {_DISTANCE_M} AS d
            FROM probe x JOIN p y ON y.cy = x.ny AND y.cx = x.nx AND {similar}
            WHERE {_DISTANCE_M} <= {COMPARE_RADIUS_M} {only}
            QUALIFY row_number() OVER (PARTITION BY x.parcel_id ORDER BY d) <= {COMPARE_NEAREST}
        )
        {_COMPARE_STATS.format(extra="max(d) AS reach", min_n=COMPARE_MIN_PARCELS)}
        """,
        params,
    ).fetchall()
    subdivision = con.execute(
        f"""
        WITH p AS ({base}),
        pairs AS (
            SELECT x.parcel_id, x.a AS xa, y.a, y.l, y.b, x.s
            FROM p x JOIN p y ON y.s = x.s AND {similar}
            WHERE x.s IS NOT NULL {only}
        )
        {_COMPARE_STATS.format(extra="any_value(s) AS s", min_n=COMPARE_MIN_PARCELS)}
        """,
        params,
    ).fetchall()
    where = "WHERE parcel_id = ?" if parcel_id else ""
    basis = {
        r[0]: {"zoning": None if r[1] == "?" else r[1], "improved": r[2]}
        for r in con.execute(
            f"WITH p AS ({base}) SELECT parcel_id, z, improved FROM p {where}", params
        ).fetchall()
    }

    def group(row) -> dict:
        _, n, aq, lq, bq, below = row[:6]
        return {
            "n": n,
            "below_pct": round(below * 100),
            "assessed": [round(v) for v in aq],  # p10, p25, median, p75, p90
            "land": [round(v) for v in lq] if lq and None not in lq else None,
            "building": [round(v) for v in bq] if bq and None not in bq else None,
        }

    out: dict[str, dict] = {}
    for row in nearby:
        out.setdefault(row[0], dict(basis.get(row[0], {})))["nearby"] = {
            **group(row),
            "reach_m": round(row[6]),
        }
    for row in subdivision:
        out.setdefault(row[0], dict(basis.get(row[0], {})))["subdivision"] = {**group(row), "name": row[6]}
    return out


# ---------------------------------------------------------------------------
# FloodLens: the one validated signal, a top-fifth flag inside FEMA A zones
# ---------------------------------------------------------------------------
FLOODLENS_TRACTS = config.ETL_DIR / "data" / "floodlens_tracts.geojson"


def floodlens_summary() -> dict | None:
    """The tract file's header: model, window, claim rates, pre-registered result."""
    if not FLOODLENS_TRACTS.exists():
        return None
    return json.loads(FLOODLENS_TRACTS.read_text()).get("floodlens")


def floodlens_flags(con, parcel_id: str | None = None) -> dict[str, dict]:
    """{parcel_id: {"quintile", "geoid"}} for parcels in an A zone whose lot center falls in a
    census tract FloodLens's backtest evaluated. A zones only: that's where the result held
    (see etl/build_floodlens_tracts.py). 2010 tract outlines win, as they did in the backtest."""
    if not FLOODLENS_TRACTS.exists() or not _table_exists(con, "parcel_market"):
        return {}
    try:
        con.execute("LOAD spatial")
    except Exception:  # noqa: BLE001 - not installed yet
        con.execute("INSTALL spatial")
        con.execute("LOAD spatial")
    only = "AND p.parcel_id = ?" if parcel_id else ""
    rows = con.execute(
        f"""
        WITH t AS (SELECT geoid, vintage, quintile, geom FROM ST_Read(?)),
        hits AS (
            SELECT p.parcel_id, t.geoid, t.quintile,
                   row_number() OVER (PARTITION BY p.parcel_id ORDER BY t.vintage) AS pick
            FROM parcel_market p JOIN t ON ST_Contains(t.geom, ST_Point(p.lng, p.lat))
            WHERE upper(p.flood_zone) LIKE 'A%' AND p.lat IS NOT NULL AND p.lng IS NOT NULL {only}
        )
        SELECT parcel_id, geoid, quintile FROM hits WHERE pick = 1
        """,
        [str(FLOODLENS_TRACTS), *([parcel_id] if parcel_id else [])],
    ).fetchall()
    return {pid: {"quintile": int(q), "geoid": geoid} for pid, geoid, q in rows}


def lookup_miss_message(street: str, has_nearby: bool) -> str:
    """Shared wording with frontend/src/api.js for an address with no record."""
    if has_nearby:
        return (
            f'No Assessor record for "{street}". The Assessor files some homes under a neighboring '
            "number or with no street address. Closest on this street:"
        )
    return (
        f'No Assessor record matches "{street}". Pick an address from the suggestions as you type, '
        "or check the spelling and street type (Rd, St, Ave, Dr)."
    )


def street_index(by_street: dict[str, list]) -> list[list]:
    """{street: [[number, address, full], ...]} -> [[slug, display name, parcels, cities, street]]
    for street-name search, busiest street first. Shared by the API and the static export."""
    out = []
    for street, entries in by_street.items():
        fulls = [e[2] for e in entries if e[2]]
        display = re.sub(r"^\S+\s+", "", fulls[0].split(",")[0]) if fulls else street.title()
        cities = sorted({f.split(",")[1].strip() for f in fulls if f.count(",") >= 2})
        out.append([slugify(street), display, len(entries), ", ".join(cities), street])
    return sorted(out, key=lambda r: (-r[2], r[0]))


def streets(con) -> list[list]:
    """The street index for the API (the static export writes the same list to streets.json)."""
    by_street: dict[str, list] = {}
    for r in _rows(con, "SELECT site_address, site_address_norm, city, zip_code FROM parcel_market"):
        parts = split_house_number(r["site_address_norm"] or "")
        if parts:
            by_street.setdefault(parts[1], []).append([parts[0], r["site_address_norm"], full_address(r)])
    return street_index(by_street)


def street_entries(con, street: str) -> list:
    """[number, address, full] for every parcel on one street (the API's street lookup)."""
    rows = _rows(
        con,
        """SELECT site_address, site_address_norm, city, zip_code FROM parcel_market
           WHERE site_address_norm LIKE ?""",
        [f"% {street}"],
    )
    out = []
    for r in rows:
        parts = split_house_number(r["site_address_norm"])
        if parts and parts[1] == street:
            out.append([parts[0], r["site_address_norm"], full_address(r)])
    return out


def nearby_entry(parcel: dict) -> list:
    """One nearby home, compact for the map: [street as displayed, lookup key, lat, lng,
    assessed value, qualified sale price, flood zone]. Shared by the API and the static export."""
    sale = parcel.get("last_sale_price")
    qualified_sale = sale if sale and sale > 0 and parcel.get("last_sale_qualified") is True else None
    return [
        full_address(parcel).split(",")[0],
        parcel["site_address_norm"],
        round(parcel["lat"], 5),
        round(parcel["lng"], 5),
        parcel.get("assessed_val"),
        qualified_sale,
        parcel.get("flood_zone"),
    ]


def nearby(con, lat: float, lng: float, radius_m: float = 400) -> list[list]:
    """Parcels in the bounding box around a point; the client sorts by distance and trims."""
    dlat = radius_m / 111_320
    dlng = radius_m / (111_320 * math.cos(math.radians(lat)))
    rows = _rows(
        con,
        """SELECT site_address, site_address_norm, city, zip_code, lat, lng, assessed_val,
                  last_sale_price, last_sale_qualified, flood_zone
           FROM parcel_market
           WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ? AND site_address_norm IS NOT NULL""",
        [lat - dlat, lat + dlat, lng - dlng, lng + dlng],
    )
    return [nearby_entry(r) for r in rows]


_PARCEL_QUERY = re.compile(r"^(?:PARCEL#?)?(\d{7,}[A-Z]{0,2})$")  # Jefferson sub-parcels end in A, B...


def parcel_query(q: str) -> str | None:
    """A parcel number typed as a search ("0820015268", "Parcel 0820008042A"), else None.
    House numbers top out at 5 digits, so 7+ digits is always a parcel. Same rule as
    frontend/src/api.js parcelQuery."""
    m = _PARCEL_QUERY.match(re.sub(r"[\s-]", "", normalize_address(q or "")))
    return m.group(1) if m else None


def full_address_or_none(parcel: dict) -> str | None:
    """full_address, or None for a parcel the Assessor lists with no street address."""
    return full_address(parcel) if (parcel.get("site_address_norm") or "").strip() else None


def property_lookup(con, address: str) -> dict | None:
    pid = parcel_query(address)
    if pid:
        rows = _rows(
            con, "SELECT * FROM parcel_market WHERE parcel_id = ? OR tax_bill_number = ? LIMIT 1", [pid, pid]
        )
        return _property_payload(con, rows[0]) if rows else None
    raw = normalize_address(address) or ""
    needle = usps_style(raw) or ""
    rows = _rows(con, "SELECT * FROM parcel_market WHERE site_address_norm = ? LIMIT 1", [needle])
    # The roll sometimes keeps a spelled-out form the query normalizer rewrites
    # ("130 EAST POINT CT" -> "130 E POINT CT", "10 OAK ALLEY" -> "10 OAK ALY").
    if not rows and raw and raw != needle:
        rows = _rows(con, "SELECT * FROM parcel_market WHERE site_address_norm = ? LIMIT 1", [raw])
    if not rows:
        alias = _on_lot_of(con, needle) or (_on_lot_of(con, raw) if raw != needle else None)
        if alias:
            return alias
    if not rows:
        rows = _rows(
            con,
            "SELECT * FROM parcel_market WHERE site_address_norm LIKE ? ORDER BY site_address_norm LIMIT 1",
            [f"{needle}%"],
        )
    if not rows and raw and raw != needle:
        rows = _rows(
            con,
            "SELECT * FROM parcel_market WHERE site_address_norm LIKE ? ORDER BY site_address_norm LIMIT 1",
            [f"{raw}%"],
        )
    if not rows:
        rows = _rows(
            con,
            "SELECT * FROM parcel_market WHERE site_address_norm LIKE ? ORDER BY site_address_norm LIMIT 1",
            [f"%{needle}%"],
        )
    if not rows:
        return None
    return _property_payload(con, rows[0])


def _on_lot_of(con, needle: str) -> dict | None:
    """An address the roll files under another one (the City's address points, etl/
    load_address_points.py): the record on its lot, with a notice saying so. Same rule as the
    static export: only a lot with one roll address."""
    if not (_table_exists(con, "address_points") and _table_exists(con, "assessor_parcels_raw")):
        return None
    rows = _rows(
        con,
        """WITH lots AS (
               SELECT DISTINCT parish, parcel_id,
                      coalesce(json_extract_string(payload, '$.lot_id'), parcel_id) AS lot_id
               FROM assessor_parcels_raw
           )
           SELECT m.* FROM address_points a
           JOIN lots l ON l.parish = a.parish AND l.lot_id = a.lot_id
           JOIN parcel_market m ON m.parish = l.parish AND m.parcel_id = l.parcel_id
           WHERE a.address = ? AND m.site_address_norm IS NOT NULL
           ORDER BY m.parcel_id""",
        [split_unit(needle)[0]],
    )
    if not rows or len({r["site_address_norm"] for r in rows}) != 1:
        return None
    payload = _property_payload(con, rows[0])
    asked = _title_case_address(needle)
    filed = _title_case_address(rows[0]["site_address_norm"])
    payload["notice"] = (
        f"{asked} is on the same lot as {filed}, the address the Assessor's roll files it under."
    )
    # The reader searched this street; the roll files the lot under `filed`. The page keeps both.
    payload["asked"] = asked
    return payload


def _property_payload(con, parcel: dict) -> dict:
    parcel["full_address"] = full_address_or_none(parcel)
    comparison = assessment_comparisons(con, parcel["parcel_id"]).get(parcel["parcel_id"])
    floodlens = floodlens_flags(con, parcel["parcel_id"]).get(parcel["parcel_id"])
    history = _rows(
        con,
        """SELECT tax_year, land_val, bld_val, tot_mkt_val, assessed_val, homestead_exempt_val, taxable_val
           FROM assessed_value_history WHERE parish = ? AND parcel_id = ? ORDER BY tax_year""",
        [parcel["parish"], parcel["parcel_id"]],
    )
    parcel.pop("assessed_value_history", None)
    payload = {
        "parcel": parcel,
        "value_history": history,
        "valuation": implied_valuation(con, parcel),
        "comparison": comparison,
        "floodlens": floodlens,
    }
    moved = changes.by_parcel(con, parcel=(parcel["parish"], parcel["parcel_id"])).get(
        (parcel["parish"], parcel["parcel_id"])
    )
    if moved:
        payload["changes"] = moved
        payload["changes_since"] = changes.first_tracked(con)
    city = city_records(con, parcel)
    if city:
        payload["city"] = city
    key = (parcel["parish"], parcel["parcel_id"])
    zoned = load_zoning.by_parcel(con, key).get(key)
    if zoned:
        payload["zoning"] = zoned
    from etl import load_buildings  # its City records helpers import this module

    structure = load_buildings.by_parcel(con, key).get(key)
    if structure:
        payload["structure"] = structure
    return payload


def city_records(con, parcel: dict) -> dict | None:
    """An Orleans parcel's permits, code-enforcement cases and short-term rental licenses
    (etl/load_city_records.py), as the export writes them."""
    if parcel.get("parish") != "orleans" or not _table_exists(con, "assessor_parcels_raw"):
        return None
    from etl import load_city_records  # imports this module

    key = ("orleans", parcel["parcel_id"])
    row = con.execute(
        """SELECT json_extract_string(payload, '$.lot_id') FROM assessor_parcels_raw
           WHERE parish = 'orleans' AND parcel_id = ? LIMIT 1""",
        [parcel["parcel_id"]],
    ).fetchone()
    lot = (row and row[0]) or parcel["parcel_id"]
    found = load_city_records.by_parcel(con, [parcel], {key: lot}).get(key)
    if found:
        found["as_of"] = load_city_records.as_of(con)
    return found


def implied_valuation(con, parcel: dict) -> dict | None:
    """Indicative value from the ZIP's Redfin median $/sqft, ranged by the last 12 months of $/sqft.

    There is no MLS leg for New Orleans, so this stands in for the Houston comps model until one
    exists. It is a market-level indicator scaled to the home's size, not a comps-based estimate.
    """
    sqft = parcel.get("building_area")
    zip_code = parcel.get("zip_code")
    if not sqft or not zip_code:
        return None
    row = con.execute(
        """SELECT quantile_cont(redfin_median_sale_price_psf, 0.25), median(redfin_median_sale_price_psf),
                  quantile_cont(redfin_median_sale_price_psf, 0.75), COUNT(*), MAX(month)
           FROM market_monthly WHERE geo_level = 'zip' AND geo_id = ?
             AND redfin_median_sale_price_psf IS NOT NULL
             AND month >= (SELECT MAX(month) FROM market_monthly WHERE geo_level='zip' AND geo_id = ?
                           AND redfin_median_sale_price_psf IS NOT NULL) - INTERVAL 12 MONTH""",
        [zip_code, zip_code],
    ).fetchone()
    if not row or row[1] is None:
        return None
    p25, p50, p75, n, as_of = row
    return {
        "method": "ZIP median $/sqft (Redfin), 12-month range",
        "sqft_used": round(sqft),
        "ppsf_low": round(p25),
        "ppsf_mid": round(p50),
        "ppsf_high": round(p75),
        "est_low": round(p25 * sqft),
        "est_mid": round(p50 * sqft),
        "est_high": round(p75 * sqft),
        "months_used": n,
        "as_of": as_of.isoformat() if hasattr(as_of, "isoformat") else str(as_of),
    }


def parcel_label(parcel: dict) -> str:
    """How a parcel reads in a parcel-number suggestion."""
    return full_address_or_none(parcel) or " · ".join(
        ["No street address", *filter(None, [parcel.get("city")])]
    )


def suggest(con, q: str, limit: int = 8) -> list[dict]:
    """Address suggestions, each carrying the search key (address) and a display string (full).
    A parcel number (7+ digits) suggests parcels by number instead."""
    pid = parcel_query(q)
    if pid:
        rows = _rows(
            con,
            """SELECT parcel_id, tax_bill_number, site_address, site_address_norm, city, zip_code
               FROM parcel_market WHERE parcel_id LIKE ? OR tax_bill_number LIKE ?
               ORDER BY parcel_id LIMIT ?""",
            [f"{pid}%", f"{pid}%", limit],
        )
        out = []
        for r in rows:
            # Tax bill numbers find a parcel too (Orleans bills are numbered apart from parcels).
            by_bill = not r["parcel_id"].startswith(pid)
            number = r["tax_bill_number"] if by_bill else r["parcel_id"]
            out.append(
                {
                    "address": number,
                    "full": f"{'Tax bill' if by_bill else 'Parcel'} {number} · {parcel_label(r)}",
                }
            )
        return out
    raw = normalize_address(q)
    needle = usps_style(raw) or raw
    if len(needle) < 3:
        return []
    starts = _rows(
        con,
        "SELECT site_address_norm, city, zip_code FROM parcel_market "
        "WHERE site_address_norm LIKE ? ORDER BY 1 LIMIT ?",
        [f"{needle}%", limit],
    )
    if len(starts) < limit and raw != needle:
        extra = _rows(
            con,
            "SELECT site_address_norm, city, zip_code FROM parcel_market "
            "WHERE site_address_norm LIKE ? ORDER BY 1 LIMIT ?",
            [f"{raw}%", limit],
        )
        seen = {r["site_address_norm"] for r in starts}
        starts.extend(r for r in extra if r["site_address_norm"] not in seen)
        starts = starts[:limit]
    contains = (
        []
        if len(starts) >= limit
        else _rows(
            con,
            "SELECT site_address_norm, city, zip_code FROM parcel_market "
            "WHERE site_address_norm LIKE ? AND site_address_norm NOT LIKE ? ORDER BY 1 LIMIT ?",
            [f"%{needle}%", f"{needle}%", limit - len(starts)],
        )
    )
    return [{"address": r["site_address_norm"], "full": full_address(r)} for r in starts + contains]


def ownership_costs(con) -> dict:
    """Per-ZIP inputs for the monthly cost of owning: property tax rates (ACS) and flood
    insurance cost quartiles by zone group (NFIP). See etl/load_costs.py."""
    zips: dict = {}
    if _table_exists(con, "zip_tax_rate"):
        cols = {c[0] for c in con.execute("DESCRIBE zip_tax_rate").fetchall()}
        sql = (
            "SELECT zip, acs_year, effective_rate, full_rate, median_tax_paid FROM zip_tax_rate"
            if "full_rate" in cols  # added after the table first shipped
            else "SELECT zip, acs_year, effective_rate, NULL AS full_rate, median_tax_paid FROM zip_tax_rate"
        )
        for r in _rows(con, sql):
            zips.setdefault(r["zip"], {})["tax"] = {
                "acs_year": r["acs_year"],
                "effective_rate": round(r["effective_rate"], 6),
                "full_rate": round(r["full_rate"], 6) if r.get("full_rate") is not None else None,
                "median_tax_paid": r.get("median_tax_paid"),
            }
    if _table_exists(con, "zip_flood_cost"):
        for r in _rows(con, "SELECT zip, zone_group, policies, p25, median, p75 FROM zip_flood_cost"):
            zips.setdefault(r["zip"], {}).setdefault("flood", {})[r["zone_group"]] = {
                "policies": r["policies"],
                "p25": round(r["p25"]),
                "median": round(r["median"]),
                "p75": round(r["p75"]),
            }
    # How much of each ZIP the FEMA map puts in a high-risk zone (A or V): properties with a zone,
    # and how many of those are in one. For the Rank ZIPs page's flood criterion.
    if _table_exists(con, "parcel_market"):
        cols = {c[0] for c in con.execute("DESCRIBE parcel_market").fetchall()}
        if {"zip_code", "flood_zone", "flood_sfha"} <= cols:
            sql = (
                "SELECT zip_code AS zip, COUNT(*) AS zoned, COUNT(*) FILTER (WHERE flood_sfha) AS sfha "
                "FROM parcel_market WHERE flood_zone IS NOT NULL AND zip_code IS NOT NULL GROUP BY zip_code"
            )
            for r in _rows(con, sql):
                if r["zip"] in zips:
                    zips[r["zip"]]["zones"] = {"properties": r["zoned"], "sfha": r["sfha"]}
    return {"homestead_exempt_value": config.HOMESTEAD_EXEMPT_VALUE, "zips": zips}


def meta(con) -> dict:
    """Freshness per source plus the geography list; drives the snapshot badge and status panel."""

    def one(sql):
        try:
            v = con.execute(sql).fetchone()
            return v[0] if v else None
        except Exception:  # noqa: BLE001 - a missing table just means "not loaded yet"
            return None

    def iso(v):
        return v.isoformat() if hasattr(v, "isoformat") else v

    sources = {
        "redfin": {
            "rows": one("SELECT COUNT(*) FROM redfin_market"),
            "latest_period": iso(one("SELECT MAX(period_begin) FROM redfin_market")),
            "source_updated": iso(one("SELECT MAX(source_last_updated) FROM redfin_market")),
        },
        "zillow": {
            "rows": one("SELECT COUNT(*) FROM zillow_index"),
            "latest_month": iso(one("SELECT MAX(month) FROM zillow_index")),
        },
        "fred": {
            "rows": one("SELECT COUNT(*) FROM fred_series"),
            "latest_date": iso(one("SELECT MAX(date) FROM fred_series")),
            "fetched_at": iso(one("SELECT MAX(fetched_at) FROM fred_series")),
        },
        "flood": {
            "parcels": one("SELECT COUNT(*) FROM parcel_flood"),
            "pulled_at": iso(one("SELECT MAX(nfhl_pulled_at) FROM parcel_flood")),
            "status": one("SELECT status FROM source_status WHERE source = 'flood'"),
            "status_detail": one("SELECT detail FROM source_status WHERE source = 'flood'"),
        },
        "costs": {
            "tax_acs_year": one("SELECT MAX(acs_year) FROM zip_tax_rate"),
            "flood_period_start": iso(one("SELECT MIN(period_start) FROM zip_flood_cost")),
            "flood_period_end": iso(one("SELECT MAX(period_end) FROM zip_flood_cost")),
            "flood_pulled_at": iso(one("SELECT MAX(pulled_at) FROM zip_flood_cost")),
        },
        "assessor": {
            "parcels": one("SELECT COUNT(*) FROM assessor_parcels"),
            "geocoded": one("SELECT COUNT(*) FROM assessor_parcels WHERE zip_code IS NOT NULL"),
            "fetched_at": iso(one("SELECT MAX(fetched_at) FROM assessor_parcels")),
            "by_parish": {
                r[0]: r[1]
                for r in (
                    con.execute("SELECT parish, COUNT(*) FROM assessor_parcels GROUP BY 1").fetchall()
                    if _table_exists(con, "assessor_parcels")
                    else []
                )
            },
            "fetched_by_parish": {
                r[0]: iso(r[1])
                for r in (
                    con.execute("SELECT parish, MAX(fetched_at) FROM assessor_parcels GROUP BY 1").fetchall()
                    if _table_exists(con, "assessor_parcels")
                    else []
                )
            },
            # e.g. {"orleans": "bulk:socrata"} while the City's ParcelSearch layer is down
            "source_by_parish": {
                r[0]: r[1]
                for r in (
                    con.execute("SELECT parish, max(source_kind) FROM assessor_parcels GROUP BY 1").fetchall()
                    if _table_exists(con, "assessor_parcels")
                    else []
                )
            },
        },
    }
    return {
        "generated": date.today().isoformat(),
        "sources": sources,
        "geos": geos(),
        "property_count": sources["assessor"]["parcels"] or 0,
        "refresh_windows": {p: m["refresh_window"] for p, m in config.PARISHES.items()},
        "floodlens": floodlens_summary(),
    }
