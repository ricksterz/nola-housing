"""Zoning and local historic district for each Orleans parcel, from the City's open-data portal.

Two City map layers, placed on every parcel by its lot's center point (as flood zones and ZIPs are):

zoning districts      https://data.nola.gov/d/bizp-xi7c: the zoning code, its name and the article of
                      the Comprehensive Zoning Ordinance that lists what it allows.
historic districts    https://data.nola.gov/d/vgpk-2scb: the local historic district, how much of the
                      work there the City reviews (full or partial control) and by which commission.

The result is one row per parcel in ``parcel_zoning``. It stays apart from ``parcel_market.zoning``,
which is the code on the Assessor's roll (Jefferson only) and groups parcels for the assessment
comparison. Overlay and interim districts, National Register districts and individually designated
landmarks aren't here; the property page says an overlay or a landmark can add rules.

A pull that fails, comes back without shapes or covers too few parcels keeps the previous rows.

    python -m etl.load_zoning
"""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter
from datetime import datetime, timezone

import duckdb

from . import config
from .assessor.http import PoliteSession

DOMAIN = "data.nola.gov"
ZONING_DATASET = "bizp-xi7c"
HISTORIC_DATASET = "vgpk-2scb"
FIELDS = {
    ZONING_DATASET: ("the_geom", "zoneclass", "zonedesc", "hyperlink"),
    HISTORIC_DATASET: ("the_geom", "name", "control", "jurisdiction"),
}
PAGE_SIZE = 10_000
# Zoning covers the whole city, so a layer that places far fewer parcels than this is broken.
MIN_ZONED_SHARE = 0.8
# Historic districts cover about a third of parcels; compared with the last pull instead.
MIN_SHARE_OF_PREVIOUS = 0.5

TABLE_SQL = """
    CREATE TABLE IF NOT EXISTS parcel_zoning (
        parish VARCHAR, parcel_id VARCHAR, zone VARCHAR, zone_name VARCHAR, zone_article INTEGER,
        district VARCHAR, district_control VARCHAR, district_body VARCHAR, pulled_at TIMESTAMP
    )
"""

_ARTICLE = re.compile(r"^https?://czo\.nola\.gov/article-(\d+)\b", re.IGNORECASE)


def ensure_table(con: duckdb.DuckDBPyConnection) -> None:
    con.execute(TABLE_SQL)


def fetch(session: PoliteSession, dataset_id: str) -> list[dict]:
    """The layer's features that have a shape; raises when none do (one of the City's copies of the
    historic districts lists every name with no shape)."""
    features, offset = [], 0
    while True:
        page = session.get_json(
            f"https://{DOMAIN}/resource/{dataset_id}.geojson",
            params={
                "$select": ",".join(FIELDS[dataset_id]),
                "$limit": PAGE_SIZE,
                "$offset": offset,
                "$order": ":id",
            },
            cache_key=f"zoning/{dataset_id}_{offset}",
        ).get("features", [])
        features.extend(page)
        if len(page) < PAGE_SIZE:
            break
        offset += len(page)
    shaped = [f for f in features if f.get("geometry")]
    if not shaped:
        raise RuntimeError(f"[{dataset_id}] {len(features)} features, none with a shape; last pull kept")
    return shaped


def _text(value) -> str | None:
    return " ".join((value or "").split()) or None


def _most_common(values) -> object | None:
    """The most frequent value, ties by sort order; None when there are none."""
    counts = Counter(v for v in values if v is not None)
    return min(counts, key=lambda v: (-counts[v], v)) if counts else None


def zone_labels(features: list[dict]) -> dict[str, tuple[str | None, int | None]]:
    """zoning code -> (its name, its article in the zoning ordinance).

    The layer repeats both on every polygon, and a few carry another district's name or link, a
    blank, or a link to somewhere else. The commonest across a code's polygons is the right one."""
    names: dict[str, list] = {}
    articles: dict[str, list] = {}
    for f in features:
        p = f["properties"]
        code = _text(p.get("zoneclass"))
        if not code:
            continue
        name = _text(p.get("zonedesc"))
        names.setdefault(code, []).append(name and name.replace("MIxed", "Mixed"))
        article = _ARTICLE.match((p.get("hyperlink") or "").strip())
        articles.setdefault(code, []).append(int(article.group(1)) if article else None)
    return {code: (_most_common(names[code]), _most_common(articles[code])) for code in names}


def _shapes(con, table: str, columns: str, rows: list[tuple]) -> None:
    """A temp table of ``columns`` and ``geom``; each row ends with its GeoJSON geometry."""
    con.execute(f"CREATE OR REPLACE TEMP TABLE {table}_raw ({columns}, geojson VARCHAR)")
    con.executemany(f"INSERT INTO {table}_raw VALUES ({', '.join('?' * len(rows[0]))})", rows)
    con.execute(
        f"""CREATE OR REPLACE TEMP TABLE {table} AS
            SELECT * EXCLUDE (geojson, g), CASE WHEN ST_IsValid(g) THEN g ELSE ST_MakeValid(g) END AS geom
            FROM (SELECT *, ST_GeomFromGeoJSON(geojson) AS g FROM {table}_raw)"""
    )
    con.execute(f"DROP TABLE {table}_raw")


def assign(con: duckdb.DuckDBPyConnection, zoning: list[dict], historic: list[dict], pulled_at) -> dict:
    """Place every Orleans parcel in the two layers and replace ``parcel_zoning``."""
    ensure_table(con)
    labels = zone_labels(zoning)
    _shapes(
        con,
        "_zones",
        "zone VARCHAR, zone_name VARCHAR, zone_article INTEGER",
        [
            (code, *labels[code], json.dumps(f["geometry"]))
            for f in zoning
            if (code := _text(f["properties"].get("zoneclass")))
        ],
    )
    _shapes(
        con,
        "_districts",
        "district VARCHAR, control VARCHAR, body VARCHAR",
        [
            (
                _text(f["properties"].get("name")),
                _text(f["properties"].get("control")),
                _text(f["properties"].get("jurisdiction")),
                json.dumps(f["geometry"]),
            )
            for f in historic
        ],
    )
    # A materialized point column is what lets DuckDB plan a spatial join (see load_flood.py).
    con.execute(
        "CREATE OR REPLACE TEMP TABLE _pts AS SELECT parcel_id, ST_Point(lng, lat) AS pt "
        "FROM assessor_parcels WHERE parish = 'orleans' AND lat IS NOT NULL AND lng IS NOT NULL"
    )
    # A lot center on a line touches two districts: take the smaller zone (a corner store's own zone
    # over the neighborhood's), and the fuller review, so the page never understates what's needed.
    con.execute(
        """CREATE OR REPLACE TEMP TABLE _placed AS
           WITH z AS (
               SELECT p.parcel_id, z.zone, z.zone_name, z.zone_article,
                      ROW_NUMBER() OVER (PARTITION BY p.parcel_id ORDER BY ST_Area(z.geom), z.zone) AS rn
               FROM _pts p JOIN _zones z ON ST_Intersects(z.geom, p.pt)
           ), d AS (
               SELECT p.parcel_id, d.district, d.control, d.body,
                      ROW_NUMBER() OVER (
                          PARTITION BY p.parcel_id ORDER BY (d.control = 'Full') DESC, d.district
                      ) AS rn
               FROM _pts p JOIN _districts d ON ST_Intersects(d.geom, p.pt)
           )
           SELECT p.parcel_id, z.zone, z.zone_name, z.zone_article, d.district, d.control, d.body
           FROM _pts p
           LEFT JOIN z ON z.parcel_id = p.parcel_id AND z.rn = 1
           LEFT JOIN d ON d.parcel_id = p.parcel_id AND d.rn = 1
           WHERE z.zone IS NOT NULL OR d.district IS NOT NULL"""
    )
    parcels = con.execute("SELECT COUNT(*) FROM _pts").fetchone()[0]
    zoned, in_district = con.execute("SELECT COUNT(zone), COUNT(district) FROM _placed").fetchone()
    before = con.execute("SELECT COUNT(district) FROM parcel_zoning").fetchone()[0]
    if not zoned or zoned < parcels * MIN_ZONED_SHARE:
        raise RuntimeError(f"zoning placed only {zoned:,} of {parcels:,} parcels; keeping the last pull")
    if in_district < before * MIN_SHARE_OF_PREVIOUS:
        raise RuntimeError(
            f"historic districts placed {in_district:,} parcels, under half the {before:,} stored; "
            "keeping the last pull"
        )
    con.execute("BEGIN")
    con.execute("DELETE FROM parcel_zoning")
    con.execute(
        "INSERT INTO parcel_zoning SELECT 'orleans', *, ? FROM _placed ORDER BY parcel_id", [pulled_at]
    )
    con.execute("COMMIT")
    for t in ("_zones", "_districts", "_pts", "_placed"):
        con.execute(f"DROP TABLE {t}")
    return {"parcels": parcels, "zoned": zoned, "historic": in_district}


def load(con: duckdb.DuckDBPyConnection, session: PoliteSession | None = None) -> dict:
    session = session or PoliteSession(raw_dir=config.RAW_DIR, timeout=180)
    zoning, historic = fetch(session, ZONING_DATASET), fetch(session, HISTORIC_DATASET)
    con.execute("INSTALL spatial")
    con.execute("LOAD spatial")
    counts = assign(con, zoning, historic, datetime.now(timezone.utc).replace(tzinfo=None))
    print(
        f"  zoning: {counts['zoned']:,} of {counts['parcels']:,} Orleans parcels; "
        f"local historic districts: {counts['historic']:,}"
    )
    return counts


def by_parcel(con, parcel: tuple[str, str] | None = None) -> dict[tuple, dict]:
    """(parish, parcel_id) -> what the property page shows: ``zone``, ``name``, ``article``, and
    ``district``, ``control``, ``body`` inside a local historic district. ``as_of`` is the pull date."""
    sql = "SELECT COUNT(*) FROM information_schema.tables WHERE table_name = 'parcel_zoning'"
    if not con.execute(sql).fetchone()[0]:
        return {}
    where, params = ("WHERE parish = ? AND parcel_id = ?", list(parcel)) if parcel else ("", [])
    rows = con.execute(
        f"""SELECT parish, parcel_id, zone, zone_name, zone_article, district, district_control,
                   district_body, pulled_at
            FROM parcel_zoning {where}""",
        params,
    ).fetchall()
    keys = ("zone", "name", "article", "district", "control", "body")
    return {
        (parish, pid): {
            **{k: v for k, v in zip(keys, rest, strict=True) if v is not None},
            "as_of": pulled_at.date().isoformat(),
        }
        for parish, pid, *rest, pulled_at in rows
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--db", default=str(config.DB_PATH))
    args = ap.parse_args(argv)
    con = duckdb.connect(args.db)
    print("Placing Orleans parcels in the City's zoning and historic districts...")
    load(con)
    con.close()
    print("Done.")


if __name__ == "__main__":
    main()
