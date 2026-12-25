"""Build etl/data/floodlens_tracts.geojson: FloodLens's validated signal, as census tracts.

FloodLens (github.com/ricksterz/floodlens) scores flood risk; its NFIP backtest found one claim
that holds up: inside FEMA's high-risk (A-family) zones, census tracts in FloodLens's top score
fifth filed flood-insurance claims at about 3x the rate of the rest. The lower four fifths don't
order (claim rates within ~3-5 per 1,000 policy-years), so the site shows a top-fifth flag, not a
0-100 score, and says nothing about Zone X (the backtest there was inconclusive).

This reproduces the backtest's own within-A quintile assignment with FloodLens's code (the
pre-registered v4 tract scores, exposure-weighted cut, tracts with >= 50 policy-years), attaches
each tract's Census TIGER outline (2010 or 2020 vintage, as the backtest keyed it), and writes
one GeoJSON the export joins parcels to. It needs a local FloodLens checkout with its backtest
data, so it's run by hand after FloodLens's monthly refresh, and the output is committed:

    ~/floodlens/venv/bin/python -m etl.build_floodlens_tracts --floodlens ~/floodlens --scores-version v4

(FloodLens's venv, since its backtest code needs numpy; run from this repo's root.)

The published layer stays on FloodLens v4 (337 tracts, 43 in the top fifth). `--scores-version`
is required and currently accepts only v4. The v4 `tract_scores.csv` is checked against a pinned
sha256 before anything is exported; a mismatch, including FloodLens's later v7 scores, fails
loudly. v7 is for FloodLens's own drift log and must never be published here.
"""

import argparse
import hashlib
import json
import os
import re
import sys
from datetime import date
from pathlib import Path

import duckdb

from . import config

OUT_PATH = config.ETL_DIR / "data" / "floodlens_tracts.geojson"

# Only the pre-registered v4 scores may be published on NOLA Atlas.
ALLOWED_SCORES_VERSIONS = ("v4",)

# The published ranking those scores produced (etl/data/floodlens_tracts.geojson).
PUBLISHED_V4_TRACTS = 337
PUBLISHED_V4_TOP_FIFTH = 43

# sha256 of FloodLens's v4 data/backtest/tract_scores.csv. That file is gitignored, so the
# digest is pinned here. Recompute with:
#   python -m etl.build_floodlens_tracts --floodlens ~/floodlens --scores-version v4 --print-scores-sha256
V4_TRACT_SCORES_SHA256 = "e33e1d5877070e919bab58a225518758282a5fd18fa03c9782a3eb6cbc2ec9eb"

PINNED_SHA256 = {
    "v4": V4_TRACT_SCORES_SHA256,
}

SHA256_HEX = re.compile(r"^[0-9a-f]{64}$")

# The pre-registered result (FloodLens backtest/results/REPORT.md, run 2026-07-04, model v4):
# the number to quote. Later monthly re-checks use the same model on newer claims.
PRE_REGISTERED = {
    "model": "FloodLens v4",
    "window": "2010–2024",
    "claims": 9402,
    "top_vs_bottom": 3.19,
    "ci": [3.00, 3.41],
}

FILL_IN_CHECKSUM = (
    "python -m etl.build_floodlens_tracts --floodlens ~/floodlens --scores-version v4 --print-scores-sha256"
)


def model_label(version: str) -> str:
    """Site label for a scores version, e.g. v4 -> 'FloodLens v4'."""
    return f"FloodLens {version}"


def default_scores_path(floodlens: Path) -> Path:
    """The v4 tract scores live at FloodLens's original tract_scores.csv path, not tract_scores_v7.csv."""
    return floodlens / "data" / "backtest" / "tract_scores.csv"


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def pinned_sha256(version: str) -> str:
    if version not in ALLOWED_SCORES_VERSIONS:
        allowed = ", ".join(ALLOWED_SCORES_VERSIONS)
        raise SystemExit(
            f"scores version {version!r} cannot be published on NOLA Atlas; "
            f"only {allowed} is accepted. FloodLens v7 scores stay in the floodlens repo's drift log."
        )
    return PINNED_SHA256[version]


def verify_scores_file(version: str, path: Path) -> str:
    """Fail unless `path` is the pinned input for `version`. Returns the file's sha256."""
    expected = pinned_sha256(version)
    if not SHA256_HEX.fullmatch(expected):
        raise SystemExit(
            f"the pinned sha256 for FloodLens {version} tract scores is still a placeholder "
            f"({expected!r}). Compute the real digest and paste it into "
            f"etl/build_floodlens_tracts.py V4_TRACT_SCORES_SHA256:\n  {FILL_IN_CHECKSUM}"
        )
    if not path.is_file():
        raise SystemExit(
            f"FloodLens {version} tract scores not found at {path}. "
            "Point --floodlens at a checkout that has data/backtest/tract_scores.csv "
            "(the v4 file), or pass --scores. Do not use tract_scores_v7.csv."
        )
    actual = file_sha256(path)
    if actual != expected:
        raise SystemExit(
            f"sha256 mismatch for {path}: got {actual}, expected the pinned FloodLens {version} "
            f"digest {expected}. Refusing to export. If this file is FloodLens v7 "
            "(tract_scores_v7.csv) or any other version, it must not be published here."
        )
    return actual


def within_a_tracts(floodlens: Path, year_max: int, scores_path: Path) -> list[dict]:
    """Tract -> within-A quintile, exactly as FloodLens's backtest computes it."""
    os.environ["BT_YEAR_MAX"] = str(year_max)
    os.environ["BT_TRACT_SCORES"] = str(scores_path)
    sys.path.insert(0, str(floodlens))
    from backtest import run_backtest as bt  # noqa: PLC0415 - FloodLens's own module

    scores, _ = bt.load_tract_scores()
    all_geoids = {**scores["2020"], **scores["2010"]}  # 2010 wins, as in the backtest
    claims, _ = bt.load_claims(scores)
    py, _ = bt.load_policy_years(scores)
    stats = bt.build_tract_stats(claims, py, family="A")
    stats = {g: v for g, v in stats.items() if v["py"] >= 50 and g in all_geoids}
    for g, v in stats.items():
        v["score"] = all_geoids[g]
    quintile = bt.quintile_cut(stats)
    return [
        {
            "geoid": g,
            "vintage": "2010" if g in scores["2010"] else "2020",
            "quintile": q + 1,
            "score": round(stats[g]["score"], 1),
            "policy_years": round(stats[g]["py"]),
            "claims": stats[g]["claims"],
        }
        for g, q in sorted(quintile.items())
    ]


def claim_rates(tracts: list[dict]) -> dict:
    """Claims per 1,000 policy-years by quintile, plus top fifth vs the rest and vs the bottom."""
    by_q = {}
    for t in tracts:
        agg = by_q.setdefault(t["quintile"], [0, 0])
        agg[0] += t["claims"]
        agg[1] += t["policy_years"]
    rate = {q: round(c / p * 1000, 2) for q, (c, p) in sorted(by_q.items())}
    rest_c = sum(c for q, (c, _) in by_q.items() if q != 5)
    rest_p = sum(p for q, (_, p) in by_q.items() if q != 5)
    rest = round(rest_c / rest_p * 1000, 2)
    return {
        "per_1000_policy_years": rate,
        "rest": rest,
        "top_vs_rest": round(rate[5] / rest, 2),
        "top_vs_bottom": round(rate[5] / rate[1], 2),
    }


def tract_shapes(con, tracts: list[dict], tiger: dict[str, Path]) -> dict[tuple, str]:
    """(vintage, geoid) -> simplified GeoJSON geometry string."""
    out = {}
    for vintage, path in tiger.items():
        field = "GEOID10" if vintage == "2010" else "GEOID"
        wanted = [t["geoid"] for t in tracts if t["vintage"] == vintage]
        if not wanted:
            continue
        marks = ", ".join("?" for _ in wanted)
        for geoid, geom in con.execute(
            f"""SELECT {field}, ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.0001))
                FROM ST_Read(?) WHERE {field} IN ({marks})""",
            [str(path), *wanted],
        ).fetchall():
            out[(vintage, geoid)] = geom
    return out


def without_generated(doc: dict) -> dict:
    """Copy of a tract-layer document with floodlens.generated removed.

    The builder stamps that field with today's date on every run. A rebuild that only
    updates the date is not a published-layer change.
    """
    copied = json.loads(json.dumps(doc))
    header = copied.get("floodlens")
    if isinstance(header, dict):
        header.pop("generated", None)
    return copied


def layer_needs_pr(published: dict, rebuilt: dict) -> bool:
    """True when the rebuilt layer differs from the published one in more than the generated date."""
    return without_generated(published) != without_generated(rebuilt)


def check_published_ranking(tracts: list[dict], version: str) -> None:
    """Keep the published v4 ranking: 337 tracts, 43 in the top fifth."""
    if version != "v4":
        return
    top = sum(t["quintile"] == 5 for t in tracts)
    if len(tracts) != PUBLISHED_V4_TRACTS or top != PUBLISHED_V4_TOP_FIFTH:
        raise SystemExit(
            f"rebuild produced {len(tracts)} tracts, {top} in the top fifth; "
            f"the published FloodLens v4 layer is {PUBLISHED_V4_TRACTS} tracts, "
            f"{PUBLISHED_V4_TOP_FIFTH} in the top fifth. Refusing to write the output."
        )


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--floodlens", type=Path, default=Path.home() / "floodlens")
    ap.add_argument(
        "--scores-version",
        choices=ALLOWED_SCORES_VERSIONS,
        help="tract scores version to publish; only v4 is accepted",
    )
    ap.add_argument(
        "--scores",
        type=Path,
        default=None,
        help="path to the v4 tract_scores.csv (default: <floodlens>/data/backtest/tract_scores.csv)",
    )
    ap.add_argument(
        "--print-scores-sha256",
        action="store_true",
        help="print the sha256 of the v4 scores file and exit (fills in the pinned checksum)",
    )
    ap.add_argument(
        "--layer-needs-pr",
        nargs=2,
        metavar=("PUBLISHED", "REBUILT"),
        help=(
            "exit 0 if REBUILT differs from PUBLISHED beyond floodlens.generated; "
            "exit 2 if only that date changed"
        ),
    )
    ap.add_argument("--year-max", type=int, default=date.today().year - 1, help="last loss year")
    ap.add_argument("--out", type=Path, default=OUT_PATH)
    args = ap.parse_args(argv)

    if args.scores_version is None and not args.layer_needs_pr:
        ap.error("--scores-version is required")

    if args.layer_needs_pr:
        published_path, rebuilt_path = (Path(p) for p in args.layer_needs_pr)
        published = json.loads(published_path.read_text())
        rebuilt = json.loads(rebuilt_path.read_text())
        if layer_needs_pr(published, rebuilt):
            print(f"{rebuilt_path} differs from {published_path} beyond floodlens.generated")
            return
        print(f"{rebuilt_path} matches {published_path} except floodlens.generated; no pull request")
        raise SystemExit(2)

    scores_path = args.scores if args.scores is not None else default_scores_path(args.floodlens)

    if args.print_scores_sha256:
        if not scores_path.is_file():
            raise SystemExit(
                f"FloodLens {args.scores_version} tract scores not found at {scores_path}. "
                "Point --floodlens at a checkout that has data/backtest/tract_scores.csv, or pass --scores."
            )
        print(file_sha256(scores_path))
        return

    verify_scores_file(args.scores_version, scores_path)

    shapes_dir = args.floodlens / "data" / "backtest" / "shapes"
    tiger = {
        "2010": shapes_dir / "tl2010" / "tl_2010_22_tract10.shp",
        "2020": shapes_dir / "tl2020" / "tl_2020_22_tract.shp",
    }
    tracts = within_a_tracts(args.floodlens, args.year_max, scores_path)
    check_published_ranking(tracts, args.scores_version)
    rates = claim_rates(tracts)
    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial")
    shapes = tract_shapes(con, tracts, tiger)
    missing = [t["geoid"] for t in tracts if (t["vintage"], t["geoid"]) not in shapes]
    if missing:
        raise SystemExit(f"no TIGER outline for {len(missing)} tracts: {missing[:5]}")

    label = model_label(args.scores_version)
    doc = {
        "type": "FeatureCollection",
        "floodlens": {
            "generated": date.today().isoformat(),
            "model": label,
            "zone_family": "A (FEMA high-risk, inside the SFHA)",
            "window": f"2010–{args.year_max}",
            "tracts": len(tracts),
            "top_fifth_tracts": sum(t["quintile"] == 5 for t in tracts),
            "rates": rates,
            "pre_registered": PRE_REGISTERED,
        },
        "features": [
            {
                "type": "Feature",
                "properties": {k: t[k] for k in ("geoid", "vintage", "quintile", "score")},
                "geometry": json.loads(shapes[(t["vintage"], t["geoid"])]),
            }
            for t in tracts
        ],
    }
    args.out.write_text(json.dumps(doc, separators=(",", ":")))
    print(
        f"wrote {args.out}: {len(tracts)} tracts, {doc['floodlens']['top_fifth_tracts']} in the top fifth; "
        f"top fifth {rates['per_1000_policy_years'][5]} vs rest {rates['rest']} claims/1,000 policy-years "
        f"({rates['top_vs_rest']}x; top vs bottom {rates['top_vs_bottom']}x)"
    )


if __name__ == "__main__":
    main()
