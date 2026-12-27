"""Refresh the assessor leg for one or both parishes and rebuild the join.

Cadence (see .github/workflows/refresh-assessor.yml):
    orleans    Jul 15 – Aug 15 open-rolls window: pull at window open (preliminary values)
               and again after close (final).
    jefferson  annual: after rolls are certified following the Aug 15 – Sep 15 inspection period.

    python -m etl.refresh_assessor --parish orleans
    python -m etl.refresh_assessor --auto      # pick parish(es) from today's date
"""

import argparse
import os
from datetime import date, datetime, timezone

import duckdb

from . import build_join, config, db_compact, load_assessor, load_flood


def parishes_in_window(today: date | None = None) -> list[str]:
    today = today or date.today()
    out = []
    for parish, meta in config.PARISHES.items():
        start = date(today.year, *map(int, meta["refresh_window"]["start"].split("-")))
        end = date(today.year, *map(int, meta["refresh_window"]["end"].split("-")))
        if start <= today <= end:
            out.append(parish)
    return out


# How old a parish's data may get while its source is down before the refresh fails loudly. The
# Orleans pull runs Monday and Thursday, so three weeks is several missed attempts in a row;
# Jefferson's runs monthly, so it gets a missed month and a half.
STALE_AFTER_DAYS = 21
STALE_AFTER_DAYS_BY_PARISH = {"jefferson": 45}


def _rebuild(con: duckdb.DuckDBPyConnection, db_path: str) -> None:
    """Carry over prior flood zones, rebuild the join, and compact the database."""
    print("Rebuilding join...")
    load_flood.carry_over_by_lot(con)  # re-keyed records keep their lot's flood zone
    build_join.build(con)
    print("Compacting database (DuckDB's VACUUM doesn't reclaim space; a raw copy does)...")
    db_compact.compact(con, db_path)
    # The workflow publishes on this even when the step then fails on a stale parish.
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as f:
            f.write("rebuilt=true\n")


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=str(config.DB_PATH))
    ap.add_argument("--parish", choices=list(config.PARISHES), action="append")
    ap.add_argument("--auto", action="store_true", help="refresh whichever parish is in its window today")
    ap.add_argument("--tax-year", type=int)
    ap.add_argument("--force-search-ui", action="store_true")
    ap.add_argument("--max-records", type=int)
    args = ap.parse_args(argv)

    parishes = args.parish or (parishes_in_window() if args.auto else list(config.PARISHES))
    if not parishes:
        print("No parish is in its refresh window today; nothing to do.")
        return

    con = duckdb.connect(args.db)
    print(f"Refreshing assessor data for: {', '.join(parishes)}")
    try:
        load_assessor.load(
            con,
            parishes=tuple(parishes),
            tax_year=args.tax_year,
            force_search_ui=args.force_search_ui,
            max_records=args.max_records,
        )
    except load_assessor.SourceUnavailable as e:
        # The source being down isn't news while the data it last gave is recent: say so and let
        # the next scheduled run try again. Fail (and email) once the data is getting stale.
        last = load_assessor.last_bulk_pull(con, e.parish)
        age = (datetime.now(timezone.utc).replace(tzinfo=None) - last).days if last else None
        if e.loaded:
            # A parish did load: rebuild with its fresh data before deciding whether the failed one
            # fails the run, so a stale failure still leaves the fresh parish ready to publish.
            _rebuild(con, args.db)
        if getattr(e, "overlay_incomplete", False):
            # GIS is current and some Assessor-roll streets already overlaid: publish that, then
            # fail so the workflow starts the continuation that finishes the remaining streets.
            if not e.loaded:
                _rebuild(con, args.db)
            print(f"::error::{e} A continuation run will finish the overlay.")
            raise
        if e.gone:
            # The address no longer exists: retrying won't help, and quietly keeping the last load
            # is how Orleans owners froze at Nov 14, 2026. Fail now so the run's email says so.
            print(f"::error::{e} The source is gone from its address; update etl/config.py ASSESSOR_SOURCES.")
            raise
        if age is None or age > STALE_AFTER_DAYS_BY_PARISH.get(e.parish, STALE_AFTER_DAYS):
            raise
        if not e.loaded:
            # load() rebuilt the assessor tables before raising, and this run publishes: rebuild the
            # join with them too, or the published database pairs migrated assessor tables with an
            # old join (how 420 Bonnabel Blvd's full exemption stayed a "homestead" on the site).
            _rebuild(con, args.db)
        print(f"::warning::{e} The data is from {last:%Y-%m-%d} ({age} days old); the next run retries.")
        return
    _rebuild(con, args.db)
    print("Done.")


if __name__ == "__main__":
    main()
