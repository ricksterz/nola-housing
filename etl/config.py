"""Pipeline configuration for the New Orleans–Metairie property + market ETL.

This is the second pipeline config alongside the Houston job (HCAD + Redfin +
Zillow + FRED). Everything geography-specific lives here so the loaders stay
generic: parishes (Louisiana's counties), their FIPS codes, the CBSA, the target
ZIPs, the FRED series, and the public feed URLs.

Normalized join keys used across every table:
    geo_level  in ('zip', 'county', 'metro')
    geo_id     = 5-digit ZIP | 5-digit county FIPS | 5-digit CBSA code
"""

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ETL_DIR = ROOT / "etl"
RAW_DIR = Path(os.environ.get("NOLA_RAW_DIR", ETL_DIR / "raw"))
DB_PATH = Path(os.environ.get("NOLA_DB_PATH", ETL_DIR / "nola_housing.duckdb"))

# The database isn't in git; it's an asset on this repo's `data` release (etl/db_store.py).
DB_REPO = os.environ.get("GITHUB_REPOSITORY", "ricksterz/nola-housing")
DB_RELEASE_TAG = "data"
DB_ASSET = "nola_housing.duckdb"
DB_PREVIOUS_ASSET = "nola_housing.previous.duckdb"
GITHUB_API = "https://api.github.com"
GITHUB_UPLOADS = "https://uploads.github.com"

# ---------------------------------------------------------------------------
# Geography
# ---------------------------------------------------------------------------
CBSA_CODE = "35380"
CBSA_NAME = "New Orleans-Metairie, LA"
STATE_FIPS = "22"

PARISHES = {
    "jefferson": {
        "name": "Jefferson Parish",
        "fips": "22051",
        "assessor": "Jefferson Parish Assessor",
        "assessor_url": "https://www.jpassessor.net/",
        # Louisiana rolls are open for public inspection for 15 days between
        # Aug 15 and Sep 15 (La. R.S. 47:1992); Jefferson certifies annually
        # after that, so the annual pull runs in late September.
        "refresh_window": {"start": "08-15", "end": "09-30"},
    },
    "orleans": {
        "name": "Orleans Parish",
        "fips": "22071",
        "assessor": "Orleans Parish Assessor",
        "assessor_url": "https://nolaassessor.com/",
        # Orleans is the statutory exception: rolls open Jul 15 – Aug 15.
        "refresh_window": {"start": "07-15", "end": "08-15"},
    },
}
PARISH_FIPS = {k: v["fips"] for k, v in PARISHES.items()}
FIPS_TO_PARISH = {v["fips"]: k for k, v in PARISHES.items()}

# Redfin spells county regions as "<Name> Parish, LA"; Zillow as "<Name> Parish".
REDFIN_COUNTY_REGIONS = {f"{v['name']}, LA": v["fips"] for v in PARISHES.values()}
ZILLOW_COUNTY_NAMES = {v["name"]: v["fips"] for v in PARISHES.values()}

# Target ZIPs. Metairie / Old Metairie (Jefferson) and New Orleans proper (Orleans).
# 70121 (Old Jefferson) and 70123 (Harahan/River Ridge) border Old Metairie and
# are Jefferson Parish; keep them so Redfin/Zillow ZIP series cover the whole
# east-bank Jefferson corridor the comps app cares about.
ZIPS_BY_PARISH = {
    "jefferson": (
        "70001",  # Metairie
        "70002",  # Metairie
        "70003",  # Metairie
        "70005",  # Old Metairie
        "70006",  # Metairie
        "70121",  # Old Jefferson
        "70123",  # Harahan / River Ridge
    ),
    "orleans": (
        "70112",
        "70113",
        "70114",
        "70115",
        "70116",
        "70117",
        "70118",
        "70119",
        "70122",
        "70124",
        "70125",
        "70126",
        "70127",
        "70128",
        "70129",
        "70130",
        "70131",
    ),
}
ZIPS = tuple(z for zips in ZIPS_BY_PARISH.values() for z in zips)
ZIP_TO_PARISH_FIPS = {z: PARISH_FIPS[p] for p, zips in ZIPS_BY_PARISH.items() for z in zips}

# USPS preferred city name per ZIP — for composing a mailing-style full address
# (distinct from ZIP_NAMES in backend/queries.py, which uses neighborhood
# names like "Old Metairie" for display, not what USPS expects as the city).
ZIP_CITY = {
    "70001": "Metairie",
    "70002": "Metairie",
    "70003": "Metairie",
    "70005": "Metairie",
    "70006": "Metairie",
    "70121": "Metairie",
    "70123": "Harahan",
    **{z: "New Orleans" for z in ZIPS_BY_PARISH["orleans"]},
}

# Trimmed ZCTA boundaries (derived from Census TIGER via OpenDataDE's public
# per-state GeoJSON mirror), filtered to just the ZIPs above — used to backfill
# zip_code/city from a parcel's lat/lng when the assessor source doesn't carry
# them (e.g. Jefferson's PAO layer never populates ZIP). See etl/geocode.py.
ZIP_BOUNDARIES_PATH = ETL_DIR / "data" / "zip_boundaries.geojson"

# FEMA National Flood Hazard Layer: effective flood hazard zones (etl/load_flood.py, monthly).
# Polygons are fetched per parish by DFIRM ID prefix (state + county FIPS) and simplified
# server-side — at full detail Jefferson alone is ~580 MB; at ~1.1 m tolerance it's ~47 MB.
NFHL_ZONES_URL = os.environ.get(
    "NFHL_ZONES_URL", "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28"
)
NFHL_DFIRM_PREFIX = {parish: meta["fips"] for parish, meta in PARISHES.items()}
NFHL_SIMPLIFY_DEGREES = 0.00001
NFHL_PAGE_SIZE = 1000

# Ownership-cost inputs (etl/load_costs.py, monthly with the market refresh).
# ACS 5-year table-based summary files are keyless (the Census API now requires a key); they're
# national files of ~15–40 MB, so they're only downloaded when a newer vintage is published.
ACS_TABLE_URL = os.environ.get(
    "ACS_TABLE_URL",
    "https://www2.census.gov/programs-surveys/acs/summary_file/{year}/table-based-SF/data/5YRData/"
    "acsdt5y{year}-{table}.dat",
)
# OpenFEMA's NFIP Redacted Policies v3 (records under "NfipPolicies"). It replaced FIMA NFIP Redacted
# Policies v2 (FimaNfipPolicies), which FEMA removed after Oct 15, 2026; the fields used here kept
# their names and codes.
NFIP_POLICIES_URL = os.environ.get("NFIP_POLICIES_URL", "https://www.fema.gov/api/open/v3/NfipPolicies")
NFIP_LOOKBACK_DAYS = 365
# v3 answers a ZIP's 1,000 records in ~25 s; asked for 5,000 or 10,000 it runs past its own limit
# and returns an empty 200 (Dec 2026), so pages stay small and the wait is long.
NFIP_PAGE_SIZE = 1000
NFIP_TIMEOUT_SECONDS = 120
# A page that fails is asked again (at a new address, see load_costs._policy_page) after 15, 30, 60,
# 120 and 240 s: about 8 minutes before a refresh gives up and keeps its previous rows.
NFIP_PAGE_ATTEMPTS = 6
NFIP_RETRY_SECONDS = 15
# Louisiana homestead exemption: the first $7,500 of assessed value, i.e. $75,000 of market value
# at the 10% residential assessment ratio (La. Const. art. VII, sec. 20).
HOMESTEAD_EXEMPT_VALUE = 75_000
NFIP_MIN_POLICIES = 20  # don't publish a ZIP/zone median from fewer policies than this

# ---------------------------------------------------------------------------
# Redfin Data Center (public S3 bucket, not a scrape). Same feeds the Houston
# job uses; the *.tsv000.gz objects are the current names of the TSV trackers.
# ---------------------------------------------------------------------------
REDFIN_BASE = "https://redfin-public-data.s3-us-west-2.amazonaws.com/redfin_market_tracker/"
REDFIN_SOURCES = {
    "county": os.environ.get("REDFIN_COUNTY_SOURCE", REDFIN_BASE + "county_market_tracker.tsv000.gz"),
    "metro": os.environ.get("REDFIN_METRO_SOURCE", REDFIN_BASE + "redfin_metro_market_tracker.tsv000.gz"),
    "zip": os.environ.get("REDFIN_ZIP_SOURCE", REDFIN_BASE + "zip_code_market_tracker.tsv000.gz"),
}
REDFIN_METRO_REGION_PREFIX = "New Orleans"  # Redfin: "New Orleans, LA metro area"

# ---------------------------------------------------------------------------
# Zillow Research (zillow.com/research/data)
# ---------------------------------------------------------------------------
ZILLOW_BASE = "https://files.zillowstatic.com/research/public_csvs/"
ZILLOW_FILES = {
    # (index, geo_level) -> file name
    ("zhvi", "metro"): "zhvi/Metro_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv",
    ("zhvi", "county"): "zhvi/County_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv",
    ("zhvi", "zip"): "zhvi/Zip_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv",
    ("zori", "metro"): "zori/Metro_zori_uc_sfrcondomfr_sm_month.csv",
    ("zori", "county"): "zori/County_zori_uc_sfrcondomfr_sm_month.csv",
    ("zori", "zip"): "zori/Zip_zori_uc_sfrcondomfr_sm_month.csv",
}
ZILLOW_METRO_REGION_NAME = "New Orleans, LA"  # RegionType 'msa' in the Metro files


def zillow_source(index: str, geo_level: str) -> str:
    """Public URL for a Zillow file, or a local path when ZILLOW_SOURCE_DIR is set."""
    rel = ZILLOW_FILES[(index, geo_level)]
    local_dir = os.environ.get("ZILLOW_SOURCE_DIR")
    if local_dir:
        return str(Path(local_dir) / Path(rel).name)
    return ZILLOW_BASE + rel


# ---------------------------------------------------------------------------
# FRED — Louisiana equivalents of the Houston (CBSA 26420) series.
# ---------------------------------------------------------------------------
FRED_SERIES = {
    # key -> (series_id, geo_level, geo_id, frequency)
    "mortgage_rate_30yr": ("MORTGAGE30US", "national", "US", "weekly"),
    "nola_metro_hpi": ("ATNHPIUS35380Q", "metro", CBSA_CODE, "quarterly"),
    "jefferson_hpi": ("ATNHPIUS22051A", "county", "22051", "annual"),
    "orleans_hpi": ("ATNHPIUS22071A", "county", "22071", "annual"),
    # Realtor.com market series for the MSA, same family the Houston macro header uses.
    "nola_median_list_price": ("MEDLISPRI35380", "metro", CBSA_CODE, "monthly"),
    "nola_active_listings": ("ACTLISCOU35380", "metro", CBSA_CODE, "monthly"),
    "nola_new_listings": ("NEWLISCOU35380", "metro", CBSA_CODE, "monthly"),
    "nola_price_reduced": ("PRIREDCOU35380", "metro", CBSA_CODE, "monthly"),
    "nola_median_dom": ("MEDDAYONMAR35380", "metro", CBSA_CODE, "monthly"),
    "nola_list_price_sqft": ("MEDLISPRIPERSQUFEE35380", "metro", CBSA_CODE, "monthly"),
}
FRED_OBSERVATION_START = "1990-01-01"

# ---------------------------------------------------------------------------
# Assessor leg. Neither parish has a confirmed bulk export, so each parish has
# (1) candidate official bulk endpoints that are probed first and (2) a search
# UI fallback that is batch-pulled under strict rate limits. Endpoints are
# overridable via env so they can be corrected without a code change once
# confirmed against the live sites.
# ---------------------------------------------------------------------------
ASSESSOR_CONTACT = os.environ.get("ASSESSOR_CONTACT", "")
ASSESSOR_USER_AGENT = (
    "nola-housing-etl/0.1 (+https://github.com/ricksterz/nola-housing"
    + (f"; {ASSESSOR_CONTACT}" if ASSESSOR_CONTACT else "")
    + ")"
)
# Polite defaults: ~1 request every 3 s, a daily budget, and a per-run cap so a
# full-parish batch is spread across the refresh window instead of hammering.
ASSESSOR_MIN_INTERVAL_SECONDS = float(os.environ.get("ASSESSOR_MIN_INTERVAL_SECONDS", "3.0"))
# Jefferson's street overlay talks to jpassessor.net HTML search, which answers in well under a
# second. 1 s between those requests keeps the monthly refresh inside one Actions run without
# changing the 3 s pace used for GIS and the other assessor sources.
JEFFERSON_OVERLAY_MIN_INTERVAL_SECONDS = float(
    os.environ.get("JEFFERSON_OVERLAY_MIN_INTERVAL_SECONDS", "1.0")
)
ASSESSOR_MAX_REQUESTS_PER_RUN = int(os.environ.get("ASSESSOR_MAX_REQUESTS_PER_RUN", "20000"))
ASSESSOR_TIMEOUT_SECONDS = 30
# Wall-clock budget for one parish's HTTP work (minutes). The refresh step's own timeout is 320
# minutes; stopping the pull at 280 leaves room for the graceful exit (warn, save the raw landing
# zone, publish if anything changed) instead of the runner killing the step mid-pull and failing
# the run. Overshoot past the budget is at most one request timeout plus one page-retry sleep
# (~11 minutes worst case). 0 disables the budget.
ASSESSOR_TIME_BUDGET_MINUTES = float(os.environ.get("ASSESSOR_TIME_BUDGET_MINUTES", "280"))
ASSESSOR_SEED_FILE = os.environ.get("ASSESSOR_SEED_FILE")

ASSESSOR_SOURCES = {
    "jefferson": {
        # Candidate official bulk options, probed in order. The old
        # geoportal.jeffparish.net host 404s (moved); jpgis.jeffparish.net is
        # the live GIS host, and PAO_MAP_2025/72 "Parcel Ownership" — not the
        # bare "Parcels" layer, which is zoning/cadastral only — is the
        # assessor's own layer: owner, address, land/improvement/assessed
        # value, homestead exemption. Confirmed against a live parcel query.
        "bulk_candidates": [
            {
                "kind": "arcgis",
                "url": os.environ.get(
                    "JEFFERSON_ARCGIS_PARCELS_URL",
                    "https://jpgis.jeffparish.net/server/rest/services/PAO_MAP_2025/MapServer/72",
                ),
            },
        ],
        "search_ui": {
            "base_url": os.environ.get("JEFFERSON_SEARCH_BASE_URL", "https://www.jpassessor.net/"),
            # {parcel_id} is substituted. The old /property-search/?parcel= path 404s (Dec 2026).
            "detail_url": os.environ.get(
                "JEFFERSON_DETAIL_URL",
                "https://www.jpassessor.net/Parcel/Details?ParcelID={parcel_id}",
            ),
            "search_url": os.environ.get("JEFFERSON_SEARCH_URL", "https://www.jpassessor.net/Parcel/Search"),
        },
        # PAO_MAP_2025 still answers, but its owners and 2026 values lag the Assessor's own
        # listing (611 Helios sold 5/30/2024 and the GIS layer still named the prior owner).
        # After the GIS pull, overlay the current roll from jpassessor.net street searches.
        "roll_overlay": True,
    },
    "orleans": {
        # The City's GIS server is slow: a record count alone has taken ~55 s.
        "timeout_seconds": 180,
        "bulk_candidates": [
            {
                # City of New Orleans "Property Information [Parcels]" layer (apps/property3), which
                # replaced GovernmentServices/LandBaseServices (gone since Dec 2026: "Service ...
                # not found"). Tax bill ID, lot (PARCELID), site address with ZIP, first and second
                # owner and the lot polygon for ~162k Orleans tax bills.
                "kind": "arcgis",
                "url": os.environ.get(
                    "ORLEANS_ARCGIS_PARCELS_URL",
                    "https://gis.nola.gov/arcgis/rest/services/apps/property3/MapServer/15",
                ),
                # Only the fields the site uses. The layer also carries owners' mailing addresses
                # (PSTLADDRESS...), which are never requested or stored, and other roll fields
                # (USECD, ASS_SQFT, PARID...) left out until their meaning is checked against the
                # Assessor's own pages.
                "out_fields": "TAXBILLID,PARCELID,SITEADDRESS,OWNERNME1,OWNERNME2",
                # Keep paging by object-ID ranges with named fields, as on the previous City layer:
                # asking for every field would bring owners' mailing addresses into the raw landing
                # zone. 1,000 rows a page (this layer's maximum), about 162 queries for the parish.
                "page_by_id": True,
                "page_size": 1000,
                # Condo units are separate rows sharing one lot (PARCELID) and one address, told
                # apart only by tax bill, so the tax bill is the record's key: keyed by lot, every
                # unit in a building would collapse into one.
                # The full "624 S ALEXANDER ST, LA, 70119" (street and ZIP), not SITEADDR (street only),
                # which the field aliases would otherwise pick.
                "field_overrides": {
                    "parcel_id": "TAXBILLID",
                    "tax_bill_number": "TAXBILLID",
                    "lot_id": "PARCELID",
                    "site_address": "SITEADDRESS",
                },
            },
            {
                # Fallback while the City parcels layer is down: data.nola.gov "Parcels" (~151k rows)
                # has the same parcel IDs (GEOPIN), site address parts and lot polygons, but no
                # owners or tax bills. Used only while Orleans has no City parcels load; the next
                # good pull from the City layer replaces it.
                "kind": "socrata",
                "domain": os.environ.get("ORLEANS_SOCRATA_DOMAIN", "data.nola.gov"),
                "dataset_id": os.environ.get("ORLEANS_SOCRATA_DATASET_ID", "v9q5-fz7t"),
                "fallback_only": True,
            },
        ],
        "search_ui": {
            # nolaassessor.com sits behind a Cloudflare bot challenge (even robots.txt), so there is
            # no polite automated pull of it; values need a bulk file from the Assessor's office.
            "disabled": "nolaassessor.com is behind a bot challenge; request a bulk roll instead",
            "base_url": os.environ.get("ORLEANS_SEARCH_BASE_URL", "https://nolaassessor.com/"),
            "detail_url": os.environ.get(
                "ORLEANS_DETAIL_URL", "https://nolaassessor.com/search/?tax_bill={parcel_id}"
            ),
        },
    },
}
