"""City records for Orleans parcels: building permits, code-enforcement cases and short-term rental
licenses, from the City of New Orleans open-data portal (data.nola.gov, public domain).

Each is a dated public record about a property: what was built or repaired, whether the City
opened a case about its condition and how that ended, and whether it was licensed as a short-term
rental. The property page's Timeline lists them.

Only named fields are requested, never ``*``: the datasets also carry owners', applicants',
contractors' and short-term rental operators' names, phone numbers and email addresses, and the
permits' free-text descriptions, none of which this site keeps (they would land in the raw cache).

city_permits      permit number, type, filed/issued/status dates, status, construction value, the
                  PINs it was filed under (tax bill numbers or lot GEOPINs) and its address.
code_cases        case number, filed date, stage, open or closed, first inspection, latest hearing
                  and its result, and the lot (GEOPIN) it was filed against.
str_licenses      license number, type, status, applied/issued/expiry dates and address (unit apart).

A pull that fails or reads far fewer rows than the last one keeps the previous rows.

    python -m etl.load_city_records
"""

from __future__ import annotations

import argparse
import re
from datetime import datetime, timezone

import duckdb

from . import config
from .assessor.http import PoliteSession
from .load_address_points import roll_address

DOMAIN = "data.nola.gov"
PAGE_SIZE = 50_000
MIN_SHARE_OF_PREVIOUS = 0.5


_DAY = re.compile(r"\d{4}-\d{2}-\d{2}")


def _day(value) -> str | None:
    """'2026-09-01' from Socrata's '2026-09-01T14:28:42.000' (or a text field's '2026-12-09 14:15:44')."""
    match = _DAY.match((value or "").strip())
    return match.group(0) if match else None


def _text(value) -> str | None:
    text = " ".join((value or "").split())
    return text or None


def _money(value) -> float | None:
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if n > 0 else None


def _yes(value) -> bool | None:
    text = (value or "").strip().lower()
    return {"true": True, "yes": True, "open": True, "false": False, "no": False, "closed": False}.get(text)


def _permit(r: dict) -> tuple | None:
    number = _text(r.get("numstring"))
    if not number:
        return None
    return (
        number,
        _text(r.get("type")),
        _text(r.get("code")),
        _day(r.get("filingdate")),
        _day(r.get("issuedate")),
        _text(r.get("currentstatus")),
        _day(r.get("currentstatusdate")),
        _yes(r.get("isclosed")),
        _money(r.get("constrval")),
        _text(r.get("pin")),
        _text(r.get("address")),
    )


def _case(r: dict) -> tuple | None:
    number = _text(r.get("caseno"))
    if not number:
        return None
    return (
        number,
        _day(r.get("casefiled")),
        _text(r.get("stage")),
        _yes(r.get("o_c")),
        _day(r.get("initinspection")),
        _text(r.get("initinspresult")),
        _day(r.get("prevhearingdate")),
        _text(r.get("prevhearingresult")),
        _day(r.get("statdate")),
        _text(r.get("geopin")),
        _text(r.get("geoaddress") or r.get("location")),
    )


def _license(r: dict) -> tuple | None:
    number = _text(r.get("license_number"))
    address, unit = roll_address(r.get("address"))
    if not number or not address:
        return None
    return (
        number,
        _text(r.get("license_type")),
        _text(r.get("residential_subtype")),
        _text(r.get("current_status")),
        _day(r.get("application_date")),
        _day(r.get("issue_date")),
        _day(r.get("expiration_date")),
        address,
        unit,
    )


# table -> (dataset, the fields requested, CREATE TABLE columns, row builder)
SOURCES: dict[str, tuple[str, tuple[str, ...], str, object]] = {
    "city_permits": (
        "rcm3-fn58",
        (
            "numstring",
            "type",
            "code",
            "filingdate",
            "issuedate",
            "currentstatus",
            "currentstatusdate",
            "isclosed",
            "constrval",
            "pin",
            "address",
        ),
        """permit_no VARCHAR, kind VARCHAR, code VARCHAR, filed DATE, issued DATE, status VARCHAR,
           status_date DATE, closed BOOLEAN, value DOUBLE, pins VARCHAR, address VARCHAR""",
        _permit,
    ),
    "code_cases": (
        "u6yx-v2tw",
        (
            "caseno",
            "casefiled",
            "stage",
            "o_c",
            "initinspection",
            "initinspresult",
            "prevhearingdate",
            "prevhearingresult",
            "statdate",
            "geopin",
            "geoaddress",
            "location",
        ),
        """case_no VARCHAR, filed DATE, stage VARCHAR, open BOOLEAN, inspected DATE,
           inspection_result VARCHAR, hearing DATE, hearing_result VARCHAR, status_date DATE,
           lot_id VARCHAR, address VARCHAR""",
        _case,
    ),
    "str_licenses": (
        "en36-xvxg",
        (
            "license_number",
            "license_type",
            "residential_subtype",
            "current_status",
            "application_date",
            "issue_date",
            "expiration_date",
            "address",
        ),
        """license_no VARCHAR, kind VARCHAR, subtype VARCHAR, status VARCHAR, applied DATE,
           issued DATE, expires DATE, address VARCHAR, unit VARCHAR""",
        _license,
    ),
}


def ensure_tables(con: duckdb.DuckDBPyConnection) -> None:
    for table, (_, _, columns, _) in SOURCES.items():
        con.execute(f"CREATE TABLE IF NOT EXISTS {table} ({columns}, pulled_at TIMESTAMP)")


def fetch(
    session: PoliteSession,
    dataset_id: str,
    fields: tuple[str, ...],
    where: str | None = None,
    cache: str = "city_records",
) -> list[dict]:
    """Every row of the dataset (those matching ``where``, a SoQL condition), named fields only."""
    rows, offset = [], 0
    while True:
        params = {"$select": ",".join(fields), "$limit": PAGE_SIZE, "$offset": offset, "$order": ":id"}
        if where:
            params["$where"] = where
        page = session.get_json(
            f"https://{DOMAIN}/resource/{dataset_id}.json",
            params=params,
            cache_key=f"{cache}/{dataset_id}_{offset}",
        )
        rows.extend(page)
        if len(page) < PAGE_SIZE:
            return rows
        offset += len(page)


def load(con: duckdb.DuckDBPyConnection, session: PoliteSession | None = None) -> dict:
    ensure_tables(con)
    session = session or PoliteSession(raw_dir=config.RAW_DIR, timeout=180)
    counts = {}
    for table, (dataset_id, fields, _, build) in SOURCES.items():
        rows = fetch(session, dataset_id, fields)
        pulled_at = datetime.now(timezone.utc).replace(tzinfo=None)
        out = {row[0]: row for row in map(build, rows) if row}  # one row per record number
        before = con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        if len(out) < before * MIN_SHARE_OF_PREVIOUS:
            raise RuntimeError(f"[{table}] read {len(out):,} records, under half the {before:,} stored")
        width = len(next(iter(out.values()), ())) + 1
        con.execute("BEGIN")
        con.execute(f"DELETE FROM {table}")
        con.executemany(
            f"INSERT INTO {table} VALUES ({', '.join('?' * width)})",
            [(*row, pulled_at) for _, row in sorted(out.items())],
        )
        con.execute("COMMIT")
        counts[table] = len(out)
        print(f"  {table}: {len(out):,} records")
    return counts


# ---- Reading them back, per parcel ----------------------------------------------------------------

PER_KIND = 10  # the latest records of each kind a property page carries; the count says how many more

_PERMITS_SQL = """SELECT permit_no, kind, filed, issued, status, value, pins
                  FROM city_permits {where}
                  ORDER BY COALESCE(filed, issued, status_date) DESC NULLS LAST, permit_no DESC"""
_CASES_SQL = """SELECT case_no, filed, stage, open, inspection_result, hearing, hearing_result, status_date,
                       lot_id
                FROM code_cases {where}
                ORDER BY COALESCE(filed, status_date) DESC NULLS LAST, case_no DESC"""
_LICENSES_SQL = """SELECT license_no, kind, status, applied, issued, expires, unit, address
                   FROM str_licenses {where}
                   ORDER BY COALESCE(issued, applied) DESC NULLS LAST, license_no DESC"""


def _exists(con, table: str) -> bool:
    sql = "SELECT COUNT(*) FROM information_schema.tables WHERE table_name = ?"
    return bool(con.execute(sql, [table]).fetchone()[0])


def _iso(value) -> str | None:
    return value.isoformat() if value is not None else None


def _tokens(pins: str | None) -> list[str]:
    """The tax bill numbers and GEOPINs a permit was filed under ("716525314", "41044537, 41044538")."""
    return [t for t in re.split(r"[^0-9A-Za-z]+", pins or "") if t]


def as_of(con) -> str | None:
    """When the oldest of the three tables was last pulled, as YYYY-MM-DD."""
    if not all(_exists(con, t) for t in SOURCES):
        return None
    days = [con.execute(f"SELECT MAX(pulled_at) FROM {t}").fetchone()[0] for t in SOURCES]
    return min(d for d in days).date().isoformat() if all(days) else None


def by_parcel(con, parcels: list[dict], lot_of: dict[tuple, str]) -> dict[tuple, dict]:
    """(parish, parcel_id) -> {"permits": [...], "cases": [...], "rentals": [...], "counts": {...}} for
    Orleans parcels, newest first, at most PER_KIND of each.

    A permit belongs to the parcels whose tax bill (or lot) it was filed under; a code-enforcement case
    to the parcels on its lot; a short-term rental license to the parcels at its address, or, for an
    address the roll files under another one, to those on the address point's lot. Records on a lot
    with several parcels (a condo building) appear on each of them. With one parcel (the API), only its
    candidate rows are read."""
    if not all(_exists(con, t) for t in SOURCES):
        return {}
    from backend.queries import split_unit  # the export's own building/unit split

    by_bill: dict[str, set] = {}
    by_lot: dict[str, set] = {}
    by_addr: dict[str, set] = {}
    for p in parcels:
        if p.get("parish") != "orleans":
            continue
        key = ("orleans", p["parcel_id"])
        for bill in {p["parcel_id"], (p.get("tax_bill_number") or "").strip()} - {""}:
            by_bill.setdefault(bill, set()).add(key)
        lot = lot_of.get(key)
        if lot:
            by_lot.setdefault(lot, set()).add(key)
        base, _ = split_unit(p.get("site_address_norm"), p.get("legal_description"))
        if base:
            by_addr.setdefault(base, set()).add(key)
    if not by_bill:
        return {}
    one = len(parcels) == 1

    # Address points tie an address the roll doesn't list to its lot (only where that's unambiguous).
    lots_at: dict[str, set] = {}
    if _exists(con, "address_points"):
        where, params = "WHERE parish = 'orleans'", []
        if one:
            where += f" AND lot_id IN ({', '.join('?' * len(by_lot))})" if by_lot else " AND FALSE"
            params = list(by_lot)
        sql = f"SELECT DISTINCT address, lot_id FROM address_points {where}"
        for address, lot in con.execute(sql, params).fetchall():
            lots_at.setdefault(address, set()).add(lot)
    lot_at = {a: next(iter(ls)) for a, ls in lots_at.items() if len(ls) == 1}

    out: dict[tuple, dict] = {}

    def add(keys, kind: str, item: dict) -> None:
        for key in keys:
            rec = out.setdefault(key, {"permits": [], "cases": [], "rentals": [], "counts": {}})
            counts = rec["counts"]
            counts[kind] = counts.get(kind, 0) + 1
            # A case still open is always listed, however many came after it.
            if len(rec[kind]) < PER_KIND or (kind == "cases" and item["open"]):
                rec[kind].append({k: v for k, v in item.items() if v is not None})

    keys_known = [*by_bill, *by_lot]
    where, params = "", []
    if one:
        where = "WHERE " + " OR ".join("pins LIKE ?" for _ in keys_known)
        params = [f"%{k}%" for k in keys_known]
    for number, kind, filed, issued, status, value, pins in con.execute(
        _PERMITS_SQL.format(where=where), params
    ).fetchall():
        targets: set = set()
        for token in _tokens(pins):
            targets |= by_bill.get(token) or by_lot.get(token) or set()
        if targets:
            item = {
                "no": number,
                "type": kind,
                "filed": _iso(filed),
                "issued": _iso(issued),
                "status": status,
                "value": round(value) if value else None,
            }
            add(targets, "permits", item)

    from .load_case_details import by_case  # built on this module's helpers

    details = by_case(con)
    where, params = "", []
    if one:
        where = f"WHERE lot_id IN ({', '.join('?' * len(keys_known))})"
        params = keys_known
    for number, filed, stage, is_open, result, hearing, hearing_result, status_date, lot in con.execute(
        _CASES_SQL.format(where=where), params
    ).fetchall():
        targets = by_lot.get(lot) or by_bill.get(lot)
        if targets:
            item = {
                "no": number,
                "filed": _iso(filed),
                "stage": stage,
                "open": is_open,
                "inspection": result,
                "hearing": _iso(hearing),
                "hearing_result": hearing_result,
                "status_date": _iso(status_date),
            }
            if is_open:
                item.update(details.get(number, {}))
            add(targets, "cases", item)

    where, params = "", []
    if one:
        addresses = [*by_addr, *(a for a, lot in lot_at.items() if lot in by_lot)]
        where = f"WHERE address IN ({', '.join('?' * len(addresses))})" if addresses else "WHERE FALSE"
        params = addresses
    for number, kind, status, applied, issued, expires, unit, address in con.execute(
        _LICENSES_SQL.format(where=where), params
    ).fetchall():
        targets = by_addr.get(address)
        if not targets and not (one and _on_roll(con, address)):
            targets = by_lot.get(lot_at.get(address, ""))
        if targets:
            item = {
                "no": number,
                "type": kind,
                "status": status,
                "applied": _iso(applied),
                "issued": _iso(issued),
                "expires": _iso(expires),
                "unit": unit,
            }
            add(targets, "rentals", item)
    return out


def _on_roll(con, address: str) -> bool:
    """Whether the roll lists this address itself (then a license there belongs to that parcel, not
    to another one on the same lot). Only asked for a single parcel; the export knows every address."""
    sql = "SELECT COUNT(*) FROM assessor_parcels WHERE parish = 'orleans' AND site_address_norm = ?"
    return bool(con.execute(sql, [address]).fetchone()[0])


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--db", default=str(config.DB_PATH))
    args = ap.parse_args(argv)
    con = duckdb.connect(args.db)
    print("Loading the City's permits, code-enforcement cases and short-term rental licenses...")
    load(con)
    print("Done.")


if __name__ == "__main__":
    main()
