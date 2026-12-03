#!/usr/bin/env python3
"""Read-only, privacy-preserving check for the first natural TCG timer run."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from typing import Any

SLOT_START = datetime(2026, 12, 3, 4, 47, tzinfo=timezone.utc)
UNIT_TIMER = "lunidex-production-cron@tcg-sealed-sync.timer"
UNIT_SERVICE = "lunidex-production-cron@tcg-sealed-sync.service"
SUMMARY = re.compile(
    r"^tcg-sealed-sync: HTTP (?P<status>[1-5][0-9]{2}) "
    r"duration_ms=(?P<duration>[0-9]+) "
    r"catalogue_products=(?P<catalogue>[0-9]+) "
    r"price_guide_entries=(?P<prices>[0-9]+) "
    r"matched_products=(?P<matched>[0-9]+)$"
)


def show_properties(raw: str) -> dict[str, str]:
    properties: dict[str, str] = {}
    for line in raw.splitlines():
        name, separator, value = line.partition("=")
        if separator and name in {
            "ActiveState", "Persistent", "LastTriggerUSec", "Result", "ExecMainStatus",
            "ExecMainStartTimestamp", "ExecMainExitTimestamp",
        }:
            properties[name] = value
    return properties


def parse_systemd_utc_timestamp(value: str | None) -> datetime | None:
    if not value:
        return None
    match = re.search(r"\b(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) (UTC|GMT|CET|CEST)\b", value)
    if not match:
        return None
    try:
        offsets = {"UTC": 0, "GMT": 0, "CET": 1, "CEST": 2}
        local_zone = timezone(timedelta(hours=offsets[match.group(2)]))
        return datetime.strptime(match.group(1), "%Y-%m-%d %H:%M:%S").replace(tzinfo=local_zone).astimezone(timezone.utc)
    except ValueError:
        return None


def build_report(
    *,
    now: datetime,
    timer: dict[str, str],
    service: dict[str, str],
    timer_enabled: bool,
    journal_json_lines: list[str],
) -> dict[str, str]:
    report = {
        "result": "INCOMPLETE",
        "reason": "missing_or_invalid_evidence",
        "timer_enabled": str(timer_enabled).lower(),
        "timer_active": timer.get("ActiveState", "unknown"),
        "timer_persistent": timer.get("Persistent", "unknown"),
        "timer_last_trigger_utc": "unavailable",
        "service_result": service.get("Result", "unknown"),
        "service_exit_status": service.get("ExecMainStatus", "unknown"),
        "service_start_utc": "unavailable",
        "service_exit_utc": "unavailable",
        "http_status": "unavailable",
        "duration_ms": "unavailable",
        "catalogue_products": "unavailable",
        "price_guide_entries": "unavailable",
        "matched_products": "unavailable",
    }
    if now.tzinfo is None or now.astimezone(timezone.utc) < SLOT_START + timedelta(minutes=15):
        report["reason"] = "before_15_minute_grace_period"
        return report

    last_trigger = parse_systemd_utc_timestamp(timer.get("LastTriggerUSec"))
    service_start = parse_systemd_utc_timestamp(service.get("ExecMainStartTimestamp"))
    service_exit = parse_systemd_utc_timestamp(service.get("ExecMainExitTimestamp"))
    if last_trigger:
        report["timer_last_trigger_utc"] = last_trigger.isoformat().replace("+00:00", "Z")
    if service_start:
        report["service_start_utc"] = service_start.isoformat().replace("+00:00", "Z")
    if service_exit:
        report["service_exit_utc"] = service_exit.isoformat().replace("+00:00", "Z")

    matches: list[dict[str, str]] = []
    for line in journal_json_lines:
        try:
            entry: Any = json.loads(line)
        except (json.JSONDecodeError, TypeError):
            continue
        if not isinstance(entry, dict):
            continue
        message = entry.get("MESSAGE")
        realtime = entry.get("__REALTIME_TIMESTAMP")
        if not isinstance(message, str) or not isinstance(realtime, str) or not realtime.isdigit():
            continue
        try:
            event_time = datetime.fromtimestamp(int(realtime) / 1_000_000, tz=timezone.utc)
        except (ValueError, OverflowError, OSError):
            continue
        if event_time < SLOT_START:
            continue
        match = SUMMARY.fullmatch(message)
        if match:
            matches.append(match.groupdict())

    timer_evidence = (timer_enabled and timer.get("ActiveState") == "active"
                      and timer.get("Persistent") == "no" and last_trigger is not None
                      and last_trigger >= SLOT_START)
    service_trigger_gap = (
        (service_start - last_trigger).total_seconds()
        if service_start is not None and last_trigger is not None else None
    )
    if timer_evidence and service_trigger_gap is not None and not 0 <= service_trigger_gap <= 300:
        report["reason"] = "service_start_not_near_timer_trigger"
        return report
    service_evidence = (service_start is not None and service_start >= SLOT_START
                        and service_exit is not None and service_exit >= service_start
                        and service.get("ActiveState") == "inactive")
    if timer_evidence and service_evidence and len(matches) == 1:
        match = matches[0]
        for field in ("status", "duration", "catalogue", "prices", "matched"):
            if not match[field].isdigit():
                return report
        report.update({
            "http_status": match["status"],
            "duration_ms": match["duration"],
            "catalogue_products": match["catalogue"],
            "price_guide_entries": match["prices"],
            "matched_products": match["matched"],
        })
        successful = (match["status"] == "200" and service.get("Result") == "success"
                      and service.get("ExecMainStatus") == "0"
                      and int(match["catalogue"]) > 0 and int(match["prices"]) > 0)
        report["result"] = "COMPLETE" if successful else "FAILED"
        if successful:
            report["reason"] = "natural_run_summary_found"
        elif (match["status"] == "200" and int(match["catalogue"]) == 0
              and int(match["prices"]) == 0):
            report["reason"] = "empty_sync_result"
        else:
            report["reason"] = "http_or_service_failure"
    elif len(matches) > 1:
        report["reason"] = "ambiguous_multiple_summaries"
    elif not matches:
        report["reason"] = "no_sanitized_run_summary"
    return report


def collect() -> dict[str, str]:
    now = datetime.now(timezone.utc)
    utc_environment = {**os.environ, "TZ": "UTC"}
    timer_output = subprocess.run(
        ["systemctl", "show", "--no-pager", "-p", "ActiveState", "-p", "Persistent", "-p", "LastTriggerUSec", UNIT_TIMER],
        check=True, capture_output=True, text=True, timeout=10, env=utc_environment,
    ).stdout
    service_output = subprocess.run(
        ["systemctl", "show", "--no-pager", "-p", "ActiveState", "-p", "Result", "-p", "ExecMainStatus", "-p", "ExecMainStartTimestamp", "-p", "ExecMainExitTimestamp", UNIT_SERVICE],
        check=True, capture_output=True, text=True, timeout=10, env=utc_environment,
    ).stdout
    enabled = subprocess.run(
        ["systemctl", "is-enabled", "--quiet", UNIT_TIMER], check=False, timeout=10, env=utc_environment,
    ).returncode == 0
    journal_output = subprocess.run(
        ["journalctl", "--no-pager", "--output=json", "--lines=100", "--unit", UNIT_SERVICE,
         "--since", "2026-12-03 04:47:00 UTC"],
        check=True, capture_output=True, text=True, timeout=20, env=utc_environment,
    ).stdout
    return build_report(
        now=now,
        timer=show_properties(timer_output),
        service=show_properties(service_output),
        timer_enabled=enabled,
        journal_json_lines=journal_output.splitlines(),
    )


def main() -> int:
    try:
        report = collect()
    except (OSError, subprocess.SubprocessError):
        report = {"result": "INCOMPLETE", "reason": "read_only_probe_failed"}
    for key, value in report.items():
        if not re.fullmatch(r"[a-z_]+", key) or not re.fullmatch(r"[A-Za-z0-9_.:-]+", value):
            raise SystemExit(78)
        print(f"TCG_SYNC_{key.upper()}={value}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
