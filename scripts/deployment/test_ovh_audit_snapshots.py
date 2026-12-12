import io
import json
import subprocess
import sys
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from audit_ovh_container_diagnostics import (
    CADDY_ANONYMIZED_ROUTE_FAMILIES,
    CADDY_STATUS_CLASSES,
    CGROUP_STAT_BYTE_KEYS,
    CGROUP_STAT_COUNTER_KEYS,
)

from ovh_audit_snapshots import (
    SNAPSHOT_PREFIX,
    build_snapshot,
    extract_snapshot_from_logs,
    format_diagnostic_metrics,
    find_snapshot_in_log_text,
    parse_snapshot_line,
    sanitize_diagnostic_output,
    sanitize_diagnostic_metrics,
    validate_workflow_run_metadata,
)


class OvhAuditSnapshotTests(unittest.TestCase):
    def setUp(self):
        self.container_id = "a" * 64
        self.cgroup_path = f"/system.slice/docker-{self.container_id}.scope"
        self.metrics = {
            "app_container_id": self.container_id,
            "app_cgroup_identity_path": self.cgroup_path,
            "app_cgroup_identity_inode": "123456",
            "app_cgroup_memory_current_bytes": "754720768",
            "app_cgroup_memory_stat_anon_bytes": "567111680",
            "host_mem_available_bytes": "2791728742",
            "app_cgroup_memory_stat_kernel_stack_bytes": "1048576",
            "docker_container_resource_1_name": "lunidex-caddy",
            "docker_container_resource_1_cpu_pct": "0.25",
            "docker_container_resource_1_memory_used_bytes": "41943040",
            "docker_container_resource_1_memory_limit_bytes": "268435456",
            "docker_container_resource_1_memory_percent": "15.62",
            "host_service_resource_1_name": "docker.service",
            "host_service_resource_1_cpu_ns": "9400000",
            "host_service_resource_1_memory_current_bytes": "73400320",
            "docker_container_1_name": "private-service-name",
            "app_route_family_localized_pokemon_count": "99",
        }

    def _line(self, *, run_id="12345", phase="t0", overrides=None):
        snapshot = build_snapshot(
            run_id=run_id,
            phase=phase,
            captured_at="2026-12-01T10:00:00Z",
            diagnostic_metrics=self.metrics,
        )
        if overrides:
            snapshot.update(overrides)
        return SNAPSHOT_PREFIX + json.dumps(snapshot, separators=(",", ":"))

    def test_snapshot_contains_only_allowlisted_identity_and_numeric_memory_metrics(self):
        line = self._line()
        snapshot = parse_snapshot_line(line, expected_run_id="12345", expected_phase="t0")

        self.assertIsNotNone(snapshot)
        self.assertEqual(snapshot["container_id"], self.container_id)
        self.assertEqual(snapshot["cgroup_identity_path"], self.cgroup_path)
        self.assertEqual(snapshot["metrics"]["app_cgroup_memory_current_bytes"], "754720768")
        self.assertEqual(snapshot["metrics"]["app_cgroup_memory_stat_kernel_stack_bytes"], "1048576")
        self.assertEqual(snapshot["metrics"]["docker_container_resource_1_memory_used_bytes"], "41943040")
        self.assertEqual(snapshot["metrics"]["host_service_resource_1_cpu_ns"], "9400000")
        serialized = json.dumps(snapshot)
        self.assertNotIn("private-service-name", serialized)
        self.assertNotIn("docker.service", serialized)
        self.assertNotIn("_name", serialized)
        self.assertIn("app_route_family_localized_pokemon_count", serialized)

    def test_snapshot_can_compare_every_allowlisted_cgroup_memory_stat_counter(self):
        byte_metrics = {
            f"app_cgroup_memory_stat_{key}_bytes": str(index)
            for index, key in enumerate(CGROUP_STAT_BYTE_KEYS, 1)
        }
        counter_metrics = {
            f"app_cgroup_memory_stat_{key}_count": str(index)
            for index, key in enumerate(CGROUP_STAT_COUNTER_KEYS, len(byte_metrics) + 1)
        }
        metrics = {
            **self.metrics,
            **byte_metrics,
            **counter_metrics,
        }
        snapshot = build_snapshot(
            run_id="12345",
            phase="t0",
            captured_at="2026-12-01T10:00:00Z",
            diagnostic_metrics=metrics,
        )

        self.assertIsNotNone(snapshot)
        self.assertEqual(
            set(snapshot["metrics"]) & (set(byte_metrics) | set(counter_metrics)),
            set(byte_metrics) | set(counter_metrics),
        )

    def test_snapshot_drops_dynamic_labels_and_non_numeric_resource_values(self):
        snapshot = build_snapshot(
            run_id="12345",
            phase="t0",
            captured_at="2026-12-01T10:00:00Z",
            diagnostic_metrics={
                **self.metrics,
                "host_service_resource_1_name": "private.service;echo injected",
                "host_service_resource_1_cpu_ns": "9400000\nRAW_MARKER=private@example.com",
                "docker_container_resource_1_name": "container-private-label",
            },
        )
        self.assertIsNotNone(snapshot)
        serialized = json.dumps(snapshot)
        self.assertNotIn("private.service", serialized)
        self.assertNotIn("container-private-label", serialized)
        self.assertNotIn("RAW_MARKER", serialized)
        self.assertNotIn("private@example.com", serialized)
        self.assertNotIn("_name", serialized)
        self.assertEqual(snapshot["metrics"]["docker_container_resource_1_cpu_pct"], "0.25")
        self.assertNotIn("host_service_resource_1_cpu_ns", snapshot["metrics"])

    def test_sanitized_actions_output_keeps_only_fixed_keys_safe_values_and_resource_slots(self):
        container_id = self.container_id
        raw_output = "\n".join(
            [
                "--- remote diagnostic section label ---",
                f"app_container_id={container_id}",
                f"app_cgroup_identity_path={self.cgroup_path}",
                "app_cgroup_identity_inode=123456",
                "app_cgroup_memory_current_bytes=754720768",
                "app_cgroup_memory_stat_anon_bytes=567111680",
                "docker_container_resource_1_name=private-container-marker",
                "docker_container_resource_1_cpu_pct=0.25",
                "docker_container_resource_1_memory_used_bytes=41943040",
                "host_service_resource_1_name=private-service-marker.service",
                "host_service_resource_1_cpu_ns=9400000",
                "host_service_resource_1_memory_current_bytes=73400320",
                "docker_container_resource_33_cpu_pct=99.0",
                "host_service_resource_99_memory_current_bytes=99999999",
                "docker_container_1_name=container-inventory-private-marker",
                "host_service_1_name=service-inventory-private-marker.service",
                "caddy_route_family_private-route-marker_count=18",
                "caddy_route_family_public_profile_page_count=12",
                "caddy_status_2xx_count=11",
                "caddy_status_5xx_count=1",
                "caddy_status_9xx_count=99",
                "caddy_status_5xx_count_extra=secret",
                "host_mem_available_bytes=/srv/private-marker",
                "app_unknown_private_marker=raw-log-marker private@example.com",
            ]
        )
        sanitized = sanitize_diagnostic_output(raw_output)
        emitted = format_diagnostic_metrics(sanitized)

        self.assertIn(f"app_container_id={container_id}", emitted)
        self.assertIn(f"app_cgroup_identity_path={self.cgroup_path}", emitted)
        self.assertIn("app_cgroup_memory_current_bytes=754720768", emitted)
        self.assertIn("docker_container_resource_1_cpu_pct=0.25", emitted)
        self.assertIn("host_service_resource_1_cpu_ns=9400000", emitted)
        self.assertIn("caddy_route_family_public_profile_page_count=12", emitted)
        self.assertIn("caddy_status_2xx_count=11", emitted)
        self.assertIn("caddy_status_5xx_count=1", emitted)
        self.assertNotIn("caddy_status_9xx_count", emitted)
        self.assertNotIn("caddy_status_5xx_count_extra", emitted)
        self.assertNotIn("docker_container_resource_33_", emitted)
        self.assertNotIn("host_service_resource_99_", emitted)
        for marker in (
            "private-container-marker",
            "private-service-marker",
            "container-inventory-private-marker",
            "service-inventory-private-marker",
            "private-route-marker",
            "/srv/private-marker",
            "raw-log-marker",
            "private@example.com",
            "_name",
        ):
            self.assertNotIn(marker, emitted)

        snapshot = build_snapshot(
            run_id="12345",
            phase="t0",
            captured_at="2026-12-01T10:00:00Z",
            diagnostic_metrics=sanitized,
        )
        snapshot_text = json.dumps(snapshot)
        self.assertNotIn("private-container-marker", snapshot_text)
        self.assertNotIn("private-service-marker", snapshot_text)
        self.assertNotIn("raw-log-marker", snapshot_text)
        self.assertIn("docker_container_resource_1_memory_used_bytes", snapshot_text)
        self.assertIn("host_service_resource_1_cpu_ns", snapshot_text)

    def test_sanitize_keeps_all_caddy_anonymized_route_families_and_status_classes(self):
        lines = [
            f"caddy_route_family_{family}_count=3"
            for family in sorted(CADDY_ANONYMIZED_ROUTE_FAMILIES)
        ] + [
            f"caddy_status_{status_class}_count=2"
            for status_class in CADDY_STATUS_CLASSES
        ] + [
            "caddy_route_family_arbitrary_unlisted_count=99",
            "caddy_route_family_home_page_count=not-a-number",
            "caddy_status_5xx_count=secret-value",
        ]
        sanitized = sanitize_diagnostic_output("\n".join(lines))
        for family in CADDY_ANONYMIZED_ROUTE_FAMILIES:
            key = f"caddy_route_family_{family}_count"
            if family == "home_page":
                self.assertNotIn(key, sanitized)
            else:
                self.assertEqual(sanitized[key], "3")
        for status_class in CADDY_STATUS_CLASSES:
            key = f"caddy_status_{status_class}_count"
            if status_class == "5xx":
                self.assertNotIn(key, sanitized)
            else:
                self.assertEqual(sanitized[key], "2")
        self.assertNotIn("caddy_route_family_arbitrary_unlisted_count", sanitized)
        self.assertNotIn("secret-value", json.dumps(sanitized))

    def test_invalid_or_conflicting_cgroup_paths_are_never_emitted(self):
        invalid_path_metrics = sanitize_diagnostic_output(
            "\n".join(
                [
                    f"app_container_id={self.container_id}",
                    "app_cgroup_identity_path=/system.slice/private-unit.scope",
                    "app_cgroup_identity_inode=123456",
                ]
            )
        )
        self.assertEqual(invalid_path_metrics["app_cgroup_identity_path"], "unavailable")
        self.assertNotIn("private-unit", format_diagnostic_metrics(invalid_path_metrics))

        conflicting_path_metrics = sanitize_diagnostic_output(
            "\n".join(
                [
                    f"app_container_id={self.container_id}",
                    f"app_cgroup_identity_path={self.cgroup_path}",
                    "app_cgroup_identity_path=/tmp/raw-path-marker",
                    "app_cgroup_identity_inode=123456",
                ]
            )
        )
        self.assertEqual(conflicting_path_metrics["app_cgroup_identity_path"], "unavailable")
        self.assertNotIn("raw-path-marker", format_diagnostic_metrics(conflicting_path_metrics))

    def test_missing_identity_stays_missing_for_report_fallback_and_serializes_as_unavailable(self):
        metrics = {"app_cgroup_memory_current_bytes": "754720768"}
        sanitized = sanitize_diagnostic_metrics(metrics)
        self.assertNotIn("app_container_id", sanitized)
        self.assertNotIn("app_cgroup_identity_path", sanitized)
        self.assertNotIn("app_cgroup_identity_inode", sanitized)

        snapshot = build_snapshot(
            run_id="12345",
            phase="t0",
            captured_at="2026-12-01T10:00:00Z",
            diagnostic_metrics=metrics,
        )
        self.assertIsNotNone(snapshot)
        self.assertEqual(snapshot["container_id"], "unavailable")
        self.assertEqual(snapshot["cgroup_identity_path"], "unavailable")
        self.assertEqual(snapshot["cgroup_identity_inode"], "unavailable")

    def test_sanitize_format_and_emit_cli_never_write_injected_labels_or_raw_markers(self):
        raw_output = "\n".join(
            [
                f"app_container_id={self.container_id}",
                f"app_cgroup_identity_path={self.cgroup_path}",
                "app_cgroup_identity_inode=123456",
                "docker_container_resource_1_name=cli-private-container",
                "docker_container_resource_1_memory_used_bytes=41943040",
                "host_service_resource_1_name=cli-private-service.service",
                "host_service_resource_1_cpu_ns=9400000",
                "app_unknown_marker=cli-raw-log-marker /private/data",
            ]
        )
        helper = Path(__file__).with_name("ovh_audit_snapshots.py")

        sanitized_result = subprocess.run(
            [sys.executable, str(helper), "sanitize"],
            input=raw_output,
            text=True,
            capture_output=True,
            check=True,
        )
        sanitized = json.loads(sanitized_result.stdout)
        self.assertNotIn("docker_container_resource_1_name", sanitized)
        self.assertNotIn("host_service_resource_1_name", sanitized)
        self.assertEqual(sanitized["docker_container_resource_1_memory_used_bytes"], "41943040")

        formatted_result = subprocess.run(
            [sys.executable, str(helper), "format"],
            input=json.dumps(sanitized),
            text=True,
            capture_output=True,
            check=True,
        )
        for marker in ("cli-private-container", "cli-private-service", "cli-raw-log-marker", "/private/data"):
            self.assertNotIn(marker, formatted_result.stdout)

        snapshot_result = subprocess.run(
            [
                sys.executable,
                str(helper),
                "emit",
                "--run-id",
                "12345",
                "--phase",
                "t0",
                "--captured-at",
                "2026-12-01T10:00:00Z",
            ],
            input=json.dumps(sanitized),
            text=True,
            capture_output=True,
            check=True,
        )
        for marker in ("cli-private-container", "cli-private-service", "cli-raw-log-marker", "/private/data"):
            self.assertNotIn(marker, snapshot_result.stdout)
        snapshot = parse_snapshot_line(
            snapshot_result.stdout.strip(),
            expected_run_id="12345",
            expected_phase="t0",
        )
        self.assertIsNotNone(snapshot)
        self.assertEqual(snapshot["metrics"]["docker_container_resource_1_memory_used_bytes"], "41943040")
        self.assertEqual(snapshot["metrics"]["host_service_resource_1_cpu_ns"], "9400000")

    def test_snapshot_parser_rejects_wrong_run_phase_and_injected_values(self):
        line = self._line()
        self.assertIsNone(parse_snapshot_line(line, expected_run_id="12346", expected_phase="t0"))
        self.assertIsNone(parse_snapshot_line(line, expected_run_id="12345", expected_phase="t24"))
        self.assertIsNone(parse_snapshot_line(line, expected_run_id="12345;echo", expected_phase="t0"))

        unsafe_snapshot = build_snapshot(
            run_id="12345",
            phase="t0",
            captured_at="2026-12-01T10:00:00Z",
            diagnostic_metrics={
                **self.metrics,
                "app_cgroup_memory_current_bytes": "754720768\nsecret=true",
            },
        )
        self.assertIsNotNone(unsafe_snapshot)
        self.assertNotIn("app_cgroup_memory_current_bytes", unsafe_snapshot["metrics"])
        self.assertNotIn("secret=true", json.dumps(unsafe_snapshot))

    def test_emit_cli_writes_the_snapshot_prefix_before_json(self):
        helper = Path(__file__).with_name("ovh_audit_snapshots.py")
        result = subprocess.run(
            [
                sys.executable,
                str(helper),
                "emit",
                "--run-id",
                "12345",
                "--phase",
                "t0",
                "--captured-at",
                "2026-12-01T10:00:00Z",
            ],
            input=json.dumps(self.metrics),
            text=True,
            capture_output=True,
            check=True,
        )

        self.assertTrue(result.stdout.startswith(SNAPSHOT_PREFIX))
        self.assertEqual(result.stdout.count(SNAPSHOT_PREFIX), 1)
        snapshot = parse_snapshot_line(
            result.stdout.strip(), expected_run_id="12345", expected_phase="t0"
        )
        self.assertIsNotNone(snapshot)

    def test_timestamped_prefixed_snapshot_line_is_extracted(self):
        timestamped_line = "2026-12-01T10:00:00.1234567Z " + self._line()

        snapshot = find_snapshot_in_log_text(
            "2026-12-01T09:59:59Z step metadata\n" + timestamped_line,
            expected_run_id="12345",
            expected_phase="t0",
        )

        self.assertIsNotNone(snapshot)
        self.assertEqual(snapshot["run_id"], "12345")
        self.assertEqual(snapshot["phase"], "t0")

    def test_timestamped_legacy_bare_json_is_accepted_only_after_exact_validation(self):
        snapshot = build_snapshot(
            run_id="12345",
            phase="t0",
            captured_at="2026-12-01T10:00:00Z",
            diagnostic_metrics=self.metrics,
        )
        timestamp = "2026-12-01T10:00:00.1234567Z "
        legacy_line = timestamp + json.dumps(snapshot, separators=(",", ":"))

        recovered = find_snapshot_in_log_text(
            legacy_line,
            expected_run_id="12345",
            expected_phase="t0",
        )
        self.assertEqual(recovered, snapshot)
        legacy_archive = io.BytesIO()
        with zipfile.ZipFile(legacy_archive, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("inspect.txt", legacy_line + "\n")
        self.assertEqual(
            extract_snapshot_from_logs(
                legacy_archive.getvalue(),
                expected_run_id="12345",
                expected_phase="t0",
            ),
            snapshot,
        )
        self.assertIsNone(
            parse_snapshot_line(
                legacy_line,
                expected_run_id="12346",
                expected_phase="t0",
            )
        )
        self.assertIsNone(
            parse_snapshot_line(
                legacy_line,
                expected_run_id="12345",
                expected_phase="t24",
            )
        )

        injected = {**snapshot, "private_marker": "must-not-be-accepted"}
        injected_line = timestamp + json.dumps(injected, separators=(",", ":"))
        self.assertIsNone(
            parse_snapshot_line(
                injected_line,
                expected_run_id="12345",
                expected_phase="t0",
            )
        )

    def test_invalid_timestamped_and_embedded_snapshot_lines_are_rejected(self):
        valid_payload = json.dumps(
            build_snapshot(
                run_id="12345",
                phase="t0",
                captured_at="2026-12-01T10:00:00Z",
                diagnostic_metrics=self.metrics,
            ),
            separators=(",", ":"),
        )
        for line in (
            "not-a-timestamp " + SNAPSHOT_PREFIX + valid_payload,
            "2026-12-01T10:00:00Z step metadata " + SNAPSHOT_PREFIX + valid_payload,
            "2026-12-01T10:00:00Z " + SNAPSHOT_PREFIX + "{malformed-json}",
            "2026-12-01T10:00:00Z {\"run_id\":\"12345\"}",
        ):
            with self.subTest(line=line[:80]):
                self.assertIsNone(
                    parse_snapshot_line(
                        line,
                        expected_run_id="12345",
                        expected_phase="t0",
                    )
                )

    def test_snapshot_sanitizes_unsafe_paths_and_rejects_extra_schema_fields(self):
        snapshot = build_snapshot(
            run_id="12345",
            phase="t0",
            captured_at="2026-12-01T10:00:00Z",
            diagnostic_metrics={
                "app_container_id": self.container_id,
                "app_cgroup_identity_path": "/system.slice/../private",
                "app_cgroup_identity_inode": "123456",
            },
        )
        self.assertIsNotNone(snapshot)
        self.assertEqual(snapshot["cgroup_identity_path"], "unavailable")
        self.assertNotIn("../private", json.dumps(snapshot))

        good_snapshot = build_snapshot(
            run_id="12345",
            phase="t0",
            captured_at="2026-12-01T10:00:00Z",
            diagnostic_metrics=self.metrics,
        )
        good_snapshot["extra"] = "private"
        self.assertIsNone(
            parse_snapshot_line(
                SNAPSHOT_PREFIX + json.dumps(good_snapshot),
                expected_run_id="12345",
                expected_phase="t0",
            )
        )

    def test_log_reader_extracts_only_the_expected_run_snapshot_from_zip(self):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            timestamped = "2026-12-01T10:00:00.1234567Z " + self._line()
            archive.writestr("inspect.txt", "diagnostic output\n" + timestamped + "\n")
            archive.writestr("other-job.txt", self._line(run_id="12346") + "\n")

        snapshot = extract_snapshot_from_logs(
            buffer.getvalue(), expected_run_id="12345", expected_phase="t0"
        )
        self.assertIsNotNone(snapshot)
        self.assertEqual(snapshot["run_id"], "12345")

    def test_run_metadata_must_be_completed_manual_run_of_audit_workflow_on_master(self):
        metadata = {
            "id": 12345,
            "path": ".github/workflows/audit-ovh-resources.yml@master",
            "head_branch": "master",
            "event": "workflow_dispatch",
            "status": "completed",
            "conclusion": "success",
        }
        self.assertTrue(validate_workflow_run_metadata(metadata, expected_run_id="12345"))
        self.assertTrue(
            validate_workflow_run_metadata(
                {**metadata, "path": ".github/workflows/audit-ovh-resources.yml"},
                expected_run_id="12345",
            )
        )
        for field, value in (
            ("path", ".github/workflows/other.yml"),
            ("head_branch", "untrusted-branch"),
            ("event", "push"),
            ("status", "in_progress"),
            ("conclusion", "failure"),
            ("id", 12346),
        ):
            with self.subTest(field=field):
                self.assertFalse(
                    validate_workflow_run_metadata(
                        {**metadata, field: value}, expected_run_id="12345"
                    )
                )
        self.assertFalse(validate_workflow_run_metadata(metadata, expected_run_id="12345;echo"))

    def test_plain_log_fallback_and_malformed_archive_are_bounded(self):
        line = self._line()
        self.assertEqual(
            find_snapshot_in_log_text(
                "noise\n" + line,
                expected_run_id="12345",
                expected_phase="t0",
            )["run_id"],
            "12345",
        )
        self.assertEqual(
            extract_snapshot_from_logs(
                line.encode(), expected_run_id="12345", expected_phase="t0"
            )["run_id"],
            "12345",
        )
        self.assertIsNone(
            extract_snapshot_from_logs(
                b"x" * (64 * 1024 * 1024 + 1), expected_run_id="12345", expected_phase="t0"
            )
        )

    def test_log_reader_enforces_actual_stream_bytes_even_if_zip_metadata_understates_size(self):
        class FakeMember:
            file_size = 1

            @staticmethod
            def is_dir():
                return False

        class FakeLogs:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            @staticmethod
            def infolist():
                return [FakeMember()]

            @staticmethod
            def open(_member):
                return io.BytesIO(b"x" * 256)

        with (
            patch("ovh_audit_snapshots.zipfile.ZipFile", return_value=FakeLogs()),
            patch("ovh_audit_snapshots.MAX_LOG_MEMBER_BYTES", 64),
        ):
            self.assertIsNone(
                extract_snapshot_from_logs(
                    b"bounded-test", expected_run_id="12345", expected_phase="t0"
                )
            )


if __name__ == "__main__":
    unittest.main()
