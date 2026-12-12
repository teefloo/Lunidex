#!/usr/bin/env python3
"""Create and retrieve small, sanitized OVH audit snapshots from Actions logs."""

from __future__ import annotations

import argparse
import io
import json
import re
import sys
import zipfile
import zlib
from collections.abc import Mapping

from audit_ovh_container_diagnostics import (
    CADDY_ANONYMIZED_ROUTE_FAMILIES,
    CADDY_STATUS_CLASSES,
    CGROUP_STAT_BYTE_KEYS,
    CGROUP_STAT_COUNTER_KEYS,
    ROUTE_DIAGNOSTIC_FAMILIES,
    sanitize_cgroup_path,
)


SNAPSHOT_PREFIX = "LUNIDEX_OVH_AUDIT_SNAPSHOT_V1="
SNAPSHOT_VERSION = 1
_GITHUB_LOG_TIMESTAMP_PREFIX = re.compile(
    r"^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?Z "
)
AUDIT_WORKFLOW_PATH = ".github/workflows/audit-ovh-resources.yml"
AUDIT_BRANCH = "master"
MAX_LOG_ARCHIVE_BYTES = 64 * 1024 * 1024
MAX_LOG_MEMBER_BYTES = 8 * 1024 * 1024
MAX_LOG_MEMBER_COUNT = 256
MAX_SNAPSHOT_LINE_BYTES = 32 * 1024
MAX_SAFE_INTEGER = (1 << 53) - 1

_ROUTE_FAMILIES = (
    ROUTE_DIAGNOSTIC_FAMILIES
    | CADDY_ANONYMIZED_ROUTE_FAMILIES
    | {
        "api_auth",
        "api_cron",
        "api_health",
        "api_other",
        "static_metadata",
        "unclassified",
    }
)
_DOCKER_DF_CATEGORIES = ("images", "containers", "local_volumes", "build_cache")
_IDENTITY_KEYS = {
    "app_container_id",
    "app_cgroup_identity_path",
    "app_cgroup_identity_inode",
}
_BOOLEAN_KEYS = {
    "app_container_available",
    "app_cgroup_memory_available",
    "caddy_access_logs_available",
    "docker_container_inventory_available",
    "docker_container_inventory_truncated",
    "docker_container_resource_inventory_available",
    "docker_container_resource_truncated",
    "docker_dangling_images_available",
    "docker_system_df_available",
    "heap_sampler_log_available",
    "host_service_inventory_available",
    "host_service_inventory_truncated",
    "host_service_resource_inventory_available",
    "host_service_resource_truncated",
    "root_fs_free_available",
    "route_family_diagnostic_log_available",
}
_ENUM_VALUES = {
    "caddy_access_logs_reason": {
        "available",
        "container_unavailable_or_unreadable",
        "no_access_events_in_recent_6h",
    },
}
_METRIC_KEYS = {
    "app_cgroup_memory_current_bytes",
    "app_cgroup_memory_max_bytes",
    "app_cgroup_memory_peak_bytes",
    "app_cgroup_memory_event_low",
    "app_cgroup_memory_event_high",
    "app_cgroup_memory_event_max",
    "app_cgroup_memory_event_oom",
    "app_cgroup_memory_event_oom_kill",
    "app_cgroup_memory_event_oom_group_kill",
    "app_cgroup_memory_event_local_low",
    "app_cgroup_memory_event_local_high",
    "app_cgroup_memory_event_local_max",
    "app_cgroup_memory_event_local_oom",
    "app_cgroup_memory_event_local_oom_kill",
    "app_cgroup_memory_event_local_oom_group_kill",
    "app_host_runtime_1_vmrss_kib",
    "app_node_heap_rss_bytes",
    "app_node_heap_heaptotal_bytes",
    "app_node_heap_heapused_bytes",
    "app_node_heap_external_bytes",
    "app_node_heap_arraybuffers_bytes",
    "app_node_heap_heaplimit_bytes",
    "host_mem_available_bytes",
    "host_swap_total_bytes",
    "host_swap_free_bytes",
}
for _key in CGROUP_STAT_BYTE_KEYS:
    _METRIC_KEYS.add(f"app_cgroup_memory_stat_{_key}_bytes")
for _key in CGROUP_STAT_COUNTER_KEYS:
    _METRIC_KEYS.add(f"app_cgroup_memory_stat_{_key}_count")
for _resource in ("cpu", "memory", "io"):
    for _scope in ("app_cgroup", "host"):
        for _level in ("some", "full"):
            for _metric in ("avg10", "avg60", "avg300", "total"):
                _METRIC_KEYS.add(f"{_scope}_psi_{_resource}_{_level}_{_metric}")

for _category in _DOCKER_DF_CATEGORIES:
    _BOOLEAN_KEYS.add(f"docker_system_df_{_category}_available")
    _METRIC_KEYS.update(
        {
            f"docker_system_df_{_category}_total_count",
            f"docker_system_df_{_category}_active_count",
            f"docker_system_df_{_category}_size_bytes_estimate",
            f"docker_system_df_{_category}_reclaimable_bytes_estimate",
        }
    )

_METRIC_KEYS.update(
    {
        "app_route_family_diagnostic_event_count",
        "app_host_runtime_processes",
        "caddy_access_log_request_count",
        "docker_container_inventory_count",
        "docker_container_resource_count",
        "docker_dangling_images_count",
        "docker_dangling_images_size_bytes_estimate",
        "host_service_inventory_count",
        "host_service_resource_count",
        "root_fs_free_kib",
        "root_fs_free_bytes",
    }
)
_METRIC_KEYS.update(
    f"app_route_family_{family}_count" for family in ROUTE_DIAGNOSTIC_FAMILIES
)
_METRIC_KEYS.update(f"caddy_route_family_{family}_count" for family in _ROUTE_FAMILIES)
_METRIC_KEYS.update(f"caddy_status_{status_class}_count" for status_class in CADDY_STATUS_CLASSES)
_METRIC_KEYS.update(
    f"docker_system_df_{category}_{metric}"
    for category in _DOCKER_DF_CATEGORIES
    for metric in ("total_count", "active_count", "size_bytes_estimate", "reclaimable_bytes_estimate")
)
_METRIC_KEYS.update(
    f"app_host_runtime_{index}_{suffix}"
    for index in range(1, 5)
    for suffix in ("pid", "cpu_pct", "ps_rss_kib", "vmrss_kib", "vmhwm_kib", "rssanon_kib")
)


def _is_metric_key(key: object) -> bool:
    return isinstance(key, str) and (
        key in _METRIC_KEYS
        or bool(
            re.fullmatch(
                r"docker_container_resource_(?:[1-9]|[12][0-9]|3[0-2])_(?:cpu_pct|memory_used_bytes|memory_limit_bytes|memory_percent)",
                key,
            )
        )
        or bool(
            re.fullmatch(
                r"host_service_resource_(?:[1-9]|[12][0-9]|3[0-2])_(?:cpu_ns|memory_current_bytes)",
                key,
            )
        )
    )


def _is_diagnostic_key(key: object) -> bool:
    return isinstance(key, str) and (
        _is_metric_key(key) or key in _BOOLEAN_KEYS or key in _ENUM_VALUES
    )


def _safe_metric_value(key: str, value: object) -> bool:
    if not isinstance(value, str) or len(value) > 24:
        return False
    if value == "unavailable":
        return True
    if key in _BOOLEAN_KEYS:
        return value in {"true", "false"}
    if key in _ENUM_VALUES:
        return value in _ENUM_VALUES[key]
    if key == "app_cgroup_memory_max_bytes" and value == "max":
        return True
    if not re.fullmatch(r"(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,6})?", value):
        return False
    try:
        return float(value) <= MAX_SAFE_INTEGER
    except ValueError:
        return False


def sanitize_diagnostic_metrics(metrics: Mapping[str, object]) -> dict[str, str]:
    """Keep only fixed diagnostic keys, numeric values, and validated identity fields."""
    safe: dict[str, str] = {}
    for key, value in metrics.items():
        if _is_diagnostic_key(key) and _safe_metric_value(key, value):
            safe[key] = value

    if "app_container_id" in metrics:
        container_id = metrics["app_container_id"]
        safe["app_container_id"] = (
            container_id
            if _safe_identity_value(container_id, kind="container_id")
            else "unavailable"
        )
    else:
        container_id = safe.get("app_container_id")
    if "app_cgroup_identity_path" in metrics:
        path = metrics["app_cgroup_identity_path"]
        if (
            not isinstance(container_id, str)
            or container_id == "unavailable"
            or not _safe_identity_value(path, kind="cgroup_path")
            or not isinstance(path, str)
            or not re.search(rf"(?:^|/)(?:docker-)?{container_id}(?:\.scope)?(?:/|$)", path)
        ):
            path = "unavailable"
        safe["app_cgroup_identity_path"] = path
    if "app_cgroup_identity_inode" in metrics:
        inode = metrics["app_cgroup_identity_inode"]
        safe["app_cgroup_identity_inode"] = (
            inode
            if _safe_identity_value(inode, kind="cgroup_inode")
            else "unavailable"
        )
    return safe


def sanitize_diagnostic_output(text: str) -> dict[str, str]:
    """Parse remote output while dropping unallowlisted keys, labels, and raw values."""
    raw: dict[str, str] = {}
    conflicting: set[str] = set()
    for line in text.splitlines():
        key, separator, value = line.partition("=")
        if not separator or key not in _IDENTITY_KEYS and not _is_diagnostic_key(key):
            continue
        if key in raw and raw[key] != value:
            conflicting.add(key)
        else:
            raw[key] = value
    for key in conflicting:
        raw.pop(key, None)
    safe = sanitize_diagnostic_metrics(raw)
    for key in _IDENTITY_KEYS:
        safe.setdefault(key, "unavailable")
    return safe


def format_diagnostic_metrics(metrics: Mapping[str, object]) -> str:
    """Format only sanitized, fixed-key values for Actions logs and step outputs."""
    safe = sanitize_diagnostic_metrics(metrics)
    return "\n".join(f"{key}={value}" for key, value in sorted(safe.items()))


def _safe_run_id(run_id: str) -> bool:
    return bool(re.fullmatch(r"[0-9]{1,20}", run_id))


def validate_workflow_run_metadata(metadata: object, *, expected_run_id: str) -> bool:
    """Require a successful manual run of this exact workflow on master."""
    if not _safe_run_id(expected_run_id) or not isinstance(metadata, dict):
        return False
    run_id = metadata.get("id")
    if type(run_id) is not int or str(run_id) != expected_run_id:
        return False
    return (
        metadata.get("path")
        in {
            AUDIT_WORKFLOW_PATH,
            f"{AUDIT_WORKFLOW_PATH}@{AUDIT_BRANCH}",
            f"{AUDIT_WORKFLOW_PATH}@refs/heads/{AUDIT_BRANCH}",
        }
        and metadata.get("head_branch") == AUDIT_BRANCH
        and metadata.get("event") == "workflow_dispatch"
        and metadata.get("status") == "completed"
        and metadata.get("conclusion") == "success"
    )


def _safe_identity_value(value: object, *, kind: str) -> bool:
    if not isinstance(value, str):
        return False
    if kind == "container_id":
        return value == "unavailable" or bool(re.fullmatch(r"[a-f0-9]{64}", value))
    if kind == "cgroup_path":
        return value == "unavailable" or sanitize_cgroup_path(value) == value
    if kind == "cgroup_inode":
        return value == "unavailable" or bool(re.fullmatch(r"[1-9][0-9]*", value))
    return False


def validate_snapshot(snapshot: object) -> dict[str, object] | None:
    """Validate the exact snapshot schema and allowlisted scalar metric values."""
    if not isinstance(snapshot, dict) or set(snapshot) != {
        "version",
        "run_id",
        "phase",
        "captured_at",
        "container_id",
        "cgroup_identity_path",
        "cgroup_identity_inode",
        "metrics",
    }:
        return None
    if type(snapshot["version"]) is not int or snapshot["version"] != SNAPSHOT_VERSION:
        return None
    if not isinstance(snapshot["run_id"], str) or not _safe_run_id(snapshot["run_id"]):
        return None
    if snapshot["phase"] not in {"t0", "t24", "t48"}:
        return None
    if not isinstance(snapshot["captured_at"], str) or not re.fullmatch(
        r"20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z",
        snapshot["captured_at"],
    ):
        return None
    if not _safe_identity_value(snapshot["container_id"], kind="container_id"):
        return None
    if not _safe_identity_value(snapshot["cgroup_identity_path"], kind="cgroup_path"):
        return None
    if not _safe_identity_value(snapshot["cgroup_identity_inode"], kind="cgroup_inode"):
        return None
    if snapshot["container_id"] == "unavailable" and snapshot["cgroup_identity_path"] != "unavailable":
        return None
    if snapshot["container_id"] != "unavailable" and snapshot["cgroup_identity_path"] != "unavailable":
        if not re.search(
            rf"(?:^|/)(?:docker-)?{snapshot['container_id']}(?:\.scope)?(?:/|$)",
            snapshot["cgroup_identity_path"],
        ):
            return None
    metrics = snapshot["metrics"]
    if not isinstance(metrics, dict) or not all(_is_metric_key(key) for key in metrics):
        return None
    for key, value in metrics.items():
        if not isinstance(key, str) or not _safe_metric_value(key, value):
            return None
    return snapshot


def build_snapshot(
    *, run_id: str, phase: str, captured_at: str, diagnostic_metrics: Mapping[str, object]
) -> dict[str, object] | None:
    """Build a snapshot using only container identity and numeric audit metrics."""
    safe_metrics = sanitize_diagnostic_metrics(diagnostic_metrics)
    snapshot = {
        "version": SNAPSHOT_VERSION,
        "run_id": run_id,
        "phase": phase,
        "captured_at": captured_at,
        "container_id": safe_metrics.get("app_container_id", "unavailable"),
        "cgroup_identity_path": safe_metrics.get("app_cgroup_identity_path", "unavailable"),
        "cgroup_identity_inode": safe_metrics.get("app_cgroup_identity_inode", "unavailable"),
        "metrics": {
            key: value
            for key, value in safe_metrics.items()
            if _is_metric_key(key)
        },
    }
    return validate_snapshot(snapshot)


def parse_snapshot_line(
    line: str, *, expected_run_id: str, expected_phase: str
) -> dict[str, object] | None:
    """Validate prefixed snapshots and the historical bare-JSON T0 line."""
    if (
        not _safe_run_id(expected_run_id)
        or expected_phase not in {"t0", "t24", "t48"}
        or len(line.encode("utf-8", errors="replace")) > MAX_SNAPSHOT_LINE_BYTES
    ):
        return None
    payload_line = line
    timestamp = _GITHUB_LOG_TIMESTAMP_PREFIX.match(payload_line)
    if timestamp is not None:
        payload_line = payload_line[timestamp.end():]
    if payload_line.startswith(SNAPSHOT_PREFIX):
        payload = payload_line[len(SNAPSHOT_PREFIX):]
    elif expected_phase == "t0" and payload_line.startswith("{"):
        # T0 used to emit bare JSON. Keep this compatibility path strict: only
        # the exact validated schema and the caller's run/phase pair are accepted.
        payload = payload_line
    else:
        return None
    try:
        candidate = json.loads(payload)
    except json.JSONDecodeError:
        return None
    snapshot = validate_snapshot(candidate)
    if (
        snapshot is None
        or snapshot["run_id"] != expected_run_id
        or snapshot["phase"] != expected_phase
    ):
        return None
    return snapshot


def find_snapshot_in_log_text(
    log_text: str, *, expected_run_id: str, expected_phase: str
) -> dict[str, object] | None:
    matches = [
        snapshot
        for line in log_text.splitlines()
        if (snapshot := parse_snapshot_line(
            line, expected_run_id=expected_run_id, expected_phase=expected_phase
        )) is not None
    ]
    return matches[-1] if matches else None


def extract_snapshot_from_logs(
    archive: bytes, *, expected_run_id: str, expected_phase: str
) -> dict[str, object] | None:
    """Read only bounded log members and return the matching sanitized snapshot."""
    if (
        not _safe_run_id(expected_run_id)
        or expected_phase not in {"t0", "t24", "t48"}
        or not archive
        or len(archive) > MAX_LOG_ARCHIVE_BYTES
    ):
        return None
    try:
        with zipfile.ZipFile(io.BytesIO(archive)) as logs:
            members = logs.infolist()
            if len(members) > MAX_LOG_MEMBER_COUNT:
                return None
            matches: list[dict[str, object]] = []
            total_uncompressed_bytes = 0
            for member in members:
                if member.is_dir() or member.file_size > MAX_LOG_MEMBER_BYTES:
                    continue
                try:
                    with logs.open(member) as stream:
                        member_bytes = 0
                        while raw_line := stream.readline(MAX_SNAPSHOT_LINE_BYTES + 1):
                            member_bytes += len(raw_line)
                            total_uncompressed_bytes += len(raw_line)
                            if (
                                member_bytes > MAX_LOG_MEMBER_BYTES
                                or total_uncompressed_bytes > MAX_LOG_ARCHIVE_BYTES
                            ):
                                return None
                            if len(raw_line) > MAX_SNAPSHOT_LINE_BYTES:
                                while raw_line and not raw_line.endswith(b"\n"):
                                    raw_line = stream.readline(MAX_SNAPSHOT_LINE_BYTES + 1)
                                    member_bytes += len(raw_line)
                                    total_uncompressed_bytes += len(raw_line)
                                    if (
                                        member_bytes > MAX_LOG_MEMBER_BYTES
                                        or total_uncompressed_bytes > MAX_LOG_ARCHIVE_BYTES
                                    ):
                                        return None
                                continue
                            line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
                            snapshot = parse_snapshot_line(
                                line,
                                expected_run_id=expected_run_id,
                                expected_phase=expected_phase,
                            )
                            if snapshot is not None:
                                matches.append(snapshot)
                except (OSError, RuntimeError, zipfile.BadZipFile, NotImplementedError, zlib.error):
                    continue
            return matches[-1] if matches else None
    except (OSError, zipfile.BadZipFile, ValueError):
        # Also accept the job-log plain-text form while preserving the same bounds.
        if len(archive) <= MAX_LOG_MEMBER_BYTES:
            return find_snapshot_in_log_text(
                archive.decode("utf-8", errors="replace"),
                expected_run_id=expected_run_id,
                expected_phase=expected_phase,
            )
        return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    emit_parser = subparsers.add_parser("emit")
    emit_parser.add_argument("--run-id", required=True)
    emit_parser.add_argument("--phase", required=True, choices=("t0", "t24", "t48"))
    emit_parser.add_argument("--captured-at", required=True)
    extract_parser = subparsers.add_parser("extract")
    extract_parser.add_argument("--run-id", required=True)
    extract_parser.add_argument("--phase", required=True, choices=("t0", "t24", "t48"))
    extract_parser.add_argument("--archive", required=True)
    validate_run_parser = subparsers.add_parser("validate-run")
    validate_run_parser.add_argument("--run-id", required=True)
    validate_run_parser.add_argument("--metadata", required=True)
    subparsers.add_parser("sanitize")
    subparsers.add_parser("format")
    args = parser.parse_args()

    if args.command == "sanitize":
        safe_metrics = sanitize_diagnostic_output(sys.stdin.read())
        print(json.dumps(safe_metrics, separators=(",", ":"), sort_keys=True))
        return 0
    if args.command == "format":
        try:
            metrics = json.load(sys.stdin)
        except json.JSONDecodeError:
            return 78
        if not isinstance(metrics, dict):
            return 78
        print(format_diagnostic_metrics(metrics))
        return 0
    if args.command == "emit":
        try:
            raw_metrics = json.load(sys.stdin)
        except json.JSONDecodeError:
            return 78
        if not isinstance(raw_metrics, dict):
            return 78
        snapshot = build_snapshot(
            run_id=args.run_id,
            phase=args.phase,
            captured_at=args.captured_at,
            diagnostic_metrics=raw_metrics,
        )
        if snapshot is None:
            return 78
    elif args.command == "extract":
        try:
            with open(args.archive, "rb") as archive_file:
                archive = archive_file.read(MAX_LOG_ARCHIVE_BYTES + 1)
        except OSError:
            return 78
        snapshot = extract_snapshot_from_logs(
            archive, expected_run_id=args.run_id, expected_phase=args.phase
        )
        if snapshot is None:
            return 78
    else:
        try:
            with open(args.metadata, encoding="utf-8") as metadata_file:
                metadata = json.load(metadata_file)
        except (OSError, json.JSONDecodeError):
            return 78
        if not validate_workflow_run_metadata(metadata, expected_run_id=args.run_id):
            return 78
        print("validated_same_workflow_master_run")
        return 0

    serialized = json.dumps(snapshot, separators=(",", ":"), sort_keys=True)
    if args.command == "emit":
        print(f"{SNAPSHOT_PREFIX}{serialized}")
    else:
        print(serialized)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
