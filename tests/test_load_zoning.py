from datetime import datetime

import pytest

from etl import load_assessor, load_zoning
from etl.assessor.base import ParcelRecord


def _feature(x0, y0, x1, y1, **properties):
    ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]
    return {
        "type": "Feature",
        "properties": properties,
        "geometry": {"type": "MultiPolygon", "coordinates": [[ring]]},
    }


RD2 = {
    "zoneclass": "HU-RD2",
    "zonedesc": "Historic Urban Two-Family Residential District",
    "hyperlink": "http://czo.nola.gov/article-11/",
}
B1A = {
    "zoneclass": "HU-B1A",
    "zonedesc": "Historic Urban Neighborhood Business District",
    "hyperlink": "https://czo.nola.gov/article-12/#12-1-A",
}
ZONING = [
    _feature(-90.12, 29.90, -90.08, 29.95, **RD2),
    _feature(-90.101, 29.919, -90.099, 29.921, **B1A),  # a corner store's zone inside it
    _feature(-90.08, 29.90, -90.06, 29.95, **RD2),
]
HISTORIC = [
    _feature(-90.12, 29.90, -90.10, 29.95, name="Uptown", control="Partial", jurisdiction="NOHDLC"),
    # Overlaps the eastern edge of Uptown's area.
    _feature(
        -90.105, 29.90, -90.09, 29.95, name="Saint Charles Avenue", control="Full", jurisdiction="NOHDLC"
    ),
]


class _Session:
    def __init__(self, zoning=ZONING, historic=HISTORIC):
        self.pages = {load_zoning.ZONING_DATASET: zoning, load_zoning.HISTORIC_DATASET: historic}
        self.asked = []

    def get_json(self, url, params=None, cache_key=None):
        self.asked.append(params)
        return {"features": self.pages[url.rsplit("/", 1)[1].removesuffix(".geojson")]}


def _parcels(con):
    load_assessor.ensure_tables(con)
    spots = [("house", -90.115), ("store", -90.100), ("both", -90.102), ("east", -90.07)]
    for pid, lng in spots:
        rec = ParcelRecord("orleans", "22071", pid, site_address=f"{pid} TEST ST", lat=29.92, lng=lng)
        load_assessor._insert(con, rec, "bulk:arcgis", "https://gis.test", datetime(2026, 12, 1))
    jeff = ParcelRecord("jefferson", "22051", "jeff", site_address="1 TEST ST", lat=29.92, lng=-90.115)
    load_assessor._insert(con, jeff, "bulk:arcgis", "https://gis.test", datetime(2026, 12, 1))
    load_assessor.build_derived(con)


def test_labels_take_the_commonest_name_and_the_ordinance_link():
    odd = [
        {"zoneclass": "HU-B1A", "zonedesc": None, "hyperlink": "https://www.municode.com/library"},
        {"zoneclass": "HU-B1A", "zonedesc": RD2["zonedesc"], "hyperlink": "http://czo.nola.gov/Article-11#x"},
        {"zoneclass": "M-MU", "zonedesc": "Maritime MIxed-Use District", "hyperlink": None},
        {"zoneclass": None, "zonedesc": "No code", "hyperlink": None},
    ]
    features = [{"properties": p} for p in (B1A, B1A, *odd)]
    assert load_zoning.zone_labels(features) == {
        "HU-B1A": ("Historic Urban Neighborhood Business District", 12),
        "M-MU": ("Maritime Mixed-Use District", None),
    }


def test_a_layer_with_names_but_no_shapes_is_refused():
    blank = [{**HISTORIC[0], "geometry": None}]
    with pytest.raises(RuntimeError, match="none with a shape"):
        load_zoning.fetch(_Session(historic=blank), load_zoning.HISTORIC_DATASET)


def test_nothing_to_read_before_the_first_pull(con):
    assert load_zoning.by_parcel(con) == {}


def test_reads_back_one_parcel_or_all(con):
    load_zoning.ensure_table(con)
    at = datetime(2026, 12, 22, 9)
    con.execute(
        "INSERT INTO parcel_zoning VALUES ('orleans', '1', 'HU-RD2', 'Two-Family', 11, 'Uptown', 'Partial',"
        " 'NOHDLC', ?), ('orleans', '2', 'LI', 'Light Industrial District', 16, NULL, NULL, NULL, ?)",
        [at, at],
    )
    out = load_zoning.by_parcel(con)
    assert out[("orleans", "1")] == {
        "zone": "HU-RD2",
        "name": "Two-Family",
        "article": 11,
        "district": "Uptown",
        "control": "Partial",
        "body": "NOHDLC",
        "as_of": "2026-12-22",
    }
    assert "district" not in out[("orleans", "2")]
    assert load_zoning.by_parcel(con, ("orleans", "2")) == {("orleans", "2"): out[("orleans", "2")]}


def test_places_orleans_parcels_and_keeps_the_last_pull_on_a_bad_one(con):
    _parcels(con)
    session = _Session()
    assert load_zoning.load(con, session=session) == {"parcels": 4, "zoned": 4, "historic": 3}
    assert all("*" not in p["$select"] for p in session.asked)
    out = load_zoning.by_parcel(con)
    assert ("jefferson", "jeff") not in out
    house, store, both = (out[("orleans", k)] for k in ("house", "store", "both"))
    assert (house["zone"], house["article"], house["district"]) == ("HU-RD2", 11, "Uptown")
    assert (store["zone"], store["article"]) == ("HU-B1A", 12)  # the smaller zone wins
    assert (both["district"], both["control"]) == ("Saint Charles Avenue", "Full")  # the fuller review wins
    assert "district" not in out[("orleans", "east")]
    assert len(house["as_of"]) == 10  # a date, not a timestamp

    with pytest.raises(RuntimeError, match="zoning placed only"):
        load_zoning.load(con, session=_Session(zoning=ZONING[1:2]))
    with pytest.raises(RuntimeError, match="historic districts placed"):
        load_zoning.load(con, session=_Session(historic=[_feature(0, 0, 1, 1, name="X", control="Full")]))
    assert load_zoning.by_parcel(con) == out
