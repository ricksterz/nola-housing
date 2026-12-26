"""Overlay Jefferson's current Assessor roll onto the GIS parcel snapshot.

PAO_MAP_2025 answers every month, but its owners and values lag jpassessor.net:
611 Helios Ave sold on 5/30/2024 and the GIS layer still named the prior owner
in December 2026. The Assessor's public search returns the current owner and
assessment for every parcel on a street, so the refresh searches each street
(and each subdivision, for lots with no site address) and writes those fields
onto the GIS rows. A parcel whose owner changed is then read from its listing
page for the full name, legal description, sale and land/building split.

Mailing addresses on the listing pages are never stored. Search-result names
that end in "&" are truncated co-owner lines; those keep the GIS name unless
the listing page is fetched.
"""

from __future__ import annotations

import html as html_lib
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .. import config
from .http import BudgetExhausted, PoliteSession
from .jefferson import JeffersonAdapter

log = logging.getLogger(__name__)

CHECKPOINT_NAME = "roll_overlay.json"
RESUME_HOURS = 48
_HOUSE_NUMBER = re.compile(r"^[\d]+(?:-[\d]+)?[A-Z]?\s+(.+)$", re.I)
_TOKEN = re.compile(r'name="__RequestVerificationToken"[^>]*value="([^"]+)"')
_RESULT_ROW = re.compile(
    r"Parcel/Details\?ParcelID=(\d+)[^>]*>\s*([^<]+)</a>\s*</td>\s*"
    r"<td><a[^>]*>([^<]+)</a></td>\s*"
    r"<td><a[^>]*>([^<]+)</a></td>\s*"
    r"<td><a[^>]*>\s*([^<]+)</a>",
    re.I,
)


class OverlayIncomplete(RuntimeError):
    """The GIS load is in place, but the Assessor overlay ran out of time."""


def street_query(address: str | None) -> str | None:
    """ "611 HELIOS AVE" -> "HELIOS AVE"; "416-18 HELIOS AVE" -> "HELIOS AVE"."""
    text = re.sub(r"\s+", " ", (address or "").strip())
    if not text:
        return None
    m = _HOUSE_NUMBER.match(text)
    return (m.group(1) if m else text).upper()


def normalize_owner(name: str | None) -> str:
    text = html_lib.unescape(name or "").upper()
    text = re.sub(r"[^A-Z0-9&]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def owners_agree(gis_owner: str | None, roll_owner: str | None) -> bool:
    """True when the GIS name is the same owner, including a truncated search-result co-owner."""
    gis, roll = normalize_owner(gis_owner), normalize_owner(roll_owner)
    if not gis or not roll:
        return False
    if gis == roll:
        return True
    if roll.endswith("&"):
        prefix = roll[:-1].strip()
        return bool(prefix) and gis.startswith(prefix)
    return False


def parse_search_results(html: str) -> dict[str, dict]:
    """Parcel ID -> {owner_name, site_address, assessed_val} from a search-results page."""
    out: dict[str, dict] = {}
    for pid, _pid2, owner, location, assessed in _RESULT_ROW.findall(html):
        owner = html_lib.unescape(owner).strip()
        location = re.sub(r"\s+", " ", html_lib.unescape(location)).strip()
        try:
            assessed_val = float(assessed.strip())
        except ValueError:
            assessed_val = None
        out[pid] = {
            "owner_name": owner or None,
            "site_address": location or None,
            "assessed_val": assessed_val,
        }
    return out


def _checkpoint_path() -> Path:
    return config.RAW_DIR / "jefferson" / CHECKPOINT_NAME


def _load_checkpoint() -> dict:
    path = _checkpoint_path()
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text())
    except (OSError, ValueError):
        return {}
    updated = data.get("updated")
    if not updated:
        return {}
    try:
        when = datetime.fromisoformat(updated)
    except ValueError:
        return {}
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    if datetime.now(timezone.utc) - when > timedelta(hours=RESUME_HOURS):
        return {}
    return data


def _save_checkpoint(data: dict) -> None:
    path = _checkpoint_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    data["updated"] = datetime.now(timezone.utc).isoformat()
    path.write_text(json.dumps(data))


def _token(session: PoliteSession, search_url: str) -> str:
    resp = session.get(search_url, params={"ParcelType": "0"}, cache_key="jefferson/roll_search_form")
    resp.raise_for_status()
    m = _TOKEN.search(resp.text)
    if not m:
        raise RuntimeError("Jefferson search form has no antiforgery token")
    return m.group(1)


def _search(session: PoliteSession, search_url: str, token: str, criteria: str, fields: dict) -> str:
    data = {
        "__RequestVerificationToken": token,
        "SearchParams.ParcelType": "0",
        "SelectedCriteriaIndex": criteria,
        "SearchParams.Name": "",
        "SearchParams.Address": "",
        "SearchParams.ParcelNumber": "",
        "SearchParams.Subdivision": "",
        "SearchParams.Block": "",
        "SearchParams.Lot": "",
        **fields,
    }
    resp = session.post(search_url, data=data)
    resp.raise_for_status()
    return resp.text


def _apply_update(con, parcel_id: str, fields: dict, fetched_at: datetime, source_url: str) -> None:
    cols = []
    vals = []
    for key in (
        "owner_name",
        "site_address",
        "assessed_val",
        "land_val",
        "bld_val",
        "tot_mkt_val",
        "legal_description",
        "subdivision",
        "last_sale_date",
        "last_sale_price",
        "tax_year",
    ):
        if key in fields and fields[key] not in (None, ""):
            cols.append(f"{key} = ?")
            vals.append(fields[key])
    if "site_address" in fields and fields["site_address"]:
        cols.append("site_address_norm = ?")
        vals.append(re.sub(r"\s+", " ", fields["site_address"].strip().upper()))
    if not cols:
        return
    cols.extend(["fetched_at = ?", "source_url = ?", "mailing_address = NULL"])
    vals.extend([fetched_at, source_url, parcel_id])
    con.execute(
        f"UPDATE assessor_parcels_raw SET {', '.join(cols)} "
        "WHERE parish = 'jefferson' AND parcel_id = ? AND source_kind LIKE 'bulk:%'",
        vals,
    )


def overlay(con, session: PoliteSession, tax_year: int | None = None) -> dict:
    """Search the Assessor roll and write current owners and assessments onto Jefferson GIS rows."""
    src = config.ASSESSOR_SOURCES["jefferson"]["search_ui"]
    search_url = src["search_url"]
    adapter = JeffersonAdapter()
    fetched_at = datetime.now(timezone.utc).replace(tzinfo=None)
    stats = {
        "streets": 0,
        "subdivisions": 0,
        "matched": 0,
        "owner_updates": 0,
        "assessed_updates": 0,
        "details": 0,
        "incomplete": False,
    }

    rows = con.execute(
        """
        SELECT parcel_id, owner_name, site_address, assessed_val, subdivision
        FROM assessor_parcels_raw
        WHERE parish = 'jefferson' AND source_kind LIKE 'bulk:%'
        """
    ).fetchall()
    by_id = {
        pid: {"owner_name": owner, "site_address": addr, "assessed_val": assessed, "subdivision": subdiv}
        for pid, owner, addr, assessed, subdiv in rows
    }
    streets = sorted({q for q in (street_query(r[2]) for r in rows) if q})
    blank_subdivs = sorted(
        {
            (subdiv or "").strip()
            for _pid, _owner, addr, _assessed, subdiv in rows
            if not (addr or "").strip() and (subdiv or "").strip()
        }
    )

    state = _load_checkpoint()
    streets_done = set(state.get("streets_done") or [])
    subdivs_done = set(state.get("subdivisions_done") or [])
    details_done = set(state.get("details_done") or [])
    pending_details = set(state.get("pending_details") or [])
    updates = dict(state.get("updates") or {})

    for pid, fields in updates.items():
        if pid in by_id:
            _apply_update(con, pid, fields, fetched_at, adapter.detail_url(pid))

    token = None
    _save_checkpoint(
        {
            "streets_done": sorted(streets_done),
            "subdivisions_done": sorted(subdivs_done),
            "details_done": sorted(details_done),
            "pending_details": sorted(pending_details),
            "updates": updates,
        }
    )
    try:
        token = _token(session, search_url)
        for street in streets:
            if street in streets_done:
                continue
            html = _search(
                session, search_url, token, "searchPropertyAddress", {"SearchParams.Address": street}
            )
            found = parse_search_results(html)
            stats["streets"] += 1
            _ingest_results(
                con,
                by_id,
                found,
                updates,
                pending_details,
                stats,
                fetched_at,
                search_url,
            )
            streets_done.add(street)
            _save_checkpoint(
                {
                    "streets_done": sorted(streets_done),
                    "subdivisions_done": sorted(subdivs_done),
                    "details_done": sorted(details_done),
                    "pending_details": sorted(pending_details),
                    "updates": updates,
                }
            )

        for subdiv in blank_subdivs:
            if subdiv in subdivs_done:
                continue
            html = _search(
                session,
                search_url,
                token,
                "searchSubdivision",
                {"SearchParams.Subdivision": subdiv},
            )
            found = parse_search_results(html)
            stats["subdivisions"] += 1
            _ingest_results(
                con,
                by_id,
                found,
                updates,
                pending_details,
                stats,
                fetched_at,
                search_url,
            )
            subdivs_done.add(subdiv)
            _save_checkpoint(
                {
                    "streets_done": sorted(streets_done),
                    "subdivisions_done": sorted(subdivs_done),
                    "details_done": sorted(details_done),
                    "pending_details": sorted(pending_details),
                    "updates": updates,
                }
            )

        for pid in sorted(pending_details):
            if pid in details_done:
                continue
            url = adapter.detail_url(pid)
            resp = session.get(url, cache_key=f"jefferson/detail_{pid}")
            if resp.status_code != 200:
                continue
            rec = adapter.parse_detail(resp.text, pid)
            if rec is None:
                continue
            fields = {
                "owner_name": rec.owner_name,
                "site_address": rec.site_address,
                "assessed_val": rec.assessed_val,
                "land_val": rec.land_val,
                "bld_val": rec.bld_val,
                "tot_mkt_val": rec.tot_mkt_val,
                "legal_description": rec.legal_description,
                "subdivision": rec.subdivision,
                "last_sale_date": rec.last_sale_date,
                "last_sale_price": rec.last_sale_price,
                "tax_year": rec.tax_year or tax_year,
            }
            merged = dict(updates.get(pid) or {})
            merged.update({k: v for k, v in fields.items() if v not in (None, "")})
            updates[pid] = merged
            _apply_update(con, pid, updates[pid], fetched_at, url)
            details_done.add(pid)
            pending_details.discard(pid)
            stats["details"] += 1
            if rec.owner_name and not owners_agree(by_id.get(pid, {}).get("owner_name"), rec.owner_name):
                stats["owner_updates"] += 1
            _save_checkpoint(
                {
                    "streets_done": sorted(streets_done),
                    "subdivisions_done": sorted(subdivs_done),
                    "details_done": sorted(details_done),
                    "pending_details": sorted(pending_details),
                    "updates": updates,
                }
            )
    except BudgetExhausted as e:
        stats["incomplete"] = True
        _save_checkpoint(
            {
                "streets_done": sorted(streets_done),
                "subdivisions_done": sorted(subdivs_done),
                "details_done": sorted(details_done),
                "pending_details": sorted(pending_details),
                "updates": updates,
            }
        )
        raise OverlayIncomplete(str(e)) from e

    print(
        "  [jefferson] roll overlay: "
        f"{stats['streets']} streets, {stats['subdivisions']} subdivisions, "
        f"{stats['matched']} parcels matched, {stats['owner_updates']} owners updated, "
        f"{stats['assessed_updates']} assessments updated, {stats['details']} listings read"
    )
    return stats


def _ingest_results(con, by_id, found, updates, pending_details, stats, fetched_at, source_url) -> None:
    for pid, roll in found.items():
        gis = by_id.get(pid)
        if not gis:
            continue
        stats["matched"] += 1
        fields = dict(updates.get(pid) or {})
        if roll.get("assessed_val") is not None and roll["assessed_val"] != gis.get("assessed_val"):
            fields["assessed_val"] = roll["assessed_val"]
            stats["assessed_updates"] += 1
        if roll.get("site_address"):
            fields["site_address"] = roll["site_address"]
        roll_owner = roll.get("owner_name")
        if roll_owner and not owners_agree(gis.get("owner_name"), roll_owner):
            pending_details.add(pid)
            if not roll_owner.endswith("&"):
                fields["owner_name"] = roll_owner
                stats["owner_updates"] += 1
        if fields:
            updates[pid] = fields
            _apply_update(con, pid, fields, fetched_at, source_url)
            gis.update({k: fields[k] for k in fields if k in gis or k == "owner_name"})
