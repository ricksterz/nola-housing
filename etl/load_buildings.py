"""Building facts for Orleans parcels, from the City's open-data portal: the roll the City publishes
says nothing about the building itself.

building footprints   https://data.nola.gov/d/prh5-qsuf: the outline of every structure, by lot (GEOPIN).
                      The page shows the largest one's area and how many others share the lot.
new-construction      https://data.nola.gov/d/rcm3-fn58: for a home built since 2012, when the City
permits               signed it off, and the bedrooms, bathrooms and square feet its permit states.

What is left out, because it would be wrong too often:

- Bedrooms and bathrooms on renovation permits. Checked against the same home's new-construction
  permit, the bedroom count differed on 50 of 108: many list only the rooms being worked on. Their
  square feet are the area of the work.
- A lot or a permit shared by several parcels (a condo building, a double sold as two): the figures are
  for the whole building, not for one of them.
- The footprint where a building was demolished or built since ``OUTLINES_SINCE``. The layer carries no
  date, but most buildings demolished from 2021 on are still drawn and most finished from 2022 on aren't.
- A home demolished after it was built, or with more than one new-construction permit.

One row per parcel in ``parcel_building``, apart from ``building_area`` and ``year_built`` on the roll:
those feed the value estimate, which these don't. Named fields only (the permits also carry owners',
applicants' and contractors' names). A pull that fails or places far fewer parcels than the last one
keeps the previous rows.

    python -m etl.load_buildings
"""

from __future__ import annotations

import argparse
import re
from datetime import datetime, timezone

import duckdb

from . import config
from .assessor.http import PoliteSession
from .load_city_records import _day, _text, _tokens, fetch

FOOTPRINT_DATASET = "prh5-qsuf"
PERMIT_DATASET = "rcm3-fn58"
FOOTPRINT_FIELDS = ("geopin", "shape_starea")
PERMIT_FIELDS = (
    "numstring",
    "type",
    "issuedate",
    "currentstatus",
    "currentstatusdate",
    "landuseshort",
    "beds",
    "baths",
    "bldgarea",
    "pin",
)
NEW, DEMOLITION = "New Construction", "Demolition"
PERMIT_WHERE = f"type in ('{NEW}', '{DEMOLITION}')"

# The outlines miss some changes from about here on (see above), so a lot with one isn't shown.
OUTLINES_SINCE = "2019-01-01"
MIN_FOOTPRINT = 200  # sq ft: smaller than this, the largest outline on a lot is a shed
HOMES = {"RSFD": False, "RSF2": True}  # permit land use -> two-family; others are apartments or businesses
FINISHED = {
    "Certificate of Occupancy",
    "Certificate of Completion",
    "Finaled",
    "Permit Finaled",
    "Inspections Finaled",
}
_DEAD = re.compile(r"void|expired|withdr|denied|revoked", re.IGNORECASE)
MIN_SHARE_OF_PREVIOUS = 0.5

TABLE_SQL = """
    CREATE TABLE IF NOT EXISTS parcel_building (
        parish VARCHAR, parcel_id VARCHAR, footprint INTEGER, other_buildings INTEGER,
        permit_no VARCHAR, finished DATE, two_family BOOLEAN, beds INTEGER, baths DOUBLE, sqft INTEGER,
        pulled_at TIMESTAMP
    )
"""


def ensure_table(con: duckdb.DuckDBPyConnection) -> None:
    con.execute(TABLE_SQL)


def _number(value, low: float, high: float) -> float | None:
    """The figure if it's plausible for a home; a blank, 0 or a typing slip is None."""
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if low <= n <= high else None


def footprints(rows: list[dict]) -> dict[str, tuple[int, int]]:
    """lot (GEOPIN) -> (sq ft of its largest building outline, how many other outlines it has)."""
    areas: dict[str, list[float]] = {}
    for r in rows:
        lot = str(r.get("geopin") or "").split(".")[0]
        area = _number(r.get("shape_starea"), 1, float("inf"))
        if lot and area:
            areas.setdefault(lot, []).append(area)
    return {
        lot: (round(max(found)), len(found) - 1)
        for lot, found in areas.items()
        if max(found) >= MIN_FOOTPRINT
    }


def new_home(permits: list[dict]) -> tuple | None:
    """What a parcel's permits say about the home on it: (permit number, finished, two-family, beds,
    baths, sq ft), or None unless exactly one new home was finished and nothing replaced it since."""
    live = [p for p in permits if not _DEAD.search(p.get("currentstatus") or "")]
    done = [p for p in live if p.get("type") == NEW and p.get("currentstatus") in FINISHED]
    if len(done) != 1 or done[0].get("landuseshort") not in HOMES:
        return None
    home = done[0]
    finished = _day(home.get("currentstatusdate"))
    if not finished or any((_day(p.get("issuedate")) or "") > finished for p in live if p is not home):
        return None
    two_family = HOMES[home["landuseshort"]]
    beds = _number(home.get("beds"), 2 if two_family else 1, 12)
    baths = _number(home.get("baths"), 1, 12)
    sqft = _number(home.get("bldgarea"), 400, 10_000)
    return (
        _text(home.get("numstring")),
        finished,
        two_family,
        round(beds) if beds else None,
        baths if baths and baths * 2 % 1 == 0 else None,
        round(sqft) if sqft else None,
    )


def _changed_since_outlines(permits: list[dict]) -> bool:
    return any(
        (_day(p.get("issuedate")) or "") >= OUTLINES_SINCE
        for p in permits
        if not _DEAD.search(p.get("currentstatus") or "")
    )


def match(con, outlines: dict[str, tuple[int, int]], permits: list[dict]) -> list[tuple]:
    """The ``parcel_building`` rows (without the pull time) for the Orleans parcels on the roll."""
    bills: dict[str, set] = {}
    lots: dict[str, set] = {}
    for pid, bill, lot in con.execute(
        """SELECT p.parcel_id, trim(p.tax_bill_number), r.lot_id
           FROM assessor_parcels p
           LEFT JOIN (SELECT parcel_id, MAX(json_extract_string(payload, '$.lot_id')) AS lot_id
                      FROM assessor_parcels_raw WHERE parish = 'orleans' GROUP BY 1) r USING (parcel_id)
           WHERE p.parish = 'orleans'"""
    ).fetchall():
        for number in {pid, bill} - {None, ""}:
            bills.setdefault(number, set()).add(pid)
        lots.setdefault(lot or pid, set()).add(pid)

    filed: dict[str, list[dict]] = {}
    shared: dict[str, list[dict]] = {}
    for p in permits:
        found: set = set()
        for token in _tokens(p.get("pin")):
            found |= bills.get(token) or lots.get(token) or set()
        for pid in found:
            (filed if len(found) == 1 else shared).setdefault(pid, []).append(p)

    out = []
    for lot, pids in lots.items():
        for pid in pids:
            own, joint = filed.get(pid, []), shared.get(pid, [])
            outline = outlines.get(lot) if len(pids) == 1 else None
            if outline and _changed_since_outlines(own + joint):
                outline = None
            # A permit shared with other parcels says something happened here, but not what.
            home = new_home(own) if len(pids) == 1 and not joint else None
            if outline or home:
                out.append(("orleans", pid, *(outline or (None, None)), *(home or (None,) * 6)))
    return sorted(out, key=lambda row: row[1])


def load(con: duckdb.DuckDBPyConnection, session: PoliteSession | None = None) -> dict:
    ensure_table(con)
    session = session or PoliteSession(raw_dir=config.RAW_DIR, timeout=180)
    outlines = footprints(fetch(session, FOOTPRINT_DATASET, FOOTPRINT_FIELDS, cache="buildings"))
    permits = fetch(session, PERMIT_DATASET, PERMIT_FIELDS, where=PERMIT_WHERE, cache="buildings")
    rows = match(con, outlines, permits)
    counts = {"footprints": sum(r[2] is not None for r in rows), "homes": sum(r[4] is not None for r in rows)}
    before = con.execute("SELECT COUNT(footprint), COUNT(permit_no) FROM parcel_building").fetchone()
    for (what, now), was in zip(counts.items(), before, strict=True):
        if not now or now < was * MIN_SHARE_OF_PREVIOUS:
            raise RuntimeError(
                f"[{what}] placed {now:,} parcels against {was:,} stored; keeping the last pull"
            )
    pulled_at = datetime.now(timezone.utc).replace(tzinfo=None)
    con.execute("BEGIN")
    con.execute("DELETE FROM parcel_building")
    # One array per column: a row at a time, 110,000 rows take two minutes.
    columns = [list(column) for column in zip(*rows, strict=True)]
    con.execute(
        f"INSERT INTO parcel_building SELECT {', '.join(['unnest(?)'] * len(columns))}, ?",
        [*columns, pulled_at],
    )
    con.execute("COMMIT")
    print(
        f"  building outlines: {counts['footprints']:,} parcels; homes built since 2012: {counts['homes']:,}"
    )
    return counts


def by_parcel(con, parcel: tuple[str, str] | None = None) -> dict[tuple, dict]:
    """(parish, parcel_id) -> what the property page shows: ``footprint`` and ``others`` (outlines on
    the lot besides the largest), ``home`` ({permit, finished, two_family, beds, baths, sqft}) for one
    built since 2012, and ``as_of``, the pull date."""
    sql = "SELECT COUNT(*) FROM information_schema.tables WHERE table_name = 'parcel_building'"
    if not con.execute(sql).fetchone()[0]:
        return {}
    where, params = ("WHERE parish = ? AND parcel_id = ?", list(parcel)) if parcel else ("", [])
    out = {}
    for parish, pid, footprint, others, permit, finished, two_family, beds, baths, sqft, at in con.execute(
        f"SELECT * FROM parcel_building {where}", params
    ).fetchall():
        facts = {"footprint": footprint, "others": others or None}
        if permit:
            home = {
                "permit": permit,
                "finished": finished.isoformat(),
                "two_family": two_family or None,
                "beds": beds,
                "baths": baths,
                "sqft": sqft,
            }
            facts["home"] = {k: v for k, v in home.items() if v is not None}
        facts["as_of"] = at.date().isoformat()
        out[(parish, pid)] = {k: v for k, v in facts.items() if v is not None}
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--db", default=str(config.DB_PATH))
    args = ap.parse_args(argv)
    con = duckdb.connect(args.db)
    print("Loading building outlines and new-construction permits for Orleans parcels...")
    load(con)
    con.close()
    print("Done.")


if __name__ == "__main__":
    main()
