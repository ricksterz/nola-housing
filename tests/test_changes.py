from datetime import datetime

from etl import changes, load_assessor


def _insert(con, parcel_id, fetched_at, **fields):
    row = {c: None for c in load_assessor.RAW_COLUMNS}
    row.update(
        parish="jefferson",
        parish_fips="22051",
        parcel_id=parcel_id,
        tax_year=2026,
        fetched_at=fetched_at,
        source_kind="bulk:test",
        payload="{}",
    )
    row.update(fields)
    cols = ", ".join(row)
    con.execute(
        f"INSERT INTO assessor_parcels_raw ({cols}) VALUES ({', '.join('?' * len(row))})", list(row.values())
    )


def _changes(con):
    return con.execute(
        "SELECT parcel_id, field, old_value, new_value, source FROM parcel_changes ORDER BY parcel_id, field"
    ).fetchall()


def test_a_rebuild_records_what_moved_and_nothing_else(con):
    load_assessor.ensure_tables(con)
    before = "2026-11-01 00:00:00"
    _insert(con, "1", before, owner_name="SMITH,JOHN", assessed_val=20000, last_sale_price=150000)
    _insert(con, "2", before, owner_name="DOE,JANE  A", mailing_address="1 OLD RD", exempt_val=7500)
    _insert(con, "3", before, owner_name="ROE,RICHARD", assessed_val=None)
    _insert(con, "4", before, owner_name="GONE,PARCEL")
    load_assessor.build_derived(con)
    # The first build has nothing to compare with.
    assert _changes(con) == []

    after = "2026-12-01 00:00:00"
    _insert(con, "1", after, owner_name="NEW OWNER LLC", assessed_val=21000, last_sale_price=310000)
    # Spacing and case aren't a new owner; a mailing address is never tracked.
    _insert(con, "2", after, owner_name="Doe,Jane A", mailing_address="2 NEW RD", exempt_val=7500)
    # A value appearing (NULL -> number) or an owner the source dropped isn't news.
    _insert(con, "3", after, owner_name=None, assessed_val=18000)
    _insert(con, "5", after, owner_name="BRAND,NEW")  # new parcel: no "before"
    load_assessor.build_derived(con)

    assert _changes(con) == [
        ("1", "assessed", "20000", "21000", "assessor"),
        ("1", "owner", "SMITH,JOHN", "NEW OWNER LLC", "assessor"),
        ("1", "sale", "|150000", "|310000", "assessor"),
    ]
    assert "mailing" not in " ".join(changes.ASSESSOR_FIELDS)
    # The table carries over: a later rebuild with nothing new adds nothing.
    load_assessor.build_derived(con)
    assert len(_changes(con)) == 3
    assert con.execute("SELECT DISTINCT tax_year FROM parcel_changes").fetchall() == [(2026,)]


def test_a_reshaped_source_is_not_recorded_parcel_by_parcel(con, monkeypatch):
    monkeypatch.setattr(changes, "MIN_PARCELS_FOR_LIMIT", 4)
    load_assessor.ensure_tables(con)
    for i in range(4):
        _insert(con, str(i), "2026-11-01", owner_name=f"OWNER {i}", assessed_val=1000)
    load_assessor.build_derived(con)
    for i in range(4):
        # Every owner "changes" (the source started writing names another way); one value moves.
        _insert(con, str(i), "2026-12-01", owner_name=f"Owner #{i}", assessed_val=1000 + (i == 0))
    load_assessor.build_derived(con)
    assert [r[:2] for r in _changes(con)] == [("0", "assessed")]


def test_flood_zone_moves_are_recorded_per_parish(con):
    con.execute(
        "CREATE TABLE parcel_flood (parish VARCHAR, parcel_id VARCHAR, flood_zone VARCHAR, "
        "flood_zone_subtype VARCHAR, flood_sfha BOOLEAN, nfhl_pulled_at TIMESTAMP)"
    )
    con.execute(
        "INSERT INTO parcel_flood VALUES ('orleans','1','AE',NULL,true,NULL), "
        "('orleans','2','X',NULL,false,NULL), ('jefferson','9','AE',NULL,true,NULL)"
    )
    assert changes.snapshot(con, "parcel_flood", changes.FLOOD_FIELDS, "_flood_before", "orleans")
    con.execute("UPDATE parcel_flood SET flood_zone = 'x' WHERE parcel_id = '1'")
    con.execute("UPDATE parcel_flood SET flood_zone = 'A' WHERE parcel_id = '9'")  # other parish
    con.execute("UPDATE parcel_flood SET flood_zone = 'x' WHERE parcel_id = '2'")  # case only
    out = changes.record(con, "_flood_before", "parcel_flood", changes.FLOOD_FIELDS, "flood", "orleans")
    assert out == {"zone": 1}
    assert _changes(con) == [("1", "zone", "AE", "X", "flood")]


def test_no_table_yet_means_no_snapshot(con):
    assert not changes.snapshot(con, "assessor_parcels", changes.ASSESSOR_FIELDS, "_b")
    assert changes.by_parcel(con) == {}
    assert changes.first_tracked(con) is None


def test_timeline_for_the_pages(con):
    changes.ensure_table(con)
    rows = [
        (datetime(2026, 10, 1), "jefferson", "1", "owner", "A", "B", 2026, "assessor"),
        (datetime(2026, 12, 1), "jefferson", "1", "sale", "|1", "|2", 2026, "assessor"),
        (datetime(2026, 12, 1), "jefferson", "1", "assessed", "1", "2", 2026, "assessor"),
        (datetime(2026, 12, 1), "jefferson", "2", "zone", "AE", "X", None, "flood"),
    ]
    con.executemany("INSERT INTO parcel_changes VALUES (?, ?, ?, ?, ?, ?, ?, ?)", rows)
    out = changes.by_parcel(con, limit=2)
    assert [(c["date"], c["field"]) for c in out[("jefferson", "1")]] == [
        ("2026-12-01", "assessed"),
        ("2026-12-01", "sale"),
    ]
    one = changes.by_parcel(con, parcel=("jefferson", "2"))
    assert list(one) == [("jefferson", "2")]
    assert changes.first_tracked(con) == "2026-10-01"
    full = changes.by_parcel(con)[("jefferson", "1")]
    redacted = changes.redact_owners(full)
    assert [c for c in redacted if c["field"] == "owner"] == [
        {"date": "2026-10-01", "field": "owner", "old": None, "new": None, "tax_year": 2026}
    ]
    assert [c for c in redacted if c["field"] != "owner"] == [c for c in full if c["field"] != "owner"]


def test_feed_carries_lookups_fields_and_dates_but_no_names_or_values():
    from datetime import date

    feed = changes.Feed(today=date(2026, 12, 10))
    moved = [
        {"date": "2026-12-01", "field": "owner", "old": "A", "new": "B", "tax_year": 2026},
        {"date": "2026-07-01", "field": "sale", "old": "|1", "new": "|2", "tax_year": 2026},  # too old
    ]
    feed.add("1116 Vallette St, New Orleans, LA 70114", {"zip_code": "70114"}, moved)
    feed.add("Parcel 39W019833", {"zip_code": None}, [{**moved[0], "field": "zone", "date": "2026-11-03"}])
    out = feed.payload(tracked_since="2026-11-01")
    assert out == {
        "updated": "2026-12-01",
        "from": "2026-11-01",
        "items": [
            ["1116 Vallette St, New Orleans, LA 70114", "owner", "2026-12-01", "70114"],
            ["Parcel 39W019833", "zone", "2026-11-03", None],
        ],
    }
    assert changes.Feed(today=date(2026, 12, 10)).payload(None) == {
        "updated": None,
        "from": None,
        "items": [],
    }
