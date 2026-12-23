import io
import json
import sys
import unittest
import urllib.error
from pathlib import Path
from datetime import datetime, timedelta

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from research.archive_audit import UTC, read_manifest, audit_one, hours, summarize, valid_hour, parse


class ManifestTest(unittest.TestCase):
    def response(self, hour, **changes):
        key = hour.strftime("%Y-%m-%d-%H")
        data = {
            "hour_utc": key, "event_count": 60, "compressed_bytes": 100,
            "first_observed_at": hour.isoformat(),
            "last_observed_at": (hour + timedelta(minutes=59)).isoformat(),
            "created_at": (hour + timedelta(hours=1, minutes=4)).isoformat(),
            "sha256": "a" * 64,
            "segments": [{"count": 1, "size": 10, "hour_key": key,
                          "segment_key": f"{key}-{m:02d}-00"} for m in range(60)]
        }
        data.update(changes)
        result = io.BytesIO(json.dumps(data).encode())
        result.headers = {}
        result.geturl = lambda: "https://gharchive.open-digger.net/test"
        return lambda *args, **kwargs: result

    def test_padded_hours_and_minute_coverage(self):
        for n in [0, 9, 12, 23]:
            hour = datetime(2026, 12, 23, n, tzinfo=UTC)
            result = read_manifest(hour, self.response(hour))
            self.assertEqual(result["status"], "available")
            self.assertTrue(result["minuteCoverage"])
            self.assertEqual(result["uncompressedBytes"], 600)
            self.assertEqual(result["assemblyDelaySeconds"], 240)
            self.assertTrue(valid_hour(hour.strftime("%Y-%m-%d-") + str(n), hour))
        self.assertFalse(valid_hour("2026-12-23-33", hour))

    def test_mismatch_bad_counts_and_missing_minute(self):
        hour = datetime(2026, 12, 23, 9, tzinfo=UTC)
        for change in [{"hour_utc": "2026-12-22-09"}, {"event_count": 1}, {"sha256": "invalid"},
                       {"created_at": hour.isoformat()}]:
            self.assertEqual(audit_one(hour, self.response(hour, **change))["status"], "invalid")
        result = read_manifest(hour, self.response(hour, segments=[], event_count=0))
        self.assertFalse(result["minuteCoverage"])
        self.assertEqual(summarize([result], hour, hour + timedelta(hours=1))["minuteGapHours"], [result["hour"]])

    def test_summary_stays_unproven_and_rejects_subhour_ranges(self):
        hour = datetime(2026, 12, 23, 9, tzinfo=UTC)
        result = read_manifest(hour, self.response(hour))
        report = summarize([result], hour, hour + timedelta(hours=1))
        self.assertEqual(report["expectedHours"], 1)
        self.assertEqual(report["availableHours"], 1)
        self.assertEqual(report["upstreamCompleteness"], "unproven")
        with self.assertRaises(ValueError):
            list(hours(hour.replace(microsecond=1), hour + timedelta(hours=1)))

    def test_http_errors_and_invalid_content_remain_distinct(self):
        hour = datetime(2026, 12, 23, 9, tzinfo=UTC)
        for code, expected in [(404, "missing"), (429, "http-error"), (500, "http-error")]:
            def opener(*args, **kwargs):
                raise urllib.error.HTTPError("https://gharchive.open-digger.net/test", code, "error", {}, None)
            result = audit_one(hour, opener)
            self.assertEqual(result["status"], expected)
            self.assertEqual(result["httpStatus"], code)
        def failed(*args, **kwargs):
            raise OSError("not included in report")
        result = audit_one(hour, failed)
        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["error"], "OSError")
        self.assertNotIn("not included", json.dumps(result))
        self.assertFalse(valid_hour(None, hour))
        with self.assertRaises(ValueError):
            parse("2026-12-23T09:00:00")
        empty = summarize([], hour, hour + timedelta(hours=1))
        self.assertEqual(len(empty["uncheckedHours"]), 1)
        self.assertIsNone(empty["assemblyDelaySeconds"]["max"])

    def test_oversize_redirect_and_invalid_counters_fail_closed(self):
        hour = datetime(2026, 12, 23, 9, tzinfo=UTC)
        for change in [{"event_count": True}, {"compressed_bytes": -1}, {"sha256": None},
                       {"segments": [None]}, {"created_at": None},
                       {"segments": None}, {"first_observed_at": "2026-12-23T10:00:00Z"}]:
            with self.assertRaises(ValueError):
                read_manifest(hour, self.response(hour, **change))
        for large in [False, True]:
            body = io.BytesIO(b"x" * (131073 if large else 5))
            body.headers = {}
            body.geturl = lambda: "https://gharchive.open-digger.net/test" if large else "https://other.test/test"
            with self.assertRaises(ValueError):
                read_manifest(hour, lambda *args, **kwargs: body)


if __name__ == "__main__":
    unittest.main()
