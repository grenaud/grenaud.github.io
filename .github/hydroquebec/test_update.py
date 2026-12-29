"""Offline tests: python3 -m unittest discover -s .github/hydroquebec"""
import json
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from unittest import mock

import update as u

UTC = timezone.utc
NOW = datetime(2026, 7, 1, 16, 2, tzinfo=UTC)  # 12:02 in Quebec
ZONES = {"PQ.AT", "PQ.B5D.B31L", "PQ.D4Z", "PQ.D5A", "PQ.H4Z", "PQ.H9A", "PQ.P33C", "PQ.Q4C", "PQ.X2Y"}
NYISO_HEAD = "Timestamp,Interface Name,Point ID,Flow (MWH),Positive Limit (MWH),Negative Limit (MWH)\n"


def nyiso_file(stamp, hq, cedars, chpe, limit=1250):
    return (f"{NYISO_HEAD}{stamp},SCH - HQ - NY,1,{hq},1500,-1000\n{stamp},SCH - HQ_CEDARS,1,{cedars},220,0\n"
            f"{stamp},SCH - HQ_IMPORT_EXPORT,1,300,1310,-9999\n{stamp},SCH - HQ_CHPE,1,{chpe},{limit},0\n").encode()


def ieso_file(date, flow, zones=ZONES):
    body = "".join(f"<IntertieZone><IntertieZoneName>{z}</IntertieZoneName><Actuals><Actual><Hour>1</Hour>"
                   f"<Interval>1</Interval><Flow>{flow}</Flow></Actual></Actuals></IntertieZone>" for z in sorted(zones))
    return f'<a xmlns="http://www.theIMO.com/schema"><Date>{date}</Date>{body}</a>'.encode()


class Values(unittest.TestCase):
    def test_missing_is_not_zero(self):
        self.assertEqual([u.num(x) for x in ("", None, "&nbsp;", "nan", "0", "-1,200")], [None] * 4 + [0.0, -1200.0])
        self.assertIsNone(u.neg(None))
        self.assertIsNone(u.total([1.0, None]))
        self.assertIsNone(u.total([]))

    def test_clock_changes(self):
        fall = [datetime(2026, 11, 1, h, m) for h, m in ((0, 55), (1, 0), (1, 55), (1, 0), (1, 55), (2, 0))]
        self.assertEqual([f"{t:%H:%M}" for t in u.localize(fall, u.EASTERN)],
                         ["04:55", "05:00", "05:55", "06:00", "06:55", "07:00"])
        hours = [datetime(2026, 11, 1, h, 30) for h in (0, 1, 1, 2)]
        self.assertEqual([f"{t:%H:%M}" for t in u.localize(hours, u.EASTERN, hourly_stamps=True)],
                         ["04:30", "05:30", "06:30", "07:30"])
        spring = [datetime(2026, 3, 8, 1, 55), datetime(2026, 3, 8, 3, 0)]
        self.assertEqual([f"{t:%H:%M}" for t in u.localize(spring, u.EASTERN)], ["06:55", "07:00"])

    def test_hourly_needs_a_finished_full_hour(self):
        points = [(NOW.replace(hour=h, minute=5 * i), 10.0) for h in (14, 15, 16) for i in range(12) if h != 15 or i < 6]
        self.assertEqual(list(u.hourly(points, NOW, 12)), [NOW.replace(hour=14, minute=0)])


class Sources(unittest.TestCase):
    def test_new_york_adds_cedars_not_the_subset(self):
        with mock.patch.object(u, "http_get", return_value=nyiso_file("07/01/2026 12:00", 676, 100, -50)):
            ties = u.nyiso(NOW, {})[0]["ties"]
        self.assertEqual((ties["new_york"]["mw"], ties["new_york"]["utc"]), (776.0, "2026-07-01T16:00:00Z"))
        self.assertEqual((ties["chpe"]["mw"], ties["chpe"]["unavailable"]), (-50.0, False))

    def test_chpe_out_of_service(self):
        with mock.patch.object(u, "http_get", return_value=nyiso_file("07/01/2026 12:00", 1, 0, 0, limit=0)):
            self.assertTrue(u.nyiso(NOW, {})[0]["ties"]["chpe"]["unavailable"])

    def test_new_york_survives_a_missing_cable(self):
        text = b"\n".join(r for r in nyiso_file("07/01/2026 12:00", 676, 0, 0).splitlines() if b"CHPE" not in r)
        with mock.patch.object(u, "http_get", return_value=text):
            self.assertEqual(list(u.nyiso(NOW, {})[0]["ties"]), ["new_york"])

    def test_new_york_after_midnight(self):
        def get(url):
            if "20260701" in url:
                raise urllib.error.HTTPError(url, 404, "not found", {}, None)
            return nyiso_file("06/30/2026 23:55", 5, 0, 0)
        with mock.patch.object(u, "http_get", get):
            ties = u.nyiso(datetime(2026, 7, 1, 4, 2, tzinfo=UTC), {})[0]["ties"]
        self.assertEqual(ties["new_york"]["utc"], "2026-07-01T03:55:00Z")

    def test_new_england_sign(self):
        rows = {z: [{"BeginDate": "2026-07-01T12:00:00.000-04:00", "Actual": v}] for z, v in
                (("4012", -428), ("4013", -214), ("4018", 100))}
        with mock.patch.object(u, "http_get", return_value=json.dumps([{"data": rows}])):
            ties = u.isone(NOW, {})[0]["ties"]
        self.assertEqual([ties[k]["mw"] for k in ("massachusetts", "vermont", "maine")], [428.0, 214.0, -100.0])

    def test_ontario_sign_clock_and_missing_tie(self):
        with mock.patch.object(u, "http_get", return_value=ieso_file("2026-07-01", 10)):
            tie = u.ieso(NOW, {})[0]["ties"]["ontario"]
        self.assertEqual((tie["mw"], tie["utc"]), (-90.0, "2026-07-01T05:00:00Z"))  # EST, also in summer
        with mock.patch.object(u, "http_get", return_value=ieso_file("2026-07-01", 10, ZONES - {"PQ.AT"})):
            self.assertRaises(ValueError, u.ieso, NOW, {})

    def test_ontario_renamed_tie(self):
        with mock.patch.object(u, "http_get", return_value=ieso_file("2026-07-01", 10, ZONES - {"PQ.H4Z"} | {"PQ.A4Z"})):
            self.assertEqual(u.ieso(NOW, {})[0]["ties"]["ontario"]["mw"], -90.0)

    def test_production_ignores_hours_to_come(self):
        rows = [{"date": "2026-07-01T05:30:00", "valeurs": {"total": 20000.0, "thermique": 40.0}},
                {"date": "2026-07-01T10:30:00", "valeurs": {"total": 20000.0, "hydraulique": 19000.0, "solaire": 0.0}},
                {"date": "2026-07-01T11:30:00", "valeurs": {"total": 0.0}}]
        with mock.patch.object(u, "http_get", return_value=json.dumps({"details": rows})):
            blocks = u.production(NOW, {})[0]
        block = blocks["production"]
        self.assertEqual(blocks["thermal"], {"utc": "2026-07-01T09:00:00Z", "mw": 40.0})
        self.assertEqual((block["utc"], block["solar"], block["thermal"]), ("2026-07-01T14:00:00Z", 0.0, None))


class Collect(unittest.TestCase):
    def test_dead_feed_keeps_previous_values(self):
        def dead(_now, _hist):
            raise OSError("down")
        good = {"utc": "2026-07-01T15:45:00Z", "mw": 20000.0}
        old = {"ties": {"ontario": {"utc": "2026-07-01T10:00:00Z", "mw": 5.0}}, "sources": {"ieso": {"last_ok": "x"}}}
        latest, history, failed = u.collect(old, {}, NOW, {"ieso": dead, "hq": lambda n, h: ({"demand": good}, {"demand": {u.hour_of(NOW): 1.0}})})
        self.assertFalse(failed)
        self.assertEqual(latest["ties"]["ontario"]["mw"], 5.0)
        self.assertEqual(latest["sources"]["ieso"], {"ok": False, "last_ok": "x"})
        self.assertEqual(latest["demand"], good)
        self.assertTrue(u.collect({}, {}, NOW, {"ieso": dead})[2])
        self.assertEqual(history["utc"], ["2026-07-01T16:00:00Z"])

    def test_withheld_sources_leave_no_trace(self):
        old = {"ties": {"maine": {"utc": "2026-07-01T10:00:00Z", "mw": 5.0}}}
        history = {"utc": ["2026-07-01T10:00:00Z"], "maine": [5.0], "demand": [1.0]}
        with mock.patch.object(u, "WITHHELD", {"isone"}), mock.patch.object(u, "SOURCES", {"hq": lambda n, h: ({}, {}), "isone": None}):
            latest, hist, _ = u.collect(old, history, NOW)
        self.assertEqual((latest["ties"], latest["withheld"]), ({}, ["massachusetts", "vermont", "maine"]))
        self.assertEqual((hist["maine"], hist["demand"]), ([None], [1.0]))

    def test_history_round_trip_and_trim(self):
        hist = {k: {} for k in u.HISTORY_KEYS}
        hist["demand"] = {u.hour_of(NOW) - timedelta(days=40): 1.0, u.hour_of(NOW) - timedelta(hours=2): 2.0, u.hour_of(NOW): 3.0}
        data = json.loads(json.dumps(u.dump_history(hist, NOW)))
        self.assertEqual(len(data["utc"]), 30 * 24 + 1)
        self.assertEqual(data["demand"][-3:], [2.0, None, 3.0])
        self.assertEqual(u.dump_history(u.load_history(data), NOW)["demand"][-3:], [2.0, None, 3.0])


if __name__ == "__main__":
    unittest.main()
