#!/usr/bin/env python3
"""Write a compact stability report for the temporary 2026 OVH audits."""

from __future__ import annotations

import json
import os
import re
import sys
from collections.abc import Mapping
from datetime import datetime, timedelta, timezone

from ovh_audit_snapshots import build_snapshot, sanitize_diagnostic_metrics, validate_snapshot
from ovh_audit_schedule import resolve_audit_slot


REFERENCE_RUN_ID = "44912208340"
REFERENCE_CAPTURED_AT = "2026-11-21T14:06:45Z"
REFERENCE = {
    "container_started_at": "2026-11-21T13:06:14.823655053Z",
    "restart_count": 0,
    "container_status": "running",
    "container_health": "healthy",
    "container_oom_killed": False,
    "v8_heap_oom": False,
    "node_fatal": False,
    "cgroup_current_bytes": 754_720_768,
    "cgroup_peak_bytes": 778_629_120,
    "cgroup_anon_bytes": 567_111_680,
    "cgroup_file_bytes": 168_394_752,
    "cgroup_inactive_file_bytes": 167_886_848,
    "cgroup_slab_bytes": 6_031_056,
    "cgroup_kernel_bytes": 19_214_336,
    "cgroup_event_max": 0,
    "cgroup_oom": 0,
    "cgroup_oom_kill": 0,
    "cgroup_oom_group_kill": 0,
    "node_rss_kib": 625_580,
    "docker_cpu_pct": 42.93,
    "node_cpu_pct": 42.9,
    "root_fs_free_bytes": 17_762_816_000,
}
MEMORY_HISTORY = (
    {
        "label": "T+1",
        "captured_at": "2026-11-21T14:06:51Z",
        "run_id": "44912208340",
        "node_rss_kib": 625_580,
        "cgroup_current_bytes": 754_720_768,
        "cgroup_anon_bytes": 567_111_680,
        "cgroup_file_bytes": 168_394_752,
        "cgroup_inactive_file_bytes": 167_886_848,
    },
    {
        "label": "T+9",
        "captured_at": "2026-11-21T22:13:31Z",
        "run_id": "44955592498",
        "node_rss_kib": 986_920,
        "cgroup_current_bytes": 1_668_022_272,
        "cgroup_anon_bytes": 929_988_608,
        "cgroup_file_bytes": 695_971_840,
        "cgroup_inactive_file_bytes": 694_792_192,
    },
    {
        "label": "T+24 catch-up (2h39 late)",
        "captured_at": "2026-11-22T15:45:38Z",
        "run_id": "45040040090",
        "node_rss_kib": 1_165_308,
        "cgroup_current_bytes": 2_197_082_112,
        "cgroup_anon_bytes": 1_112_657_920,
        "cgroup_file_bytes": 1_014_181_888,
        "cgroup_inactive_file_bytes": 983_101_440,
    },
    {
        "label": "T+24 follow-up",
        "captured_at": "2026-11-22T16:01:05Z",
        "run_id": "45041417570",
        "node_rss_kib": 1_186_432,
        "cgroup_current_bytes": 2_206_162_944,
        "cgroup_anon_bytes": 1_134_288_896,
        "cgroup_file_bytes": 1_001_369_600,
        "cgroup_inactive_file_bytes": 970_244_096,
    },
)
PUBLIC_HTTPS_EXPECTED = {
    "healthz_status": "200",
    "home_status": "200",
    "tcg_status": "200",
    "manifest_status": "200",
    "service_worker_status": "200",
    "profile_status": "401",
    "tls_verify_result": "0",
}
REQUIRED_NUMERIC = (
    "restart_count",
    "docker_cpu_pct",
    "host_ram_available_bytes",
    "root_fs_free_bytes",
    "cgroup_current_bytes",
    "cgroup_peak_bytes",
    "cgroup_oom",
    "cgroup_oom_kill",
    "cgroup_oom_group_kill",
    "cgroup_event_max",
    "node_rss_kib",
    "cgroup_anon_bytes",
    "cgroup_file_bytes",
    "cgroup_inactive_file_bytes",
    "cgroup_slab_bytes",
    "cgroup_kernel_bytes",
    "node_cpu_pct",
)
MAX_REPORT_BYTES = 64 * 1024
_RUN_ID_PATTERN = re.compile(r"[0-9]{1,20}")
_UTC_TIMESTAMP_PATTERN = re.compile(r"20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z")


def _numeric(values: Mapping[str, str], key: str, *, integer: bool = False) -> int | float | None:
    raw = values.get(key, "").strip()
    if not raw or raw == "unavailable":
        return None
    try:
        return int(raw) if integer else float(raw)
    except ValueError:
        return None


def _missing(values: Mapping[str, str], key: str) -> bool:
    return values.get(key, "").strip().lower() in {"", "unavailable"}


def cgroup_without_inactive_file(values: Mapping[str, str]) -> int | None:
    current = _numeric(values, "cgroup_current_bytes", integer=True)
    inactive_file = _numeric(values, "cgroup_inactive_file_bytes", integer=True)
    if current is None or inactive_file is None or current < inactive_file:
        return None
    return current - inactive_file


def show_cgroup_without_inactive_file(values: Mapping[str, str]) -> str:
    value = cgroup_without_inactive_file(values)
    return str(value) if value is not None else "unavailable"


def _safe_cgroup_path(value: str) -> bool:
    if not value.startswith("/") or value == "/":
        return False
    components = value.strip("/").split("/")
    return all(
        component not in {"", ".", ".."}
        and re.fullmatch(r"[A-Za-z0-9_.:@+-]{1,128}", component)
        for component in components
    )


def _valid_identity(values: Mapping[str, str], prefix: str = "") -> tuple[str, str, str] | None:
    container_id = values.get(f"{prefix}container_id", "").strip().lower()
    cgroup_path = values.get(f"{prefix}cgroup_identity_path", "").strip()
    cgroup_inode = values.get(f"{prefix}cgroup_identity_inode", "").strip()
    if (
        not re.fullmatch(r"[a-f0-9]{64}", container_id)
        or not _safe_cgroup_path(cgroup_path)
        or not re.search(rf"(?:^|/)(?:docker-)?{container_id}(?:\.scope)?(?:/|$)", cgroup_path)
        or not re.fullmatch(r"[1-9][0-9]*", cgroup_inode)
    ):
        return None
    return container_id, cgroup_path, cgroup_inode


def _diagnostic_metrics(values: Mapping[str, str]) -> dict[str, str]:
    raw = values.get("diagnostic_metrics", "").strip()
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    if not isinstance(parsed, dict):
        return {}
    return sanitize_diagnostic_metrics(parsed)


def _comparison_snapshots(values: Mapping[str, str]) -> dict[str, dict[str, object] | None]:
    raw = values.get("comparison_snapshots", "").strip()
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return {"t0": None, "t24": None}
    if not isinstance(parsed, dict) or set(parsed) != {"t0", "t24"}:
        return {"t0": None, "t24": None}
    return {
        key: validate_snapshot(snapshot) if snapshot is not None else None
        for key, snapshot in parsed.items()
    }


def _snapshot_identity(snapshot: Mapping[str, object] | None) -> tuple[str, str, str] | None:
    if snapshot is None:
        return None
    identity_values = {
        "container_id": snapshot.get("container_id", ""),
        "cgroup_identity_path": snapshot.get("cgroup_identity_path", ""),
        "cgroup_identity_inode": snapshot.get("cgroup_identity_inode", ""),
    }
    if not all(isinstance(value, str) for value in identity_values.values()):
        return None
    return _valid_identity(identity_values)


def _snapshot_counter(snapshot: Mapping[str, object] | None, key: str) -> int | None:
    if snapshot is None:
        return None
    metrics = snapshot.get("metrics")
    if not isinstance(metrics, dict):
        return None
    value = metrics.get(key)
    if not isinstance(value, str) or len(value) > 20 or not re.fullmatch(r"[0-9]+", value):
        return None
    return int(value)


def _snapshot_metric(snapshot: Mapping[str, object] | None, key: str) -> int | None:
    if snapshot is None:
        return None
    metrics = snapshot.get("metrics")
    if not isinstance(metrics, dict):
        return None
    value = metrics.get(key)
    if not isinstance(value, str) or len(value) > 20 or not re.fullmatch(r"[0-9]+", value):
        return None
    return int(value)


def _identity_match(expected: tuple[str, str, str] | None, actual: tuple[str, str, str] | None, index: int) -> str:
    if expected is None or actual is None:
        return "unavailable"
    return "yes" if expected[index] == actual[index] else "no"


def _sample_status(values: Mapping[str, str], result_key: str) -> str:
    if values.get("expected_heap_sample_requested", "false").strip().lower() != "true":
        return "not requested"
    result = values.get(result_key, "").strip().lower()
    if result == "success":
        return "validated"
    if result == "skipped":
        return "not captured"
    if result in {"failure", "cancelled", "timed_out"}:
        return "not valid"
    return "unavailable"


def _report_diagnostic_metrics(values: Mapping[str, str]) -> dict[str, str]:
    """Return allowlisted measurements without publishing raw infrastructure identity."""
    return {
        key: value
        for key, value in _diagnostic_metrics(values).items()
        if key not in {"app_container_id", "app_cgroup_identity_path", "app_cgroup_identity_inode"}
    }


def _elapsed_hours(start: object, end: object) -> str:
    if not isinstance(start, str) or not isinstance(end, str):
        return "unavailable"
    try:
        first = datetime.fromisoformat(start.replace("Z", "+00:00"))
        second = datetime.fromisoformat(end.replace("Z", "+00:00"))
    except ValueError:
        return "unavailable"
    return f"{(second - first).total_seconds() / 3600:.2f}"


def _utc_timestamp(value: object) -> datetime | None:
    if not isinstance(value, str) or not _UTC_TIMESTAMP_PATTERN.fullmatch(value):
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _snapshot_run_id(snapshot: Mapping[str, object] | None) -> str | None:
    if snapshot is None:
        return None
    run_id = snapshot.get("run_id")
    return run_id if isinstance(run_id, str) and _RUN_ID_PATTERN.fullmatch(run_id) else None


def _slot(values: Mapping[str, str]) -> tuple[str, str | None]:
    resolution = resolve_audit_slot(
        event_name=values.get("event_name", ""),
        event_schedule=values.get("event_schedule", ""),
        manual_slot=values.get("manual_audit_slot", "adhoc") or "adhoc",
        utc_date=values.get("audit_utc_date", ""),
    )
    date_valid_output = values.get("audit_date_valid", "").strip().lower()
    if date_valid_output == "false" and not resolution.error:
        return resolution.slot, values.get("audit_date_error", "") or "runner UTC date did not pass validation"
    return resolution.slot, resolution.error


def build_report(values: Mapping[str, str]) -> tuple[str, int]:
    """Return Markdown plus process exit status (0=GO, 1=NO-GO, 2=incomplete)."""
    slot, slot_error = _slot(values)
    audit_result = values.get("audit_result", "unknown")
    confirmation = values.get("confirm_read_only_inspection", "false").lower() == "true"
    memory_reasons: list[str] = []
    memory_incomplete: list[str] = []
    auth_reasons: list[str] = []
    auth_incomplete: list[str] = []
    https_reasons: list[str] = []
    https_incomplete: list[str] = []
    overall_reasons: list[str] = []
    overall_incomplete: list[str] = []

    if slot_error:
        overall_incomplete.append(slot_error)
    if audit_result != "success":
        if audit_result == "skipped" and values.get("event_name") == "workflow_dispatch" and not confirmation:
            overall_incomplete.append("manual dispatch omitted the required read-only confirmation")
        elif audit_result == "skipped":
            overall_incomplete.append("inspection job was skipped; no audit result exists")
        elif audit_result == "failure":
            overall_incomplete.append("inspection job failed before all audit steps completed")
        else:
            overall_incomplete.append(f"inspection job result is {audit_result}")

    comparison_phase = values.get("comparison_phase", "legacy").strip().lower()
    is_t48 = comparison_phase == "t48"
    current_identity = _valid_identity(values)
    stored_snapshots = _comparison_snapshots(values)
    snapshot_error = values.get("comparison_snapshot_error", "none").strip()
    t0_snapshot = stored_snapshots["t0"]
    t24_snapshot = stored_snapshots["t24"]
    diagnostic_metrics = _diagnostic_metrics(values)
    diagnostic_metrics.setdefault("app_container_id", values.get("container_id", "unavailable"))
    diagnostic_metrics.setdefault(
        "app_cgroup_identity_path", values.get("cgroup_identity_path", "unavailable")
    )
    diagnostic_metrics.setdefault(
        "app_cgroup_identity_inode", values.get("cgroup_identity_inode", "unavailable")
    )
    for metric_key, value_key in {
        "app_cgroup_memory_current_bytes": "cgroup_current_bytes",
        "app_cgroup_memory_peak_bytes": "cgroup_peak_bytes",
        "app_cgroup_memory_stat_anon_bytes": "cgroup_anon_bytes",
        "app_cgroup_memory_stat_file_bytes": "cgroup_file_bytes",
        "app_cgroup_memory_stat_inactive_file_bytes": "cgroup_inactive_file_bytes",
        "app_cgroup_memory_event_max": "cgroup_event_max",
        "app_cgroup_memory_event_oom": "cgroup_oom",
        "app_cgroup_memory_event_oom_kill": "cgroup_oom_kill",
        "app_cgroup_memory_event_oom_group_kill": "cgroup_oom_group_kill",
        "app_host_runtime_1_vmrss_kib": "node_rss_kib",
        "host_mem_available_bytes": "host_ram_available_bytes",
    }.items():
        if value_key in values:
            diagnostic_metrics.setdefault(metric_key, values[value_key])
    current_snapshot = build_snapshot(
        run_id=values.get("current_run_id", "0") or "0",
        phase=comparison_phase if comparison_phase in {"t0", "t24", "t48"} else "t0",
        captured_at=values.get("audit_captured_at", ""),
        diagnostic_metrics=diagnostic_metrics,
    )
    current_snapshot_identity = _snapshot_identity(current_snapshot)
    if comparison_phase == "t0":
        comparability = "BASELINE RECORDED" if current_identity else "INCOMPLETE"
        if current_identity is None:
            memory_incomplete.append("T0 container/cgroup identity is missing or invalid")
    elif comparison_phase in {"t24", "t48"}:
        prior_snapshots = (t0_snapshot,) if comparison_phase == "t24" else (t0_snapshot, t24_snapshot)
        required_prior_phases = ("t0",) if comparison_phase == "t24" else ("t0", "t24")
        prior_is_valid = all(
            snapshot is not None and snapshot.get("phase") == expected_phase
            for snapshot, expected_phase in zip(prior_snapshots, required_prior_phases)
        )
        prior_identities = [_snapshot_identity(snapshot) for snapshot in prior_snapshots]
        if snapshot_error != "none" or not prior_is_valid or current_snapshot_identity is None:
            comparability = "INCOMPLETE"
            detail = snapshot_error if snapshot_error != "none" else "required prior sanitized snapshot is missing or invalid"
            memory_incomplete.append(f"T+{comparison_phase[1:]} comparison is incomplete: {detail}")
        elif any(identity is None for identity in prior_identities):
            comparability = "INCOMPLETE"
            memory_incomplete.append(f"T+{comparison_phase[1:]} comparison needs valid prior container/cgroup identity")
        elif any(identity != current_snapshot_identity for identity in prior_identities):
            comparability = "INVALIDATED"
            memory_incomplete.append(
                f"T+{comparison_phase[1:]} interval is invalidated because container/cgroup identity changed"
            )
        else:
            comparability = "COMPARABLE"
    elif comparison_phase == "legacy":
        comparability = "NOT REQUESTED"
    else:
        comparability = "INCOMPLETE"
        memory_incomplete.append("comparison phase is not recognized")

    if comparison_phase in {"t24", "t48"}:
        t0_capture = _utc_timestamp(t0_snapshot.get("captured_at") if t0_snapshot else None)
        current_capture = _utc_timestamp(values.get("audit_captured_at"))
        if t0_capture is None:
            memory_incomplete.append("T0 capture timestamp is missing or invalid/non-UTC")
        if current_capture is None:
            current_phase = "T+24" if comparison_phase == "t24" else "T+48"
            memory_incomplete.append(f"{current_phase} capture timestamp is missing or invalid/non-UTC")

        expected_t0_run_id = values.get("baseline_t0_run_id", "").strip()
        t0_run_id = _snapshot_run_id(t0_snapshot)
        current_run_id = values.get("current_run_id", "").strip()
        if not _RUN_ID_PATTERN.fullmatch(expected_t0_run_id):
            memory_incomplete.append("T0 baseline run reference is missing or invalid")
        elif t0_run_id != expected_t0_run_id:
            memory_incomplete.append("T0 snapshot run ID does not match the requested baseline run")

        t0_t24_ordered = (
            t0_capture is not None
            and current_capture is not None
            and t0_capture < current_capture
        )
        if comparison_phase == "t24":
            if not t0_t24_ordered:
                memory_incomplete.append("T0/T+24 capture timestamps are out of order")
            if (
                not _RUN_ID_PATTERN.fullmatch(current_run_id)
                or not _RUN_ID_PATTERN.fullmatch(expected_t0_run_id)
                or current_run_id == expected_t0_run_id
            ):
                memory_incomplete.append("T0 and T+24 run IDs must be valid and distinct")
        else:
            t24_capture = _utc_timestamp(t24_snapshot.get("captured_at") if t24_snapshot else None)
            if t24_capture is None:
                memory_incomplete.append("T+24 capture timestamp is missing or invalid/non-UTC")
            if (
                t0_capture is not None
                and t24_capture is not None
                and current_capture is not None
                and not (t0_capture < t24_capture < current_capture)
            ):
                memory_incomplete.append("T0/T+24/T+48 capture timestamps are out of order")
            elif t0_capture is not None and current_capture is not None:
                if current_capture - t0_capture < timedelta(hours=48):
                    memory_incomplete.append("T+48 capture is less than 48 hours after T0")

            expected_t24_run_id = values.get("baseline_t24_run_id", "").strip()
            t24_run_id = _snapshot_run_id(t24_snapshot)
            if not _RUN_ID_PATTERN.fullmatch(expected_t24_run_id):
                memory_incomplete.append("T+24 baseline run reference is missing or invalid")
            elif t24_run_id != expected_t24_run_id:
                memory_incomplete.append("T+24 snapshot run ID does not match the requested baseline run")
            if (
                not _RUN_ID_PATTERN.fullmatch(current_run_id)
                or t0_run_id is None
                or t24_run_id is None
                or len({t0_run_id, t24_run_id, current_run_id}) != 3
            ):
                memory_incomplete.append("T0, T+24, and current run IDs must be valid and distinct")

        if memory_incomplete and comparability == "COMPARABLE":
            comparability = "INCOMPLETE"

    for key in REQUIRED_NUMERIC:
        if _numeric(values, key, integer=key not in {"docker_cpu_pct", "node_cpu_pct"}) is None:
            memory_incomplete.append(f"{key} is missing or unavailable")
    if _missing(values, "audit_captured_at"):
        memory_incomplete.append("memory capture UTC timestamp is missing")

    started_at = values.get("container_started_at", "")
    if not started_at:
        memory_incomplete.append("container start time is missing")
    elif comparison_phase == "legacy" and started_at != REFERENCE["container_started_at"]:
        memory_incomplete.append(
            "container start time differs from the T+1 reference; memory measurements are not comparable"
        )

    if _missing(values, "container_status"):
        memory_incomplete.append("container status is missing")
    elif values.get("container_status") != "running":
        memory_reasons.append("production container is not running")
    if _missing(values, "container_health"):
        memory_incomplete.append("Docker health status is missing")
    elif values.get("container_health") != "healthy":
        memory_reasons.append("Docker health is not healthy")
    if _numeric(values, "restart_count", integer=True) != 0:
        if _numeric(values, "restart_count", integer=True) is not None:
            memory_reasons.append("container has restarted since deployment")
    if values.get("container_oom_killed", "").lower() not in {"true", "false"}:
        memory_incomplete.append("Docker OOM-killed state is missing")
    elif values.get("container_oom_killed", "").lower() == "true":
        memory_reasons.append("Docker reports the production container was OOM-killed")
    log_capture_available = values.get("log_capture_available", "").lower() == "true"
    if not log_capture_available:
        memory_incomplete.append("recent production logs could not be captured; V8 and Node error classifications are unverified")
    else:
        if values.get("v8_heap_oom", "").lower() not in {"true", "false"}:
            memory_incomplete.append("V8 OOM log classification is missing or unavailable")
        elif values.get("v8_heap_oom", "").lower() == "true":
            memory_reasons.append("a V8 heap OOM signature was found in recent logs")
        if values.get("node_fatal", "").lower() not in {"true", "false"}:
            memory_incomplete.append("Node fatal log classification is missing or unavailable")
        elif values.get("node_fatal", "").lower() == "true":
            memory_reasons.append("a Node fatal error signature was found in recent logs")
    historical_memory_notes: list[str] = []
    for key in ("cgroup_oom", "cgroup_oom_kill", "cgroup_oom_group_kill"):
        value = _numeric(values, key, integer=True)
        if value is not None and value != 0:
            memory_reasons.append(f"{key} is {int(value)}")

    # memory.events:max is cumulative since the container started. Only an increase
    # (or current saturation) is a risk; an unchanged historical count is a note.
    event_max = _numeric(values, "cgroup_event_max", integer=True)
    if event_max is not None and event_max != 0:
        event_max = int(event_max)
        previous_snapshot = None
        if comparability == "COMPARABLE":
            previous_snapshot = t24_snapshot if comparison_phase == "t48" and t24_snapshot is not None else t0_snapshot
        previous_max = (
            _snapshot_metric(previous_snapshot, "app_cgroup_memory_event_max")
            if previous_snapshot is not None
            else None
        )
        if previous_max is not None:
            if event_max > previous_max:
                memory_reasons.append(
                    f"cgroup memory.events max pressure count increased from {previous_max} to {event_max} (+{event_max - previous_max})"
                )
            else:
                psi_full = _numeric(_diagnostic_metrics(values), "app_cgroup_psi_memory_full_avg60")
                if psi_full is not None and psi_full >= 1.0:
                    memory_reasons.append(
                        f"cgroup memory full PSI avg60 is {psi_full} despite unchanged memory.events:max ({event_max})"
                    )
                else:
                    historical_memory_notes.append(
                        f"Historical cumulative cgroup memory.events:max remained unchanged at {event_max} (+0 since prior baseline; no new limit pressure events)."
                    )
        else:
            metrics_for_gate = _diagnostic_metrics(values)
            memory_max = _numeric(metrics_for_gate, "app_cgroup_memory_max_bytes", integer=True)
            psi_full = _numeric(metrics_for_gate, "app_cgroup_psi_memory_full_avg60")
            current = _numeric(values, "cgroup_current_bytes", integer=True)
            peak = _numeric(values, "cgroup_peak_bytes", integer=True)
            active = cgroup_without_inactive_file(values)
            healthy_margin = (
                memory_max is not None
                and memory_max > 0
                and psi_full is not None
                and psi_full < 1.0
                and current is not None
                and peak is not None
                and active is not None
                and current < memory_max * 90 // 100
                and peak < memory_max * 95 // 100
                and active < memory_max * 85 // 100
            )
            if healthy_margin:
                historical_memory_notes.append(
                    f"Historical note: cumulative cgroup memory.events:max is {event_max} while current memory ({int(current)} B), "
                    f"peak ({int(peak)} B), active outside inactive_file ({active} B), PSI ({psi_full}), and OOM counters "
                    f"remain safely below memory.max ({int(memory_max)} B)."
                )
            else:
                memory_reasons.append(f"cgroup memory.events max pressure count is {event_max}")
    for key, expected in PUBLIC_HTTPS_EXPECTED.items():
        if _missing(values, key):
            https_incomplete.append(f"HTTPS probe {key} is missing")
        elif values.get(key) != expected:
            https_reasons.append(f"HTTPS probe {key} returned {values.get(key, 'missing')} (expected {expected})")
    if _missing(values, "auth_session_status"):
        auth_incomplete.append("Neon Auth session probe is missing")
    elif values.get("auth_session_status") != "200":
        auth_reasons.append(f"Neon Auth session endpoint returned HTTP {values.get('auth_session_status')}")

    rss = _numeric(values, "node_rss_kib", integer=True)
    cgroup_anon = _numeric(values, "cgroup_anon_bytes", integer=True)
    if comparison_phase == "t48" and comparability == "COMPARABLE":
        baseline_specs = {
            "node_rss_kib": "app_host_runtime_1_vmrss_kib",
            "cgroup_anon_bytes": "app_cgroup_memory_stat_anon_bytes",
            "cgroup_current_bytes": "app_cgroup_memory_current_bytes",
            "cgroup_inactive_file_bytes": "app_cgroup_memory_stat_inactive_file_bytes",
        }
        baseline = {key: _snapshot_metric(t0_snapshot, metric_key) for key, metric_key in baseline_specs.items()}
        for key, metric_key in baseline_specs.items():
            if baseline[key] is None:
                memory_incomplete.append(f"T0 snapshot lacks required baseline metric {metric_key}")
        if baseline["node_rss_kib"] is not None and rss is not None:
            if rss > baseline["node_rss_kib"] * 5 // 4:
                memory_reasons.append("T+48 Node RSS is above 125% of the T0 baseline")
        if baseline["cgroup_anon_bytes"] is not None and cgroup_anon is not None:
            if cgroup_anon > baseline["cgroup_anon_bytes"] * 5 // 4:
                memory_reasons.append("T+48 cgroup anonymous memory is above 125% of the T0 baseline")
        baseline_remainder = None
        if baseline["cgroup_current_bytes"] is not None and baseline["cgroup_inactive_file_bytes"] is not None:
            if baseline["cgroup_current_bytes"] >= baseline["cgroup_inactive_file_bytes"]:
                baseline_remainder = baseline["cgroup_current_bytes"] - baseline["cgroup_inactive_file_bytes"]
        if baseline_remainder is None:
            memory_incomplete.append("T0 snapshot cgroup current and inactive_file are missing or inconsistent")
        cgroup_excluding_inactive_file = cgroup_without_inactive_file(values)
        if cgroup_excluding_inactive_file is None:
            memory_incomplete.append(
                "T+48 cgroup current and inactive_file are missing or inconsistent; "
                "the cgroup remainder cannot be compared"
            )
        elif baseline_remainder is not None and cgroup_excluding_inactive_file > baseline_remainder * 5 // 4:
            memory_reasons.append(
                "T+48 cgroup outside inactive_file is above 125% of the T0 baseline; "
                "this cgroup remainder is not a heap measurement"
            )

    def classify(reasons: list[str], incomplete: list[str]) -> str:
        if reasons:
            return "NO-GO"
        if incomplete:
            return "INCOMPLETE"
        return "GO"

    memory_verdict = classify(memory_reasons, memory_incomplete)
    auth_verdict = classify(auth_reasons, auth_incomplete)
    https_verdict = classify(https_reasons, https_incomplete)
    if memory_reasons:
        overall_reasons.extend(f"OVH memory: {reason}" for reason in memory_reasons)
    if auth_reasons:
        overall_reasons.extend(f"Neon Auth: {reason}" for reason in auth_reasons)
    if https_reasons:
        overall_reasons.extend(f"HTTPS: {reason}" for reason in https_reasons)
    if memory_incomplete:
        overall_incomplete.extend(f"OVH memory: {reason}" for reason in memory_incomplete)
    if auth_incomplete:
        overall_incomplete.extend(f"Neon Auth: {reason}" for reason in auth_incomplete)
    if https_incomplete:
        overall_incomplete.extend(f"HTTPS: {reason}" for reason in https_incomplete)

    verdict = classify(overall_reasons, overall_incomplete)
    exit_code = {"GO": 0, "NO-GO": 1, "INCOMPLETE": 2}[verdict]

    def show(key: str) -> str:
        return values.get(key, "unavailable") or "unavailable"

    t0_identity = current_identity if comparison_phase == "t0" else _snapshot_identity(t0_snapshot)
    if comparison_phase == "t0":
        baseline_label = "T0 capture"
        phase_baseline_snapshot = current_snapshot
    elif comparison_phase in {"t24", "t48"}:
        baseline_label = "T0 snapshot"
        phase_baseline_snapshot = t0_snapshot
    else:
        baseline_label = "T+1 reference"
        phase_baseline_snapshot = None
    if phase_baseline_snapshot is not None:
        baseline_values = {
            "node_rss_kib": _snapshot_metric(phase_baseline_snapshot, "app_host_runtime_1_vmrss_kib"),
            "cgroup_current_bytes": _snapshot_metric(phase_baseline_snapshot, "app_cgroup_memory_current_bytes"),
            "cgroup_peak_bytes": _snapshot_metric(phase_baseline_snapshot, "app_cgroup_memory_peak_bytes"),
            "cgroup_anon_bytes": _snapshot_metric(phase_baseline_snapshot, "app_cgroup_memory_stat_anon_bytes"),
            "cgroup_file_bytes": _snapshot_metric(phase_baseline_snapshot, "app_cgroup_memory_stat_file_bytes"),
            "cgroup_inactive_file_bytes": _snapshot_metric(phase_baseline_snapshot, "app_cgroup_memory_stat_inactive_file_bytes"),
            "cgroup_slab_bytes": _snapshot_metric(phase_baseline_snapshot, "app_cgroup_memory_stat_slab_bytes"),
            "cgroup_kernel_bytes": _snapshot_metric(phase_baseline_snapshot, "app_cgroup_memory_stat_kernel_bytes"),
            "cgroup_event_max": _snapshot_metric(phase_baseline_snapshot, "app_cgroup_memory_event_max"),
            "cgroup_oom": _snapshot_metric(phase_baseline_snapshot, "app_cgroup_memory_event_oom"),
            "cgroup_oom_kill": _snapshot_metric(phase_baseline_snapshot, "app_cgroup_memory_event_oom_kill"),
            "cgroup_oom_group_kill": _snapshot_metric(phase_baseline_snapshot, "app_cgroup_memory_event_oom_group_kill"),
            "host_ram_available_bytes": _snapshot_metric(phase_baseline_snapshot, "host_mem_available_bytes"),
            "root_fs_free_bytes": _snapshot_metric(phase_baseline_snapshot, "root_fs_free_bytes"),
        }
    elif comparison_phase == "legacy":
        baseline_values = {
            "restart_count": REFERENCE["restart_count"],
            "container_started_at": REFERENCE["container_started_at"],
            "container_status": REFERENCE["container_status"],
            "container_health": REFERENCE["container_health"],
            "container_oom_killed": str(REFERENCE["container_oom_killed"]).lower(),
            "log_capture_available": "true",
            "v8_heap_oom": str(REFERENCE["v8_heap_oom"]).lower(),
            "node_fatal": str(REFERENCE["node_fatal"]).lower(),
            "docker_cpu_pct": REFERENCE["docker_cpu_pct"],
            "node_cpu_pct": REFERENCE["node_cpu_pct"],
            "host_ram_available_bytes": None,
            "root_fs_free_bytes": REFERENCE["root_fs_free_bytes"],
            "node_rss_kib": REFERENCE["node_rss_kib"],
            "cgroup_current_bytes": REFERENCE["cgroup_current_bytes"],
            "cgroup_peak_bytes": REFERENCE["cgroup_peak_bytes"],
            "cgroup_anon_bytes": REFERENCE["cgroup_anon_bytes"],
            "cgroup_file_bytes": REFERENCE["cgroup_file_bytes"],
            "cgroup_inactive_file_bytes": REFERENCE["cgroup_inactive_file_bytes"],
            "cgroup_slab_bytes": REFERENCE["cgroup_slab_bytes"],
            "cgroup_kernel_bytes": REFERENCE["cgroup_kernel_bytes"],
            "cgroup_event_max": REFERENCE["cgroup_event_max"],
            "cgroup_oom": REFERENCE["cgroup_oom"],
            "cgroup_oom_kill": REFERENCE["cgroup_oom_kill"],
            "cgroup_oom_group_kill": REFERENCE["cgroup_oom_group_kill"],
        }
    else:
        baseline_values = {
            key: None
            for key in (
                "restart_count",
                "container_started_at",
                "container_status",
                "container_health",
                "container_oom_killed",
                "log_capture_available",
                "v8_heap_oom",
                "node_fatal",
                "docker_cpu_pct",
                "node_cpu_pct",
                "host_ram_available_bytes",
                "root_fs_free_bytes",
                "node_rss_kib",
                "cgroup_current_bytes",
                "cgroup_peak_bytes",
                "cgroup_anon_bytes",
                "cgroup_file_bytes",
                "cgroup_inactive_file_bytes",
                "cgroup_slab_bytes",
                "cgroup_kernel_bytes",
                "cgroup_event_max",
                "cgroup_oom",
                "cgroup_oom_kill",
                "cgroup_oom_group_kill",
            )
        }

    def show_baseline(key: str) -> str:
        value = baseline_values.get(key)
        return str(value) if value is not None else "unavailable"

    phase_snapshots: dict[str, Mapping[str, object] | None] = {
        "t0": t0_snapshot,
        "t24": t24_snapshot,
        "t48": None,
    }
    if comparison_phase == "t0":
        phase_snapshots["t0"] = current_snapshot
    elif comparison_phase == "t24":
        phase_snapshots["t24"] = current_snapshot
    elif comparison_phase == "t48":
        phase_snapshots["t48"] = current_snapshot

    lines = [
        f"## OVH stability audit: {slot}",
        "",
        f"**Verdict: {verdict}**",
        f"**OVH memory verdict: {memory_verdict}**",
        f"**Neon Auth verdict: {auth_verdict}**",
        f"**Public HTTPS verdict: {https_verdict}**",
        f"Audit job: `{audit_result}`. Current run: `{values.get('current_run_id', 'unavailable') or 'unavailable'}`. Memory baseline: `{baseline_label}`.",
        f"Audit UTC date: `{values.get('audit_utc_date', 'unavailable') or 'unavailable'}`.",
        f"Memory capture UTC: `{values.get('audit_captured_at', 'unavailable') or 'unavailable'}`.",
        f"T0/T+24/T+48 identity comparison: **{comparability}** (phase `{comparison_phase}`).",
        "",
        f"| Metric | {baseline_label} | Current audit |",
        "|---|---:|---:|",
        f"| Restart count | {show_baseline('restart_count')} | {show('restart_count')} |",
        f"| Container start | `{show_baseline('container_started_at')}` | `{show('container_started_at')}` |",
        f"| Docker status / health | {show_baseline('container_status')} / {show_baseline('container_health')} | {show('container_status')} / {show('container_health')} |",
        f"| Container OOM-killed | {show_baseline('container_oom_killed')} | {show('container_oom_killed')} |",
        f"| Recent log capture | {show_baseline('log_capture_available')} | {show('log_capture_available')} |",
        f"| V8 / Node fatal signature | {show_baseline('v8_heap_oom')} / {show_baseline('node_fatal')} | {show('v8_heap_oom')} / {show('node_fatal')} |",
        f"| Cgroup current / peak | {show_baseline('cgroup_current_bytes')} / {show_baseline('cgroup_peak_bytes')} B | {show('cgroup_current_bytes')} / {show('cgroup_peak_bytes')} B |",
        f"| Cgroup hors inactive_file (pas le heap) | {(baseline_values['cgroup_current_bytes'] - baseline_values['cgroup_inactive_file_bytes']) if baseline_values['cgroup_current_bytes'] is not None and baseline_values['cgroup_inactive_file_bytes'] is not None and baseline_values['cgroup_current_bytes'] >= baseline_values['cgroup_inactive_file_bytes'] else 'unavailable'} B | {show_cgroup_without_inactive_file(values)} B |",
        f"| Cgroup anon (not V8 heap) | {show_baseline('cgroup_anon_bytes')} B | {show('cgroup_anon_bytes')} B |",
        f"| Cgroup file / inactive_file cache | {show_baseline('cgroup_file_bytes')} / {show_baseline('cgroup_inactive_file_bytes')} B | {show('cgroup_file_bytes')} / {show('cgroup_inactive_file_bytes')} B |",
        f"| Cgroup kernel / slab | {show_baseline('cgroup_kernel_bytes')} / {show_baseline('cgroup_slab_bytes')} B | {show('cgroup_kernel_bytes')} / {show('cgroup_slab_bytes')} B |",
        f"| Cgroup memory.events max / oom / oom-kill / group-kill | {show_baseline('cgroup_event_max')} / {show_baseline('cgroup_oom')} / {show_baseline('cgroup_oom_kill')} / {show_baseline('cgroup_oom_group_kill')} | {show('cgroup_event_max')} / {show('cgroup_oom')} / {show('cgroup_oom_kill')} / {show('cgroup_oom_group_kill')} |",
        f"| Node RSS | {show_baseline('node_rss_kib')} KiB | {show('node_rss_kib')} KiB |",
        f"| CPU (Docker / Node) | {show_baseline('docker_cpu_pct')}% / {show_baseline('node_cpu_pct')}% | {show('docker_cpu_pct')}% / {show('node_cpu_pct')}% |",
        f"| Host RAM available | {show_baseline('host_ram_available_bytes')} B | {show('host_ram_available_bytes')} B |",
        f"| Root filesystem free | {show_baseline('root_fs_free_bytes')} B | {show('root_fs_free_bytes')} B |",
        "| HTTPS: health, home, TCG, manifest, service worker | 200, 200, 200, 200, 200 | "
        f"{show('healthz_status')}, {show('home_status')}, {show('tcg_status')}, {show('manifest_status')}, {show('service_worker_status')} |",
        f"| HTTPS: auth session / unauthenticated profile / TLS verification | 200 / 401 / 0 | {show('auth_session_status')} / {show('profile_status')} / {show('tls_verify_result')} |",
        "",
    ]
    lines.extend(
        [
            "### Container and cgroup identity",
            "",
            "| Identity | T0 snapshot | Current capture |",
            "|---|---|---|",
            f"| Container identity matches T0 | `{'yes' if t0_identity is not None else 'unavailable'}` | `{_identity_match(t0_identity, current_identity, 0)}` |",
            f"| Cgroup path identity matches T0 | `{'yes' if t0_identity is not None else 'unavailable'}` | `{_identity_match(t0_identity, current_identity, 1)}` |",
            f"| Cgroup inode matches T0 | `{'yes' if t0_identity is not None else 'unavailable'}` | `{_identity_match(t0_identity, current_identity, 2)}` |",
            "",
            "Identity values are compared internally and omitted from this report. Only allowlisted metrics and match results are included.",
            "",
        ]
    )
    if comparison_phase in {"t0", "t24", "t48"}:
        t0_capture = t0_snapshot.get("captured_at") if t0_snapshot else (
            current_snapshot.get("captured_at") if comparison_phase == "t0" and current_snapshot else None
        )
        t24_capture = t24_snapshot.get("captured_at") if t24_snapshot else (
            current_snapshot.get("captured_at") if comparison_phase == "t24" and current_snapshot else None
        )
        t48_capture = current_snapshot.get("captured_at") if comparison_phase == "t48" and current_snapshot else None
        lines.extend(
            [
                "### T0 / T+24 / T+48 memory snapshots",
                "",
                f"Elapsed T+24 from T0: `{_elapsed_hours(t0_capture, t24_capture)}` hours; elapsed T+48 from T0: `{_elapsed_hours(t0_capture, t48_capture)}` hours.",
                "Values are point-in-time captures. Use them as a trend only when identity comparison is `COMPARABLE`; an invalidated interval has no valid trend.",
                "",
                "| Metric | T0 | T+24 | T+48 |",
                "|---|---:|---:|---:|",
            ]
        )
        metric_keys = sorted(
            {
                key
                for snapshot in phase_snapshots.values()
                if snapshot is not None and isinstance(snapshot.get("metrics"), dict)
                for key in snapshot["metrics"]
            }
        )
        for key in metric_keys:
            values_for_phase = []
            for phase_key in ("t0", "t24", "t48"):
                snapshot = phase_snapshots[phase_key]
                metrics = snapshot.get("metrics", {}) if snapshot else {}
                value = metrics.get(key, "unavailable") if isinstance(metrics, dict) else "unavailable"
                values_for_phase.append(f"`{value}`")
            lines.append(f"| `{key}` | {values_for_phase[0]} | {values_for_phase[1]} | {values_for_phase[2]} |")
        lines.append("")
        if comparison_phase in {"t24", "t48"}:
            interval_candidates = (
                [("T0 → T+24", phase_snapshots["t0"], phase_snapshots["t24"])]
                if comparison_phase == "t24"
                else [
                    ("T0 → T+24", phase_snapshots["t0"], phase_snapshots["t24"]),
                    ("T+24 → T+48", phase_snapshots["t24"], phase_snapshots["t48"]),
                ]
            )
            intervals = [
                (label, before, after)
                for label, before, after in interval_candidates
                if _snapshot_identity(before) is not None
                and _snapshot_identity(before) == _snapshot_identity(after)
            ]
            event_metrics = (
                ("memory.events:max", "app_cgroup_memory_event_max"),
                ("memory.events:oom", "app_cgroup_memory_event_oom"),
                ("memory.events:oom_kill", "app_cgroup_memory_event_oom_kill"),
                ("memory.events.local:max", "app_cgroup_memory_event_local_max"),
                ("memory.events.local:oom", "app_cgroup_memory_event_local_oom"),
                ("memory.events.local:oom_kill", "app_cgroup_memory_event_local_oom_kill"),
            )
            if intervals:
                lines.extend(
                    [
                        "### memory.events counter deltas",
                        "",
                        "Deltas are shown only for each interval whose snapshots have the same valid container and cgroup identity. Intervals with missing or changed identity are omitted; `unavailable` means a counter was absent or not numeric.",
                        "",
                        "| Counter | Interval | From → to | Delta |",
                        "|---|---|---:|---:|",
                    ]
                )
                for interval, before, after in intervals:
                    for label, key in event_metrics:
                        first = _snapshot_counter(before, key)
                        second = _snapshot_counter(after, key)
                        from_to = f"`{first} → {second}`" if first is not None and second is not None else "`unavailable`"
                        delta = f"`{second - first:+d}`" if first is not None and second is not None else "`unavailable`"
                        lines.append(f"| `{label}` | {interval} | {from_to} | {delta} |")
                lines.append("")
    diagnostic_metrics = _report_diagnostic_metrics(values)
    if diagnostic_metrics:
        lines.extend(
            [
                "### Extended OVH diagnostics",
                "",
                "| Metric | Value |",
                "|---|---:|",
            ]
        )
        for key, value in sorted(diagnostic_metrics.items()):
            lines.append(f"| `{key}` | `{value}` |")
        lines.append("")
    if comparison_phase == "legacy":
        lines.extend(
            [
                "### Memory trend snapshots",
                "",
                "| Capture UTC | Sample | Run ID | Node RSS (KiB) | cgroup current (B) | anon (B) | file (B) | inactive_file (B) | cgroup outside inactive_file (B) |",
                "|---|---|---|---:|---:|---:|---:|---:|---:|",
            ]
        )
        for sample in MEMORY_HISTORY:
            lines.append(
                f"| {sample['captured_at']} | {sample['label']} | `{sample['run_id']}` | "
                f"{sample['node_rss_kib']} | {sample['cgroup_current_bytes']} | {sample['cgroup_anon_bytes']} | "
                f"{sample['cgroup_file_bytes']} | {sample['cgroup_inactive_file_bytes']} | "
                f"{sample['cgroup_current_bytes'] - sample['cgroup_inactive_file_bytes']} |"
            )
        lines.append(
            f"| {values.get('audit_captured_at', 'unavailable') or 'unavailable'} | Current audit | current | "
            f"{show('node_rss_kib')} | {show('cgroup_current_bytes')} | {show('cgroup_anon_bytes')} | "
            f"{show('cgroup_file_bytes')} | {show('cgroup_inactive_file_bytes')} | "
            f"{show_cgroup_without_inactive_file(values)} |"
        )
    lines.extend(
        [
            "",
            "`anon` is cgroup anonymous memory, not a V8 heap measurement. `inactive_file` is shown separately as file-cache memory. `cgroup hors inactive_file` is only the cgroup total excluding this file-cache category; it is not Node RSS or a V8 heap size. These are point-in-time samples, not continuous profiling.",
            "",
        ]
    )
    heap_sample_status = _sample_status(values, "heap_sample_result")
    memory_series_status = _sample_status(values, "memory_series_result")
    lines.extend(
        [
            "### Supplementary heap samples",
            "",
            f"Heap summary sample: `{heap_sample_status}`.",
            f"Memory series sample: `{memory_series_status}`.",
            "These samples are supplementary. Missing or invalid samples do not replace or waive the required direct RSS, cgroup, health, event, Auth, or HTTPS checks.",
            "",
        ]
    )
    all_diagnostic_metrics = _diagnostic_metrics(values)
    caddy_access_reason = all_diagnostic_metrics.get("caddy_access_logs_reason", "")
    caddy_access_available = (
        all_diagnostic_metrics.get("caddy_access_logs_available")
        or values.get("caddy_access_logs_available", "")
    ).strip().lower()
    if caddy_access_available != "true":
        if caddy_access_reason == "container_unavailable_or_unreadable":
            caddy_log_status = "The bounded six-hour Caddy log read was unavailable"
        else:
            caddy_log_status = "No Caddy access events were found in the bounded six-hour log read"
        lines.extend(
            [
                f"**Observability note:** {caddy_log_status}, so this audit cannot calculate an HTTP 5xx rate. `deploy/production/Caddyfile.production` defines anonymized JSON access logging to `/data/lunidex-access.json`, but the expected stream yielded no events in this six-hour window (for example, the live container has not switched over yet or no matching traffic occurred).",
                "",
            ]
        )
    else:
        request_count = all_diagnostic_metrics.get("caddy_access_log_request_count", "unavailable")
        status_5xx_count = all_diagnostic_metrics.get("caddy_status_5xx_count")
        if status_5xx_count is not None and status_5xx_count != "unavailable":
            caddy_note = (
                f"**Observability note:** Bounded six-hour Caddy access logs recorded "
                f"`caddy_access_log_request_count={request_count}` and "
                f"`caddy_status_5xx_count={status_5xx_count}`."
            )
        else:
            caddy_note = (
                f"**Observability note:** Bounded six-hour Caddy access logs recorded "
                f"`caddy_access_log_request_count={request_count}`."
            )
        lines.extend([caddy_note, ""])
    for note in historical_memory_notes:
        lines.extend([f"**Historical memory note:** {note}", ""])
    if memory_incomplete:
        lines.append("**OVH memory incomplete:** " + "; ".join(memory_incomplete) + ".")
    if memory_reasons:
        lines.append("**OVH memory NO-GO reasons:** " + "; ".join(memory_reasons) + ".")
    if auth_incomplete:
        lines.append("**Neon Auth incomplete:** " + "; ".join(auth_incomplete) + ".")
    if auth_reasons:
        lines.append("**Neon Auth NO-GO reasons:** " + "; ".join(auth_reasons) + ".")
    if https_incomplete:
        lines.append("**HTTPS incomplete:** " + "; ".join(https_incomplete) + ".")
    if https_reasons:
        lines.append("**HTTPS NO-GO reasons:** " + "; ".join(https_reasons) + ".")
    if overall_incomplete:
        lines.append("**Overall incomplete:** " + "; ".join(overall_incomplete) + ".")
    if overall_reasons:
        lines.append("**Overall NO-GO reasons:** " + "; ".join(overall_reasons) + ".")
    if is_t48:
        lines.extend(
            [
                "",
                "T+48 memory gate: OVH memory GO requires Node RSS, cgroup anonymous memory, and cgroup current outside inactive_file each to remain at or below 125% of that cycle's T0 snapshot, with matching container ID, cgroup path and inode; zero cgroup max/OOM events; and healthy Docker status. Missing or inconsistent T0/current memory metrics or changed identity make memory INCOMPLETE. The cgroup remainder is not a heap measurement. Neon Auth and HTTPS are reported independently.",
            ]
        )
    lines.append("")
    report = "\n".join(lines)
    if len(report.encode("utf-8")) > MAX_REPORT_BYTES:
        raise ValueError("sanitized OVH audit report exceeds the 64 KiB size limit")
    return report, exit_code


def normalize_environment(values: Mapping[str, str]) -> dict[str, str]:
    """Normalize GitHub step names and expose diagnostic JSON to the classifier."""
    normalized = {key.lower(): value for key, value in values.items()}
    diagnostic_metrics = _diagnostic_metrics(normalized)
    metric_inputs = {
        "app_cgroup_memory_current_bytes": "cgroup_current_bytes",
        "app_cgroup_memory_peak_bytes": "cgroup_peak_bytes",
        "app_cgroup_memory_stat_anon_bytes": "cgroup_anon_bytes",
        "app_cgroup_memory_stat_file_bytes": "cgroup_file_bytes",
        "app_cgroup_memory_stat_inactive_file_bytes": "cgroup_inactive_file_bytes",
        "app_cgroup_memory_stat_slab_bytes": "cgroup_slab_bytes",
        "app_cgroup_memory_stat_kernel_bytes": "cgroup_kernel_bytes",
        "app_cgroup_memory_event_max": "cgroup_event_max",
        "app_cgroup_memory_event_oom": "cgroup_oom",
        "app_cgroup_memory_event_oom_kill": "cgroup_oom_kill",
        "app_cgroup_memory_event_oom_group_kill": "cgroup_oom_group_kill",
        "app_host_runtime_1_vmrss_kib": "node_rss_kib",
        "app_host_runtime_1_cpu_pct": "node_cpu_pct",
        "host_mem_available_bytes": "host_ram_available_bytes",
        "root_fs_free_bytes": "root_fs_free_bytes",
    }
    for metric_key, report_key in metric_inputs.items():
        if metric_key in diagnostic_metrics:
            normalized[report_key] = diagnostic_metrics[metric_key]
    return normalized


def main() -> int:
    report, exit_code = build_report(normalize_environment(os.environ))
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        with open(summary_path, "a", encoding="utf-8") as summary_file:
            summary_file.write(report)
    else:
        print(report, end="")

    artifact_path = os.environ.get("OVH_AUDIT_REPORT_PATH")
    if artifact_path:
        with open(artifact_path, "w", encoding="utf-8") as artifact_file:
            artifact_file.write(report)

    verdict = {0: "GO", 1: "NO-GO", 2: "INCOMPLETE"}[exit_code]
    output_path = os.environ.get("GITHUB_OUTPUT")
    if output_path:
        with open(output_path, "a", encoding="utf-8") as output_file:
            output_file.write(f"audit_verdict={verdict}\n")
    else:
        print(f"Audit verdict for separate gate: {verdict}")
    # Rendering is successful independently of the audit verdict. The workflow's
    # audit-gate job consumes this output and fails on NO-GO/INCOMPLETE.
    return 0


if __name__ == "__main__":
    sys.exit(main())
