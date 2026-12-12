#!/usr/bin/env python3
"""Read-only, redacted OVH production container diagnostics.

The resource-audit workflow sends this file to the VPS over SSH and runs it as
``python3 -``. It is deliberately dependency-free and never prints raw logs,
paths, request IDs, IP addresses, command arguments, or environment values.
"""

from __future__ import annotations

import json
import math
import os
import re
import subprocess
import time
from collections import Counter
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path
from typing import Sequence


APP_CONTAINER = "lunidex-production-app"
CADDY_CONTAINER = "lunidex-caddy"
LOCALES = {"en", "fr", "es", "de", "it", "ja", "ko", "zh"}
ACCESS_LOG_PREFIX = "http.log.access"
CADDY_ANONYMIZED_ROUTE_FAMILIES = frozenset(
    {
        "home_page",
        "public_profile_page",
        "sitemap_index",
        "sitemap_file",
        "account_api",
        "profile_api",
        "friends_api",
        "battle_room_api",
        "quiz_api",
        "user_state_api",
        "price_alerts_api",
        "collection_share_api",
        "showcase_api",
        "push_api",
        "analytics_api",
        "cron_tcg_sync_api",
        "cron_metrics_retention_api",
        "v1_sealed_api",
        "sealed_catalogue_api",
        "sealed_product_api",
        "sealed_private_api",
        "price_history_api",
        "neon_auth_api",
        "health_api",
        "sealed_market_page",
        "other_api",
        "page",
    }
)
CADDY_STATUS_CLASSES = ("2xx", "3xx", "4xx", "5xx", "other")
DOCKER_DF_CATEGORIES = {
    "Images": "images",
    "Containers": "containers",
    "Local Volumes": "local_volumes",
    "Build Cache": "build_cache",
}
DOCKER_SIZE_UNITS = {
    "B": 1,
    "KB": 1_000,
    "MB": 1_000_000,
    "GB": 1_000_000_000,
    "TB": 1_000_000_000_000,
    "KIB": 1_024,
    "MIB": 1_048_576,
    "GIB": 1_073_741_824,
    "TIB": 1_099_511_627_776,
}
MAX_STORAGE_BYTES = (1 << 63) - 1

CGROUP_EVENT_KEYS = (
    "low",
    "high",
    "max",
    "oom",
    "oom_kill",
    "oom_group_kill",
)
CGROUP_STAT_BYTE_KEYS = (
    "anon",
    "file",
    "kernel",
    "kernel_stack",
    "pagetables",
    "sec_pagetables",
    "percpu",
    "sock",
    "vmalloc",
    "shmem",
    "zswap",
    "zswapped",
    "file_mapped",
    "file_dirty",
    "file_writeback",
    "swapcached",
    "anon_thp",
    "file_thp",
    "shmem_thp",
    "inactive_anon",
    "active_anon",
    "inactive_file",
    "active_file",
    "unevictable",
    "slab_reclaimable",
    "slab_unreclaimable",
    "slab",
    "zswap_incomp",
    "hugetlb",
)
CGROUP_STAT_COUNTER_KEYS = (
    "workingset_refault_anon",
    "workingset_refault_file",
    "workingset_activate_anon",
    "workingset_activate_file",
    "workingset_restore_anon",
    "workingset_restore_file",
    "workingset_nodereclaim",
    "pswpin",
    "pswpout",
    "pgscan",
    "pgsteal",
    "pgscan_kswapd",
    "pgscan_direct",
    "pgscan_khugepaged",
    "pgscan_proactive",
    "pgsteal_kswapd",
    "pgsteal_direct",
    "pgsteal_khugepaged",
    "pgsteal_proactive",
    "pgfault",
    "pgmajfault",
    "pgrefill",
    "pgactivate",
    "pgdeactivate",
    "pglazyfree",
    "pglazyfreed",
    "swpin_zero",
    "swpout_zero",
    "zswpin",
    "zswpout",
    "zswpwb",
    "thp_fault_alloc",
    "thp_collapse_alloc",
    "thp_swpout",
    "thp_swpout_fallback",
    "numa_pages_migrated",
    "numa_pte_updates",
    "numa_hint_faults",
    "pgdemote_kswapd",
    "pgdemote_direct",
    "pgdemote_khugepaged",
    "pgdemote_proactive",
)
CGROUP_STAT_KEYS = CGROUP_STAT_BYTE_KEYS + CGROUP_STAT_COUNTER_KEYS
HOST_SERVICE_RESOURCE_LIMIT = 32
PROC_STATUS_KEYS = ("VmPeak", "VmSize", "VmHWM", "VmRSS", "RssAnon", "RssFile", "RssShmem")
MEMINFO_KEYS = ("MemAvailable", "SwapTotal", "SwapFree")
PSI_RESOURCES = ("cpu", "memory", "io")
PSI_LEVELS = ("some", "full")
PSI_VALUE_KEYS = ("avg10", "avg60", "avg300", "total")
NODE_HEAP_MEMORY_KEYS = ("rss", "heapTotal", "heapUsed", "external", "arrayBuffers", "heapLimit")
MAX_SAFE_INTEGER = (1 << 53) - 1
STATIC_METADATA_PATHS = {"/robots.txt", "/manifest.webmanifest", "/sitemap.xml", "/sw.js"}
LOCALIZED_ROUTE_FAMILIES = {
    "pokedex": "localized_pokedex",
    "pokemon": "localized_pokemon",
    "team": "localized_team",
    "quiz": "localized_quiz",
}
LOCALIZED_TCG_ROUTE_FAMILIES = {
    "cards": "localized_tcg_cards",
    "sets": "localized_tcg_sets",
    "collection": "localized_tcg_collection",
    "sealed": "localized_tcg_sealed",
    "illustrators": "localized_tcg_illustrators",
}
ROUTE_DIAGNOSTIC_PREFIX = "LUNIDEX_ROUTE_FAMILY_V1"
ROUTE_DIAGNOSTIC_FAMILIES = {
    "localized_home",
    "localized_pokedex",
    "localized_pokemon",
    # Retain the broad family for logs from the previous diagnostic version.
    "localized_tcg",
    "localized_tcg_home",
    "localized_tcg_cards",
    "localized_tcg_sets",
    "localized_tcg_collection",
    "localized_tcg_sealed",
    "localized_tcg_illustrators",
    "localized_tcg_other",
    "localized_team",
    "localized_quiz",
    "localized_other",
    "scanner_probe",
    "unlocalized_redirect",
}
ROUTE_DIAGNOSTIC_METHODS = {"GET", "HEAD", "POST", "OTHER"}


def parse_numeric_pairs(text: str, allowed_keys: Sequence[str]) -> dict[str, int]:
    allowed = set(allowed_keys)
    parsed: dict[str, int] = {}
    for line in text.splitlines():
        fields = line.split()
        if len(fields) != 2 or fields[0] not in allowed or not fields[1].isdigit():
            continue
        parsed[fields[0]] = int(fields[1])
    return parsed


def parse_proc_status(text: str) -> dict[str, str]:
    allowed = set(PROC_STATUS_KEYS)
    parsed: dict[str, str] = {}
    for line in text.splitlines():
        key, separator, value = line.partition(":")
        if not separator or key not in allowed:
            continue
        numeric = value.strip().split()
        if numeric and numeric[0].isdigit():
            parsed[key] = numeric[0]
    return parsed


def parse_meminfo(text: str) -> dict[str, int]:
    """Return only allowlisted host memory values normalized to bytes."""
    parsed: dict[str, int] = {}
    allowed = set(MEMINFO_KEYS)
    for line in text.splitlines():
        key, separator, raw_value = line.partition(":")
        if not separator or key not in allowed:
            continue
        fields = raw_value.strip().split()
        if not fields or not fields[0].isdigit():
            continue
        unit = fields[1] if len(fields) > 1 else "B"
        multiplier = {"B": 1, "kB": 1_024}.get(unit)
        if multiplier is not None:
            parsed[key] = int(fields[0]) * multiplier
    return parsed


def parse_pressure(text: str) -> dict[str, str]:
    """Parse only PSI averages and totals; discard unknown fields and labels."""
    parsed: dict[str, str] = {}
    for line in text.splitlines():
        fields = line.split()
        if not fields or fields[0] not in PSI_LEVELS:
            continue
        values: dict[str, str] = {}
        for field in fields[1:]:
            key, separator, value = field.partition("=")
            if not separator or key not in PSI_VALUE_KEYS:
                continue
            if key == "total":
                if value.isdigit() and int(value) <= MAX_SAFE_INTEGER:
                    values[key] = value
            elif re.fullmatch(r"(?:0|[0-9]+)(?:\.[0-9]+)?", value):
                try:
                    number = Decimal(value)
                except InvalidOperation:
                    continue
                if number.is_finite() and Decimal(0) <= number <= Decimal(100):
                    values[key] = value
        for key in PSI_VALUE_KEYS:
            output_key = f"{fields[0]}_{key}"
            if key in values and output_key not in parsed:
                parsed[output_key] = values[key]
    return parsed


def parse_cgroup_memory_limit(text: str | None) -> str:
    """Keep the cgroup v2 `max` sentinel or a nonnegative byte count."""
    if text is None:
        return "unavailable"
    value = text.strip()
    if value == "max":
        return "max"
    return value if value.isdigit() and int(value) <= MAX_SAFE_INTEGER else "unavailable"


def sanitize_cgroup_path(relative_path: str) -> str | None:
    """Return an absolute-looking cgroup path only when each component is safe."""
    if not relative_path.startswith("/") or relative_path == "/":
        return None
    components = relative_path.strip("/").split("/")
    if any(
        component in {"", ".", ".."}
        or not re.fullmatch(r"[A-Za-z0-9_.:@+-]{1,128}", component)
        for component in components
    ):
        return None
    return "/" + "/".join(components)


def parse_heap_sample_memory(log_text: str, expected_run_id: str) -> dict[str, int]:
    """Extract numeric Node memory counters from one exact, existing sampler run."""
    if not re.fullmatch(r"[0-9]+-[0-9]+", expected_run_id):
        return {}
    prefix = f"LUNIDEX_HEAP_SAMPLE_SUMMARY_{expected_run_id}="
    matched: dict[str, int] = {}
    for line in log_text.splitlines():
        if len(line) > 16_384 or not line.startswith(prefix):
            continue
        try:
            summary = json.loads(line[len(prefix):])
        except json.JSONDecodeError:
            continue
        if not isinstance(summary, dict) or not isinstance(summary.get("memory"), dict):
            continue
        memory = summary["memory"]
        if set(memory) != set(NODE_HEAP_MEMORY_KEYS):
            continue
        if any(
            type(memory[key]) is not int or memory[key] < 0 or memory[key] > MAX_SAFE_INTEGER
            for key in NODE_HEAP_MEMORY_KEYS
        ):
            continue
        matched = {key: memory[key] for key in NODE_HEAP_MEMORY_KEYS}
    return matched


def parse_docker_container_inventory(text: str) -> list[tuple[str, str]]:
    """Retain validated Docker service names and canonical states only."""
    states = {"created", "dead", "exited", "paused", "restarting", "removing", "running"}
    inventory: dict[str, str] = {}
    for line in text.splitlines():
        name, separator, state = line.partition("|")
        if (
            separator
            and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,62}", name)
            and state in states
        ):
            inventory[name] = state
    return sorted(inventory.items())


def parse_docker_memory_usage(value: str) -> tuple[int, int] | None:
    match = re.fullmatch(r"\s*([^/]+?)\s*/\s*([^/]+?)\s*", value)
    if not match:
        return None
    used = parse_docker_size_bytes_estimate(match.group(1))
    limit = parse_docker_size_bytes_estimate(match.group(2))
    if used is None or limit is None:
        return None
    return used, limit


def parse_docker_container_stats(text: str) -> list[tuple[str, str, int, int, str]]:
    """Keep bounded numeric CPU and memory figures for safely named containers."""
    summaries: dict[str, tuple[str, str, int, int, str]] = {}
    for line in text.splitlines():
        fields = line.split("|")
        if len(fields) != 4:
            continue
        name, cpu_percent, memory_usage, memory_percent = fields
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,62}", name):
            continue
        cpu_value = cpu_percent.removesuffix("%")
        memory_percent_value = memory_percent.removesuffix("%")
        if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", cpu_value):
            continue
        if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", memory_percent_value):
            continue
        memory_bytes = parse_docker_memory_usage(memory_usage)
        if memory_bytes is None:
            continue
        summaries[name] = (
            name,
            cpu_value,
            memory_bytes[0],
            memory_bytes[1],
            memory_percent_value,
        )
    return [summaries[name] for name in sorted(summaries)]


def parse_running_services(text: str) -> list[str]:
    """Return systemd unit names only, dropping state details and descriptions."""
    services: set[str] = set()
    for line in text.splitlines():
        fields = line.split()
        if fields and re.fullmatch(r"[A-Za-z0-9_.@:-]{1,128}\.service", fields[0]):
            services.add(fields[0])
    return sorted(services)


def parse_host_service_resources(
    text: str, expected_services: Sequence[str]
) -> list[tuple[str, str, str]]:
    """Keep only CPU time and current memory for previously validated service units."""
    allowed = {
        service
        for service in expected_services
        if re.fullmatch(r"[A-Za-z0-9_.@:-]{1,128}\.service", service)
    }
    records: dict[str, dict[str, str]] = {}
    current: dict[str, str] = {}
    for line in text.splitlines():
        key, separator, value = line.partition("=")
        if not separator:
            continue
        if key == "Id":
            if current:
                records[current["Id"]] = current
            current = {"Id": value} if value in allowed else {}
        elif current and key in {"CPUUsageNSec", "MemoryCurrent"}:
            if value.isdigit() and int(value) <= MAX_SAFE_INTEGER:
                current[key] = value
    if current:
        records[current["Id"]] = current
    return [
        (
            service,
            records[service].get("CPUUsageNSec", "unavailable"),
            records[service].get("MemoryCurrent", "unavailable"),
        )
        for service in sorted(records)
    ]


def parse_root_disk_free_kib(text: str) -> int | None:
    """Parse only the available 1K blocks for the exact root mount."""
    for line in text.splitlines()[1:]:
        fields = line.split()
        if len(fields) < 6 or fields[-1] != "/":
            continue
        available_kib = fields[-3]
        if available_kib.isdigit():
            return int(available_kib)
    return None


def parse_docker_size_bytes_estimate(value: object) -> int | None:
    """Convert Docker's rounded human-readable size into an explicitly estimated byte count."""
    if not isinstance(value, str):
        return None
    match = re.fullmatch(
        r"\s*([0-9]+(?:\.[0-9]+)?)\s*(B|kB|KB|MB|GB|TB|KiB|MiB|GiB|TiB)"
        r"\s*(?:\([0-9]+(?:\.[0-9]+)?%\))?\s*",
        value,
        flags=re.IGNORECASE,
    )
    if not match:
        return None
    try:
        amount = Decimal(match.group(1))
    except InvalidOperation:
        return None
    multiplier = DOCKER_SIZE_UNITS.get(match.group(2).upper())
    if multiplier is None or not amount.is_finite() or amount < 0:
        return None
    byte_count = int((amount * multiplier).to_integral_value(rounding=ROUND_HALF_UP))
    return byte_count if byte_count <= MAX_STORAGE_BYTES else None


def parse_nonnegative_count(value: object) -> int | None:
    if type(value) is int and value >= 0:
        return value
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def parse_docker_system_df(text: str) -> dict[str, dict[str, int]]:
    """Parse Docker JSON rows and retain only allowlisted categories and numeric aggregates."""
    parsed: dict[str, dict[str, int]] = {}
    for line in text.splitlines():
        try:
            record = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(record, dict):
            continue
        category = DOCKER_DF_CATEGORIES.get(record.get("Type"))
        total_count = parse_nonnegative_count(record.get("TotalCount"))
        active_count = parse_nonnegative_count(record.get("Active"))
        size_bytes = parse_docker_size_bytes_estimate(record.get("Size"))
        reclaimable_bytes = parse_docker_size_bytes_estimate(record.get("Reclaimable"))
        if (
            category is None
            or total_count is None
            or active_count is None
            or size_bytes is None
            or reclaimable_bytes is None
        ):
            continue
        parsed[category] = {
            "total_count": total_count,
            "active_count": active_count,
            "size_bytes_estimate": size_bytes,
            "reclaimable_bytes_estimate": reclaimable_bytes,
        }
    return parsed


def parse_dangling_images(text: str) -> dict[str, int | None]:
    """Count dangling image IDs and estimate their total size without retaining any ID."""
    image_ids: set[str] = set()
    total_size_bytes = 0
    all_sizes_available = True
    for line in text.splitlines():
        image_id, separator, size = line.partition("|")
        if not separator or not re.fullmatch(r"(?:sha256:)?[a-f0-9]{12,64}", image_id):
            continue
        if image_id in image_ids:
            continue
        image_ids.add(image_id)
        size_bytes = parse_docker_size_bytes_estimate(size)
        if size_bytes is None:
            all_sizes_available = False
        else:
            total_size_bytes += size_bytes
    return {
        "count": len(image_ids),
        "size_bytes_estimate": total_size_bytes if all_sizes_available else None,
    }


def heap_sampler_status(environment: Sequence[str], now: int | None = None) -> dict[str, str]:
    """Return only redacted state labels, never environment values."""
    values: dict[str, str] = {}
    for entry in environment:
        name, separator, value = entry.partition("=")
        if separator and name in {
            "NODE_ENV",
            "LUNIDEX_HEAP_SAMPLER_DIAGNOSTIC",
            "LUNIDEX_HEAP_SAMPLER_EXPIRES_AT",
            "LUNIDEX_HEAP_SAMPLER_RUN_ID",
        }:
            values[name] = value

    current_time = int(time.time()) if now is None else now
    enabled = values.get("LUNIDEX_HEAP_SAMPLER_DIAGNOSTIC") == "enabled"
    expiration = values.get("LUNIDEX_HEAP_SAMPLER_EXPIRES_AT", "")
    if not expiration:
        expiry_state = "missing"
    elif not expiration.isdigit():
        expiry_state = "invalid"
    else:
        expiry_state = "future" if int(expiration) > current_time else "expired"

    run_id_valid = bool(re.fullmatch(r"[0-9]+-[0-9]+", values.get("LUNIDEX_HEAP_SAMPLER_RUN_ID", "")))
    window_active = (
        values.get("NODE_ENV") == "production"
        and enabled
        and expiry_state == "future"
        and run_id_valid
    )
    return {
        "enabled": str(enabled).lower(),
        "expiry_state": expiry_state,
        "run_id_valid": str(run_id_valid).lower(),
        "configured_window_active": str(window_active).lower(),
    }


def heap_sampler_summary_seen(log_text: str) -> bool:
    return any(
        re.search(r"(?:^|\s)LUNIDEX_HEAP_SAMPLE_SUMMARY_[0-9]+-[0-9]+=", line)
        for line in log_text.splitlines()
    )


def summarize_route_family_diagnostics(log_text: str, expected_run_id: str) -> Counter[str]:
    """Count only allowlisted events for one validated diagnostic run id."""
    counts: Counter[str] = Counter()
    if not re.fullmatch(r"[0-9]+-[0-9]+", expected_run_id):
        return counts

    for line in log_text.splitlines():
        marker_index = line.find(ROUTE_DIAGNOSTIC_PREFIX)
        if marker_index < 0:
            continue
        fields = line[marker_index:].split()
        if len(fields) != 4 or fields[0] != ROUTE_DIAGNOSTIC_PREFIX:
            continue
        run_name, run_separator, run_id = fields[1].partition("=")
        family_name, family_separator, family = fields[2].partition("=")
        method_name, method_separator, method = fields[3].partition("=")
        if (
            run_name == "run"
            and run_separator
            and run_id == expected_run_id
            and family_name == "family"
            and family_separator
            and family in ROUTE_DIAGNOSTIC_FAMILIES
            and method_name == "method"
            and method_separator
            and method in ROUTE_DIAGNOSTIC_METHODS
        ):
            counts[family] += 1
    return counts


def route_family(uri: object) -> str:
    """Map a Caddy URI to a fixed family name without retaining its path."""
    if not isinstance(uri, str) or not uri.startswith("/"):
        return "unclassified"

    # Caddy's URI includes the query string. Remove it before classification;
    # route identifiers are used only transiently and never enter the result.
    path = uri.split("?", 1)[0].split("#", 1)[0]
    if path in STATIC_METADATA_PATHS:
        return "static_metadata"

    segments = [segment for segment in path.split("/") if segment]
    if not segments:
        return "unclassified"

    if segments[0] == "api":
        if len(segments) > 1 and segments[1] == "healthz":
            return "api_health"
        if len(segments) > 1 and segments[1] == "auth":
            return "api_auth"
        if len(segments) > 1 and segments[1] == "cron":
            return "api_cron"
        return "api_other"

    if segments[0] not in LOCALES:
        return "unclassified"
    if len(segments) == 1:
        return "localized_home"
    if segments[1] == "tcg":
        if len(segments) == 2:
            return "localized_tcg_home"
        return LOCALIZED_TCG_ROUTE_FAMILIES.get(segments[2], "localized_tcg_other")
    return LOCALIZED_ROUTE_FAMILIES.get(segments[1], "localized_other")


def _caddy_status_class(status: object) -> str | None:
    if type(status) is not int or not (100 <= status <= 599):
        return None
    if 200 <= status < 300:
        return "2xx"
    if 300 <= status < 400:
        return "3xx"
    if 400 <= status < 500:
        return "4xx"
    if 500 <= status < 600:
        return "5xx"
    return "other"


def summarize_caddy_access_details(
    text: str, *, min_ts: float | None = None
) -> tuple[bool, Counter[str], Counter[str]]:
    """Return access-log presence, allowlisted route-family counts, and status-class counts."""
    counts: Counter[str] = Counter()
    status_counts: Counter[str] = Counter()
    found_access_log = False
    for line in text.splitlines():
        try:
            event = json.loads(line)
        except (json.JSONDecodeError, TypeError):
            continue
        if not isinstance(event, dict):
            continue
        logger = event.get("logger")
        msg = event.get("msg")
        request = event.get("request")
        has_access_logger = isinstance(logger, str) and logger.startswith(ACCESS_LOG_PREFIX)
        if isinstance(request, dict):
            is_access = has_access_logger or msg == "handled request"
        else:
            is_access = has_access_logger or (
                msg == "handled request" and isinstance(event.get("route_family"), str)
            )
        if not is_access:
            continue
        if min_ts is not None:
            ts = event.get("ts")
            if type(ts) not in (int, float) or not math.isfinite(ts) or ts < min_ts:
                continue
        found_access_log = True
        raw_family = event.get("route_family")
        if isinstance(raw_family, str) and raw_family in CADDY_ANONYMIZED_ROUTE_FAMILIES:
            family = raw_family
        elif isinstance(request, dict):
            family = route_family(request.get("uri"))
        else:
            family = "unclassified"
        counts[family] += 1
        status_class = _caddy_status_class(event.get("status"))
        if status_class is not None:
            status_counts[status_class] += 1
    return found_access_log, counts, status_counts


def summarize_caddy_access_logs(
    text: str, *, min_ts: float | None = None
) -> tuple[bool, Counter[str]]:
    """Return access-log presence and route-family counts only."""
    found_access_log, counts, _ = summarize_caddy_access_details(text, min_ts=min_ts)
    return found_access_log, counts


def run_command(arguments: Sequence[str], timeout: int = 15) -> str | None:
    try:
        result = subprocess.run(
            arguments,
            check=False,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=timeout,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return result.stdout if result.returncode == 0 else None


def read_file(path: Path) -> str | None:
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeError):
        return None


def emit(name: str, value: object) -> None:
    print(f"{name}={value}")


def report_disk_resources() -> None:
    """Report root free space and Docker reclaimable totals without printing raw output."""
    print("--- Root and Docker disk storage (read-only aggregates) ---")
    df_output = run_command(["df", "-Pk", "/"])
    root_free_kib = parse_root_disk_free_kib(df_output or "")
    emit("root_fs_free_available", str(root_free_kib is not None).lower())
    emit("root_fs_free_kib", root_free_kib if root_free_kib is not None else "unavailable")
    emit(
        "root_fs_free_bytes",
        root_free_kib * 1_024 if root_free_kib is not None else "unavailable",
    )

    docker_df_output = run_command(
        ["docker", "system", "df", "--format", "json"]
    )
    docker_usage = parse_docker_system_df(docker_df_output or "")
    emit("docker_system_df_available", str(docker_df_output is not None).lower())
    for category in ("images", "containers", "local_volumes", "build_cache"):
        values = docker_usage.get(category)
        emit(f"docker_system_df_{category}_available", str(values is not None).lower())
        for metric in (
            "total_count",
            "active_count",
            "size_bytes_estimate",
            "reclaimable_bytes_estimate",
        ):
            emit(
                f"docker_system_df_{category}_{metric}",
                values.get(metric, "unavailable") if values is not None else "unavailable",
            )

    dangling_output = run_command(
        [
            "docker",
            "image",
            "ls",
            "--filter",
            "dangling=true",
            "--format",
            "{{.ID}}|{{.Size}}",
        ]
    )
    emit("docker_dangling_images_available", str(dangling_output is not None).lower())
    if dangling_output is None:
        emit("docker_dangling_images_count", "unavailable")
        emit("docker_dangling_images_size_bytes_estimate", "unavailable")
        return

    dangling = parse_dangling_images(dangling_output)
    emit("docker_dangling_images_count", dangling["count"])
    size_bytes = dangling["size_bytes_estimate"]
    emit(
        "docker_dangling_images_size_bytes_estimate",
        size_bytes if size_bytes is not None else "unavailable",
    )


def container_details() -> tuple[str, int] | None:
    details = run_command(
        ["docker", "inspect", "--format", "{{.Id}} {{.State.Pid}}", APP_CONTAINER]
    )
    if not details:
        return None
    fields = details.strip().split()
    if len(fields) != 2 or not re.fullmatch(r"[a-f0-9]{64}", fields[0]) or not fields[1].isdigit():
        return None
    pid = int(fields[1])
    return (fields[0], pid) if pid > 0 else None


def container_cgroup_directory(container_id: str, host_pid: int) -> Path | None:
    cgroup_text = read_file(Path("/proc") / str(host_pid) / "cgroup")
    if cgroup_text is None:
        return None
    relative_path = next(
        (line.split("::", 1)[1] for line in cgroup_text.splitlines() if line.startswith("0::")),
        None,
    )
    container_component = re.compile(
        rf"(?:^|/)(?:docker-)?{re.escape(container_id)}(?:\.scope)?(?:/|$)"
    )
    if not relative_path or not container_component.search(relative_path):
        return None

    cgroup_root = Path("/sys/fs/cgroup")
    try:
        root_resolved = cgroup_root.resolve(strict=True)
        candidate = (cgroup_root / relative_path.lstrip("/")).resolve(strict=True)
        if not candidate.is_relative_to(root_resolved) or not candidate.is_dir():
            return None
    except OSError:
        return None
    return candidate


def report_host_memory_and_pressure() -> None:
    print("--- Host memory availability, swap, and PSI ---")
    meminfo = parse_meminfo(read_file(Path("/proc/meminfo")) or "")
    for source, output in (
        ("MemAvailable", "host_mem_available_bytes"),
        ("SwapTotal", "host_swap_total_bytes"),
        ("SwapFree", "host_swap_free_bytes"),
    ):
        emit(output, meminfo.get(source, "unavailable"))
    for resource in PSI_RESOURCES:
        parsed = parse_pressure(read_file(Path("/proc/pressure") / resource) or "")
        for level in PSI_LEVELS:
            for key in PSI_VALUE_KEYS:
                emit(
                    f"host_psi_{resource}_{level}_{key}",
                    parsed.get(f"{level}_{key}", "unavailable"),
                )


def report_docker_container_inventory() -> None:
    print("--- Docker container inventory (names and states only) ---")
    inventory_text = run_command(
        ["docker", "ps", "-a", "--format", "{{.Names}}|{{.State}}"]
    )
    if inventory_text is None:
        emit("docker_container_inventory_available", "false")
        return
    inventory = parse_docker_container_inventory(inventory_text)
    emit("docker_container_inventory_available", "true")
    emit("docker_container_inventory_count", len(inventory))
    for index, (name, state) in enumerate(inventory[:64], start=1):
        emit(f"docker_container_{index}_name", name)
        emit(f"docker_container_{index}_state", state)
    emit("docker_container_inventory_truncated", str(len(inventory) > 64).lower())


def report_docker_container_resources() -> None:
    print("--- Docker container CPU and memory (read-only point-in-time stats) ---")
    stats_text = run_command(
        [
            "docker",
            "stats",
            "--no-stream",
            "--format",
            "{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}|{{.MemPerc}}",
        ]
    )
    if stats_text is None:
        emit("docker_container_resource_inventory_available", "false")
        return
    summaries = parse_docker_container_stats(stats_text)
    emit("docker_container_resource_inventory_available", "true")
    emit("docker_container_resource_count", len(summaries))
    for index, (name, cpu_pct, memory_used, memory_limit, memory_pct) in enumerate(
        summaries[:32], start=1
    ):
        prefix = f"docker_container_resource_{index}"
        emit(f"{prefix}_name", name)
        emit(f"{prefix}_cpu_pct", cpu_pct)
        emit(f"{prefix}_memory_used_bytes", memory_used)
        emit(f"{prefix}_memory_limit_bytes", memory_limit)
        emit(f"{prefix}_memory_percent", memory_pct)
    emit("docker_container_resource_truncated", str(len(summaries) > 32).lower())


def report_running_host_services() -> None:
    print("--- Running system services and resource counters ---")
    services_text = run_command(
        [
            "systemctl",
            "list-units",
            "--type=service",
            "--state=running",
            "--no-legend",
            "--no-pager",
        ]
    )
    if services_text is None:
        emit("host_service_inventory_available", "false")
        return
    services = parse_running_services(services_text)
    emit("host_service_inventory_available", "true")
    emit("host_service_inventory_count", len(services))
    for index, service in enumerate(services[:64], start=1):
        emit(f"host_service_{index}_name", service)
    emit("host_service_inventory_truncated", str(len(services) > 64).lower())
    resource_services = services[:HOST_SERVICE_RESOURCE_LIMIT]
    if not resource_services:
        emit("host_service_resource_inventory_available", "true")
        emit("host_service_resource_count", 0)
        emit("host_service_resource_truncated", "false")
        return
    resource_text = run_command(
        [
            "systemctl",
            "show",
            "--no-pager",
            "--property=Id",
            "--property=CPUUsageNSec",
            "--property=MemoryCurrent",
            *resource_services,
        ],
        timeout=30,
    )
    if resource_text is None:
        emit("host_service_resource_inventory_available", "false")
        return
    summaries = parse_host_service_resources(resource_text, resource_services)
    emit("host_service_resource_inventory_available", "true")
    emit("host_service_resource_count", len(summaries))
    for index, (service, cpu_ns, memory_current) in enumerate(summaries, start=1):
        prefix = f"host_service_resource_{index}"
        emit(f"{prefix}_name", service)
        emit(f"{prefix}_cpu_ns", cpu_ns)
        emit(f"{prefix}_memory_current_bytes", memory_current)
    emit("host_service_resource_truncated", str(len(services) > HOST_SERVICE_RESOURCE_LIMIT).lower())


def report_cgroup_memory(cgroup_directory: Path | None) -> None:
    print("--- Production app cgroup memory ---")
    if cgroup_directory is None:
        emit("app_cgroup_memory_available", "false")
        emit("app_cgroup_identity_path", "unavailable")
        emit("app_cgroup_identity_inode", "unavailable")
        for label in ("current", "peak"):
            emit(f"app_cgroup_memory_{label}_bytes", "unavailable")
        emit("app_cgroup_memory_max_bytes", "unavailable")
        for key in CGROUP_EVENT_KEYS:
            emit(f"app_cgroup_memory_event_{key}", "unavailable")
            emit(f"app_cgroup_memory_event_local_{key}", "unavailable")
        for key in CGROUP_STAT_KEYS:
            suffix = "bytes" if key in CGROUP_STAT_BYTE_KEYS else "count"
            emit(f"app_cgroup_memory_stat_{key}_{suffix}", "unavailable")
        for resource in PSI_RESOURCES:
            for level in PSI_LEVELS:
                for key in PSI_VALUE_KEYS:
                    emit(f"app_cgroup_psi_{resource}_{level}_{key}", "unavailable")
        return

    emit("app_cgroup_memory_available", "true")
    cgroup_root = Path("/sys/fs/cgroup")
    try:
        relative_path = "/" + cgroup_directory.relative_to(cgroup_root.resolve(strict=True)).as_posix()
        safe_path = sanitize_cgroup_path(relative_path)
        inode = cgroup_directory.stat().st_ino
    except (OSError, ValueError):
        safe_path = None
        inode = None
    emit("app_cgroup_identity_path", safe_path if safe_path is not None else "unavailable")
    emit(
        "app_cgroup_identity_inode",
        inode if type(inode) is int and inode > 0 else "unavailable",
    )

    for filename, label in (("memory.current", "current"), ("memory.peak", "peak")):
        content = read_file(cgroup_directory / filename)
        value = content.strip() if content and content.strip().isdigit() else "unavailable"
        emit(f"app_cgroup_memory_{label}_bytes", value)

    emit(
        "app_cgroup_memory_max_bytes",
        parse_cgroup_memory_limit(read_file(cgroup_directory / "memory.max")),
    )

    events_text = read_file(cgroup_directory / "memory.events")
    events = parse_numeric_pairs(events_text or "", CGROUP_EVENT_KEYS)
    for key in CGROUP_EVENT_KEYS:
        emit(f"app_cgroup_memory_event_{key}", events.get(key, "unavailable"))

    local_events_text = read_file(cgroup_directory / "memory.events.local")
    local_events = parse_numeric_pairs(local_events_text or "", CGROUP_EVENT_KEYS)
    for key in CGROUP_EVENT_KEYS:
        emit(f"app_cgroup_memory_event_local_{key}", local_events.get(key, "unavailable"))

    stat_text = read_file(cgroup_directory / "memory.stat")
    stats = parse_numeric_pairs(stat_text or "", CGROUP_STAT_KEYS)
    for key in CGROUP_STAT_KEYS:
        suffix = "bytes" if key in CGROUP_STAT_BYTE_KEYS else "count"
        emit(f"app_cgroup_memory_stat_{key}_{suffix}", stats.get(key, "unavailable"))

    for resource in PSI_RESOURCES:
        parsed = parse_pressure(read_file(cgroup_directory / f"{resource}.pressure") or "")
        for level in PSI_LEVELS:
            for key in PSI_VALUE_KEYS:
                emit(
                    f"app_cgroup_psi_{resource}_{level}_{key}",
                    parsed.get(f"{level}_{key}", "unavailable"),
                )


def parse_host_node_processes(process_table: str) -> list[tuple[int, str, int]]:
    matching_processes: list[tuple[int, str, int]] = []
    for line in process_table.splitlines()[1:]:
        fields = line.split(maxsplit=3)
        if len(fields) < 4 or not fields[0].isdigit() or not fields[2].isdigit():
            continue
        command = fields[3].strip()
        is_node_process = command == "node" or command == "next-server" or command.startswith(
            "next-server (v"
        )
        if not is_node_process:
            continue
        cpu = fields[1]
        if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", cpu):
            continue
        matching_processes.append((int(fields[0]), cpu, int(fields[2])))
    return matching_processes


def report_container_processes() -> None:
    print("--- Production app host process CPU / RSS ---")
    process_table = run_command(
        ["docker", "top", APP_CONTAINER, "-eo", "pid,pcpu,rss,comm"]
    )
    matching_processes = parse_host_node_processes(process_table or "")
    if not matching_processes:
        emit("app_host_runtime_processes", "unavailable")
        return
    for index, (pid, cpu, rss) in enumerate(matching_processes[:4], start=1):
        prefix = f"app_host_runtime_{index}"
        emit(f"{prefix}_pid", pid)
        emit(f"{prefix}_cpu_pct", cpu)
        emit(f"{prefix}_ps_rss_kib", rss)
        proc_text = read_file(Path("/proc") / str(pid) / "status")
        proc_status = parse_proc_status(proc_text or "")
        for key in ("VmRSS", "VmHWM", "RssAnon"):
            value = proc_status.get(key)
            emit(f"{prefix}_{key.lower()}_kib", value if value is not None else "unavailable")


def report_heap_sampler(expected_run_id: str) -> None:
    print("--- Optional exact-run Node heap memory counters ---")

    def report_unavailable_heap_memory() -> None:
        for key in NODE_HEAP_MEMORY_KEYS:
            emit(f"app_node_heap_{key.lower()}_bytes", "unavailable")

    if not re.fullmatch(r"[0-9]+-[0-9]+", expected_run_id):
        emit("heap_sampler_log_available", "false")
        emit("route_family_diagnostic_log_available", "false")
        report_unavailable_heap_memory()
        return
    app_log_text = run_command(
        ["docker", "logs", "--since", "6h", "--tail", "5000", APP_CONTAINER]
    )
    emit("heap_sampler_log_available", str(app_log_text is not None).lower())
    if app_log_text is None:
        emit("route_family_diagnostic_log_available", "false")
        report_unavailable_heap_memory()
    else:
        route_counts = summarize_route_family_diagnostics(app_log_text, expected_run_id)
        emit("route_family_diagnostic_log_available", str(bool(route_counts)).lower())
        emit("app_route_family_diagnostic_event_count", sum(route_counts.values()))
        for family in sorted(route_counts):
            emit(f"app_route_family_{family}_count", route_counts[family])
        heap_memory = parse_heap_sample_memory(app_log_text, expected_run_id)
        for key in NODE_HEAP_MEMORY_KEYS:
            emit(
                f"app_node_heap_{key.lower()}_bytes",
                heap_memory.get(key, "unavailable"),
            )


def report_caddy_access_logs() -> None:
    print("--- Caddy access logs (route-family counts only) ---")
    file_text = run_command(
        ["docker", "exec", CADDY_CONTAINER, "tail", "-n", "5000", "/data/lunidex-access.json"]
    )
    available = False
    counts: Counter[str] = Counter()
    status_counts: Counter[str] = Counter()
    if file_text is not None:
        available, counts, status_counts = summarize_caddy_access_details(
            file_text, min_ts=time.time() - 6 * 3600
        )

    docker_log_text: str | None = None
    if not available:
        docker_log_text = run_command(
            ["docker", "logs", "--since", "6h", "--tail", "5000", CADDY_CONTAINER]
        )
        if docker_log_text is not None:
            available, counts, status_counts = summarize_caddy_access_details(
                docker_log_text, min_ts=None
            )

    if file_text is None and docker_log_text is None:
        emit("caddy_access_logs_available", "false")
        emit("caddy_access_logs_reason", "container_unavailable_or_unreadable")
        return
    emit("caddy_access_logs_available", str(available).lower())
    if not available:
        emit("caddy_access_logs_reason", "no_access_events_in_recent_6h")
        return
    emit("caddy_access_logs_reason", "available")
    emit("caddy_access_log_request_count", sum(counts.values()))
    for family in sorted(counts):
        emit(f"caddy_route_family_{family}_count", counts[family])
    if status_counts:
        for status_class in CADDY_STATUS_CLASSES:
            count = status_counts.get(status_class, 0)
            if count > 0 or status_class == "5xx":
                emit(f"caddy_status_{status_class}_count", count)


def main() -> None:
    expected_run_id = os.environ.get("EXPECTED_HEAP_SAMPLE_RUN_ID", "")
    report_disk_resources()
    report_host_memory_and_pressure()
    report_docker_container_inventory()
    report_docker_container_resources()
    report_running_host_services()
    details = container_details()
    if details is None:
        print("--- Production app container diagnostics ---")
        emit("app_container_available", "false")
        emit("app_container_id", "unavailable")
        report_cgroup_memory(None)
        report_heap_sampler(expected_run_id)
        report_caddy_access_logs()
        return

    container_id, host_pid = details
    print("--- Production app container diagnostics ---")
    emit("app_container_available", "true")
    emit("app_container_id", container_id)
    report_cgroup_memory(container_cgroup_directory(container_id, host_pid))
    report_container_processes()
    report_heap_sampler(expected_run_id)
    report_caddy_access_logs()


if __name__ == "__main__":
    main()
