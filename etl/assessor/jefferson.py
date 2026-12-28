"""Jefferson Parish Assessor (jpassessor.net) adapter — parcel, owner, assessed/market value, legal.

The parish GIS parcel-ownership layer is the inventory and geometry source. Its
owners and values lag the Assessor's own listing, so the monthly refresh overlays
the current roll from jpassessor.net (see jefferson_roll.py). The detail-page
parser reads the live listing cards (``<h5>Primary Owner</h5>``) and still
accepts the older label/value fixture layout. Mailing addresses on the listing
are never stored.
"""

import re

from .. import config
from .base import ParcelRecord, apply_sales_table, map_aliases, record_from_mapping, to_date, to_number
from .parse import find_labeled_table, parse_heading_pairs, parse_label_pairs, parse_table_rows

PARISH = "jefferson"
PARISH_FIPS = config.PARISH_FIPS[PARISH]

LABEL_ALIASES: dict[str, tuple[str, ...]] = {
    "parcel_id": ("Parcel Number", "Parcel No", "Parcel #", "Parcel ID", "Assessment Number", "Parcel"),
    "tax_bill_number": ("Tax Bill Number", "Tax Bill #", "Bill Number"),
    "site_address": ("Physical Address", "Property Address", "Site Address", "Location Address", "Location"),
    "city": ("City", "Municipality"),
    "zip_code": ("Zip", "Zip Code", "Postal Code"),
    "owner_name": ("Primary Owner", "Owner Name", "Owner", "Owner(s)", "Taxpayer Name"),
    "legal_description": ("Legal Description", "Legal Desc", "Legal"),
    "subdivision": ("Subdivision", "Subdivision Name"),
    "property_class": ("Property Class", "Class", "Property Type", "Land Use"),
    "land_area": ("Lot Size", "Land Area", "Lot Sq Ft", "Square Footage of Land", "Acreage"),
    "building_area": ("Living Area", "Building Area", "Total Living Area", "Heated Area", "Square Feet"),
    "year_built": ("Year Built", "Yr Built", "Effective Year Built"),
    "land_val": ("Land Value", "Land Market Value", "Land"),
    "bld_val": ("Improvement Value", "Building Value", "Improvements", "Improvement Market Value"),
    "tot_mkt_val": ("Total Market Value", "Fair Market Value", "Market Value", "Total Value"),
    "assessed_val": ("Total Assessed Value", "Assessed Value", "Total Assessment", "Assessment"),
    "homestead_exempt_val": ("Homestead Exemption", "Homestead"),
    "exempt_val": ("Exempt Value", "Total Exemptions", "Exemptions"),
    "taxable_val": ("Taxable Value", "Net Assessed Value", "Taxable Assessment"),
    "tax_year": ("Tax Year", "Roll Year", "Assessment Year", "Year"),
    "last_sale_date": ("Sale Date", "Last Sale Date", "Transfer Date"),
    "last_sale_price": ("Sale Price", "Last Sale Price", "Consideration"),
}

_LAND_CLASS = re.compile(r"\b(LOT|LAND)\b", re.I)
_LISTING_YEAR = re.compile(r"(\d{4})\s+Preliminary Assessment Listing", re.I)


def _latest_deed(rows: list[dict]) -> dict | None:
    dated = []
    for row in rows:
        date = to_date(row.get("Date") or row.get("Sale Date"))
        if date:
            dated.append((date, row))
    if not dated:
        return rows[0] if rows else None
    dated.sort(key=lambda item: item[0], reverse=True)
    return dated[0][1]


def _apply_listing_values(mapped: dict, rows: list[list[str]]) -> None:
    table = find_labeled_table(rows, ("property class", "assessed"))
    if not table:
        return
    land = bld = 0.0
    saw_land = saw_bld = False
    for row in table:
        klass = (row.get("Property Class") or "").strip()
        assessed = to_number(row.get("Assessed Value"))
        market = to_number(row.get("Market Value"))
        if klass.upper() == "TOTAL":
            if assessed is not None:
                mapped["assessed_val"] = assessed
            if market is not None:
                mapped["tot_mkt_val"] = market
            continue
        if assessed is None:
            continue
        if _LAND_CLASS.search(klass):
            land += assessed
            saw_land = True
        else:
            bld += assessed
            saw_bld = True
    if saw_land:
        mapped["land_val"] = land
    if saw_bld:
        mapped["bld_val"] = bld


class JeffersonAdapter:
    parish = PARISH
    parish_fips = PARISH_FIPS

    def __init__(self, detail_template: str | None = None):
        self.detail_template = detail_template or config.ASSESSOR_SOURCES[PARISH]["search_ui"]["detail_url"]

    def detail_url(self, parcel_id: str) -> str:
        return self.detail_template.format(parcel_id=parcel_id)

    def parse_detail(self, html: str, parcel_id: str) -> ParcelRecord | None:
        pairs = parse_label_pairs(html)
        pairs.update({k: v for k, v in parse_heading_pairs(html).items() if k not in pairs})
        pairs = {
            k: v for k, v in pairs.items() if "mailing" not in k.lower() and "mail address" not in k.lower()
        }
        mapped = map_aliases(pairs, LABEL_ALIASES)
        mapped.pop("mailing_address", None)
        if not mapped or not any(k in mapped for k in ("owner_name", "assessed_val", "site_address")):
            return None
        wanted = re.sub(r"\s+", "", str(parcel_id or "")).upper()
        page_id = re.sub(r"\s+", "", str(mapped.get("parcel_id") or "")).upper()
        if page_id and wanted and page_id != wanted:
            # A truncated ID used to fetch 0820020036 when the GIS row was 0820020036A,
            # or the reverse. The listing has to be the parcel we asked for.
            return None
        mapped["parcel_id"] = wanted or page_id
        year = _LISTING_YEAR.search(html)
        if year and "tax_year" not in mapped:
            mapped["tax_year"] = year.group(1)
        rows = parse_table_rows(html)
        _apply_listing_values(mapped, rows)
        value_history = find_labeled_table(rows, ("year", "assessed"))
        sales = find_labeled_table(rows, ("sale date", "price")) or find_labeled_table(
            rows, ("deed", "amount")
        )
        latest = _latest_deed(sales)
        if latest:
            mapped.setdefault("last_sale_date", latest.get("Date") or latest.get("Sale Date"))
            mapped.setdefault("last_sale_price", latest.get("Amount") or latest.get("Price"))
        else:
            apply_sales_table(mapped, sales)
        subdiv = find_labeled_table(rows, ("subdivision", "block"))
        if subdiv and not mapped.get("subdivision"):
            mapped["subdivision"] = subdiv[0].get("Subdivision")
        mapped.pop("mailing_address", None)
        return record_from_mapping(
            PARISH,
            PARISH_FIPS,
            mapped,
            extra={"value_history": value_history, "sales": sales, "labels": pairs},
        )
