from datetime import datetime

import pytest

from etl import load_case_details as details
from etl import load_city_records as city

VIOLATIONS = [
    {"caseno": "26-1-MPM", "codesection": "26-172(a)", "violation": "172 Roofs"},
    {"caseno": "26-1-MPM", "codesection": "26-160(a)", "violation": "160 Weeds and Plant Growth"},
    {"caseno": "26-1-MPM", "codesection": "28-14", "violation": "28-14 Roof"},  # the same, by the old code
    {"caseno": "26-1-MPM", "codesection": "28-21(a)", "violation": "28-21(a) Fences and Walls"},
    {"caseno": "20-9-MPM", "codesection": "26-157", "violation": "157 Sanitation"},  # closed
]
PIPELINE = [
    {"caseno": "26-1-MPM", "unpaidfees": "2425.0", "nexthearingdate": "2027-02-01T10:30:00"},
    {"caseno": "12-5-MPM", "unpaidfees": "0.0"},
    {"caseno": "26-2-MPM", "unpaidfees": "23000.0", "nexthearingdate": "2027-01-26T10:30:00"},
    # The pipeline still lists it, with fees; the full case list says it's closed.
    {"caseno": "20-9-MPM", "unpaidfees": "575.0"},
]


class _Session:
    def __init__(self, violations=VIOLATIONS, pipeline=PIPELINE):
        self.pages = {details.VIOLATIONS_DATASET: violations, details.PIPELINE_DATASET: pipeline}
        self.asked = []

    def get_json(self, url, params=None, cache_key=None):
        self.asked.append(params)
        return self.pages[url.rsplit("/", 1)[1].removesuffix(".json")]


def _cases(con, *extra):
    city.ensure_tables(con)
    rows = [
        ("26-1-MPM", "2026-10-19", True, "Guilty"),
        ("12-5-MPM", "2012-03-01", True, None),
        ("20-9-MPM", "2020-01-01", False, "Guilty"),
    ]
    for number, filed, is_open, result in [*rows, *extra]:
        con.execute(
            "INSERT INTO code_cases (case_no, filed, stage, open, hearing_result, lot_id, pulled_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            [number, filed, "4 - Judgment", is_open, result, "LOT", datetime(2026, 12, 22)],
        )


def test_details_only_for_cases_the_full_list_says_are_open(con):
    _cases(con)
    session = _Session()
    assert details.by_case(con) == {}
    assert details.load(con, session=session) == {"cited": 1, "unpaid": 1}
    assert details.by_case(con) == {
        "26-1-MPM": {
            "cited": ["weeds and plant growth", "roof", "fences and walls"],
            "unpaid": 2425,
            "next_hearing": "2027-02-01",
        }
    }
    asked = {f for params in session.asked for f in params["$select"].split(",")}
    assert not asked & {"*", "description", "o_c", "location"}

    with pytest.raises(RuntimeError, match="cited"):
        details.load(con, session=_Session(violations=[]))
    with pytest.raises(RuntimeError, match="unpaid"):
        details.load(con, session=_Session(pipeline=[]))
    assert len(details.by_case(con)) == 1


def test_fees_are_kept_only_after_a_guilty_finding(con):
    _cases(con, ("26-2-MPM", "2026-03-13", True, "Dismissed: Legal Issue"))
    details.load(con, session=_Session())
    assert details.by_case(con)["26-2-MPM"] == {"next_hearing": "2027-01-26"}


def test_a_property_carries_every_open_case(con, monkeypatch):
    monkeypatch.setattr(city, "PER_KIND", 1)
    _cases(con, ("25-7-MPM", "2025-01-01", False, None))
    details.load(con, session=_Session())
    parcel = {"parish": "orleans", "parcel_id": "1", "site_address_norm": "1 TEST ST"}
    found = city.by_parcel(con, [parcel], {("orleans", "1"): "LOT"})[("orleans", "1")]
    # The newest, and the open one from 2012 beyond the limit; not the closed ones between them.
    assert [c["no"] for c in found["cases"]] == ["26-1-MPM", "12-5-MPM"]
    assert found["counts"]["cases"] == 4
    assert found["cases"][0]["unpaid"] == 2425 and "unpaid" not in found["cases"][1]


def test_violation_names_drop_the_code_section():
    name = details.violation_name
    assert name("28-21(a) Fences and Walls") == "fences and walls"
    assert name("28-33 Duty to Mow Grass") == "uncut grass"
    assert name("Is address number for building clearly visible from the street?") == (
        "address number on the building"
    )
    assert name("  ") is None and name(None) is None
