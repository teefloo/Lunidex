#!/usr/bin/env python3
"""Compare a connection URL's endpoint label without connecting or printing it."""

from __future__ import annotations

import os
import sys
from urllib.parse import urlsplit

EXPECTED_POSTGRES_ENDPOINT = "ep-small-sky-a2sibw01"


def endpoint_matches(raw_url: str) -> bool:
    try:
        parts = urlsplit(raw_url)
        host = parts.hostname
        # Accessing port also validates malformed numeric ports without revealing them.
        _port = parts.port
        if (
            parts.scheme not in {"postgres", "postgresql"}
            or not host
            or not parts.username
            or not parts.password
            or not parts.path.strip("/")
            or not host.lower().endswith(".neon.tech")
        ):
            return False
        label = host.rstrip(".").lower().split(".", 1)[0]
        return label.removesuffix("-pooler") == EXPECTED_POSTGRES_ENDPOINT
    except (ValueError, UnicodeError):
        return False


def main() -> int:
    matched = endpoint_matches(os.environ.get("NEON_DATABASE_URL", ""))
    print(f"endpoint_match={'true' if matched else 'false'}")
    return 0 if matched else 1


if __name__ == "__main__":
    raise SystemExit(main())
