from datetime import date, datetime

import duckdb
import pytest

from etl import load_city_projects as m

NOW = datetime(2026, 12, 28)
LINE = {"type": "MultiLineString", "coordinates": [[[-90.1, 29.95], [-90.0995, 29.95], [-90.099, 29.95]]]}


def _road(segment, **over):
    return {
        "segmentid": segment,
        "projid": "RR404",
        "project_name": "Group 4 (RR036 / RR110)",
        "consttype": "Full Reconstruction",
        "current_phase": "Construction",
        "startqtr": "09/22/2025",
        "endqtr": "Apr-Jun 2028",
    } | over


def _street(segment, **over):
    return {
        "centerlineid": segment,
        "fullname": "South Saint Andrew Street",
        "fromleft": "300",
        "toleft": "398",
        "fromright": "301",
        "toright": "399",
        "the_geom": LINE,
    } | over


def _case(number, **over):
    return {
        "case_num": number,
        "case_type": "Conditional Use",
        "address": "915 Newton St",
        "filing_date": "2026-11-11T09:55:07.000",
        "current_status": "Notify Property Owners",
        "open_closed": "Open",
        "next_meeting": "City Planning Commission",
        "next_meeting_date": "2027-01-12T13:30:00.000",
        "longitude": "-90.047",
        "latitude": "29.945",
    } | over


# Enough cases at the same step for it to count as one of the City's own steps.
STEPS = [_case(f"ZD90{i}-24", filing_date="2020-01-01T00:00:00") for i in range(3)]


class _Session:
    def __init__(self, **pages):
        self.pages = {
            m.ROADS_DATASET: pages.get("roads", [_road("1")]),
            m.PIPES_DATASET: pages.get("pipes", []),
            m.STREETS_DATASET: pages.get("streets", [_street("1")]),
            m.PLANNING_DATASET: pages.get("cases", [_case("ZD005-27"), *STEPS]),
        }
        self.asked = {}

    def get_json(self, url, params=None, cache_key=None):
        dataset = url.rsplit("/", 1)[1].removesuffix(".json")
        self.asked[dataset] = params["$select"].split(",")
        return self.pages[dataset]


def _plan(*cases):
    keys = "no kinds filed open step result hearing hearing_by addresses lat lng".split()
    rows = m.planning_rows([*cases, *STEPS], date(2026, 12, 28))
    return {r[0]: dict(zip(keys, r, strict=True)) for r in rows}


def test_listed_dates():
    assert m.listed_date("06/23/2025") == ("2025-06-23", "2025-06-23")
    assert m.listed_date("Jul-Sep 2028") == ("Jul–Sep 2028", "2028-09-30")
    assert m.listed_date("TBD") == m.listed_date(None) == m.listed_date("99/99/2025") == (None, None)


def test_project_names_lose_their_codes_and_keep_their_places():
    assert m.project_name("Milan Group A (PMOPI)") == "Milan Group A"
    assert m.project_name("Group 4 (RR036 / RR110)") == "Group 4"
    assert m.project_name("Morrison Rd. (Mayo - Bullard)") == "Morrison Rd. (Mayo - Bullard)"
    assert m.project_name("Homedale (Canal - West End), Walker (Marshal-Orl").endswith("Orl…")
    assert m.project_name(" ") is None


def test_simplify_keeps_bends_and_drops_the_rest():
    assert m.simplify(LINE["coordinates"][0]) == [[-90.1, 29.95], [-90.099, 29.95]]
    bend = [[-90.1, 29.95], [-90.0995, 29.951], [-90.099, 29.95]]
    assert m.simplify(bend) == bend


def test_a_block_gets_its_street_numbers_and_the_pipes_under_it():
    pipes = [
        {"segmentid": "1", "projid": "RR404", "ssstat": "Planned", "sstype": "Water Line, Sewer Line"},
        {"segmentid": "2", "projid": "RR404", "ssstat": "Complete", "sstype": "Water Line"},
        {"segmentid": "3", "projid": "OTHER", "ssstat": "Planned", "sstype": "Water Line"},
    ]
    roads = [_road("1"), _road("2"), _road("3"), _road("9"), _road("4", current_phase="Complete")]
    streets = [_street("1"), _street("2"), _street("3", fromleft=None, toleft="0"), _street("4")]
    rows = m.street_rows(roads, pipes, streets)
    assert [r[0] for r in rows] == ["1", "2", "3"]  # 9 isn't on the street map, 4 is done
    assert rows[0][5:8] == ("2025-09-22", "Apr–Jun 2028", "2028-06-30")
    assert rows[0][8:12] == (["sewer", "water"], "S ST ANDREW ST", 300, 399)
    assert rows[1][8] == rows[2][8] == []
    assert rows[2][10:12] == (301, 399)


def test_only_recent_cases_about_a_place_are_kept():
    kept = _plan(
        _case("ZD005-27"),
        _case("ZD001-20", filing_date="2020-05-01T00:00:00"),  # the City still calls it open
        _case("ZD006-27", case_type="Text Amendment"),
        _case("ZD007-27", address="1300 Perdido St"),
        _case("ZD008-27", current_status="VOID: Duplicate Application"),
        _case("ZD009-27", longitude="-101.5", latitude="28.1"),
        _case("ZD010-27", address="former University Pl"),
        _case("26-9", case_type="NPP Notifications", filing_date="2025-10-01T00:00:00", address="1 A St"),
    )
    assert list(kept) == ["ZD005-27"]
    assert kept["ZD005-27"]["addresses"] == ["915 NEWTON ST"]


def test_a_hearing_shows_only_when_the_board_meets_and_the_case_is_past_intake():
    kept = _plan(
        _case("ZD001-27", address="1 A St"),
        _case("ZD002-27", address="2 A St", next_meeting_date="2027-01-15T13:30:00"),  # a Friday
        _case("ZD003-27", address="3 A St", current_status="Completeness Review"),
        _case("ZD004-27", address="4 A St", open_closed="Closed"),
        _case("SD001-27", address="5 A St", case_type="Minor Subdivision"),
        _case("BZA1-27", address="6 A St", case_type="Variance", next_meeting="Board of Zoning Adjustments"),
    )
    assert {n: c["hearing"] for n, c in kept.items() if c["hearing"]} == {"ZD001-27": "2027-01-12"}


def test_only_the_citys_own_steps_show_never_a_typed_note():
    kept = _plan(
        _case("ZD001-27", address="1 A St"), _case("ZD002-27", address="2 A St", current_status="Jane called")
    )
    assert kept["ZD001-27"]["step"] == "Notify Property Owners"
    assert kept["ZD002-27"]["step"] is None


def test_one_record_per_request():
    kept = _plan(
        _case("26-1689", filing_date="2026-11-12T00:00:00"),  # the number it came in under
        _case("ZD001-27"),
        _case("26-1", case_type="NPP Notifications", filing_date="2026-09-01T00:00:00"),  # applied since
        _case("26-2", case_type="NPP Notifications", address="2 A St"),
        _case("26-3", case_type="NPP Notifications", address="2 A St"),
        _case("BZA1-27", case_type="Variance"),  # another request for the same place
    )
    assert sorted(kept) == ["26-3", "BZA1-27", "ZD001-27"]


def test_load_asks_for_no_names_and_exports_both_files():
    con, session = duckdb.connect(), _Session()
    assert m.load(con, session, NOW) == {"street_work": 1, "planning_cases": 1}
    asked = {field for fields in session.asked.values() for field in fields}
    assert not asked & {"outreach_contact", "lead_staff", "description", "project_contractor", "*"}
    street = m.street_work_file(con)
    assert street["as_of"] == "2026-12-28"
    assert street["projects"] == [
        {
            "name": "Group 4",
            "phase": "Construction",
            "start": "2025-09-22",
            "finish": "Apr–Jun 2028",
            "finish_by": "2028-06-30",
        }
    ]
    assert street["blocks"][0]["project"] == 0
    assert street["blocks"][0]["line"] == [[-90.1, 29.95], [-90.099, 29.95]]
    case = m.planning_file(con)["cases"][0]
    assert (case["no"], case["hearing"], case["open"]) == ("ZD005-27", "2027-01-12", True)
    assert "result" not in case


def test_a_failed_or_short_pull_keeps_the_last_one_and_the_other_still_loads():
    con = duckdb.connect()
    m.load(con, _Session(cases=[_case(f"ZD{i}-27", address=f"{i + 1} A St") for i in range(6)]), NOW)
    with pytest.raises(RuntimeError, match="planning_cases"):
        m.load(con, _Session(roads=[_road("1", project_name="New")]), NOW)
    assert con.execute("SELECT COUNT(*) FROM planning_cases").fetchone()[0] == 6
    assert con.execute("SELECT project FROM street_work").fetchall() == [("New",)]
    with pytest.raises(RuntimeError, match="placed 0 of 1"):
        m.load_street_work(con, _Session(streets=[_street("x")]), NOW)


def test_files_are_empty_before_the_first_pull():
    con = duckdb.connect()
    assert m.street_work_file(con) == {"as_of": None, "projects": [], "blocks": []}
    assert m.planning_file(con) == {"as_of": None, "cases": []}
