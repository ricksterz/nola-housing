from datetime import datetime, timedelta, timezone
from pathlib import Path

from etl import config, load_assessor
from etl.assessor import jefferson_roll
from etl.assessor.http import PoliteSession
from etl.assessor.jefferson import JeffersonAdapter
from tests.conftest import FakeResponse

SEARCH_FORM = """
<form action="/Parcel/Search" method="post">
<input name="__RequestVerificationToken" type="hidden" value="test-token" />
</form>
"""


def test_street_query_strips_the_house_number():
    assert jefferson_roll.street_query("611 HELIOS AVE") == "HELIOS AVE"
    assert jefferson_roll.street_query("416-18 HELIOS AVE") == "HELIOS AVE"
    assert jefferson_roll.street_query("  ") is None


def test_truncated_search_owner_matches_the_full_gis_name():
    assert jefferson_roll.owners_agree("BENBOW,MICHAEL S & SHERRYL C BENBOW", "BENBOW,MICHAEL S &")
    assert not jefferson_roll.owners_agree("HEASLIP,ROBERT S. & GEMMA A.", "JACOB,ALAN J. & NICOLE S.")
    assert jefferson_roll.owners_agree("KUCHLER,GAIL A", "KUCHLER,GAIL A")


def test_parse_search_results_reads_current_owner_and_assessment(fx):
    html = (fx / "assessor" / "jefferson_search_results.html").read_text()
    found = jefferson_roll.parse_search_results(html)
    assert found["0820019759"]["owner_name"] == "JACOB,ALAN J. & NICOLE S."
    assert found["0820019759"]["assessed_val"] == 71150.0
    assert found["0820019759"]["site_address"] == "611 HELIOS AVE"
    assert found["0820007241"]["owner_name"] == "BENBOW,MICHAEL S &"


def test_live_listing_parser_reads_current_owner_and_drops_mailing_address(fx):
    rec = JeffersonAdapter().parse_detail(
        (fx / "assessor" / "jefferson_listing.html").read_text(), "0820019759"
    )
    assert rec.owner_name == "JACOB,ALAN J. & NICOLE S."
    assert rec.site_address == "611 HELIOS AVE"
    assert rec.legal_description == "LOT 7C SQ 35 BONNABEL PL"
    assert rec.assessed_val == 71150 and rec.tot_mkt_val == 711500
    assert rec.land_val == 13250 and rec.bld_val == 57900
    assert rec.last_sale_date == "2024-05-30" and rec.last_sale_price == 749000
    assert rec.tax_year == 2026
    assert rec.subdivision == "BONNABEL PL SQ 33-45"
    assert rec.mailing_address is None
    assert "NEVER STORE" not in (rec.owner_name or "")
    assert "HEASLIP" not in (rec.owner_name or "")
    assert "NEVER STORE" not in str(rec.extra)


def test_listing_parser_picks_primary_owner_not_a_prior_row(fx):
    rec = JeffersonAdapter().parse_detail(
        (fx / "assessor" / "jefferson_listing.html").read_text(), "0820019759"
    )
    assert rec.owner_name.startswith("JACOB")


def _seed_gis(con):
    load_assessor.ensure_tables(con)
    now = datetime(2026, 12, 18)
    rows = [
        ("0820019759", "HEASLIP,ROBERT S. & GEMMA A.", "611 HELIOS AVE", 60890.0, "BONNABEL PLACE"),
        ("0820019754", "KUCHLER,GAIL A", "613 HELIOS AVE", 19770.0, "BONNABEL PLACE"),
        ("0820007241", "BENBOW,MICHAEL S & SHERRYL C BENBOW", "431 HELIOS AVE", 56730.0, "BONNABEL PLACE"),
    ]
    for pid, owner, addr, assessed, subdiv in rows:
        con.execute(
            """
            INSERT INTO assessor_parcels_raw
            (parish, parish_fips, parcel_id, owner_name, site_address, assessed_val, subdivision,
             mailing_address, source_kind, source_url, fetched_at, tax_year)
            VALUES ('jefferson', '22051', ?, ?, ?, ?, ?, 'SHOULD BE CLEARED', 'bulk:arcgis',
                    'https://gis.test/72', ?, 2026)
            """,
            [pid, owner, addr, assessed, subdiv, now],
        )


def test_overlay_updates_stale_owner_from_the_assessor_roll(con, fx, fake_http, raw_dir):
    _seed_gis(con)
    listing = (fx / "assessor" / "jefferson_listing.html").read_text()
    results = (fx / "assessor" / "jefferson_search_results.html").read_text()

    def routes(url, params):
        if "Parcel/Details" in url:
            return FakeResponse(url, 200, listing, "text/html")
        if "Parcel/Search" in url:
            return FakeResponse(url, 200, SEARCH_FORM, "text/html")
        return FakeResponse(url, 404, "missing", "text/html")

    fake = fake_http({"https://www.jpassessor.net/": routes})

    def post(url, data=None, timeout=None, allow_redirects=True):
        fake.calls.append((url, data))
        return FakeResponse(url, 200, results, "text/html")

    fake.post = post
    session = PoliteSession(session=fake, min_interval=0, sleep=lambda _: None, raw_dir=raw_dir)
    stats = jefferson_roll.overlay(con, session, tax_year=2026)
    owner, assessed, sale, legal, mailing = con.execute(
        """
        SELECT owner_name, assessed_val, last_sale_price, legal_description, mailing_address
        FROM assessor_parcels_raw WHERE parcel_id = '0820019759'
        """
    ).fetchone()
    assert owner == "JACOB,ALAN J. & NICOLE S."
    assert assessed == 71150.0
    assert sale == 749000.0
    assert legal == "LOT 7C SQ 35 BONNABEL PL"
    assert mailing is None
    kept = con.execute(
        "SELECT owner_name FROM assessor_parcels_raw WHERE parcel_id = '0820007241'"
    ).fetchone()[0]
    assert kept == "BENBOW,MICHAEL S & SHERRYL C BENBOW"
    assert stats["details"] >= 1
    posted = [data for url, data in fake.calls if isinstance(data, dict) and "SearchParams.Address" in data]
    assert posted and posted[0]["SearchParams.Address"] == "HELIOS AVE"
    assert "Mailing" not in str(posted)
    listing_fetched = con.execute(
        "SELECT listing_fetched FROM jefferson_roll WHERE parcel_id = '0820019759'"
    ).fetchone()[0]
    assert listing_fetched is True


def _overlay_session(fx, fake_http, raw_dir, listing, results):
    def routes(url, params):
        if "Parcel/Details" in url:
            return FakeResponse(url, 200, listing, "text/html")
        if "Parcel/Search" in url:
            return FakeResponse(url, 200, SEARCH_FORM, "text/html")
        return FakeResponse(url, 404, "missing", "text/html")

    fake = fake_http({"https://www.jpassessor.net/": routes})

    def post(url, data=None, timeout=None, allow_redirects=True):
        fake.calls.append((url, data))
        return FakeResponse(url, 200, results, "text/html")

    fake.post = post
    session = PoliteSession(session=fake, min_interval=0, sleep=lambda _: None, raw_dir=raw_dir)
    return fake, session


def test_overlay_restores_the_last_roll_after_a_gis_reload(con, fx, fake_http, raw_dir):
    _seed_gis(con)
    listing = (fx / "assessor" / "jefferson_listing.html").read_text()
    results = (fx / "assessor" / "jefferson_search_results.html").read_text()
    fake, session = _overlay_session(fx, fake_http, raw_dir, listing, results)
    jefferson_roll.overlay(con, session, tax_year=2026)

    # The monthly GIS pull replaces every Jefferson row with the stale layer.
    con.execute("DELETE FROM assessor_parcels_raw WHERE parish = 'jefferson'")
    _seed_gis(con)
    fake.calls.clear()
    stats = jefferson_roll.overlay(con, session, tax_year=2026)
    owner, sale, legal = con.execute(
        """
        SELECT owner_name, last_sale_price, legal_description
        FROM assessor_parcels_raw WHERE parcel_id = '0820019759'
        """
    ).fetchone()
    assert owner == "JACOB,ALAN J. & NICOLE S."
    assert sale == 749000.0
    assert legal == "LOT 7C SQ 35 BONNABEL PL"
    detail_gets = [url for url, _ in fake.calls if "Parcel/Details" in url]
    assert detail_gets == []
    assert stats["details"] == 0


def test_overlay_reuses_cached_search_and_listing_pages(con, fx, fake_http, raw_dir):
    _seed_gis(con)
    listing = (fx / "assessor" / "jefferson_listing.html").read_text()
    results = (fx / "assessor" / "jefferson_search_results.html").read_text()
    fake, session = _overlay_session(fx, fake_http, raw_dir, listing, results)
    jefferson_roll.overlay(con, session, tax_year=2026)
    first_posts = [
        data for url, data in fake.calls if isinstance(data, dict) and "SearchParams.Address" in data
    ]
    first_details = [url for url, _ in fake.calls if "Parcel/Details" in url]
    fake.calls.clear()
    stats = jefferson_roll.overlay(con, session, tax_year=2026)
    second_posts = [
        data for url, data in fake.calls if isinstance(data, dict) and "SearchParams.Address" in data
    ]
    assert second_posts == []
    assert [url for url, _ in fake.calls if "Parcel/Details" in url] == []
    assert first_posts and first_details
    assert stats["details"] == 0  # owner already matches the restored roll


def test_overlay_reads_truncated_owner_listings_first(con, fx, fake_http, raw_dir):
    _seed_gis(con)
    listing = (fx / "assessor" / "jefferson_listing.html").read_text()
    results = """
    <table id="tblResults"><tbody>
        <tr>
            <td><a href="/Parcel/Details?ParcelID=0820019759">0820019759</a></td>
            <td><a href="/Parcel/Details?ParcelID=0820019759">JACOB,ALAN J. &amp; NICOLE S.</a></td>
            <td><a href="/Parcel/Details?ParcelID=0820019759">611 HELIOS AVE</a></td>
            <td><a href="/Parcel/Details?ParcelID=0820019759">71150</a></td>
        </tr>
        <tr>
            <td><a href="/Parcel/Details?ParcelID=0820019754">0820019754</a></td>
            <td><a href="/Parcel/Details?ParcelID=0820019754">NEW,OWNER &amp;</a></td>
            <td><a href="/Parcel/Details?ParcelID=0820019754">613 HELIOS AVE</a></td>
            <td><a href="/Parcel/Details?ParcelID=0820019754">19770</a></td>
        </tr>
    </tbody></table>
    """
    fake, session = _overlay_session(fx, fake_http, raw_dir, listing, results)
    jefferson_roll.overlay(con, session, tax_year=2026)
    details = [url for url, _ in fake.calls if "Parcel/Details" in url]
    assert details[0].endswith("ParcelID=0820019754")
    assert any(url.endswith("ParcelID=0820019759") for url in details)


def test_overlay_uses_the_faster_jefferson_pace_without_slowing_a_zero_interval_session(
    con, fx, fake_http, raw_dir, monkeypatch
):
    _seed_gis(con)
    listing = (fx / "assessor" / "jefferson_listing.html").read_text()
    results = (fx / "assessor" / "jefferson_search_results.html").read_text()
    fake, session = _overlay_session(fx, fake_http, raw_dir, listing, results)
    session.min_interval = 3.0
    monkeypatch.setattr(config, "JEFFERSON_OVERLAY_MIN_INTERVAL_SECONDS", 0)
    seen = []
    original = jefferson_roll._token

    def capture(session, search_url):
        seen.append(session.min_interval)
        return original(session, search_url)

    monkeypatch.setattr(jefferson_roll, "_token", capture)
    jefferson_roll.overlay(con, session, tax_year=2026)
    assert seen == [0]
    assert session.min_interval == 3.0
    assert config.ASSESSOR_MIN_INTERVAL_SECONDS == 3.0


def test_jefferson_overlay_default_pace_is_one_second():
    assert config.JEFFERSON_OVERLAY_MIN_INTERVAL_SECONDS == 1.0
    assert config.ASSESSOR_MIN_INTERVAL_SECONDS == 3.0


def test_can_resume_only_while_a_recent_overlay_is_unfinished(con, raw_dir):
    _seed_gis(con)
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    con.execute("UPDATE assessor_parcels_raw SET fetched_at = ?", [now])
    assert jefferson_roll.can_resume(con) is False
    jefferson_roll._save_checkpoint({"streets_done": ["HELIOS AVE"], "updates": {"0820019759": {}}})
    assert jefferson_roll.can_resume(con) is True
    con.execute(
        "UPDATE assessor_parcels_raw SET fetched_at = ?",
        [now - timedelta(hours=jefferson_roll.RESUME_HOURS + 1)],
    )
    assert jefferson_roll.can_resume(con) is False


def test_refresh_workflow_deploys_pages_after_a_published_partial_overlay():
    refresh = Path(".github/workflows/refresh-assessor.yml").read_text()
    deploy = Path(".github/workflows/deploy-pages.yml").read_text()
    assert "gh workflow run deploy-pages.yml --ref main" in refresh
    assert "steps.publish.outcome == 'success'" in refresh
    assert "fromJSON(github.event.inputs.continuation || '0') < 6" in refresh
    assert "id: publish" in refresh
    # Genuine failures that published nothing still skip Pages: workflow_run requires success,
    # and the assessor job only dispatches after the publish step succeeds.
    assert "workflow_run.conclusion == 'success'" in deploy
