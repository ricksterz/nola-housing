"""Assessor leg: land Jefferson + Orleans parcel records in ``assessor_parcels_raw`` and derive
``assessor_parcels`` (current record per parcel) and ``assessed_value_history`` (one row per
parcel per tax year, appended on every refresh so value history accumulates across rolls).

Per parish the loader:
  1. probes the configured official bulk options (ArcGIS parcel layer / Socrata dataset) and
     uses the first one whose fields map to the parcel schema;
  2. otherwise batch-pulls the public search UI under the polite rate limits in ``etl.config``,
     seeded from ASSESSOR_SEED_FILE and/or parcel IDs already in the database, with a
     checkpoint so a capped run resumes on the next invocation.

Raw payloads (attributes / label pairs / value tables) are kept as JSON alongside the parsed
columns so the parsed schema can be re-derived without another pull.
"""

import argparse
import json
import logging
from datetime import date, datetime, timezone

import duckdb
import requests

from . import changes, config, geocode
from .assessor import ADAPTERS, bulk, jefferson_roll
from .assessor.base import PARCEL_FIELDS, ParcelRecord
from .assessor.http import BudgetExhausted, PoliteSession
from .assessor.search_ui import Checkpoint, load_seed_ids, pull_parcels

log = logging.getLogger(__name__)

RAW_COLUMNS = PARCEL_FIELDS + ("source_kind", "source_url", "fetched_at", "payload")

_TYPES = {
    "land_area": "DOUBLE",
    "building_area": "DOUBLE",
    "year_built": "INTEGER",
    "land_val": "DOUBLE",
    "bld_val": "DOUBLE",
    "tot_mkt_val": "DOUBLE",
    "assessed_val": "DOUBLE",
    "homestead_exempt_val": "DOUBLE",
    "exempt_val": "DOUBLE",
    "taxable_val": "DOUBLE",
    "tax_year": "INTEGER",
    "last_sale_date": "DATE",
    "last_sale_price": "DOUBLE",
    "lat": "DOUBLE",
    "lng": "DOUBLE",
    "fetched_at": "TIMESTAMP",
    "payload": "JSON",
    "last_sale_qualified": "BOOLEAN",
}


def ensure_tables(con: duckdb.DuckDBPyConnection) -> None:
    cols = ", ".join(f"{c} {_TYPES.get(c, 'VARCHAR')}" for c in RAW_COLUMNS)
    con.execute(f"CREATE TABLE IF NOT EXISTS assessor_parcels_raw ({cols})")
    # The committed database predates newer fields; add whatever columns it's missing.
    for c in RAW_COLUMNS:
        con.execute(
            f"ALTER TABLE assessor_parcels_raw ADD COLUMN IF NOT EXISTS {c} {_TYPES.get(c, 'VARCHAR')}"
        )
    con.execute(
        """
        CREATE TABLE IF NOT EXISTS assessor_bulk_probes (
            probed_at TIMESTAMP, parish VARCHAR, kind VARCHAR, url VARCHAR, ok BOOLEAN,
            reason VARCHAR, record_count BIGINT, field_map JSON
        )
        """
    )


class SourceUnavailable(RuntimeError):
    """Every bulk source for a parish failed (down, timing out); its previous load is kept.

    ``loaded`` names the parishes that loaded successfully in the same run, so the
    caller can rebuild the derived tables from what loaded instead of publishing
    stale ones (see ``load``). ``gone`` is set when a source's server says it no longer exists
    (moved or renamed, as the City's ParcelSearch did in Nov 2026): no later run will reach it,
    so the caller fails at once instead of waiting for the data to go stale.
    """

    def __init__(self, parish: str, message: str, loaded: tuple[str, ...] = (), gone: bool = False):
        super().__init__(message)
        self.parish = parish
        self.loaded = loaded
        self.gone = gone
        self.overlay_incomplete = False


def last_bulk_pull(con, parish: str) -> datetime | None:
    """When the parish's current bulk records were fetched."""
    row = con.execute(
        "SELECT max(fetched_at) FROM assessor_parcels_raw WHERE parish = ? AND source_kind LIKE 'bulk:%'",
        [parish],
    ).fetchone()
    return row[0] if row else None


def _insert(con, rec: ParcelRecord, source_kind: str, source_url: str, fetched_at: datetime) -> None:
    payload = json.dumps(rec.extra, default=str)
    row = rec.as_row() + (source_kind, source_url, fetched_at, payload)
    placeholders = ", ".join("?" for _ in RAW_COLUMNS)
    con.execute(
        f"INSERT INTO assessor_parcels_raw ({', '.join(RAW_COLUMNS)}) VALUES ({placeholders})", list(row)
    )


def _existing_ids(con, parish: str) -> list[str]:
    return [
        r[0]
        for r in con.execute(
            "SELECT DISTINCT parcel_id FROM assessor_parcels_raw WHERE parish = ? ORDER BY 1", [parish]
        ).fetchall()
    ]


# A bulk pull must read at least this share of the features the layer says it has before it
# replaces a parish's rows; anything less is a failed pull, not a smaller parish.
BULK_MIN_COMPLETE = 0.98


def _check_complete(parish: str, features: int, expected: int | None, max_records: int | None) -> None:
    if max_records or not expected:
        return
    if features < expected * BULK_MIN_COMPLETE:
        raise RuntimeError(
            f"[{parish}] bulk pull read {features:,} of {expected:,} features; keeping the previous load"
        )


def _fetch_bulk(cand: dict, probe, session, parish: str, fips: str, max_records: int | None) -> list:
    pulled: dict = {}
    if probe.kind == "arcgis":
        records = bulk.fetch_arcgis(
            cand["url"],
            session,
            parish,
            fips,
            {**probe.field_map, **cand.get("field_overrides", {})},
            max_records=max_records,
            stats=pulled,
            out_fields=cand.get("out_fields"),
            page_size=cand.get("page_size", 1000),
            resume_seconds=cand.get("resume_hours", 0) * 3600 or None,
            page_by_id=cand.get("page_by_id", False),
        )
    else:
        records = bulk.fetch_socrata(
            cand["domain"],
            cand["dataset_id"],
            session,
            parish,
            fips,
            probe.field_map,
            max_records=max_records,
            stats=pulled,
        )
    _check_complete(parish, pulled.get("features", len(records)), probe.record_count, max_records)
    return records


def _has_primary_bulk(con, parish: str, candidates: list[dict]) -> bool:
    """Whether the parish already has rows from a bulk source that isn't fallback-only."""
    primary = sorted({f"bulk:{c['kind']}" for c in candidates if not c.get("fallback_only")})
    if not primary:
        return False
    marks = ", ".join("?" for _ in primary)
    return bool(
        con.execute(
            f"SELECT COUNT(*) FROM assessor_parcels_raw WHERE parish = ? AND source_kind IN ({marks})",
            [parish, *primary],
        ).fetchone()[0]
    )


def load_parish(
    con: duckdb.DuckDBPyConnection,
    parish: str,
    session: PoliteSession | None = None,
    tax_year: int | None = None,
    seed_file: str | None = None,
    force_search_ui: bool = False,
    max_records: int | None = None,
) -> dict:
    ensure_tables(con)
    src = config.ASSESSOR_SOURCES[parish]
    fips = config.PARISH_FIPS[parish]
    session = session or PoliteSession(raw_dir=config.RAW_DIR)
    if session.raw_dir is None:
        session.raw_dir = config.RAW_DIR
    session.timeout = max(session.timeout, src.get("timeout_seconds", 0))
    fetched_at = datetime.now(timezone.utc).replace(tzinfo=None)
    tax_year = tax_year or date.today().year
    summary = {"parish": parish, "source": None, "records": 0}

    # A continuation that still has streets or listings to fetch keeps the GIS snapshot already
    # loaded and spends the time budget on jpassessor.net instead of replacing every row first.
    if (
        parish == "jefferson"
        and src.get("roll_overlay")
        and not force_search_ui
        and not max_records
        and jefferson_roll.can_resume(con)
    ):
        n = con.execute(
            """
            SELECT COUNT(*) FROM assessor_parcels_raw
            WHERE parish = 'jefferson' AND source_kind LIKE 'bulk:%'
            """
        ).fetchone()[0]
        summary.update(source="bulk:arcgis", records=n)
        print(f"  [{parish}] resuming Assessor roll overlay on {n} GIS parcels already loaded")
        try:
            overlay = jefferson_roll.overlay(con, session, tax_year=tax_year)
            summary["overlay"] = overlay
        except jefferson_roll.OverlayIncomplete:
            raise
        except Exception as e:  # noqa: BLE001
            print(f"  [{parish}] roll overlay skipped ({e}); last overlay kept where present")
        return summary

    # 1) Official bulk options first, in order. A source whose pull fails (a query error that
    # outlasts its retries, a short read) is skipped for the next one; a "fallback_only" source
    # (thinner data, e.g. no owners) is used only while the parish has nothing better loaded.
    if not force_search_ui:
        candidates = src["bulk_candidates"]
        failures = []
        unanswered = []
        gone = False
        for cand, probe in zip(candidates, bulk.probe_candidates(candidates, session), strict=True):
            con.execute(
                "INSERT INTO assessor_bulk_probes VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    fetched_at,
                    parish,
                    probe.kind,
                    probe.url,
                    probe.ok,
                    probe.reason,
                    probe.record_count,
                    json.dumps(probe.field_map or {}),
                ],
            )
            print(f"  [{parish}] bulk probe {probe.kind} {probe.url}: {'OK' if probe.ok else probe.reason}")
            if not probe.ok:
                # A main source that doesn't answer is a failed pull, not a source to skip quietly:
                # skipping it let the run "succeed" for weeks on the previous load.
                if not cand.get("fallback_only"):
                    unanswered.append(f"{probe.kind} {probe.url}: {probe.reason}")
                    gone = gone or bulk.source_gone(probe.reason)
                continue
            if cand.get("fallback_only") and _has_primary_bulk(con, parish, candidates):
                print(f"  [{parish}] skipping fallback {probe.kind}: a fuller source is already loaded")
                continue
            try:
                records = _fetch_bulk(cand, probe, session, parish, fips, max_records)
            except (bulk.ArcgisQueryFailed, requests.RequestException, RuntimeError) as e:
                print(f"  [{parish}] bulk {probe.kind} pull failed ({e}); trying the next source")
                failures.append(f"{probe.kind}: {e}")
                continue
            kind = f"bulk:{probe.kind}"
            con.execute("BEGIN")
            # One bulk snapshot per parish: a successful pull replaces every earlier bulk load.
            con.execute(
                "DELETE FROM assessor_parcels_raw WHERE parish = ? AND source_kind LIKE 'bulk:%'", [parish]
            )
            for rec in records:
                rec.tax_year = rec.tax_year or tax_year
                _insert(con, rec, kind, probe.url, fetched_at)
            con.execute("COMMIT")
            summary.update(source=kind, records=len(records))
            print(f"  [{parish}] loaded {len(records)} parcels from {probe.kind}")
            if parish == "jefferson" and src.get("roll_overlay") and not max_records:
                try:
                    overlay = jefferson_roll.overlay(con, session, tax_year=tax_year)
                    summary["overlay"] = overlay
                except jefferson_roll.OverlayIncomplete:
                    raise
                except Exception as e:  # noqa: BLE001
                    # GIS is still the inventory; a search-form change must not throw the pull away.
                    # overlay() restores jefferson_roll first, so a skip keeps the last Assessor overlay.
                    print(f"  [{parish}] roll overlay skipped ({e}); last overlay kept where present")
            return summary
        # A main source that didn't answer fails the run whenever there's a load to protect or no
        # slower fallback to try (Orleans' search UI is off): keeping the old load silently let the
        # run pass for weeks after the City moved its layer. With nothing loaded and a search UI to
        # fall back on (a first Jefferson load), the fallback below runs instead.
        if unanswered and (
            src.get("search_ui", {}).get("disabled") or _has_primary_bulk(con, parish, candidates)
        ):
            failures = unanswered + failures
        else:
            gone = False
        if failures:
            raise SourceUnavailable(
                parish,
                f"[{parish}] every bulk pull failed; keeping the previous load: {'; '.join(failures)}",
                gone=gone,
            )

    # 2) Fallback: rate-limited batch pull of the public search UI, where the parish allows it.
    disabled = src.get("search_ui", {}).get("disabled")
    if disabled:
        print(f"  [{parish}] no bulk source answered, and the search UI fallback is off: {disabled}")
        summary.update(source=None, records=0, note="no bulk source; search UI disabled")
        return summary
    adapter = ADAPTERS[parish]()
    ids = load_seed_ids(parish, seed_file, existing=_existing_ids(con, parish))
    if max_records:
        ids = ids[:max_records]
    if not ids:
        print(f"  [{parish}] no bulk source and no seed parcel IDs (set ASSESSOR_SEED_FILE); nothing pulled")
        summary.update(source="search_ui", records=0, note="no seeds")
        return summary
    print(
        f"  [{parish}] no bulk source; pulling {len(ids)} parcels from search UI "
        f"(<= {session.max_requests} requests/run, {session.min_interval}s apart)"
    )

    def on_record(rec: ParcelRecord, url: str) -> None:
        rec.tax_year = rec.tax_year or tax_year
        con.execute(
            "DELETE FROM assessor_parcels_raw "
            "WHERE parish = ? AND parcel_id = ? AND tax_year = ? AND source_kind = 'search_ui'",
            [parish, rec.parcel_id, rec.tax_year],
        )
        _insert(con, rec, "search_ui", url, fetched_at)

    # Resume state lives in the database as well as the on-disk checkpoint, so a
    # fresh CI runner (no raw dir) still skips parcels already pulled this roll year.
    checkpoint = Checkpoint(config.RAW_DIR / parish / f"checkpoint_{tax_year}.json")
    for (pid,) in con.execute(
        "SELECT DISTINCT parcel_id FROM assessor_parcels_raw "
        "WHERE parish = ? AND tax_year = ? AND source_kind = 'search_ui'",
        [parish, tax_year],
    ).fetchall():
        checkpoint.done.setdefault(pid, "parsed")
    stats = pull_parcels(adapter, ids, session, config.RAW_DIR, on_record, checkpoint=checkpoint)
    summary.update(source="search_ui", records=stats.parsed, stats=stats.__dict__)
    print(f"  [{parish}] search UI: {stats}")
    return summary


# Source fields that are every exemption combined but were once loaded as homestead_exempt_val.
_TOTAL_EXEMPT_FIELDS = ("HOMESTEADV", "EXEMPT_VALUE")


def migrate_exempt_val(con: duckdb.DuckDBPyConnection) -> int:
    """Move values that came from a total-exemption field out of homestead_exempt_val and into
    exempt_val, using the source field kept in each row's payload. Idempotent; returns rows moved."""
    if not con.execute(
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_name = 'assessor_parcels_raw'"
    ).fetchone()[0]:
        return 0
    ensure_tables(con)
    from_total = " OR ".join(f"json_extract(payload, '$.raw.{f}') IS NOT NULL" for f in _TOTAL_EXEMPT_FIELDS)
    return con.execute(
        f"""
        UPDATE assessor_parcels_raw
        SET exempt_val = homestead_exempt_val, homestead_exempt_val = NULL
        WHERE exempt_val IS NULL AND homestead_exempt_val IS NOT NULL AND ({from_total})
        """
    ).fetchone()[0]


def build_derived(con: duckdb.DuckDBPyConnection) -> None:
    """assessor_parcels = latest record per (parish, parcel_id); assessed_value_history = per tax year."""
    ensure_tables(con)
    migrate_exempt_val(con)
    # What the roll said before this rebuild, so what moved can be recorded (etl/changes.py).
    changes.ensure_table(con)
    had_before = changes.snapshot(con, "assessor_parcels", changes.ASSESSOR_FIELDS, "_parcels_before")
    cols = ", ".join(PARCEL_FIELDS)
    con.execute(
        f"""
        CREATE OR REPLACE TABLE assessor_parcels AS
        SELECT {cols}, source_kind, source_url, fetched_at
        FROM (
            SELECT *, ROW_NUMBER() OVER (
                PARTITION BY parish, parcel_id
                ORDER BY tax_year DESC NULLS LAST, fetched_at DESC
            ) AS rn
            FROM assessor_parcels_raw
        ) WHERE rn = 1
        ORDER BY parish, parcel_id
        """
    )
    con.execute(
        """
        CREATE OR REPLACE TABLE assessed_value_history AS
        SELECT parish, parish_fips, parcel_id, tax_year, land_val, bld_val, tot_mkt_val, assessed_val,
               homestead_exempt_val, exempt_val, taxable_val, source_kind, fetched_at
        FROM (
            SELECT *, ROW_NUMBER() OVER (
                PARTITION BY parish, parcel_id, tax_year ORDER BY fetched_at DESC
            ) AS rn
            FROM assessor_parcels_raw
            WHERE tax_year IS NOT NULL
        ) WHERE rn = 1
        ORDER BY parish, parcel_id, tax_year
        """
    )
    if had_before:
        changes.record(con, "_parcels_before", "assessor_parcels", changes.ASSESSOR_FIELDS, "assessor")
    for t in ("assessor_parcels", "assessed_value_history"):
        n = con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        print(f"  {t}: {n} rows")


def load(con: duckdb.DuckDBPyConnection, parishes=("jefferson", "orleans"), **kwargs) -> list[dict]:
    # One parish's failure must not leave the other parish's fresh data
    # unpublished: each parish loads independently, the derived tables are
    # rebuilt from whatever loaded, and only then is the failure re-raised
    # with the list of parishes that loaded (see SourceUnavailable.loaded).
    out: list[dict] = []
    loaded: list[str] = []
    first_failure: SourceUnavailable | None = None
    for parish in parishes:
        try:
            stats = load_parish(con, parish, **kwargs)
        except BudgetExhausted:
            # A spent wall-clock budget is a failed source, not a crash:
            # the run warns and keeps the previous load (PR #98's design).
            if first_failure is None:
                first_failure = SourceUnavailable(parish, f"{parish} assessor pull ran out of time")
        except jefferson_roll.OverlayIncomplete as e:
            loaded.append(parish)
            if first_failure is None:
                first_failure = SourceUnavailable(
                    parish,
                    f"[{parish}] GIS loaded; Assessor roll overlay ran out of time ({e})",
                    loaded=(parish,),
                )
                first_failure.overlay_incomplete = True
        except SourceUnavailable as e:
            if first_failure is None:
                first_failure = e
        else:
            out.append(stats)
            if stats["records"] > 0:
                loaded.append(parish)
    n = geocode.backfill_zip_city(con)
    print(f"  geocode: filled zip/city on {n} rows from lat/lng")
    build_derived(con)
    if first_failure is not None:
        first_failure.loaded = tuple(loaded)
        raise first_failure
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="Assessor leg: Jefferson + Orleans parcel pull")
    ap.add_argument("--parish", choices=list(config.PARISHES), action="append")
    ap.add_argument("--tax-year", type=int)
    ap.add_argument("--seed-file")
    ap.add_argument("--force-search-ui", action="store_true", help="skip bulk probes")
    ap.add_argument("--max-records", type=int, help="cap records per parish (smoke tests)")
    ap.add_argument("--db", default=str(config.DB_PATH))
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    con = duckdb.connect(args.db)
    load(
        con,
        parishes=tuple(args.parish or config.PARISHES),
        tax_year=args.tax_year,
        seed_file=args.seed_file,
        force_search_ui=args.force_search_ui,
        max_records=args.max_records,
    )
    con.close()


if __name__ == "__main__":
    main()
