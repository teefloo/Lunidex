#!/usr/bin/env python3
"""Validate recent Caddy records without ever echoing their contents."""

import json
import math
import sys

ROUTES = {
    "account_api", "profile_api", "friends_api", "battle_room_api", "quiz_api",
    "user_state_api", "price_alerts_api", "collection_share_api", "showcase_api",
    "push_api", "analytics_api", "cron_tcg_sync_api", "cron_metrics_retention_api",
    "v1_sealed_api", "sealed_catalogue_api", "sealed_product_api", "sealed_private_api",
    "price_history_api", "neon_auth_api", "health_api", "sealed_market_page",
    "home_page", "public_profile_page", "sitemap_index", "sitemap_file", "other_api",
    "page", "unscoped",
}
METHODS = {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "OTHER"}
TRAFFIC = {"external_hermes", "automated", "unclassified"}
FORBIDDEN_KEYS = {
    "uri", "url", "host", "headers", "cookie", "cookies", "authorization",
    "remote_ip", "remote_port", "client_ip", "user_id", "body", "body_base64",
    "resp_headers", "tls", "size", "bytes_read",
}
ALLOWED_FIELDS = {
    "level", "ts", "logger", "msg", "duration", "status",
    "route_family", "http_method", "traffic_class",
}


def contains_forbidden(value: object) -> bool:
    if isinstance(value, dict):
        return any(key.lower() in FORBIDDEN_KEYS or contains_forbidden(child)
                   for key, child in value.items())
    if isinstance(value, list):
        return any(contains_forbidden(child) for child in value)
    return False


def reject_duplicate_keys(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError
        result[key] = value
    return result


def only_safe_fields(value: dict[str, object]) -> bool:
    return set(value).issubset(ALLOWED_FIELDS) and not contains_forbidden(value)


def main() -> int:
    try:
        lines = sys.stdin.buffer.readlines(10 * 16385 + 1)
        if not lines or len(lines) > 10:
            raise ValueError
        for raw in lines:
            if len(raw) > 16384:
                raise ValueError
            record = json.loads(raw, object_pairs_hook=reject_duplicate_keys)
            if not isinstance(record, dict) or not only_safe_fields(record):
                raise ValueError
            timestamp = record.get("ts")
            status = record.get("status")
            if (isinstance(timestamp, bool) or not isinstance(timestamp, (int, float))
                    or not math.isfinite(timestamp) or isinstance(status, bool)
                    or not isinstance(status, int) or status < 100 or status > 599):
                raise ValueError
            if (record.get("route_family") not in ROUTES
                    or record.get("http_method") not in METHODS
                    or record.get("traffic_class") not in TRAFFIC):
                raise ValueError
            if any(not isinstance(record.get(key), str) for key in ("level", "logger", "msg")):
                raise ValueError
            if (record["level"] != "info" or record["msg"] != "handled request"
                    or not str(record["logger"]).startswith("http.log.access.")):
                raise ValueError
            if "duration" in record and (isinstance(record["duration"], bool)
                    or not isinstance(record["duration"], (int, float))
                    or not math.isfinite(record["duration"]) or record["duration"] < 0):
                raise ValueError
    except (ValueError, TypeError, UnicodeDecodeError, json.JSONDecodeError, RecursionError):
        sys.stderr.write("Caddy access record privacy/schema validation failed.\n")
        return 78
    sys.stdout.write(f"Caddy access record validation passed; records={len(lines)}; privacy=ok.\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
