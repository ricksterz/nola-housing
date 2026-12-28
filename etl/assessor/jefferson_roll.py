"""Overlay Jefferson's current Assessor roll onto the GIS parcel snapshot.

PAO_MAP_2025 answers every month, but its owners and values lag jpassessor.net:
611 Helios Ave sold on 5/30/2024 and the GIS layer still named the prior owner
in December 2026. The Assessor's public search returns the current owner and
assessment for every parcel on a street, so the refresh searches each street
(and each subdivision, for lots with no site address) and writes those fields
onto the GIS rows. A parcel whose owner changed is then read from its listing
page for the full name, legal description, sale and land/building split.

The last overlay is kept in ``jefferson_roll`` so the next GIS pull can restore
those fields before comparing. Without that, every monthly refresh would treat
the stale GIS owner as a change and re-fetch every listing.

Jefferson parcel IDs are not always 10 digits: a split lot keeps the base
number and adds a letter (``0820020036`` and ``0820020036A`` are different
parcels). Search hits, listing URLs, checkpoints and ``jefferson_roll`` all
keep that suffix, and an overlay row is written only onto the GIS parcel with
the same full ID.

Mailing addresses on the listing pages are never stored. Search-result names
that end in "&" are truncated co-owner lines; those keep the GIS name unless
the listing page is fetched.
"""

from __future__ import annotations

import hashlib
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
CHECKPOINT_VERSION = 2
ROLL_OVERLAY_REV = 2
RESUME_HOURS = 48
DETAIL_CHECKPOINT_EVERY = 25
ROLL_FIELDS = (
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
)
_HOUSE_NUMBER = re.compile(r"^[\d]+(?:-[\d]+)?[A-Z]?\s+(.+)$", re.I)
_TOKEN = re.compile(r'name="__RequestVerificationToken"[^>]*value="([^"]+)"')
# Keep the letter suffix the Assessor puts on split lots (0820020036A).
_PARCEL_ID = r"(\d{7,}[A-Z]{0,2})"
_RESULT_ROW = re.compile(
    r"Parcel/Details\?ParcelID=" + _PARCEL_ID + r"[^>]*>\s*([^<]+)</a>\s*</td>\s*"
    r"<td><a[^>]*>([^<]+)</a></td>\s*"
    r"<td><a[^>]*>([^<]+)</a></td>\s*"
    r"<td><a[^>]*>\s*([^<]+)</a>",
    re.I,
)
_SUFFIXED_ID = re.compile(r"^(\d+)([A-Z]+)$")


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


def normalize_parcel_id(pid: str | None) -> str:
    """Jefferson IDs are digits plus an optional trailing letter: 0820020036A, not 0820020036."""
    return re.sub(r"\s+", "", pid or "").upper()


def parcel_id_from_search_hit(href_id: str, link_text: str) -> str | None:
    """Keep the letter suffix whether it is on the href, the visible parcel number, or both."""
    href = normalize_parcel_id(href_id)
    text = normalize_parcel_id(html_lib.unescape(link_text or ""))
    if text and href and text != href:
        if text.startswith(href) and _SUFFIXED_ID.fullmatch(text):
            return text
        if href.startswith(text) and _SUFFIXED_ID.fullmatch(href):
            return href
        return None
    return href or text or None


def parse_search_results(html: str) -> dict[str, dict]:
    """Parcel ID -> {owner_name, site_address, assessed_val} from a search-results page."""
    out: dict[str, dict] = {}
    conflicted: set[str] = set()
    for pid, pid2, owner, location, assessed in _RESULT_ROW.findall(html):
        parcel_id = parcel_id_from_search_hit(pid, pid2)
        if not parcel_id or parcel_id in conflicted:
            continue
        owner = html_lib.unescape(owner).strip()
        location = re.sub(r"\s+", " ", html_lib.unescape(location)).strip()
        try:
            assessed_val = float(assessed.strip())
        except ValueError:
            assessed_val = None
        row = {
            "owner_name": owner or None,
            "site_address": location or None,
            "assessed_val": assessed_val,
        }
        previous = out.get(parcel_id)
        if previous and previous != row:
            # Two different Assessor rows claimed the same ID: apply neither.
            del out[parcel_id]
            conflicted.add(parcel_id)
            continue
        out[parcel_id] = row
    return out


def ensure_roll_table(con) -> None:
    con.execute(
        """
        CREATE TABLE IF NOT EXISTS jefferson_roll (
            parcel_id VARCHAR PRIMARY KEY,
            owner_name VARCHAR,
            site_address VARCHAR,
            assessed_val DOUBLE,
            land_val DOUBLE,
            bld_val DOUBLE,
            tot_mkt_val DOUBLE,
            legal_description VARCHAR,
            subdivision VARCHAR,
            last_sale_date DATE,
            last_sale_price DOUBLE,
            tax_year INTEGER,
            listing_fetched BOOLEAN,
            updated_at TIMESTAMP,
            overlay_rev INTEGER
        )
        """
    )
    cols = {row[0] for row in con.execute("DESCRIBE jefferson_roll").fetchall()}
    if "overlay_rev" not in cols:
        con.execute("ALTER TABLE jefferson_roll ADD COLUMN overlay_rev INTEGER")


def suffix_family_ids(parcel_ids) -> set[str]:
    """GIS IDs that share a digit base with a letter-suffixed sibling, including the base."""
    normalized = [normalize_parcel_id(pid) for pid in parcel_ids if normalize_parcel_id(pid)]
    bases_with_suffix = {m.group(1) for pid in normalized if (m := _SUFFIXED_ID.fullmatch(pid))}
    family = set()
    for pid in normalized:
        m = _SUFFIXED_ID.fullmatch(pid)
        base = m.group(1) if m else pid
        if m or base in bases_with_suffix:
            family.add(pid)
    return family


def invalidate_collided_roll(con) -> int:
    """Drop overlay rows written when letter suffixes were stripped from Assessor parcel IDs.

    Those rows stored a sibling's address and owner under the digit-only ID, and
    ``jefferson_roll`` never recorded the suffixed parcel at all. Removing the
    whole suffix family lets the next GIS restore keep the layer's own values
    until the street search writes each full ID again.
    """
    ensure_roll_table(con)
    gis_ids = [
        pid
        for (pid,) in con.execute(
            """
            SELECT parcel_id FROM assessor_parcels_raw
            WHERE parish = 'jefferson' AND source_kind LIKE 'bulk:%'
            """
        ).fetchall()
    ]
    family = suffix_family_ids(gis_ids)
    if not family:
        return 0
    con.execute("CREATE TEMP TABLE IF NOT EXISTS _suffix_family (parcel_id VARCHAR)")
    con.execute("DELETE FROM _suffix_family")
    con.executemany("INSERT INTO _suffix_family VALUES (?)", [(pid,) for pid in sorted(family)])
    before = con.execute("SELECT COUNT(*) FROM jefferson_roll").fetchone()[0]
    con.execute(
        """
        DELETE FROM jefferson_roll
        WHERE (overlay_rev IS NULL OR overlay_rev < ?)
          AND parcel_id IN (SELECT parcel_id FROM _suffix_family)
        """,
        [ROLL_OVERLAY_REV],
    )
    after = con.execute("SELECT COUNT(*) FROM jefferson_roll").fetchone()[0]
    con.execute("DROP TABLE IF EXISTS _suffix_family")
    return before - after


def restore_roll(con) -> int:
    """Write the last overlay back onto freshly loaded GIS rows. Returns rows restored."""
    ensure_roll_table(con)
    n = con.execute("SELECT COUNT(*) FROM jefferson_roll").fetchone()[0]
    if not n:
        return 0
    assignments = ", ".join(f"{col} = COALESCE(r.{col}, assessor_parcels_raw.{col})" for col in ROLL_FIELDS)
    con.execute(
        f"""
        UPDATE assessor_parcels_raw
        SET {assignments}, mailing_address = NULL
        FROM jefferson_roll r
        WHERE assessor_parcels_raw.parish = 'jefferson'
          AND assessor_parcels_raw.source_kind LIKE 'bulk:%'
          AND assessor_parcels_raw.parcel_id = r.parcel_id
        """
    )
    return n


def _upsert_roll(con, parcel_id: str, fields: dict, listing_fetched: bool) -> None:
    parcel_id = normalize_parcel_id(parcel_id)
    if not parcel_id:
        return
    ensure_roll_table(con)
    existing = con.execute(
        f"SELECT {', '.join(ROLL_FIELDS)}, listing_fetched FROM jefferson_roll WHERE parcel_id = ?",
        [parcel_id],
    ).fetchone()
    if existing:
        merged = dict(zip(ROLL_FIELDS, existing[:-1], strict=True))
    else:
        merged = {c: None for c in ROLL_FIELDS}
    for key in ROLL_FIELDS:
        if key in fields and fields[key] not in (None, ""):
            merged[key] = fields[key]
    fetched = bool(listing_fetched or (existing and existing[-1]))
    con.execute(
        f"""
        INSERT OR REPLACE INTO jefferson_roll
        (parcel_id, {", ".join(ROLL_FIELDS)}, listing_fetched, updated_at, overlay_rev)
        VALUES (?, {", ".join("?" for _ in ROLL_FIELDS)}, ?, ?, ?)
        """,
        [
            parcel_id,
            *[merged[c] for c in ROLL_FIELDS],
            fetched,
            datetime.now(timezone.utc).replace(tzinfo=None),
            ROLL_OVERLAY_REV,
        ],
    )


def _listings_still_needed(con) -> set[str]:
    ensure_roll_table(con)
    return {
        normalize_parcel_id(pid)
        for (pid,) in con.execute(
            "SELECT parcel_id FROM jefferson_roll WHERE listing_fetched IS NOT TRUE"
        ).fetchall()
        if normalize_parcel_id(pid)
    }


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
    if data.get("version") != CHECKPOINT_VERSION:
        # Version 1 checkpoints keyed updates by digit-only IDs and marked those
        # streets done, so a resume would skip the search that now keeps the suffix.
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
    data["version"] = CHECKPOINT_VERSION
    data["updated"] = datetime.now(timezone.utc).isoformat()
    path.write_text(json.dumps(data))


def _clear_checkpoint() -> None:
    path = _checkpoint_path()
    try:
        path.unlink()
    except FileNotFoundError:
        pass


def overlay_in_progress() -> bool:
    """True when a recent checkpoint still has streets or listings left to fetch."""
    state = _load_checkpoint()
    if not state or state.get("complete"):
        return False
    return bool(
        state.get("streets_done")
        or state.get("subdivisions_done")
        or state.get("details_done")
        or state.get("pending_details")
        or state.get("updates")
    )


def can_resume(con) -> bool:
    """Resume the overlay on the current GIS rows instead of pulling Jefferson GIS again."""
    if not overlay_in_progress():
        return False
    row = con.execute(
        """
        SELECT COUNT(*), max(fetched_at)
        FROM assessor_parcels_raw
        WHERE parish = 'jefferson' AND source_kind LIKE 'bulk:%'
        """
    ).fetchone()
    if not row or not row[0] or row[1] is None:
        return False
    fetched = row[1]
    if getattr(fetched, "tzinfo", None) is None:
        age = datetime.now(timezone.utc).replace(tzinfo=None) - fetched
    else:
        age = datetime.now(timezone.utc) - fetched
    return age <= timedelta(hours=RESUME_HOURS)


def _cache_key(kind: str, value: str) -> str:
    digest = hashlib.sha1(value.encode(), usedforsecurity=False).hexdigest()[:16]
    return f"jefferson/{kind}_{digest}"


def _token(session: PoliteSession, search_url: str) -> str:
    resp = session.get(search_url, params={"ParcelType": "0"}, cache_key="jefferson/roll_search_form")
    resp.raise_for_status()
    m = _TOKEN.search(resp.text)
    if not m:
        raise RuntimeError("Jefferson search form has no antiforgery token")
    return m.group(1)


def _search(session: PoliteSession, search_url: str, token: str, criteria: str, fields: dict) -> str:
    cache_key = _cache_key(criteria, json.dumps(fields, sort_keys=True))
    cached = session.cached_html(cache_key, RESUME_HOURS * 3600)
    if cached is not None:
        return cached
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
    resp = session.post(search_url, data=data, cache_key=cache_key)
    resp.raise_for_status()
    return resp.text


def _detail_html(session: PoliteSession, adapter: JeffersonAdapter, pid: str) -> str | None:
    pid = normalize_parcel_id(pid)
    cache_key = f"jefferson/detail_{pid}"
    cached = session.cached_html(cache_key, RESUME_HOURS * 3600)
    if cached is not None:
        return cached
    url = adapter.detail_url(pid)
    resp = session.get(url, cache_key=cache_key)
    if resp.status_code != 200:
        return None
    return resp.text


def _apply_update(con, parcel_id: str, fields: dict, fetched_at: datetime, source_url: str) -> None:
    parcel_id = normalize_parcel_id(parcel_id)
    if not parcel_id:
        return
    cols = []
    vals = []
    for key in ROLL_FIELDS:
        if key in fields and fields[key] not in (None, ""):
            cols.append(f"{key} = ?")
            vals.append(fields[key])
    # Site address is overlaid only for this exact parcel ID. GIS can lag a
    # renumbering, but a sibling's address must never land on the base lot.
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
        "cached_details": 0,
        "incomplete": False,
    }

    invalidate_collided_roll(con)
    restore_roll(con)
    rows = con.execute(
        """
        SELECT parcel_id, owner_name, site_address, assessed_val, subdivision
        FROM assessor_parcels_raw
        WHERE parish = 'jefferson' AND source_kind LIKE 'bulk:%'
        """
    ).fetchall()
    by_id = {
        normalize_parcel_id(pid): {
            "owner_name": owner,
            "site_address": addr,
            "assessed_val": assessed,
            "subdivision": subdiv,
        }
        for pid, owner, addr, assessed, subdiv in rows
        if normalize_parcel_id(pid)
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
    details_done = {pid for raw in (state.get("details_done") or []) if (pid := normalize_parcel_id(raw))}
    pending_details = {
        pid for raw in (state.get("pending_details") or []) if (pid := normalize_parcel_id(raw))
    }
    truncated_details = {
        pid for raw in (state.get("truncated_details") or []) if (pid := normalize_parcel_id(raw))
    }
    updates = {
        pid: fields
        for raw, fields in (state.get("updates") or {}).items()
        if (pid := normalize_parcel_id(raw))
    }
    pending_details.update(_listings_still_needed(con) - details_done)

    for pid, fields in updates.items():
        if pid in by_id:
            _apply_update(con, pid, fields, fetched_at, adapter.detail_url(pid))

    def checkpoint() -> dict:
        return {
            "streets_done": sorted(streets_done),
            "subdivisions_done": sorted(subdivs_done),
            "details_done": sorted(details_done),
            "pending_details": sorted(pending_details),
            "truncated_details": sorted(truncated_details),
            "updates": updates,
        }

    token = None
    _save_checkpoint(checkpoint())
    previous_interval = session.min_interval
    if session.min_interval > config.JEFFERSON_OVERLAY_MIN_INTERVAL_SECONDS:
        session.min_interval = config.JEFFERSON_OVERLAY_MIN_INTERVAL_SECONDS
    details_since_checkpoint = 0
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
                truncated_details,
                stats,
                fetched_at,
                search_url,
            )
            streets_done.add(street)
            _save_checkpoint(checkpoint())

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
                truncated_details,
                stats,
                fetched_at,
                search_url,
            )
            subdivs_done.add(subdiv)
            _save_checkpoint(checkpoint())

        listing_order = sorted(pending_details, key=lambda pid: (pid not in truncated_details, pid))
        for pid in listing_order:
            pid = normalize_parcel_id(pid)
            if not pid or pid in details_done:
                continue
            cache_key = f"jefferson/detail_{pid}"
            cached = session.cached_html(cache_key, RESUME_HOURS * 3600) is not None
            html = _detail_html(session, adapter, pid)
            if html is None:
                continue
            rec = adapter.parse_detail(html, pid)
            if rec is None:
                continue
            if normalize_parcel_id(rec.parcel_id) != normalize_parcel_id(pid):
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
            url = adapter.detail_url(pid)
            _apply_update(con, pid, updates[pid], fetched_at, url)
            _upsert_roll(con, pid, updates[pid], listing_fetched=True)
            details_done.add(pid)
            pending_details.discard(pid)
            truncated_details.discard(pid)
            stats["details"] += 1
            if cached:
                stats["cached_details"] += 1
            if rec.owner_name and not owners_agree(by_id.get(pid, {}).get("owner_name"), rec.owner_name):
                stats["owner_updates"] += 1
            details_since_checkpoint += 1
            if details_since_checkpoint >= DETAIL_CHECKPOINT_EVERY:
                _save_checkpoint(checkpoint())
                details_since_checkpoint = 0
    except BudgetExhausted as e:
        stats["incomplete"] = True
        _save_checkpoint(checkpoint())
        raise OverlayIncomplete(str(e)) from e
    finally:
        session.min_interval = previous_interval

    _clear_checkpoint()
    print(
        "  [jefferson] roll overlay: "
        f"{stats['streets']} streets, {stats['subdivisions']} subdivisions, "
        f"{stats['matched']} parcels matched, {stats['owner_updates']} owners updated, "
        f"{stats['assessed_updates']} assessments updated, {stats['details']} listings read"
        + (f" ({stats['cached_details']} from cache)" if stats["cached_details"] else "")
    )
    return stats


def _ingest_results(
    con, by_id, found, updates, pending_details, truncated_details, stats, fetched_at, source_url
) -> None:
    for pid, roll in found.items():
        pid = normalize_parcel_id(pid)
        gis = by_id.get(pid)
        if not pid or not gis:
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
            if roll_owner.endswith("&"):
                truncated_details.add(pid)
            else:
                fields["owner_name"] = roll_owner
                stats["owner_updates"] += 1
        if fields:
            updates[pid] = fields
            _apply_update(con, pid, fields, fetched_at, source_url)
            listing_fetched = pid not in pending_details
            _upsert_roll(con, pid, fields, listing_fetched=listing_fetched)
            gis.update({k: fields[k] for k in fields if k in gis or k == "owner_name"})
