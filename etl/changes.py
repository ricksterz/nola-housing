"""What changed on the roll between refreshes: owner, sale, values and flood zone, per parcel.

Each refresh rebuilds ``assessor_parcels`` (and ``parcel_flood``) from scratch, so the previous
state is gone once it finishes. Before a rebuild the tracked fields are copied aside; after it,
every parcel present both times whose field moved gets a row in ``parcel_changes``. The table only
ever grows, and the published database carries it from one refresh to the next, so a parcel's
timeline starts on the first refresh after this shipped (``detected_at`` is when the change was
first seen on the roll, not when it happened: a sale's own date, where the Assessor publishes one,
is in the value).

The fields match the watchlist's snapshot (``frontend/src/lib/watchlist.js`` ``snapshotOf``), so
the two say the same thing. Owners' mailing addresses are never tracked.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import duckdb

TABLE_SQL = """
CREATE TABLE IF NOT EXISTS parcel_changes (
    detected_at TIMESTAMP,
    parish VARCHAR,
    parcel_id VARCHAR,
    field VARCHAR,
    old_value VARCHAR,
    new_value VARCHAR,
    tax_year INTEGER,
    source VARCHAR
)
"""

# field -> (value as stored, value as compared). Both are SQL over the row's columns; NULL on
# either side means nothing to compare, so a field the source dropped (or gained) isn't news.
_MONEY = "CAST(CAST(round({c}) AS BIGINT) AS VARCHAR)"
ASSESSOR_FIELDS: dict[str, tuple[str, str]] = {
    # Owners compare without case and spacing: a source that re-spaces names isn't a sale.
    "owner": (
        "NULLIF(trim(regexp_replace(owner_name, '\\s+', ' ', 'g')), '')",
        "NULLIF(upper(trim(regexp_replace(owner_name, '\\s+', ' ', 'g'))), '')",
    ),
    # "date|price" like the watchlist; Jefferson publishes the price but not the date.
    "sale": (
        "CASE WHEN last_sale_date IS NULL AND coalesce(last_sale_price, 0) <= 0 THEN NULL "
        "ELSE coalesce(CAST(last_sale_date AS VARCHAR), '') || '|' || "
        f"coalesce({_MONEY.format(c='last_sale_price')}, '') END",
        None,
    ),
    "assessed": (_MONEY.format(c="assessed_val"), None),
    "market": (_MONEY.format(c="tot_mkt_val"), None),
    "exempt": (_MONEY.format(c="coalesce(exempt_val, homestead_exempt_val)"), None),
}
FLOOD_FIELDS: dict[str, tuple[str, str]] = {
    "zone": ("NULLIF(upper(trim(flood_zone)), '')", None),
}

# A field that moved on more than this share of a parish's parcels in one refresh is a reshaped
# source (or a whole new roll, which assessed_value_history already keeps), not news about each
# parcel: those rows are skipped with a warning. Small parishes (tests, a partial pull) are exempt.
MAX_SHARE = {"assessor": 0.25, "flood": 0.5}
MIN_PARCELS_FOR_LIMIT = 200


def ensure_table(con: duckdb.DuckDBPyConnection) -> None:
    con.execute(TABLE_SQL)


def _exists(con, table: str) -> bool:
    return bool(
        con.execute(
            "SELECT COUNT(*) FROM information_schema.tables "
            "WHERE table_name = ? AND table_type = 'BASE TABLE'",
            [table],
        ).fetchone()[0]
    )


def _select(table: str, fields: dict[str, tuple[str, str]], where: str = "") -> str:
    cols = ", ".join(f"{shown} AS {f}" for f, (shown, _) in fields.items())
    keys = ", ".join(f"{compared or shown} AS _k_{f}" for f, (shown, compared) in fields.items())
    year = "tax_year" if table == "assessor_parcels" else "NULL"
    return (
        f"SELECT parish, parcel_id, CAST({year} AS INTEGER) AS tax_year, {cols}, {keys} FROM {table} {where}"
    )


def snapshot(
    con, table: str, fields: dict[str, tuple[str, str]], name: str, parish: str | None = None
) -> bool:
    """Copy ``table``'s tracked fields to the temp table ``name``. False when there's nothing yet."""
    if not _exists(con, table):
        return False
    where, params = ("WHERE parish = ?", [parish]) if parish else ("", [])
    try:
        con.execute(f"CREATE OR REPLACE TEMP TABLE {name} AS {_select(table, fields, where)}", params)
    except duckdb.BinderException as e:  # a table built before a tracked column existed
        print(f"  {table} predates the change history's columns ({e}); not comparing this refresh")
        return False
    return True


def record(
    con,
    before: str,
    table: str,
    fields: dict[str, tuple[str, str]],
    source: str,
    parish: str | None = None,
    now: datetime | None = None,
) -> dict[str, int]:
    """Diff the snapshot ``before`` against ``table`` now; append the moves to parcel_changes.

    Returns {field: rows recorded}. Drops the snapshot."""
    ensure_table(con)
    now = now or datetime.now(timezone.utc).replace(tzinfo=None)
    where, params = ("WHERE parish = ?", [parish]) if parish else ("", [])
    con.execute(f"CREATE OR REPLACE TEMP TABLE _changes_after AS {_select(table, fields, where)}", params)
    sizes = dict(
        con.execute(
            f"SELECT a.parish, COUNT(*) FROM _changes_after a JOIN {before} b USING (parish, parcel_id) "
            "GROUP BY 1"
        ).fetchall()
    )
    out: dict[str, int] = {}
    for f in fields:
        moved = f"""
            FROM {before} b JOIN _changes_after a USING (parish, parcel_id)
            WHERE b._k_{f} IS NOT NULL AND a._k_{f} IS NOT NULL AND b._k_{f} <> a._k_{f}"""
        counts = dict(con.execute(f"SELECT a.parish, COUNT(*) {moved} GROUP BY 1").fetchall())
        keep = []
        for p, n in counts.items():
            if sizes[p] >= MIN_PARCELS_FOR_LIMIT and n > MAX_SHARE[source] * sizes[p]:
                print(f"  [{p}] {f} moved on {n} of {sizes[p]} parcels: a reshaped source, not recorded")
            else:
                keep.append(p)
        if not keep:
            continue
        con.execute(
            f"""INSERT INTO parcel_changes
                SELECT ?, a.parish, a.parcel_id, ?, b.{f}, a.{f}, a.tax_year, ?
                {moved} AND a.parish IN ({", ".join("?" * len(keep))})""",
            [now, f, source, *keep],
        )
        out[f] = sum(counts[p] for p in keep)
    con.execute(f"DROP TABLE IF EXISTS {before}")
    con.execute("DROP TABLE IF EXISTS _changes_after")
    if out:
        print("  parcel changes recorded: " + ", ".join(f"{f} {n}" for f, n in out.items()))
    return out


def by_parcel(con, limit: int = 25, parcel: tuple[str, str] | None = None) -> dict[tuple, list[dict]]:
    """The latest ``limit`` changes per (parish, parcel_id), newest first, for the property pages.
    ``parcel`` = (parish, parcel_id) reads just that one (the API)."""
    if not _exists(con, "parcel_changes"):
        return {}
    where, params = ("WHERE parish = ? AND parcel_id = ?", list(parcel)) if parcel else ("", [])
    rows = con.execute(
        f"""SELECT parish, parcel_id, CAST(CAST(detected_at AS DATE) AS VARCHAR), field, old_value, new_value,
                   tax_year
            FROM (SELECT *, ROW_NUMBER() OVER (
                      PARTITION BY parish, parcel_id ORDER BY detected_at DESC, field) AS rn
                  FROM parcel_changes {where})
            WHERE rn <= ? ORDER BY parish, parcel_id, detected_at DESC, field""",
        [*params, limit],
    ).fetchall()
    out: dict[tuple, list[dict]] = {}
    for parish, pid, seen, field, old, new, year in rows:
        out.setdefault((parish, pid), []).append(
            {"date": seen, "field": field, "old": old, "new": new, "tax_year": year}
        )
    return out


def redact_owners(items: list[dict]) -> list[dict]:
    """A timeline with owner names left out (REDACT_OWNER_NAMES): the change stays, the names go."""
    return [{**c, "old": None, "new": None} if c["field"] == "owner" else c for c in items]


def first_tracked(con) -> str | None:
    """When the record starts (the earliest refresh that recorded anything), as YYYY-MM-DD."""
    if not _exists(con, "parcel_changes"):
        return None
    row = con.execute("SELECT CAST(CAST(MIN(detected_at) AS DATE) AS VARCHAR) FROM parcel_changes").fetchone()
    return row[0] if row else None


# How far back the site-wide feed (data/changes.json) reaches. Atlas Watch reads it to tell a reader
# which saved homes moved; it is weekly at most, so a few months covers a long absence.
FEED_DAYS = 120


class Feed:
    """The site-wide "what changed" feed: [lookup, field, date, zip] per change in the last
    FEED_DAYS days. ``lookup`` is what the watchlist stores for a property (the text that opens its
    page), so a browser can match it against a saved list without asking anyone. No owner names
    and no values: those stay on each property's own page."""

    def __init__(self, today: date | None = None):
        self.today = today or datetime.now(timezone.utc).date()
        self.cutoff = (self.today - timedelta(days=FEED_DAYS)).isoformat()
        self.items: list[list] = []

    def add(self, lookup: str, parcel: dict, moved: list[dict]) -> None:
        for c in moved:
            if c["date"] >= self.cutoff:
                self.items.append([lookup, c["field"], c["date"], parcel.get("zip_code") or None])

    def payload(self, tracked_since: str | None) -> dict:
        items = sorted(self.items, key=lambda r: (r[2], r[0], r[1]), reverse=True)
        return {
            "updated": items[0][2] if items else None,
            "from": max(self.cutoff, tracked_since) if tracked_since else None,
            "items": items,
        }
