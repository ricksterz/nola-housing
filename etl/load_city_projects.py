"""Street work and planning cases in New Orleans, from the City's open-data portal.

road projects     https://data.nola.gov/d/u5mk-y9z4: one row per street block, with the Public Works
                  project, its phase and its listed dates.
pipe work         https://data.nola.gov/d/bsnu-de3a: the Sewerage & Water Board's work on the block.
street map        https://data.nola.gov/d/22q2-dqpb: each block's street, house numbers and line. Its
                  ``centerlineid`` is the projects' ``segmentid``.
planning cases    https://data.nola.gov/d/xxb5-5azv: variances, conditional uses, zoning changes, lot
                  splits and the like.

Both belong to a place, not a parcel, so they are exported as two citywide files and the property page
finds what is near its address (``frontend/src/lib/cityProjects.js``).

Named fields only: never the projects' ``outreach_contact`` or the cases' ``lead_staff`` (people), nor
the cases' free-text ``description`` (it names applicants). A pull that fails or reads far less than
the last one keeps the previous rows.

    python -m etl.load_city_projects
"""

from __future__ import annotations

import argparse
import calendar
import json
import math
import re
from collections import Counter
from datetime import date, datetime, timedelta, timezone

import duckdb

from . import config
from .assessor.http import PoliteSession
from .load_address_points import roll_address
from .load_city_records import _day, _text, fetch

ROADS_DATASET = "u5mk-y9z4"
PIPES_DATASET = "bsnu-de3a"
STREETS_DATASET = "22q2-dqpb"
PLANNING_DATASET = "xxb5-5azv"
ROAD_FIELDS = ("segmentid", "projid", "project_name", "consttype", "current_phase", "startqtr", "endqtr")
PIPE_FIELDS = ("segmentid", "projid", "ssstat", "sstype")
RANGE_FIELDS = ("fromleft", "toleft", "fromright", "toright")
STREET_FIELDS = ("centerlineid", "fullname", *RANGE_FIELDS, "the_geom")
PLANNING_FIELDS = (
    "case_num",
    "case_type",
    "address",
    "filing_date",
    "current_status",
    "open_closed",
    "previous_meeting_status",
    "next_meeting",
    "next_meeting_date",
    "longitude",
    "latitude",
)
ACTIVE_ROADS = "current_phase in('Planned','Construction')"
MIN_SHARE_OF_PREVIOUS = 0.5
# Old cases are never closed out on the City's list (it calls 300 from 2004 open), so only recent ones.
CASE_DAYS = 730
NOTICE_DAYS = 365

TABLES = {
    "street_work": "segment_id VARCHAR, project_id VARCHAR, project VARCHAR, work VARCHAR, phase VARCHAR, "
    "start VARCHAR, finish VARCHAR, finish_by DATE, pipes VARCHAR[], street VARCHAR, low INTEGER, "
    "high INTEGER, line DOUBLE[][], pulled_at TIMESTAMP",
    "planning_cases": "case_no VARCHAR, kinds VARCHAR[], filed DATE, open BOOLEAN, step VARCHAR, "
    "result VARCHAR, hearing DATE, hearing_by VARCHAR, addresses VARCHAR[], lat DOUBLE, lng DOUBLE, "
    "pulled_at TIMESTAMP",
}

# "Milan Group A (PMOPI)", "... Group 4 (RR036 / RR110)": funding and project codes, not a name.
_CODES = re.compile(r"\s*\((?:[A-Z]{3,6}|[A-Z]{2,4}\d+(?:\s*/\s*[A-Z]{2,4}\d+)*)\)\s*$")
_DOCKET = re.compile(r"^[A-Z]")  # "ZD001-27"; the number an application gets first is "26-1689"
_QUARTER = re.compile(r"^([A-Z][a-z]{2})-([A-Z][a-z]{2}) (20\d\d)$")
_MONTHS = {m: i for i, m in enumerate(calendar.month_abbr) if m}
_PIPES = ("drainage", "sewer", "water")

NOTICE = "NPP Notifications"
# Rules for the whole city or a street's name, filed at City Hall's address.
_CITYWIDE = {"Text Amendment", "Street Name Change"}
_CITY_HALL = "1300 PERDIDO ST"
_MISTAKE = re.compile(r"^(void|incorrect)\b", re.IGNORECASE)
# The City also keeps internal deadlines in the meeting field (some on New Year's Day). The Planning
# Commission sits on Tuesdays and the zoning board on Mondays; staff decide lot splits without one.
_MEETING_DAY = {"City Planning Commission": 1, "Board of Zoning Adjustments": 0}
_NO_HEARING = {"Minor Subdivision", "Design Review", NOTICE}
_INTAKE = re.compile(r"^(application (submitted|deficiencies|returned)|completeness)", re.IGNORECASE)
_RESULTS = {
    "approval": "approved",
    "approved": "approved",
    "approved - conditions": "approved with conditions",
    "denial": "denied",
    "denied": "denied",
    "deferred": "deferred",
    "withdrawn": "withdrawn",
}


def ensure_tables(con: duckdb.DuckDBPyConnection) -> None:
    for table, columns in TABLES.items():
        con.execute(f"CREATE TABLE IF NOT EXISTS {table} ({columns})")


def listed_date(value) -> tuple[str | None, str | None]:
    """(what to show, the last day it covers): "06/23/2025" -> ISO twice; "Jul-Sep 2028" -> itself and
    2028-09-30; "TBD" -> neither."""
    text = _text(value) or ""
    quarter = _QUARTER.match(text)
    if quarter and quarter[1] in _MONTHS and quarter[2] in _MONTHS:
        year, month = int(quarter[3]), _MONTHS[quarter[2]]
        last = date(year, month, calendar.monthrange(year, month)[1])
        return f"{quarter[1]}–{quarter[2]} {year}", last.isoformat()
    try:
        day = datetime.strptime(text, "%m/%d/%Y").date().isoformat()
    except ValueError:
        return None, None
    return day, day


def project_name(value) -> str | None:
    """The name without its codes; the City cuts long ones off mid-list, so those end in "…"."""
    text = _CODES.sub("", _text(value) or "")
    return f"{text}…" if text.count("(") > text.count(")") else text or None


def simplify(points: list, tolerance_m: float = 5) -> list[list[float]]:
    """The line with points closer than ``tolerance_m`` to it dropped (most blocks end up as two)."""
    if len(points) < 3:
        return [[round(x, 5), round(y, 5)] for x, y in points]
    (ax, ay), (bx, by) = points[0], points[-1]
    kx, ky = 111_320 * math.cos(math.radians(ay)), 110_570
    dx, dy = (bx - ax) * kx, (by - ay) * ky
    length2 = dx * dx + dy * dy

    def off(p):
        px, py = (p[0] - ax) * kx, (p[1] - ay) * ky
        t = max(0, min(1, (px * dx + py * dy) / length2)) if length2 else 0
        return math.hypot(px - t * dx, py - t * dy)

    far = max(range(1, len(points) - 1), key=lambda i: off(points[i]))
    if off(points[far]) <= tolerance_m:
        return simplify([points[0], points[-1]])
    return simplify(points[: far + 1], tolerance_m)[:-1] + simplify(points[far:], tolerance_m)


def _block(row: dict) -> tuple | None:
    """(street as the roll writes it, lowest and highest house number, line), or None without a line."""
    parts = (row.get("the_geom") or {}).get("coordinates") or []
    # A few blocks are drawn in several pieces; the longest is enough to measure from.
    line = simplify(max(parts, key=len)) if parts else []
    if len(line) < 2:
        return None
    numbers = [n for k in RANGE_FIELDS if (n := int(float(row.get(k) or 0))) > 0]
    # The roll's abbreviations apply to a numbered address, so give it a number and take it off.
    street, _ = roll_address(f"1 {row['fullname']}") if _text(row.get("fullname")) else (None, None)
    return street and street[2:], min(numbers, default=None), max(numbers, default=None), line


def street_rows(roads: list[dict], pipes: list[dict], streets: list[dict]) -> list[tuple]:
    blocks = {_text(s.get("centerlineid")): s for s in streets}
    planned = {
        (_text(p.get("segmentid")), _text(p.get("projid"))): [
            word for word in _PIPES if word in (p.get("sstype") or "").lower()
        ]
        for p in pipes
        if _text(p.get("ssstat")) in ("Planned", "Construction")
    }
    rows = {}
    for r in roads:
        segment, project_id = _text(r.get("segmentid")), _text(r.get("projid"))
        phase, name = _text(r.get("current_phase")), project_name(r.get("project_name"))
        block = _block(blocks[segment]) if segment in blocks else None
        if phase not in ("Planned", "Construction") or not name or not block:
            continue
        start, _ = listed_date(r.get("startqtr"))
        finish, finish_by = listed_date(r.get("endqtr"))
        rows[segment] = (
            *(segment, project_id, name, _text(r.get("consttype")), phase, start, finish, finish_by),
            planned.get((segment, project_id), []),
            *block,
        )
    return [rows[k] for k in sorted(rows)]


def _addresses(value) -> list[str]:
    found = (roll_address(part)[0] for part in (value or "").split(","))
    return list(dict.fromkeys(a.rstrip(" -") for a in found if a and a[0].isdigit()))


def _step(status, common: set[str]) -> str | None:
    """The City's workflow step without its "(BZA)" tag; None for one-off notes typed into the field."""
    text = _text(status)
    return re.sub(r"\s*\([^)]*\)$", "", text) if text in common else None


def planning_rows(cases: list[dict], today: date) -> list[tuple]:
    counts = Counter(_text(c.get("current_status")) for c in cases)
    common = {status for status, n in counts.items() if status and n >= 3}
    since, notice_since = (str(today - timedelta(days=d)) for d in (CASE_DAYS, NOTICE_DAYS))
    rows = {}
    for c in cases:
        number, filed = (_text(c.get("case_num")) or "").upper(), _day(c.get("filing_date"))
        kinds = [k for k in (_text(part) for part in (c.get("case_type") or "").split(",")) if k]
        status, addresses = _text(c.get("current_status")) or "", _addresses(c.get("address"))
        lat, lng = float(c.get("latitude") or 0), float(c.get("longitude") or 0)
        if (
            not number
            or not filed
            or not kinds
            or not addresses
            or _CITYWIDE & set(kinds)
            or _CITY_HALL in addresses
            or _MISTAKE.match(status)
            or not (29.8 < lat < 30.2 and -90.2 < lng < -89.6)
            or filed < (notice_since if kinds == [NOTICE] else since)
        ):
            continue
        is_open = _text(c.get("open_closed")) == "Open"
        body, hearing = _text(c.get("next_meeting")), _day(c.get("next_meeting_date"))
        if (
            not is_open
            or not hearing
            or _NO_HEARING & set(kinds)
            or _INTAKE.match(status)
            or date.fromisoformat(hearing).weekday() != _MEETING_DAY.get(body)
        ):
            body = hearing = None
        result = _RESULTS.get((_text(c.get("previous_meeting_status")) or "").lower())
        row = (
            *(number, kinds, filed, is_open, _step(status, common), result, hearing, body),
            *(addresses, round(lat, 5), round(lng, 5)),
        )
        if number not in rows or filed > rows[number][2]:
            rows[number] = row
    return [row for _, row in sorted(rows.items()) if not _superseded(row, rows.values())]


def _superseded(row: tuple, rows) -> bool:
    """Whether a later record at the same address stands for this one: an application's docket for the
    number it came in under, and an application (or a newer notice) for a notice to neighbors."""
    number, kinds, filed, *_, addresses, _, _ = row
    if kinds != [NOTICE] and _DOCKET.match(number):
        return False
    for other, other_kinds, other_filed, *_, other_addresses, _, _ in rows:
        if other == number or not set(addresses) & set(other_addresses):
            continue
        if kinds == [NOTICE]:
            if (other_filed, other) > (filed, number):
                return True
        elif other_kinds == kinds and _DOCKET.match(other):
            return True
    return False


def _replace(con, table: str, rows: list[tuple], pulled_at) -> int:
    before = con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
    if not rows or len(rows) < before * MIN_SHARE_OF_PREVIOUS:
        raise RuntimeError(f"[{table}] read {len(rows):,} rows against {before:,} stored; last pull kept")
    con.execute("BEGIN")
    con.execute(f"DELETE FROM {table}")
    con.executemany(
        f"INSERT INTO {table} VALUES ({', '.join('?' * (len(rows[0]) + 1))})",
        [(*row, pulled_at) for row in rows],
    )
    con.execute("COMMIT")
    return len(rows)


def load_street_work(con, session, now: datetime) -> int:
    roads = fetch(session, ROADS_DATASET, ROAD_FIELDS, where=ACTIVE_ROADS, cache="city_projects")
    pipes = fetch(session, PIPES_DATASET, PIPE_FIELDS, cache="city_projects")
    streets = fetch(session, STREETS_DATASET, STREET_FIELDS, cache="city_projects")
    rows = street_rows(roads, pipes, streets)
    # Blocks the street map doesn't know are left out; if that is many, the IDs no longer match.
    if len(rows) < len(roads) * 0.8:
        raise RuntimeError(f"[street_work] placed {len(rows):,} of {len(roads):,} blocks; last pull kept")
    count = _replace(con, "street_work", rows, now)
    print(f"  street work: {count:,} blocks of {len(roads):,} planned or under construction")
    return count


def load_planning(con, session, now: datetime) -> int:
    rows = planning_rows(fetch(session, PLANNING_DATASET, PLANNING_FIELDS, cache="city_projects"), now.date())
    count = _replace(con, "planning_cases", rows, now)
    print(f"  planning cases: {count:,} recent; with a hearing listed: {sum(bool(r[6]) for r in rows):,}")
    return count


def load(con: duckdb.DuckDBPyConnection, session: PoliteSession | None = None, now=None) -> dict:
    """Both pulls; one failing doesn't stop the other, and is raised at the end."""
    ensure_tables(con)
    session = session or PoliteSession(raw_dir=config.RAW_DIR, timeout=180)
    now = now or datetime.now(timezone.utc).replace(tzinfo=None)
    counts, errors = {}, []
    for name, pull in (("street_work", load_street_work), ("planning_cases", load_planning)):
        try:
            counts[name] = pull(con, session, now)
        except Exception as e:
            errors.append(e)
            print(f"  {name} failed: {e}")
    if errors:
        raise errors[0]
    return counts


def _rows(con, table: str, order: str) -> tuple[list[dict], str | None]:
    sql = "SELECT COUNT(*) FROM information_schema.tables WHERE table_name = ?"
    if not con.execute(sql, [table]).fetchone()[0]:
        return [], None
    cursor = con.execute(f"SELECT * FROM {table} ORDER BY {order}")
    names = [c[0] for c in cursor.description]
    rows = [dict(zip(names, r, strict=True)) for r in cursor.fetchall()]
    return rows, rows[0]["pulled_at"].date().isoformat() if rows else None


def _known(**fields) -> dict:
    return {k: v for k, v in fields.items() if v not in (None, [], "")}


def street_work_file(con) -> dict:
    """``{as_of, projects, blocks}``; a block points at its project by position."""
    rows, as_of = _rows(con, "street_work", "project_id, segment_id")
    projects, blocks = {}, []
    for r in rows:
        project = _known(
            name=r["project"],
            phase=r["phase"],
            start=r["start"],
            finish=r["finish"],
            finish_by=r["finish_by"] and r["finish_by"].isoformat(),
        )
        at = projects.setdefault(json.dumps([r["project_id"], project]), (len(projects), project))[0]
        blocks.append(
            {"project": at, "line": r["line"]}
            | _known(work=r["work"], pipes=r["pipes"], street=r["street"], low=r["low"], high=r["high"])
        )
    return {"as_of": as_of, "projects": [p for _, p in projects.values()], "blocks": blocks}


def planning_file(con) -> dict:
    rows, as_of = _rows(con, "planning_cases", "filed DESC, case_no")
    cases = [
        {"open": r["open"]}
        | _known(
            no=r["case_no"],
            kinds=r["kinds"],
            filed=r["filed"].isoformat(),
            step=r["step"],
            result=r["result"],
            hearing=r["hearing"] and r["hearing"].isoformat(),
            hearing_by=r["hearing_by"],
            addresses=r["addresses"],
            lat=r["lat"],
            lng=r["lng"],
        )
        for r in rows
    ]
    return {"as_of": as_of, "cases": cases}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--db", default=str(config.DB_PATH))
    args = ap.parse_args(argv)
    con = duckdb.connect(args.db)
    print("Loading the City's street work and planning cases...")
    load(con)
    con.close()
    print("Done.")


if __name__ == "__main__":
    main()
