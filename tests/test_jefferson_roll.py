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
            pid = url.split("ParcelID=")[-1].split("&")[0]
            return FakeResponse(url, 200, listing.replace("0820019759", pid), "text/html")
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
            pid = url.split("ParcelID=")[-1].split("&")[0]
            body = listing(pid) if callable(listing) else listing.replace("0820019759", pid)
            return FakeResponse(url, 200, body, "text/html")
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


CARROLLTON_RESULTS = """
<table id="tblResults"><tbody>
    <tr>
        <td scope="row"><a href="/Parcel/Details?ParcelID=0820020036"> 0820020036</a></td>
        <td><a href="/Parcel/Details?ParcelID=0820020036">SCHLANKER,WILLIAM A &amp; AUBREY A</a></td>
        <td><a href="/Parcel/Details?ParcelID=0820020036"> 327 CARROLLTON AVE </a></td>
        <td><a href="/Parcel/Details?ParcelID=0820020036"> 89500</a></td>
    </tr>
    <tr>
        <td scope="row"><a href="/Parcel/Details?ParcelID=0820020036A"> 0820020036A</a></td>
        <td><a href="/Parcel/Details?ParcelID=0820020036A">DWORAK,MARTIN &amp; MARIA</a></td>
        <td><a href="/Parcel/Details?ParcelID=0820020036A"> 329 CARROLLTON AVE </a></td>
        <td><a href="/Parcel/Details?ParcelID=0820020036A"> 96870</a></td>
    </tr>
</tbody></table>
"""


def _carrollton_listing(pid, owner, address, assessed, legal):
    return f"""
    <html><body>
    <h5>Parcel #</h5>{pid}<br /><br />
    <h5>Primary Owner</h5>{owner}<br /><br />
    <h5>Legal</h5>{legal}<br /><br />
    <h5>Physical Address</h5>{address}
    <table><thead><tr><th>Property Class</th><th>Assessed Value</th>
    <th>Market Value</th><th>Units</th></tr></thead>
    <tbody><tr><td>TOTAL</td><td>{assessed}</td><td>{assessed * 10}</td><td>1.00</td></tr></tbody></table>
    </body></html>
    """


def _seed_carrollton(con):
    load_assessor.ensure_tables(con)
    now = datetime(2026, 12, 18)
    rows = [
        ("0820020036", "SCHLANKER,WILLIAM A & AUBREY A", "327 CARROLLTON AVE", 89500.0, "METAIRIEVILLE"),
        ("0820020036A", "DWORAK,MARTIN & MARIA", "329 CARROLLTON AVE", 96870.0, "METAIRIEVILLE"),
    ]
    for pid, owner, addr, assessed, subdiv in rows:
        con.execute(
            """
            INSERT INTO assessor_parcels_raw
            (parish, parish_fips, parcel_id, owner_name, site_address, assessed_val, subdivision,
             mailing_address, source_kind, source_url, fetched_at, tax_year, legal_description)
            VALUES ('jefferson', '22051', ?, ?, ?, ?, ?, 'SHOULD BE CLEARED', 'bulk:arcgis',
                    'https://gis.test/72', ?, 2026, ?)
            """,
            [pid, owner, addr, assessed, subdiv, now, "LOT X2" if pid.endswith("6") else "LOT X1"],
        )


def test_parse_search_results_keeps_letter_suffixed_parcel_ids():
    found = jefferson_roll.parse_search_results(CARROLLTON_RESULTS)
    assert set(found) == {"0820020036", "0820020036A"}
    assert found["0820020036"]["site_address"] == "327 CARROLLTON AVE"
    assert found["0820020036"]["owner_name"] == "SCHLANKER,WILLIAM A & AUBREY A"
    assert found["0820020036A"]["site_address"] == "329 CARROLLTON AVE"
    assert found["0820020036A"]["assessed_val"] == 96870.0


def test_search_hit_keeps_the_suffix_from_the_visible_parcel_number():
    html = """
    <table id="tblResults"><tbody>
        <tr>
            <td><a href="/Parcel/Details?ParcelID=0820020036">0820020036A</a></td>
            <td><a href="/Parcel/Details?ParcelID=0820020036">DWORAK,MARTIN &amp; MARIA</a></td>
            <td><a href="/Parcel/Details?ParcelID=0820020036">329 CARROLLTON AVE</a></td>
            <td><a href="/Parcel/Details?ParcelID=0820020036">96870</a></td>
        </tr>
    </tbody></table>
    """
    found = jefferson_roll.parse_search_results(html)
    assert list(found) == ["0820020036A"]
    assert found["0820020036A"]["site_address"] == "329 CARROLLTON AVE"


def test_listing_parser_rejects_a_page_for_a_different_parcel_id(fx):
    html = (fx / "assessor" / "jefferson_listing.html").read_text()
    assert JeffersonAdapter().parse_detail(html, "0820019759") is not None
    assert JeffersonAdapter().parse_detail(html, "0820019759A") is None
    assert JeffersonAdapter().detail_url("0820020036A").endswith("ParcelID=0820020036A")


def test_overlay_does_not_clobber_a_base_parcel_with_its_letter_suffix_sibling(con, fake_http, raw_dir):
    _seed_carrollton(con)
    listings = {
        "0820020036": _carrollton_listing(
            "0820020036", "SCHLANKER,WILLIAM A & AUBREY A", "327 CARROLLTON AVE", 89500, "LOT X2 SQ 31"
        ),
        "0820020036A": _carrollton_listing(
            "0820020036A", "DWORAK,MARTIN & MARIA", "329 CARROLLTON AVE", 96870, "LOT X1 SQ 31"
        ),
    }
    fake, session = _overlay_session(None, fake_http, raw_dir, listings.get, CARROLLTON_RESULTS)
    jefferson_roll.overlay(con, session, tax_year=2026)
    rows = {
        pid: (addr, owner, assessed)
        for pid, addr, owner, assessed in con.execute(
            """
            SELECT parcel_id, site_address, owner_name, assessed_val
            FROM assessor_parcels_raw WHERE parcel_id IN ('0820020036', '0820020036A')
            """
        ).fetchall()
    }
    assert rows["0820020036"] == ("327 CARROLLTON AVE", "SCHLANKER,WILLIAM A & AUBREY A", 89500.0)
    assert rows["0820020036A"] == ("329 CARROLLTON AVE", "DWORAK,MARTIN & MARIA", 96870.0)
    roll_ids = {pid for (pid,) in con.execute("SELECT parcel_id FROM jefferson_roll").fetchall()}
    assert "0820020036" in roll_ids and "0820020036A" in roll_ids
    posted = [url for url, _ in fake.calls if "Parcel/Details" in url]
    assert all("ParcelID=0820020036A" in url or "ParcelID=0820020036" in url for url in posted)


def test_overlay_repairs_a_collided_jefferson_roll_row_after_gis_reload(con, fake_http, raw_dir):
    _seed_carrollton(con)
    jefferson_roll.ensure_roll_table(con)
    con.execute(
        """
        INSERT INTO jefferson_roll
        (parcel_id, owner_name, site_address, assessed_val, legal_description, listing_fetched, overlay_rev)
        VALUES (
            '0820020036', 'DWORAK,MARTIN & MARIA', '329 CARROLLTON AVE', 96870,
            'LOT X2 SQ 31 METAIRIEVILLE', FALSE, NULL
        )
        """
    )
    listings = {
        "0820020036": _carrollton_listing(
            "0820020036", "SCHLANKER,WILLIAM A & AUBREY A", "327 CARROLLTON AVE", 89500, "LOT X2 SQ 31"
        ),
        "0820020036A": _carrollton_listing(
            "0820020036A", "DWORAK,MARTIN & MARIA", "329 CARROLLTON AVE", 96870, "LOT X1 SQ 31"
        ),
    }
    fake, session = _overlay_session(None, fake_http, raw_dir, listings.get, CARROLLTON_RESULTS)
    jefferson_roll.overlay(con, session, tax_year=2026)
    addr, owner, legal = con.execute(
        """
        SELECT site_address, owner_name, legal_description
        FROM assessor_parcels_raw WHERE parcel_id = '0820020036'
        """
    ).fetchone()
    assert addr == "327 CARROLLTON AVE"
    assert owner == "SCHLANKER,WILLIAM A & AUBREY A"
    sibling = con.execute(
        "SELECT site_address, owner_name FROM assessor_parcels_raw WHERE parcel_id = '0820020036A'"
    ).fetchone()
    assert sibling == ("329 CARROLLTON AVE", "DWORAK,MARTIN & MARIA")
    roll = con.execute(
        """
        SELECT parcel_id, site_address, owner_name, overlay_rev
        FROM jefferson_roll WHERE parcel_id IN ('0820020036', '0820020036A')
        ORDER BY parcel_id
        """
    ).fetchall()
    rev = jefferson_roll.ROLL_OVERLAY_REV
    assert roll == [
        ("0820020036", "327 CARROLLTON AVE", None, rev),
        ("0820020036A", "329 CARROLLTON AVE", None, rev),
    ]
    # GIS already named the current owner, so the street search rewrote the
    # collided address and left the listing (and its legal line) unread.
    assert legal == "LOT X2"


def test_restore_does_not_reapply_a_collided_roll_row(con):
    _seed_carrollton(con)
    jefferson_roll.ensure_roll_table(con)
    con.execute(
        """
        INSERT INTO jefferson_roll
        (parcel_id, owner_name, site_address, assessed_val, listing_fetched)
        VALUES ('0820020036', 'DWORAK,MARTIN & MARIA', '329 CARROLLTON AVE', 96870, FALSE)
        """
    )
    dropped = jefferson_roll.invalidate_collided_roll(con)
    jefferson_roll.restore_roll(con)
    addr, owner = con.execute(
        "SELECT site_address, owner_name FROM assessor_parcels_raw WHERE parcel_id = '0820020036'"
    ).fetchone()
    assert dropped == 1
    assert addr == "327 CARROLLTON AVE"
    assert owner == "SCHLANKER,WILLIAM A & AUBREY A"


def test_old_digit_only_checkpoint_is_not_resumed(con, raw_dir):
    _seed_gis(con)
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    con.execute("UPDATE assessor_parcels_raw SET fetched_at = ?", [now])
    path = jefferson_roll._checkpoint_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        '{"updated": "%s", "streets_done": ["CARROLLTON AVE"], "updates": {"0820020036": {}}}'
        % datetime.now(timezone.utc).isoformat()
    )
    assert jefferson_roll.can_resume(con) is False
    jefferson_roll._save_checkpoint({"streets_done": ["CARROLLTON AVE"], "updates": {"0820020036A": {}}})
    assert jefferson_roll.can_resume(con) is True
