import json
from datetime import date

import pytest

from backend import queries
from etl import load_city_records as city

PERSONAL = {
    "owner",
    "applicant",
    "contractors",
    "description",
    "operator_name",
    "operator_phone",
    "operator_email",
}
PERSONAL |= {"contact_name", "contact_phone", "contact_email", "license_holder_name", "link"}


class _FakeSession:
    """Answers each dataset from its own pages, recording what was asked."""

    def __init__(self, pages: dict[str, list[list[dict]]]):
        self.pages = {k: list(v) for k, v in pages.items()}
        self.asked: list[tuple[str, dict]] = []

    def get_json(self, url, params=None, cache_key=None):
        dataset = url.rsplit("/", 1)[1].removesuffix(".json")
        self.asked.append((dataset, params))
        return self.pages[dataset].pop(0) if self.pages[dataset] else []


PERMIT = {
    "numstring": "24-12210-RNVN",
    "type": "Renovation (Non-Structural)",
    "code": "RNVN",
    "filingdate": "2024-05-01T09:00:00.000",
    "issuedate": "2024-05-07T10:59:21.000",
    "currentstatus": "Certificate of Completion",
    "currentstatusdate": "2024-09-19T08:42:31.000",
    "isclosed": "True",
    "constrval": "17520.0",
    "pin": "716208013",
    "address": "7621 Lacombe St",
}
CASE = {
    "caseno": "22-01813-MPM",
    "casefiled": "2022-05-02T10:00:00.000",
    "stage": "6 - Case Closed",
    "o_c": "Closed",
    "initinspresult": "No Violation",
    "prevhearingdate": "2022-08-01 13:15:00",
    "prevhearingresult": "Dismissed: Abated",
    "statdate": "2022-11-03T00:00:00.000",
    "geopin": "41044537",
    "geoaddress": "7621 Lacombe St",
}
LICENSE = {
    "license_number": "23-NSTR-13510",
    "license_type": "Non-Commercial Short Term Rental",
    "residential_subtype": "N/A",
    "current_status": "Issued",
    "application_date": "2023-07-01T00:00:00.000",
    "issue_date": "2024-04-01T00:00:00.000",
    "expiration_date": "2025-06-30T23:59:00.000",
    "address": "7621 Lacombe Street Apt B",
}


def _pages(permits=None, cases=None, licenses=None):
    return {
        "rcm3-fn58": [permits if permits is not None else [PERMIT]],
        "u6yx-v2tw": [cases if cases is not None else [CASE]],
        "en36-xvxg": [licenses if licenses is not None else [LICENSE]],
    }


def test_load_requests_named_fields_only_and_reads_rows(con):
    session = _FakeSession(_pages())
    assert city.load(con, session=session) == {"city_permits": 1, "code_cases": 1, "str_licenses": 1}
    for _, params in session.asked:
        fields = set(params["$select"].split(","))
        assert "*" not in fields and not fields & PERSONAL
    assert con.execute(
        "SELECT permit_no, filed, issued, closed, value, pins FROM city_permits"
    ).fetchall() == [("24-12210-RNVN", date(2024, 5, 1), date(2024, 5, 7), True, 17520.0, "716208013")]
    assert con.execute("SELECT case_no, open, hearing_result, lot_id FROM code_cases").fetchall() == [
        ("22-01813-MPM", False, "Dismissed: Abated", "41044537")
    ]
    # The unit comes off; the address is in the roll's style.
    assert con.execute("SELECT license_no, address, unit, status FROM str_licenses").fetchall() == [
        ("23-NSTR-13510", "7621 LACOMBE ST", "B", "Issued")
    ]


def test_a_short_pull_keeps_the_previous_rows(con, monkeypatch):
    monkeypatch.setattr(city, "PAGE_SIZE", 1)
    two = [PERMIT, {**PERMIT, "numstring": "25-00001-RNVN"}]
    city.load(con, session=_FakeSession({**_pages(), "rcm3-fn58": [[two[0]], [two[1]], []]}))
    assert con.execute("SELECT COUNT(*) FROM city_permits").fetchone()[0] == 2
    with pytest.raises(RuntimeError, match="under half"):
        city.load(con, session=_FakeSession(_pages(permits=[])))
    assert con.execute("SELECT COUNT(*) FROM city_permits").fetchone()[0] == 2


def test_dates_and_money_parse_or_drop():
    assert city._day("2024-05-07T10:59:21.000") == "2024-05-07"
    assert city._day("2022-08-01 13:15:00") == "2022-08-01"
    assert city._day("N/A") is None
    assert city._money("0.0") is None and city._money("1450.0") == 1450.0 and city._money(None) is None
    assert city._tokens("716208013, 41044537;x") == ["716208013", "41044537", "x"]


def _roll(con):
    """Two parcels on one lot (a double with two tax bills), one elsewhere, and an address point."""
    con.execute(
        """CREATE TABLE assessor_parcels (parish VARCHAR, parcel_id VARCHAR, tax_bill_number VARCHAR,
                                          site_address_norm VARCHAR, legal_description VARCHAR)"""
    )
    con.execute(
        """INSERT INTO assessor_parcels VALUES
           ('orleans', '716208013', '716208013', '7621 LACOMBE ST', NULL),
           ('orleans', '716208014', '716208014', '7623 LACOMBE ST', NULL),
           ('orleans', '513300705', '513300705', '1116 VALLETTE ST', NULL)"""
    )
    con.execute("CREATE TABLE assessor_parcels_raw (parish VARCHAR, parcel_id VARCHAR, payload VARCHAR)")
    for pid, lot in (("716208013", "41044537"), ("716208014", "41044537"), ("513300705", "41000001")):
        con.execute(
            "INSERT INTO assessor_parcels_raw VALUES ('orleans', ?, ?)", [pid, json.dumps({"lot_id": lot})]
        )
    con.execute(
        """CREATE TABLE address_points (parish VARCHAR, address VARCHAR, unit VARCHAR, lot_id VARCHAR,
                                        source_address VARCHAR, pulled_at TIMESTAMP)"""
    )
    con.execute(
        "INSERT INTO address_points VALUES ('orleans', '1118 VALLETTE ST', NULL, '41000001', '', NULL)"
    )
    return [
        dict(
            zip(
                ["parish", "parcel_id", "tax_bill_number", "site_address_norm", "legal_description"],
                r,
                strict=True,
            )
        )
        for r in con.execute("SELECT * FROM assessor_parcels").fetchall()
    ]


def test_records_go_to_the_right_parcels(con, monkeypatch):
    monkeypatch.setattr(city, "PER_KIND", 2)
    parcels = _roll(con)
    permits = [
        PERMIT,  # by tax bill: 7621 only
        {
            **PERMIT,
            "numstring": "25-1-LOT",
            "pin": "41044537",
            "filingdate": "2025-01-02T00:00:00.000",
        },  # the lot
        {**PERMIT, "numstring": "26-1-NEW", "filingdate": "2026-03-04T00:00:00.000"},
        {**PERMIT, "numstring": "20-1-OLD", "filingdate": "2020-03-04T00:00:00.000"},
        {**PERMIT, "numstring": "26-2-NONE", "pin": "999999999"},  # on no parcel here
    ]
    licenses = [LICENSE, {**LICENSE, "license_number": "22-X", "address": "1118 Vallette Street"}]
    city.load(con, session=_FakeSession(_pages(permits=permits, licenses=licenses)))
    lot_of = {
        ("orleans", p["parcel_id"]): lot
        for p, lot in zip(parcels, ("41044537", "41044537", "41000001"), strict=True)
    }
    found = city.by_parcel(con, parcels, lot_of)

    first = found[("orleans", "716208013")]
    assert [p["no"] for p in first["permits"]] == ["26-1-NEW", "25-1-LOT"]  # newest first, two kept
    assert first["counts"] == {"permits": 4, "cases": 1, "rentals": 1}
    assert first["permits"][0] == {
        "no": "26-1-NEW",
        "type": "Renovation (Non-Structural)",
        "filed": "2026-03-04",
        "issued": "2024-05-07",
        "status": "Certificate of Completion",
        "value": 17520,
    }
    assert first["rentals"] == [
        {
            "no": "23-NSTR-13510",
            "type": "Non-Commercial Short Term Rental",
            "status": "Issued",
            "applied": "2023-07-01",
            "issued": "2024-04-01",
            "expires": "2025-06-30",
            "unit": "B",
        }
    ]
    # The other half of the double shares the lot's permit and case, not 7621's own.
    second = found[("orleans", "716208014")]
    assert [p["no"] for p in second["permits"]] == ["25-1-LOT"]
    assert [c["no"] for c in second["cases"]] == ["22-01813-MPM"] and second["rentals"] == []
    # An address the roll doesn't list reaches its lot through the address points.
    assert [r["no"] for r in found[("orleans", "513300705")]["rentals"]] == ["22-X"]

    # The API reads one parcel and gets the same answer.
    for p in parcels:
        key = ("orleans", p["parcel_id"])
        assert city.by_parcel(con, [p], {key: lot_of[key]}).get(key) == found.get(key)


def test_the_api_payload_carries_them(con):
    parcels = _roll(con)
    city.load(con, session=_FakeSession(_pages()))
    got = queries.city_records(con, {**parcels[0]})
    assert got["counts"] == {"permits": 1, "cases": 1, "rentals": 1}
    assert got["as_of"] == city.as_of(con)
    assert queries.city_records(con, {**parcels[0], "parish": "jefferson"}) is None


def test_nothing_before_the_first_pull(con):
    assert city.by_parcel(con, [{"parish": "orleans", "parcel_id": "1"}], {}) == {}
    assert city.as_of(con) is None
