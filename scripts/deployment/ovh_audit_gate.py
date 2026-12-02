#!/usr/bin/env python3
"""Keep report rendering status separate from the OVH audit verdict gate."""

from __future__ import annotations

import os
import sys


def audit_gate_decision(report_result: str, inspect_result: str, verdict: str) -> tuple[bool, str]:
    if report_result != "success":
        return False, f"Audit report generation or validation failed (report job: {report_result})."
    if verdict == "GO":
        if inspect_result != "success":
            return False, f"Audit verdict was GO but inspection job ended as {inspect_result}."
        return True, "Audit gate: GO."
    if verdict in {"NO-GO", "INCOMPLETE"}:
        return False, f"Audit gate: {verdict} (inspection job: {inspect_result})."
    return False, "Audit report did not emit a recognized verdict."


def main() -> int:
    success, message = audit_gate_decision(
        os.environ.get("REPORT_RESULT", ""),
        os.environ.get("INSPECT_RESULT", ""),
        os.environ.get("AUDIT_VERDICT", ""),
    )
    if success:
        print(message)
        return 0
    print(f"::error::{message}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
