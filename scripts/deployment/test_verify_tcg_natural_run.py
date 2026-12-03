import importlib.util
import json
import unittest
from datetime import datetime, timezone
from pathlib import Path

MODULE_PATH = Path(__file__).with_name("verify-tcg-natural-run.py")
SPEC = importlib.util.spec_from_file_location("verify_tcg_natural_run", MODULE_PATH)
assert SPEC is not None and SPEC.loader is not None
module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)


def journal_line(message: str, timestamp: str = "1796273221000000") -> str:
    return json.dumps({"MESSAGE": message, "__REALTIME_TIMESTAMP": timestamp})


class VerifyTcgNaturalRunTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 3, 5, 10, tzinfo=timezone.utc)
        self.timer = {
            "ActiveState": "active",
            "Persistent": "no",
            "LastTriggerUSec": "Thu 2026-12-03 04:47:01 UTC",
        }
        self.service = {
            "ActiveState": "inactive",
            "Result": "success",
            "ExecMainStatus": "0",
            "ExecMainStartTimestamp": "Thu 2026-12-03 04:47:01 UTC",
            "ExecMainExitTimestamp": "Thu 2026-12-03 04:49:01 UTC",
        }
        self.success = journal_line(
            "tcg-sealed-sync: HTTP 200 duration_ms=12000 catalogue_products=400 "
            "price_guide_entries=350 matched_products=390"
        )

    def report(self, **overrides):
        values = {
            "now": self.now,
            "timer": self.timer,
            "service": self.service,
            "timer_enabled": True,
            "journal_json_lines": [self.success],
        }
        values.update(overrides)
        return module.build_report(**values)

    def test_natural_run_is_complete_only_with_timer_service_and_sanitized_http_summary(self):
        result = self.report()
        self.assertEqual(result["result"], "COMPLETE")
        self.assertEqual(result["http_status"], "200")
        self.assertEqual(result["duration_ms"], "12000")
        self.assertEqual(result["catalogue_products"], "400")
        self.assertEqual(result["price_guide_entries"], "350")
        self.assertEqual(result["matched_products"], "390")

    def test_missing_failed_duplicate_or_wrong_timer_evidence_is_never_complete(self):
        cases = [
            {"journal_json_lines": []},
            {"journal_json_lines": [journal_line("tcg-sealed-sync: HTTP 402 duration_ms=100 catalogue_products=0 price_guide_entries=0 matched_products=0")]},
            {"journal_json_lines": [self.success, self.success]},
            {"timer_enabled": False},
            {"timer": {**self.timer, "Persistent": "yes"}},
            {"service": {**self.service, "Result": "exit-code"}},
        ]
        for case in cases:
            with self.subTest(case=case):
                self.assertNotEqual(self.report(**case)["result"], "COMPLETE")

    def test_waits_until_fifteen_minutes_after_due_time(self):
        result = self.report(now=datetime(2026, 12, 3, 5, 1, 59, tzinfo=timezone.utc))
        self.assertEqual(result["result"], "INCOMPLETE")
        self.assertEqual(result["reason"], "before_15_minute_grace_period")

    def test_systemd_local_time_is_converted_to_utc(self):
        parsed = module.parse_systemd_utc_timestamp("Thu 2026-12-03 05:47:01 CET")
        self.assertEqual(parsed, datetime(2026, 12, 3, 4, 47, 1, tzinfo=timezone.utc))

    def test_service_must_start_within_five_minutes_of_natural_timer_trigger(self):
        late_start = {
            **self.service,
            "ExecMainStartTimestamp": "Thu 2026-12-03 04:52:02 UTC",
            "ExecMainExitTimestamp": "Thu 2026-12-03 04:54:02 UTC",
        }
        report = self.report(service=late_start)
        self.assertEqual(report["result"], "INCOMPLETE")
        self.assertEqual(report["reason"], "service_start_not_near_timer_trigger")

    def test_empty_http_200_sync_is_failed_not_functionally_validated(self):
        empty_result = journal_line(
            "tcg-sealed-sync: HTTP 200 duration_ms=12000 catalogue_products=0 "
            "price_guide_entries=0 matched_products=0"
        )
        report = self.report(journal_json_lines=[empty_result])
        self.assertEqual(report["result"], "FAILED")
        self.assertEqual(report["reason"], "empty_sync_result")

    def test_zero_catalogue_or_price_count_is_not_complete(self):
        empty_catalogue = journal_line(
            "tcg-sealed-sync: HTTP 200 duration_ms=12000 catalogue_products=0 "
            "price_guide_entries=350 matched_products=390"
        )
        empty_prices = journal_line(
            "tcg-sealed-sync: HTTP 200 duration_ms=12000 catalogue_products=400 "
            "price_guide_entries=0 matched_products=390"
        )
        for result in (empty_catalogue, empty_prices):
            with self.subTest(result=result):
                self.assertEqual(self.report(journal_json_lines=[result])["result"], "FAILED")

    def test_raw_journal_messages_are_not_in_report(self):
        private_line = journal_line("private-cookie-value must never be reported")
        result = self.report(journal_json_lines=[private_line])
        self.assertNotIn("private-cookie-value", json.dumps(result))
        self.assertEqual(result["result"], "INCOMPLETE")


if __name__ == "__main__":
    unittest.main()
