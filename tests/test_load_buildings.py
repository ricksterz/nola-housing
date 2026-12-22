from datetime import datetime

import pytest

from backend import queries
from etl import load_assessor, load_buildings
from etl.assessor.base import ParcelRecord

NEWC = {
    "numstring": "14-30705-NEWC",
    "type": "New Construction",
    "issuedate": "2014-11-03T10:00:00.000",
    "currentstatus": "Certificate of Occupancy",
    "currentstatusdate": "2015-06-09T08:00:00.000",
    "landuseshort": "RSFD",
    "beds": "3.0",
    "baths": "2.5",
    "bldgarea": "1712.0",
    "pin": "NEW",
}
DEMO = {**NEWC, "numstring": "D", "type": "Demolition", "beds": "0.0", "baths": "0.0", "bldgarea": "0.0"}


def _permit(base=NEWC, **changes):
    return {**base, **changes}


def _outline(lot, sqft):
    return {"geopin": lot, "shape_starea": str(sqft)}


OUTLINES = [
    _outline("L-NEW", 1599.4),
    _outline("L-OLD", 1831),
    _outline("L-OLD", 210),
    _outline("L-CONDO", 9000),
    _outline("L-GONE", 1400),
    _outline("L-SHED", 150),
    {"geopin": None, "shape_starea": "900"},
]
PERMITS = [
    _permit(),
    _permit(numstring="21-1-NEWC", issuedate="2021-02-01T00:00:00.000", pin="C1, C2"),
    _permit(DEMO, issuedate="2022-03-01T00:00:00.000", pin="L-GONE"),
]


class _Session:
    def __init__(self, outlines=OUTLINES, permits=PERMITS):
        self.pages = {
            load_buildings.FOOTPRINT_DATASET: outlines,
            load_buildings.PERMIT_DATASET: permits,
        }
        self.asked = []

    def get_json(self, url, params=None, cache_key=None):
        self.asked.append((params, cache_key))
        return self.pages[url.rsplit("/", 1)[1].removesuffix(".json")]


def _parcels(con):
    load_assessor.ensure_tables(con)
    for pid, lot in [
        ("NEW", "L-NEW"),
        ("OLD", "L-OLD"),
        ("C1", "L-CONDO"),
        ("C2", "L-CONDO"),
        ("GONE", "L-GONE"),
        ("SHED", "L-SHED"),
    ]:
        rec = ParcelRecord("orleans", "22071", pid, site_address=f"{pid} TEST ST", extra={"lot_id": lot})
        load_assessor._insert(con, rec, "bulk:arcgis", "https://gis.test", datetime(2026, 12, 1))
    jeff = ParcelRecord("jefferson", "22051", "L-OLD", site_address="1 TEST ST")
    load_assessor._insert(con, jeff, "bulk:arcgis", "https://gis.test", datetime(2026, 12, 1))
    load_assessor.build_derived(con)


def test_places_outlines_and_new_homes_and_keeps_the_last_pull_on_a_bad_one(con):
    _parcels(con)
    assert load_buildings.by_parcel(con) == {}
    session = _Session()
    assert load_buildings.load(con, session=session) == {"footprints": 2, "homes": 1}
    out = load_buildings.by_parcel(con)
    # Not the condo units (the outline is the whole building's), the demolished house or the shed.
    assert set(out) == {("orleans", "NEW"), ("orleans", "OLD")}
    new, old = out[("orleans", "NEW")], out[("orleans", "OLD")]
    assert new["footprint"] == 1599 and "others" not in new
    assert new["home"] == {
        "permit": "14-30705-NEWC",
        "finished": "2015-06-09",
        "beds": 3,
        "baths": 2.5,
        "sqft": 1712,
    }
    assert (old["footprint"], old["others"]) == (1831, 1) and "home" not in old
    assert len(old["as_of"]) == 10  # a date, not a timestamp
    assert load_buildings.by_parcel(con, ("orleans", "OLD")) == {("orleans", "OLD"): old}

    with pytest.raises(RuntimeError, match="footprints"):
        load_buildings.load(con, session=_Session(outlines=OUTLINES[-1:]))
    with pytest.raises(RuntimeError, match="homes"):
        load_buildings.load(con, session=_Session(permits=[]))
    assert load_buildings.by_parcel(con) == out

    parcel = queries._rows(con, "SELECT * FROM assessor_parcels WHERE parcel_id = 'NEW'", [])[0]
    assert queries._property_payload(con, parcel)["structure"] == new


def test_asks_for_named_fields_only(con):
    _parcels(con)
    session = _Session()
    load_buildings.load(con, session=session)
    asked = {f for params, _ in session.asked for f in params["$select"].split(",")}
    assert not asked & {"*", "owner", "applicant", "contractors", "description"}
    # Its pages don't overwrite the City records' own copy of the permits.
    assert all(key.startswith("buildings/") for _, key in session.asked)


def test_a_new_home_needs_one_finished_permit_and_nothing_since():
    home = load_buildings.new_home
    assert home([_permit()])[1:] == ("2015-06-09", False, 3, 2.5, 1712)
    assert home([_permit(landuseshort="RSF2", beds="6.0")])[2:4] == (True, 6)
    assert home([_permit(currentstatus="Permit Issued")]) is None  # a plan, not a building
    assert home([_permit(landuseshort="COMM")]) is None
    assert home([_permit(), _permit(numstring="B")]) is None  # two houses: which one?
    assert home([_permit(), _permit(DEMO, issuedate="2020-01-01T00:00:00.000")]) is None
    # The old house's demolition before it, or a voided one after, changes nothing.
    assert home([_permit(DEMO, issuedate="2014-10-01T00:00:00.000"), _permit()])
    assert home([_permit(), _permit(DEMO, issuedate="2020-01-01", currentstatus="VOIDED - Duplicate Permit")])


def test_implausible_figures_are_dropped_one_by_one():
    slip = _permit(beds="33.0", baths="2.2", bldgarea="17.0")
    assert load_buildings.new_home([_permit(landuseshort="RSF2", beds="1.0")])[3] is None  # two homes
    assert load_buildings.new_home([slip]) == ("14-30705-NEWC", "2015-06-09", False, None, None, None)
