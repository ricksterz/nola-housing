"""What an open code-enforcement case is about: the violations the City cited, the fees it lists as
unpaid and the next hearing, from the City's open-data portal (public domain).

violations        https://data.nola.gov/d/3ehi-je3s: one row per violation cited, over the whole case.
active pipeline   https://data.nola.gov/d/8pqz-ftzc: unpaid fees and the next hearing date.

Only for cases the full case list (``code_cases``, etl/load_city_records.py) says are open. The
pipeline has its own open/closed flag, and it is wrong for about half the cases it calls open: it
still says "awaiting title research" for ones the full list says were "subsequently closed".

Unpaid fees are kept only where the latest hearing ended in a guilty finding: the pipeline goes on
listing them after a dismissal, and before a hearing nothing has been decided.

Named fields only, never the violations' free-text ``description``. A pull that fails or reads far
fewer cases than the last one keeps the previous rows. Run after load_city_records.

    python -m etl.load_case_details
"""

from __future__ import annotations

import argparse
import re
from datetime import datetime, timezone

import duckdb

from . import config
from .assessor.http import PoliteSession
from .load_city_records import _day, _money, _text, fetch

VIOLATIONS_DATASET = "3ehi-je3s"
PIPELINE_DATASET = "8pqz-ftzc"
VIOLATION_FIELDS = ("caseno", "codesection", "violation")
PIPELINE_FIELDS = ("caseno", "unpaidfees", "nexthearingdate")
MIN_SHARE_OF_PREVIOUS = 0.5

TABLE_SQL = """
    CREATE TABLE IF NOT EXISTS code_case_details (
        case_no VARCHAR, cited VARCHAR[], unpaid DOUBLE, next_hearing DATE, pulled_at TIMESTAMP
    )
"""

# "160 Weeds and Plant Growth", "28-21(a) Fences and Walls": the code section, then the name.
_SECTION = re.compile(r"^\d[\d-]*(\([a-z]\))?\s+", re.IGNORECASE)
_GUILTY = re.compile(r"\s*(found )?guilty\b", re.IGNORECASE)  # "Guilty: Abated", "Found Guilty"
# The same violation under the old and new housing codes, and a checklist question used as a name.
_SAME = {
    "roofs": "roof",
    "paint / protective treatment": "paint or protective treatment",
    "upright boards/framing": "upright boards or framing",
    "upright boards / framing": "upright boards or framing",
    "sanitation of property and premises": "sanitation",
    "duty to mow grass": "uncut grass",
    "duty to remove trash and debris": "trash and debris",
    "boarded and secured": "boarding and securing the building",
    "is address number for building clearly visible from the street?": "address number on the building",
    "premises identification": "address number on the building",
}


def ensure_table(con: duckdb.DuckDBPyConnection) -> None:
    con.execute(TABLE_SQL)


def violation_name(value) -> str | None:
    """'160 Weeds and Plant Growth' -> 'weeds and plant growth'."""
    text = _text(value)
    if not text:
        return None
    name = _SECTION.sub("", text).strip().lower()
    return _SAME.get(name, name) or None


def cited(rows: list[dict], cases: set[str]) -> dict[str, list[str]]:
    """case number -> the different violations cited, in code-section order."""
    found: dict[str, dict[str, str]] = {}
    for r in rows:
        case, name = _text(r.get("caseno")), violation_name(r.get("violation"))
        if case in cases and name:
            section = _text(r.get("codesection")) or "~"
            names = found.setdefault(case, {})
            names[name] = min(section, names.get(name, section))
    return {case: sorted(names, key=lambda n: (names[n], n)) for case, names in found.items()}


def load(con: duckdb.DuckDBPyConnection, session: PoliteSession | None = None) -> dict:
    ensure_table(con)
    session = session or PoliteSession(raw_dir=config.RAW_DIR, timeout=180)
    results = dict(con.execute("SELECT case_no, hearing_result FROM code_cases WHERE open").fetchall())
    open_cases = set(results)
    guilty = {case for case, result in results.items() if _GUILTY.match(result or "")}
    names = cited(fetch(session, VIOLATIONS_DATASET, VIOLATION_FIELDS, cache="case_details"), open_cases)
    pipeline = {
        case: (_money(r.get("unpaidfees")) if case in guilty else None, _day(r.get("nexthearingdate")))
        for r in fetch(session, PIPELINE_DATASET, PIPELINE_FIELDS, cache="case_details")
        if (case := _text(r.get("caseno"))) in open_cases
    }
    rows = [
        (case, names.get(case, []), *pipeline.get(case, (None, None)))
        for case in sorted(names.keys() | pipeline.keys())
    ]
    rows = [r for r in rows if r[1] or r[2] or r[3]]
    counts = {"cited": sum(bool(r[1]) for r in rows), "unpaid": sum(r[2] is not None for r in rows)}
    before = con.execute("SELECT COUNT(*) FILTER (len(cited) > 0), COUNT(unpaid) FROM code_case_details")
    for (what, now), was in zip(counts.items(), before.fetchone(), strict=True):
        if not now or now < was * MIN_SHARE_OF_PREVIOUS:
            raise RuntimeError(f"[{what}] read {now:,} cases against {was:,} stored; keeping the last pull")
    pulled_at = datetime.now(timezone.utc).replace(tzinfo=None)
    con.execute("BEGIN")
    con.execute("DELETE FROM code_case_details")
    con.execute(
        "INSERT INTO code_case_details SELECT unnest(?), unnest(?), unnest(?), unnest(?)::DATE, ?",
        [*(list(column) for column in zip(*rows, strict=True)), pulled_at],
    )
    con.execute("COMMIT")
    print(
        f"  open cases: {len(open_cases):,}; with violations: {counts['cited']:,}; "
        f"with unpaid fees: {counts['unpaid']:,}"
    )
    return counts


def by_case(con) -> dict[str, dict]:
    """case number -> {"cited": [...], "unpaid": dollars, "next_hearing": date}, each only if known."""
    sql = "SELECT COUNT(*) FROM information_schema.tables WHERE table_name = 'code_case_details'"
    if not con.execute(sql).fetchone()[0]:
        return {}
    return {
        case: {
            k: v
            for k, v in {
                "cited": names or None,
                "unpaid": round(unpaid) if unpaid else None,
                "next_hearing": hearing.isoformat() if hearing else None,
            }.items()
            if v is not None
        }
        for case, names, unpaid, hearing in con.execute(
            "SELECT case_no, cited, unpaid, next_hearing FROM code_case_details"
        ).fetchall()
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--db", default=str(config.DB_PATH))
    args = ap.parse_args(argv)
    con = duckdb.connect(args.db)
    print("Loading violations, unpaid fees and hearings for open code-enforcement cases...")
    load(con)
    con.close()
    print("Done.")


if __name__ == "__main__":
    main()
