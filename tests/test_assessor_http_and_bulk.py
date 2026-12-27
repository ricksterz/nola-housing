import json

import pytest

from etl.assessor import bulk
from etl.assessor.http import BudgetExhausted, PoliteSession, RobotsDisallowed


def _session(fake, **kw):
    kw.setdefault("sleep", lambda s: None)
    kw.setdefault("min_interval", 0)
    return PoliteSession(session=fake, **kw)


def test_polite_session_paces_and_budgets(fake_http):
    slept = []
    fake = fake_http({"https://a.test/p": (200, "ok", "text/html")})
    s = PoliteSession(session=fake, min_interval=2.0, max_requests=2, sleep=slept.append)
    s.get("https://a.test/p")
    s.get("https://a.test/p")
    assert slept and slept[0] > 1.0  # second call waited ~min_interval
    with pytest.raises(BudgetExhausted):
        s.get("https://a.test/p")
    assert "nola-housing-etl" in fake.headers["User-Agent"]


def test_polite_session_respects_robots(fake_http):
    fake = fake_http(
        {"https://a.test/": (200, "ok", "text/html")}, robots="User-agent: *\nDisallow: /search/\n"
    )
    s = _session(fake)
    assert s.allowed("https://a.test/detail/1")
    with pytest.raises(RobotsDisallowed):
        s.get("https://a.test/search/1")


def test_polite_session_retries_on_429_then_succeeds(fake_http):
    state = {"n": 0}

    def flaky(url, params):
        from tests.conftest import FakeResponse

        state["n"] += 1
        if state["n"] < 3:
            return FakeResponse(url, 429, "slow down", headers={"Retry-After": "1"})
        return FakeResponse(url, 200, "fine")

    fake = fake_http({"https://a.test/": flaky})
    slept = []
    s = PoliteSession(session=fake, min_interval=0, sleep=slept.append)
    assert s.get("https://a.test/x").text == "fine"
    assert state["n"] == 3 and slept.count(1.0) == 2


def test_polite_session_writes_raw_cache(fake_http, tmp_path):
    fake = fake_http({"https://a.test/": (200, "<html>hi</html>", "text/html")})
    s = _session(fake, raw_dir=tmp_path)
    s.get("https://a.test/d/1", cache_key="jefferson/detail_1")
    assert (tmp_path / "jefferson" / "detail_1.html").read_text() == "<html>hi</html>"
    assert s.cached_html("jefferson/detail_1", max_age_seconds=60) == "<html>hi</html>"
    assert s.cached_html("jefferson/detail_1", max_age_seconds=-1) is None


def test_polite_session_time_budget_stops_requests(fake_http):
    fake = fake_http({"https://a.test/p": (200, "ok", "text/html")})
    s = _session(fake, time_budget_seconds=-1, respect_robots=False)  # budget already spent
    with pytest.raises(BudgetExhausted, match="time budget"):
        s.get("https://a.test/p")
    assert fake.calls == []  # nothing was even attempted


def test_polite_session_time_budget_allows_requests_within_budget(fake_http):
    fake = fake_http({"https://a.test/p": (200, "ok", "text/html")})
    s = _session(fake, time_budget_seconds=3600)
    assert s.get("https://a.test/p").text == "ok"


def _arcgis_fake(fx, fake_http):
    layer = (fx / "assessor" / "arcgis_layer.json").read_text()
    count = (fx / "assessor" / "arcgis_count.json").read_text()
    query = (fx / "assessor" / "arcgis_query.json").read_text()

    def handler(url, params):
        from tests.conftest import FakeResponse

        if url.endswith("/query"):
            body = count if params.get("returnCountOnly") else query
            return FakeResponse(url, 200, body, "application/json")
        return FakeResponse(url, 200, layer, "application/json")

    return fake_http({"https://gis.test/Parcels/MapServer/0": handler})


def test_probe_and_fetch_arcgis(fx, fake_http):
    fake = _arcgis_fake(fx, fake_http)
    s = _session(fake)
    res = bulk.probe_arcgis("https://gis.test/Parcels/MapServer/0", s)
    assert res.ok and res.record_count == 2
    assert res.field_map["parcel_id"] == "PARCELID"
    assert res.field_map["assessed_val"] == "ASSESSED_VALUE"
    assert res.field_map["bld_val"] == "IMPR_VAL"

    recs = bulk.fetch_arcgis("https://gis.test/Parcels/MapServer/0", s, "jefferson", "22051", res.field_map)
    assert [r.parcel_id for r in recs] == ["0520001234", "0520009999"]
    r = recs[0]
    assert r.owner_name == "DOE, JANE" and r.assessed_val == 57500 and r.zip_code == "70005"
    assert r.last_sale_date == "2019-06-15" and r.last_sale_price == 489000
    assert abs(r.lat - 29.995) < 1e-6 and abs(r.lng - (-90.135)) < 1e-6
    assert r.extra["raw"]["PARCELID"] == "0520001234"  # raw attributes preserved
    q = [p for u, p in fake.calls if u.endswith("/query") and p.get("outFields")][0]
    assert q["outSR"] == "4326" and q["returnGeometry"] == "true"


def test_probe_arcgis_rejects_unmappable_or_error(fake_http):
    fake = fake_http(
        {
            "https://gis.test/err": (200, json.dumps({"error": {"code": 400}}), "application/json"),
            "https://gis.test/nomap": (
                200,
                json.dumps({"fields": [{"name": "OBJECTID"}, {"name": "SHAPE"}]}),
                "application/json",
            ),
        }
    )
    s = _session(fake)
    assert not bulk.probe_arcgis("https://gis.test/err", s).ok
    r = bulk.probe_arcgis("https://gis.test/nomap", s)
    assert not r.ok and "not mappable" in r.reason


def test_probe_socrata_requires_dataset_id_and_maps_columns(fake_http):
    s = _session(fake_http())
    r = bulk.probe_socrata("data.nola.gov", "", s)
    assert not r.ok and "dataset id" in r.reason

    meta = {
        "columns": [{"fieldName": "tax_bill_number"}, {"fieldName": "owner_name"}, {"fieldName": "location"}]
    }
    rows = [
        {
            "tax_bill_number": "512345678",
            "owner_name": "ROE",
            "location": {"type": "Point", "coordinates": [-90.07, 29.93]},
        }
    ]
    fake = fake_http(
        {
            "https://data.nola.gov/api/views/abcd-1234.json": (200, json.dumps(meta), "application/json"),
            "https://data.nola.gov/resource/abcd-1234.json": (200, json.dumps(rows), "application/json"),
        }
    )
    s = _session(fake)
    r = bulk.probe_socrata("data.nola.gov", "abcd-1234", s)
    assert not r.ok  # tax_bill_number alone is not a parcel_id alias
    aliases = {**bulk.DEFAULT_FIELD_ALIASES, "parcel_id": ("tax_bill_number",)}
    r = bulk.probe_socrata("data.nola.gov", "abcd-1234", s, aliases)
    assert r.ok
    recs = bulk.fetch_socrata("data.nola.gov", "abcd-1234", s, "orleans", "22071", r.field_map)
    assert recs[0].parcel_id == "512345678" and recs[0].lat == 29.93 and recs[0].lng == -90.07


def test_probe_candidates_order(fx, fake_http):
    fake = _arcgis_fake(fx, fake_http)
    s = _session(fake)
    res = bulk.probe_candidates(
        [
            {"kind": "socrata", "domain": "data.nola.gov", "dataset_id": ""},
            {"kind": "arcgis", "url": "https://gis.test/Parcels/MapServer/0"},
        ],
        s,
    )
    assert [r.ok for r in res] == [False, True]


@pytest.mark.parametrize(
    "owner, line, expected",
    [
        (
            "DETIEGE,WILLIE JR &",
            "LEONORIA S DETIEGE 1506 AMES BLVD",
            "DETIEGE,WILLIE JR & LEONORIA S DETIEGE",
        ),
        ("SMUCK,STEVEN M &", "JANE SMUCK PO BOX 55", "SMUCK,STEVEN M & JANE SMUCK"),
        ("SMUCK,STEVEN M &", "JANE SMUCK", "SMUCK,STEVEN M & JANE SMUCK"),
        ("SMUCK,STEVEN M &", "1506 AMES BLVD", "SMUCK,STEVEN M &"),  # no name on the line
        ("SMUCK,STEVEN M &", "C/O ACME LLC 1 MAIN ST", "SMUCK,STEVEN M &"),  # care-of, not an owner
        ("DOE,JANE", "1506 AMES BLVD", "DOE,JANE"),  # single owner: the line is only an address
        # A name the owner field cut off on a joining word continues on the line.
        ("HOUSING AUTHORITY OF", "JEFFERSON PARISH 1718 BETTY ST", "HOUSING AUTHORITY OF JEFFERSON PARISH"),
        (
            "ROMAN CATHOLIC CHURCH OF",
            "THE ARCHDIOCESE OF NEW ORLEANS 7887 WALMSLEY AVE",
            "ROMAN CATHOLIC CHURCH OF THE ARCHDIOCESE OF NEW ORLEANS",
        ),
        ("HOUSING AUTHORITY OF", "ATTN FINANCE 1718 BETTY ST", "HOUSING AUTHORITY OF"),  # a mailing note
        # Back-to-front names end on "OF" but are complete: the line is a department or address.
        ("NEW ORLEANS,CITY OF", "DEPT OF PROPERTY MGMT 1300 PERDIDO ST", "NEW ORLEANS,CITY OF"),
        ("LOUISIANA STATE OF", "DIV OF ADMINISTRATION PO BOX 94095", "LOUISIANA STATE OF"),
        ("  ", None, None),
    ],
)
def test_join_co_owner(owner, line, expected):
    assert bulk.join_co_owner(owner, line) == expected


def test_fetch_arcgis_joins_co_owner_and_drops_the_mailing_address(fake_http):
    from tests.conftest import FakeResponse

    feature = {
        "attributes": {
            "TAXROLLPAR": "0820015268",
            "OWNERNAME": "DETIEGE,WILLIE JR &",
            "OWNER_ADDR": "LEONORIA S DETIEGE 1506 AMES BLVD",
        },
        "geometry": {"x": -90.1, "y": 29.9},
    }
    body = json.dumps({"features": [feature]})
    fake = fake_http(
        {"https://gis.test/L/0": lambda url, params: FakeResponse(url, 200, body, "application/json")}
    )
    field_map = {"parcel_id": "TAXROLLPAR", "owner_name": "OWNERNAME", "co_owner_line": "OWNER_ADDR"}
    [r] = bulk.fetch_arcgis("https://gis.test/L/0", _session(fake), "jefferson", "22051", field_map)
    assert r.owner_name == "DETIEGE,WILLIE JR & LEONORIA S DETIEGE"
    assert "OWNER_ADDR" not in r.extra["raw"] and "co_owner_line" not in r.extra
    assert "AMES" not in json.dumps(r.extra)


@pytest.mark.parametrize(
    "address, expected",
    [
        ("624 S ALEXANDER ST, LA, 70119", ("624 S ALEXANDER ST", "70119")),
        ("1 CANAL ST, NEW ORLEANS, LA 70130-1234", ("1 CANAL ST", "70130")),
        ("321 BONNABEL BLVD", ("321 BONNABEL BLVD", None)),  # Jefferson: no comma, untouched
        (None, (None, None)),
    ],
)
def test_split_site_address(address, expected):
    assert bulk.split_site_address(address) == expected


def _orleans_page(features, error=None):
    return json.dumps({"error": error} if error else {"features": features})


ORLEANS_MAP = {
    "parcel_id": "PARCELID",
    "tax_bill_number": "TAXBILLID",
    "site_address": "SITEADDRESS",
    "owner_name": "OWNERNME1",
    "owner_name_2": "OWNERNME2",
}


def _orleans_feature(pid, owner2=None):
    return {
        "attributes": {
            "PARCELID": pid,
            "TAXBILLID": "10" + pid,
            "SITEADDRESS": "624 S ALEXANDER ST, LA, 70119",
            "OWNERNME1": "GRUNEWALD GEORGE II",
            "OWNERNME2": owner2,
        },
        "geometry": {"rings": [[[-90.1, 29.97], [-90.1, 29.98], [-90.09, 29.98], [-90.1, 29.97]]]},
    }


def test_fetch_arcgis_orleans_fields(fake_http):
    from tests.conftest import FakeResponse

    body = _orleans_page([_orleans_feature("41033176", "SMITH JANE"), _orleans_feature("41033177")])
    fake = fake_http(
        {"https://gis.test/O/0": lambda url, params: FakeResponse(url, 200, body, "application/json")}
    )
    stats = {}
    a, b = bulk.fetch_arcgis(
        "https://gis.test/O/0", _session(fake), "orleans", "22071", ORLEANS_MAP, stats=stats
    )
    assert (a.site_address, a.zip_code, a.tax_bill_number) == ("624 S ALEXANDER ST", "70119", "1041033176")
    assert a.owner_name == "GRUNEWALD GEORGE II & SMITH JANE"
    assert b.owner_name == "GRUNEWALD GEORGE II"  # no second owner
    assert stats["features"] == 2


def test_fetch_arcgis_retries_a_failed_page_and_never_truncates(fake_http):
    from tests.conftest import FakeResponse

    calls = {"n": 0}

    def flaky(url, params):
        calls["n"] += 1
        if calls["n"] <= 2:  # ArcGIS reports a failed query as HTTP 200 with an "error" body
            return FakeResponse(
                url, 200, _orleans_page([], {"code": 400, "message": "Failed to execute query."})
            )
        return FakeResponse(url, 200, _orleans_page([_orleans_feature("41033176")]), "application/json")

    sleeps = []
    session = _session(fake_http({"https://gis.test/O/0": flaky}), sleep=sleeps.append)
    recs = bulk.fetch_arcgis("https://gis.test/O/0", session, "orleans", "22071", ORLEANS_MAP)
    assert len(recs) == 1 and sleeps == [30.0, 60.0]

    always = fake_http(
        {"https://gis.test/O/0": lambda url, params: FakeResponse(url, 200, _orleans_page([], {"code": 400}))}
    )
    with pytest.raises(bulk.ArcgisQueryFailed):
        bulk.fetch_arcgis("https://gis.test/O/0", _session(always), "orleans", "22071", ORLEANS_MAP)


def test_ca_bundle_adds_missing_intermediates_to_certifi():
    import certifi

    from etl.assessor.http import ca_bundle

    text = open(ca_bundle()).read()
    assert open(certifi.where()).read() in text  # every normal root is still trusted
    assert "Sectigo Public Server Authentication CA OV R36" in text  # gis.nola.gov's missing link


def test_lot_area_from_acres():
    m = {"land_acres": "0.2098186829551055"}
    bulk.lot_area_from_acres(m)
    assert m == {"land_area": 9140}  # 0.21 acre x 43,560 sq ft
    kept = {"land_area": 5000, "land_acres": "1"}
    bulk.lot_area_from_acres(kept)
    assert kept == {"land_area": 5000}  # a real square-footage field wins


def test_fetch_arcgis_rides_out_gateway_timeouts(fake_http):
    from tests.conftest import FakeResponse

    calls = {"n": 0}

    def slow_gateway(url, params):
        calls["n"] += 1
        if calls["n"] <= 2:  # the City's gateway gives up on slow pages with a 504
            return FakeResponse(url, 504, "<html>Gateway Timeout</html>")
        return FakeResponse(url, 200, _orleans_page([_orleans_feature("41033176")]), "application/json")

    sleeps = []
    session = _session(fake_http({"https://gis.test/O/0": slow_gateway}), sleep=sleeps.append, max_retries=0)
    recs = bulk.fetch_arcgis("https://gis.test/O/0", session, "orleans", "22071", ORLEANS_MAP, page_size=500)
    assert len(recs) == 1 and sleeps == [30.0, 60.0]  # the long page-level waits, not quick retries


def test_fetch_arcgis_stops_at_the_time_budget(fake_http):
    """A slow layer must stop the pull with BudgetExhausted — caught upstream as a failed
    source, so the run warns and keeps the previous load — instead of paging until the
    runner kills the step at its timeout."""
    import time

    from tests.conftest import FakeResponse

    def slow(url, params):
        time.sleep(0.15)  # each page outlasts the budget
        return FakeResponse(
            url,
            200,
            json.dumps({"features": [_orleans_feature("41033176")], "exceededTransferLimit": True}),
            "application/json",
        )

    session = _session(fake_http({"https://gis.test/O/0": slow}), time_budget_seconds=0.1)
    with pytest.raises(BudgetExhausted, match="time budget"):
        bulk.fetch_arcgis("https://gis.test/O/0", session, "orleans", "22071", ORLEANS_MAP, page_size=1)


def test_fetch_arcgis_resumes_from_recently_saved_pages(fake_http, tmp_path):
    """A pull that ran out of time is finished by the next run without re-querying good pages;
    error bodies and stale pages are queried again."""
    import os

    from tests.conftest import FakeResponse

    asked = []

    def server(failing_offsets):
        def handler(url, params):
            off = params["resultOffset"]
            asked.append(off)
            if off in failing_offsets:
                return FakeResponse(url, 200, _orleans_page([], {"code": 400}), "application/json")
            feats = [_orleans_feature(f"4103317{off}")] if off < 2 else []
            return FakeResponse(url, 200, _orleans_page(feats), "application/json")

        return {"https://gis.test/O/0": handler}

    def pull(failing):
        session = _session(fake_http(server(failing)), raw_dir=tmp_path)
        return bulk.fetch_arcgis(
            "https://gis.test/O/0", session, "orleans", "22071", ORLEANS_MAP, page_size=1, resume_seconds=3600
        )

    with pytest.raises(bulk.ArcgisQueryFailed):  # the first run gets page 0, then page 1 never answers
        pull({1})
    asked.clear()
    recs = pull(set())
    assert asked == [1, 2]  # page 0 came from the saved copy; page 1's error body was not reused
    assert [r.parcel_id for r in recs] == ["41033170", "41033171"]

    old = tmp_path / "orleans" / "arcgis_page_0.json"
    os.utime(old, (old.stat().st_mtime - 7200,) * 2)
    asked.clear()
    pull(set())
    assert asked == [0]  # stale page 0 queried again; 1 and 2 were saved by the last run
