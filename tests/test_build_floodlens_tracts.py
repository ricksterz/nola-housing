import json

import pytest

from etl import build_floodlens_tracts as tracts


def test_scores_version_is_required():
    with pytest.raises(SystemExit):
        tracts.main(["--floodlens", "/tmp/floodlens"])


def test_only_v4_is_accepted():
    with pytest.raises(SystemExit):
        tracts.main(["--floodlens", "/tmp/floodlens", "--scores-version", "v7"])
    with pytest.raises(SystemExit, match="only v4"):
        tracts.pinned_sha256("v7")


def test_model_label_comes_from_the_version():
    assert tracts.model_label("v4") == "FloodLens v4"
    assert tracts.PRE_REGISTERED["model"] == "FloodLens v4"


def test_committed_v4_pin_is_the_real_digest():
    digest = tracts.V4_TRACT_SCORES_SHA256
    assert digest == "e33e1d5877070e919bab58a225518758282a5fd18fa03c9782a3eb6cbc2ec9eb"
    assert tracts.SHA256_HEX.fullmatch(digest)
    assert tracts.PINNED_SHA256["v4"] == digest


def test_placeholder_checksum_refuses_to_export(tmp_path, monkeypatch):
    scores = tmp_path / "tract_scores.csv"
    scores.write_text("vintage,geoid,score_mean,n_points\n2010,22051000100,50.0,10\n")
    monkeypatch.setattr(tracts, "V4_TRACT_SCORES_SHA256", "PLACEHOLDER_FILL_IN_V4_TRACT_SCORES_SHA256")
    monkeypatch.setitem(tracts.PINNED_SHA256, "v4", "PLACEHOLDER_FILL_IN_V4_TRACT_SCORES_SHA256")
    with pytest.raises(SystemExit, match="placeholder"):
        tracts.verify_scores_file("v4", scores)
    with pytest.raises(SystemExit, match="placeholder"):
        tracts.main(
            [
                "--floodlens",
                str(tmp_path),
                "--scores-version",
                "v4",
                "--scores",
                str(scores),
            ]
        )


def test_checksum_mismatch_fails_loudly(tmp_path, monkeypatch):
    scores = tmp_path / "tract_scores.csv"
    scores.write_text("vintage,geoid,score_mean,n_points\n2010,22051000100,50.0,10\n")
    pinned = "0" * 64
    monkeypatch.setattr(tracts, "V4_TRACT_SCORES_SHA256", pinned)
    monkeypatch.setitem(tracts.PINNED_SHA256, "v4", pinned)
    with pytest.raises(SystemExit, match="sha256 mismatch"):
        tracts.verify_scores_file("v4", scores)
    with pytest.raises(SystemExit, match="sha256 mismatch"):
        tracts.main(
            [
                "--floodlens",
                str(tmp_path),
                "--scores-version",
                "v4",
                "--scores",
                str(scores),
            ]
        )


def test_matching_checksum_passes_the_guard(tmp_path, monkeypatch):
    scores = tmp_path / "tract_scores.csv"
    scores.write_text("vintage,geoid,score_mean,n_points\n2010,22051000100,50.0,10\n")
    digest = tracts.file_sha256(scores)
    monkeypatch.setattr(tracts, "V4_TRACT_SCORES_SHA256", digest)
    monkeypatch.setitem(tracts.PINNED_SHA256, "v4", digest)
    assert tracts.verify_scores_file("v4", scores) == digest


def test_missing_scores_file_fails(tmp_path, monkeypatch):
    digest = "a" * 64
    monkeypatch.setattr(tracts, "V4_TRACT_SCORES_SHA256", digest)
    monkeypatch.setitem(tracts.PINNED_SHA256, "v4", digest)
    missing = tmp_path / "tract_scores.csv"
    with pytest.raises(SystemExit, match="not found"):
        tracts.verify_scores_file("v4", missing)


def test_print_scores_sha256_does_not_need_the_pinned_digest(tmp_path, capsys):
    scores = tmp_path / "data" / "backtest" / "tract_scores.csv"
    scores.parent.mkdir(parents=True)
    scores.write_text("vintage,geoid,score_mean,n_points\n2010,22051000100,50.0,10\n")
    tracts.main(["--floodlens", str(tmp_path), "--scores-version", "v4", "--print-scores-sha256"])
    assert capsys.readouterr().out.strip() == tracts.file_sha256(scores)


def test_v4_rebuild_refuses_a_different_tract_count():
    fake = [{"quintile": 1}] * 10
    with pytest.raises(SystemExit, match="337 tracts"):
        tracts.check_published_ranking(fake, "v4")
    ok = [{"quintile": 5}] * 43 + [{"quintile": 1}] * (337 - 43)
    tracts.check_published_ranking(ok, "v4")


def test_published_layer_is_the_v4_ranking():
    doc = json.loads(tracts.OUT_PATH.read_text())
    header = doc["floodlens"]
    assert header["model"] == "FloodLens v4"
    assert header["tracts"] == tracts.PUBLISHED_V4_TRACTS
    assert header["top_fifth_tracts"] == tracts.PUBLISHED_V4_TOP_FIFTH
    assert len(doc["features"]) == tracts.PUBLISHED_V4_TRACTS
    assert sum(f["properties"]["quintile"] == 5 for f in doc["features"]) == tracts.PUBLISHED_V4_TOP_FIFTH


def _layer(generated, tracts_count=337, top=43, geoid="22071000100"):
    return {
        "type": "FeatureCollection",
        "floodlens": {
            "generated": generated,
            "model": "FloodLens v4",
            "tracts": tracts_count,
            "top_fifth_tracts": top,
        },
        "features": [{"type": "Feature", "properties": {"geoid": geoid, "quintile": 5}, "geometry": None}],
    }


def test_generated_date_alone_does_not_need_a_pr():
    published = _layer("2026-09-28")
    rebuilt = _layer("2026-12-25")
    assert tracts.layer_needs_pr(published, rebuilt) is False
    assert tracts.layer_needs_pr(published, published) is False


def test_ranking_or_header_change_needs_a_pr():
    published = _layer("2026-09-28")
    moved = _layer("2026-12-25", geoid="22071009900")
    header = _layer("2026-09-28")
    header["floodlens"]["tracts"] = 336
    assert tracts.layer_needs_pr(published, moved) is True
    assert tracts.layer_needs_pr(published, header) is True


def test_layer_needs_pr_cli_exit_codes(tmp_path):
    published = tmp_path / "published.geojson"
    rebuilt = tmp_path / "rebuilt.geojson"
    published.write_text(json.dumps(_layer("2026-09-28")))
    rebuilt.write_text(json.dumps(_layer("2026-12-25")))
    with pytest.raises(SystemExit) as skipped:
        tracts.main(["--layer-needs-pr", str(published), str(rebuilt)])
    assert skipped.value.code == 2
    rebuilt.write_text(json.dumps(_layer("2026-12-25", geoid="22071009900")))
    tracts.main(["--layer-needs-pr", str(published), str(rebuilt)])
