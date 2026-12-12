import json
import os
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from ovh_audit_snapshots import build_snapshot
from render_ovh_stability_report import build_report, main, normalize_environment


def healthy_audit(**overrides):
    values = {
        "audit_result": "success",
        "event_name": "schedule",
        "event_schedule": "6 13 23 11 *",
        "audit_utc_date": "2026-11-23",
        "audit_date_valid": "true",
        "manual_audit_slot": "adhoc",
        "confirm_read_only_inspection": "false",
        "container_started_at": "2026-11-21T13:06:14.823655053Z",
        "container_status": "running",
        "container_health": "healthy",
        "restart_count": "0",
        "container_oom_killed": "false",
        "log_capture_available": "true",
        "v8_heap_oom": "false",
        "node_fatal": "false",
        "docker_cpu_pct": "42.93",
        "host_ram_available_bytes": "2791728742",
        "root_fs_free_bytes": "17762816000",
        "cgroup_current_bytes": "754720768",
        "cgroup_peak_bytes": "778629120",
        "cgroup_anon_bytes": "567111680",
        "cgroup_file_bytes": "168394752",
        "cgroup_inactive_file_bytes": "167886848",
        "cgroup_slab_bytes": "6031056",
        "cgroup_kernel_bytes": "19214336",
        "cgroup_event_max": "0",
        "cgroup_oom": "0",
        "cgroup_oom_kill": "0",
        "cgroup_oom_group_kill": "0",
        "node_rss_kib": "625580",
        "node_cpu_pct": "42.9",
        "caddy_access_logs_available": "false",
        "healthz_status": "200",
        "home_status": "200",
        "tcg_status": "200",
        "manifest_status": "200",
        "service_worker_status": "200",
        "auth_session_status": "200",
        "profile_status": "401",
        "tls_verify_result": "0",
        "audit_captured_at": "2026-11-23T13:12:00Z",
    }
    values.update(overrides)
    return values


def saved_snapshot(run_id, phase, container_id, cgroup_path, inode, captured_at, **metric_overrides):
    metrics = {
        "app_cgroup_memory_current_bytes": "754720768",
        "app_cgroup_memory_stat_anon_bytes": "567111680",
        "app_cgroup_memory_stat_inactive_file_bytes": "167886848",
        "app_cgroup_memory_event_max": "0",
        "app_cgroup_memory_event_oom": "0",
        "app_cgroup_memory_event_oom_kill": "0",
        "app_cgroup_memory_event_oom_group_kill": "0",
        "app_host_runtime_1_vmrss_kib": "625580",
        "host_mem_available_bytes": "2791728742",
    }
    metrics.update(metric_overrides)
    return build_snapshot(
        run_id=run_id,
        phase=phase,
        captured_at=captured_at,
        diagnostic_metrics={
            "app_container_id": container_id,
            "app_cgroup_identity_path": cgroup_path,
            "app_cgroup_identity_inode": inode,
            **metrics,
        },
    )


def t48_audit(**overrides):
    container_id = "a" * 64
    cgroup_path = f"/system.slice/docker-{container_id}.scope"
    values = {
        "comparison_phase": "t48",
        "baseline_t0_run_id": "100",
        "baseline_t24_run_id": "101",
        "container_id": container_id,
        "cgroup_identity_path": cgroup_path,
        "cgroup_identity_inode": "987654",
        "current_run_id": "102",
        "audit_captured_at": "2026-11-23T13:12:00Z",
        "comparison_snapshots": json.dumps(
            {
                "t0": saved_snapshot(
                    "100", "t0", container_id, cgroup_path, "987654", "2026-11-21T13:12:00Z"
                ),
                "t24": saved_snapshot(
                    "101", "t24", container_id, cgroup_path, "987654", "2026-11-22T13:12:00Z"
                ),
            }
        ),
        "comparison_snapshot_error": "none",
    }
    values.update(overrides)
    return healthy_audit(**values)


def t48_cycle(t0_at, t24_at, t48_at, *, t0_run_id="100", t24_run_id="101", current_run_id="102"):
    container_id = "a" * 64
    cgroup_path = f"/system.slice/docker-{container_id}.scope"
    snapshots = {
        "t0": saved_snapshot(t0_run_id, "t0", container_id, cgroup_path, "987654", t0_at),
        "t24": saved_snapshot(t24_run_id, "t24", container_id, cgroup_path, "987654", t24_at),
    }
    return healthy_audit(
        comparison_phase="t48",
        baseline_t0_run_id=t0_run_id,
        baseline_t24_run_id=t24_run_id,
        current_run_id=current_run_id,
        container_id=container_id,
        cgroup_identity_path=cgroup_path,
        cgroup_identity_inode="987654",
        audit_captured_at=t48_at,
        comparison_snapshots=json.dumps(snapshots),
        comparison_snapshot_error="none",
    )


def utc_stamp(value):
    return value.strftime("%Y-%m-%dT%H:%M:%SZ")


class RenderOvhStabilityReportTests(unittest.TestCase):
    def test_t48_requires_48_hours_but_accepts_late_capture_without_upper_bound(self):
        t0 = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)
        t24 = t0 + timedelta(hours=1)
        cases = (
            ("24 hours", t0 + timedelta(hours=24), 2),
            ("47h59m59s", t0 + timedelta(hours=47, minutes=59, seconds=59), 2),
            ("exactly 48 hours", t0 + timedelta(hours=48), 0),
            ("late capture", t0 + timedelta(hours=72), 0),
        )
        for label, t48, expected_status in cases:
            with self.subTest(label=label):
                report, status = build_report(
                    t48_cycle(utc_stamp(t0), utc_stamp(t24), utc_stamp(t48))
                )

                self.assertEqual(status, expected_status)
                if expected_status == 2:
                    self.assertIn("T+48 capture is less than 48 hours after T0", report)
                    self.assertNotIn("**Verdict: GO**", report)
                else:
                    self.assertIn("**Verdict: GO**", report)

    def test_t48_rejects_missing_invalid_non_utc_and_out_of_order_timestamps(self):
        valid_t0 = "2026-12-01T10:00:00Z"
        valid_t24 = "2026-12-02T10:00:00Z"
        valid_t48 = "2026-12-03T10:00:00Z"
        cases = (
            ("missing T0", "", valid_t24, valid_t48, "T0 capture timestamp is missing or invalid/non-UTC"),
            ("invalid T0", "2026-02-30T10:00:00Z", valid_t24, valid_t48, "T0 capture timestamp is missing or invalid/non-UTC"),
            ("non-UTC T24", valid_t0, "2026-12-02T10:00:00+00:00", valid_t48, "T+24 capture timestamp is missing or invalid/non-UTC"),
            ("missing T+48", valid_t0, valid_t24, "", "T+48 capture timestamp is missing or invalid/non-UTC"),
            ("non-UTC T+48", valid_t0, valid_t24, "2026-12-03T11:00:00+01:00", "T+48 capture timestamp is missing or invalid/non-UTC"),
            ("T24 before T0", valid_t24, valid_t0, valid_t48, "T0/T+24/T+48 capture timestamps are out of order"),
            ("T48 before T24", valid_t0, valid_t24, "2026-12-02T09:59:59Z", "T0/T+24/T+48 capture timestamps are out of order"),
        )
        for label, t0_at, t24_at, t48_at, expected_reason in cases:
            with self.subTest(label=label):
                report, status = build_report(t48_cycle(t0_at, t24_at, t48_at))

                self.assertEqual(status, 2)
                self.assertIn(expected_reason, report)
                self.assertNotIn("**Verdict: GO**", report)

    def test_t48_rejects_snapshots_from_another_cycle_and_duplicate_run_ids(self):
        t0 = "2026-12-01T10:00:00Z"
        t24 = "2026-12-02T10:00:00Z"
        t48 = "2026-12-03T10:00:00Z"
        cases = (
            (
                "cross-cycle snapshot references",
                t48_cycle(t0, t24, t48, t0_run_id="100", t24_run_id="101"),
                {"baseline_t0_run_id": "200", "baseline_t24_run_id": "201"},
                "T0 snapshot run ID does not match the requested baseline run",
            ),
            (
                "duplicate T0 and T+24 IDs",
                t48_cycle(t0, t24, t48, t0_run_id="100", t24_run_id="100"),
                {},
                "T0, T+24, and current run IDs must be valid and distinct",
            ),
            (
                "T+24 snapshot has the wrong phase",
                t48_cycle(t0, t24, t48),
                {},
                "T+48 comparison is incomplete",
            ),
            (
                "current run reuses T+24 ID",
                t48_cycle(t0, t24, t48, current_run_id="101"),
                {},
                "T0, T+24, and current run IDs must be valid and distinct",
            ),
            (
                "missing baseline references",
                t48_cycle(t0, t24, t48),
                {"baseline_t0_run_id": "", "baseline_t24_run_id": ""},
                "T0 baseline run reference is missing or invalid",
            ),
            (
                "invalid baseline reference",
                t48_cycle(t0, t24, t48),
                {"baseline_t0_run_id": "run-100"},
                "T0 baseline run reference is missing or invalid",
            ),
        )
        for label, values, overrides, expected_reason in cases:
            with self.subTest(label=label):
                if label == "T+24 snapshot has the wrong phase":
                    snapshots = json.loads(values["comparison_snapshots"])
                    snapshots["t24"]["phase"] = "t0"
                    values["comparison_snapshots"] = json.dumps(snapshots)
                values.update(overrides)
                report, status = build_report(values)

                self.assertEqual(status, 2)
                if label == "cross-cycle snapshot references":
                    self.assertIn("T0 snapshot run ID does not match the requested baseline run", report)
                    self.assertIn("T+24 snapshot run ID does not match the requested baseline run", report)
                else:
                    self.assertIn(expected_reason, report)
                self.assertNotIn("**Verdict: GO**", report)

    def test_t24_capture_must_follow_its_t0_but_has_no_upper_window(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100", "t0", container_id, cgroup_path, "987654", "2026-12-02T10:00:00Z"
        )
        report, status = build_report(
            healthy_audit(
                comparison_phase="t24",
                baseline_t0_run_id="100",
                current_run_id="102",
                container_id=container_id,
                cgroup_identity_path=cgroup_path,
                cgroup_identity_inode="987654",
                audit_captured_at="2026-12-02T09:00:00Z",
                comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": None}),
                comparison_snapshot_error="none",
            )
        )

        self.assertEqual(status, 2)
        self.assertIn("T0/T+24 capture timestamps are out of order", report)

    def test_t48_adhoc_applies_thresholds_against_its_own_t0_snapshot(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100",
            "t0",
            container_id,
            cgroup_path,
            "987654",
            "2026-12-07T11:30:00Z",
            app_host_runtime_1_vmrss_kib="600000",
            app_cgroup_memory_stat_anon_bytes="400000000",
            app_cgroup_memory_current_bytes="800000000",
            app_cgroup_memory_stat_inactive_file_bytes="100000000",
        )
        t24_snapshot = saved_snapshot(
            "101", "t24", container_id, cgroup_path, "987654", "2026-12-08T12:00:00Z"
        )
        report, status = build_report(
            healthy_audit(
                event_name="workflow_dispatch",
                event_schedule="",
                manual_audit_slot="adhoc",
                audit_utc_date="2026-12-09",
                audit_date_valid="true",
                confirm_read_only_inspection="true",
                comparison_phase="t48",
                baseline_t0_run_id="100",
                baseline_t24_run_id="101",
                current_run_id="102",
                audit_captured_at="2026-12-09T12:00:00Z",
                container_id=container_id,
                cgroup_identity_path=cgroup_path,
                cgroup_identity_inode="987654",
                node_rss_kib="750001",
                cgroup_anon_bytes="500000000",
                cgroup_current_bytes="1000000000",
                cgroup_inactive_file_bytes="200000000",
                comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": t24_snapshot}),
                comparison_snapshot_error="none",
            )
        )

        self.assertEqual(status, 1)
        self.assertIn("**OVH memory verdict: NO-GO**", report)
        self.assertIn("T+48 Node RSS is above 125% of the T0 baseline", report)
        self.assertIn("| Node RSS | 600000 KiB | 750001 KiB |", report)

    def test_t48_values_at_exactly_125_percent_of_t0_are_accepted(self):
        baseline_remainder = 754720768 - 167886848
        report, status = build_report(
            t48_audit(
                node_rss_kib=str(625580 * 5 // 4),
                cgroup_anon_bytes=str(567111680 * 5 // 4),
                cgroup_current_bytes=str(baseline_remainder * 5 // 4 + 300000000),
                cgroup_inactive_file_bytes="300000000",
            )
        )

        self.assertEqual(status, 0)
        self.assertIn("**OVH memory verdict: GO**", report)

    def test_t48_without_a_required_t0_metric_is_incomplete_without_fallback(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100",
            "t0",
            container_id,
            cgroup_path,
            "987654",
            "2026-12-07T11:30:00Z",
            app_cgroup_memory_stat_anon_bytes="600000000",
            app_cgroup_memory_current_bytes="800000000",
            app_cgroup_memory_stat_inactive_file_bytes="100000000",
        )
        t0_snapshot["metrics"].pop("app_host_runtime_1_vmrss_kib")
        t24_snapshot = saved_snapshot(
            "101", "t24", container_id, cgroup_path, "987654", "2026-12-08T12:00:00Z"
        )
        report, status = build_report(
            healthy_audit(
                event_name="workflow_dispatch",
                event_schedule="",
                manual_audit_slot="adhoc",
                audit_utc_date="2026-12-09",
                audit_date_valid="true",
                confirm_read_only_inspection="true",
                comparison_phase="t48",
                baseline_t0_run_id="100",
                baseline_t24_run_id="101",
                current_run_id="102",
                audit_captured_at="2026-12-09T12:00:00Z",
                container_id=container_id,
                cgroup_identity_path=cgroup_path,
                cgroup_identity_inode="987654",
                comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": t24_snapshot}),
                comparison_snapshot_error="none",
            )
        )

        self.assertEqual(status, 2)
        self.assertIn("T0 snapshot lacks required baseline metric app_host_runtime_1_vmrss_kib", report)
        self.assertNotIn("**OVH memory verdict: GO**", report)

    def test_absent_heap_samples_are_reported_as_supplementary_not_gate_failures(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100",
            "t0",
            container_id,
            cgroup_path,
            "987654",
            "2026-12-07T11:30:00Z",
            app_host_runtime_1_vmrss_kib="600000",
            app_cgroup_memory_stat_anon_bytes="600000000",
            app_cgroup_memory_current_bytes="800000000",
            app_cgroup_memory_stat_inactive_file_bytes="100000000",
        )
        t24_snapshot = saved_snapshot(
            "101", "t24", container_id, cgroup_path, "987654", "2026-12-08T12:00:00Z"
        )
        report, status = build_report(
            healthy_audit(
                event_name="workflow_dispatch",
                event_schedule="",
                manual_audit_slot="adhoc",
                audit_utc_date="2026-12-09",
                audit_date_valid="true",
                confirm_read_only_inspection="true",
                comparison_phase="t48",
                baseline_t0_run_id="100",
                baseline_t24_run_id="101",
                current_run_id="102",
                audit_captured_at="2026-12-09T12:00:00Z",
                container_id=container_id,
                cgroup_identity_path=cgroup_path,
                cgroup_identity_inode="987654",
                expected_heap_sample_requested="false",
                heap_sample_result="skipped",
                memory_series_result="skipped",
                comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": t24_snapshot}),
                comparison_snapshot_error="none",
            )
        )

        self.assertEqual(status, 0)
        self.assertIn("Heap summary sample: `not requested`", report)
        self.assertIn("Memory series sample: `not requested`", report)
        self.assertIn("These samples are supplementary", report)

    def test_requested_heap_samples_report_validation_outcomes(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100", "t0", container_id, cgroup_path, "987654", "2026-12-07T11:30:00Z",
            app_cgroup_memory_stat_anon_bytes="600000000",
        )
        t24_snapshot = saved_snapshot(
            "101", "t24", container_id, cgroup_path, "987654", "2026-12-08T12:00:00Z"
        )
        report, status = build_report(
            healthy_audit(
                event_name="workflow_dispatch",
                event_schedule="",
                audit_utc_date="2026-12-09",
                audit_date_valid="true",
                confirm_read_only_inspection="true",
                comparison_phase="t48",
                baseline_t0_run_id="100",
                baseline_t24_run_id="101",
                current_run_id="102",
                container_id=container_id,
                cgroup_identity_path=cgroup_path,
                cgroup_identity_inode="987654",
                audit_captured_at="2026-12-09T12:00:00Z",
                expected_heap_sample_requested="true",
                heap_sample_result="success",
                memory_series_result="failure",
                comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": t24_snapshot}),
                comparison_snapshot_error="none",
            )
        )

        self.assertEqual(status, 0)
        self.assertIn("Heap summary sample: `validated`", report)
        self.assertIn("Memory series sample: `not valid`", report)

    def test_t48_artifact_report_omits_raw_identity_and_urls(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100",
            "t0",
            container_id,
            cgroup_path,
            "987654",
            "2026-12-07T11:30:00Z",
            app_host_runtime_1_vmrss_kib="600000",
            app_cgroup_memory_stat_anon_bytes="400000000",
            app_cgroup_memory_current_bytes="800000000",
            app_cgroup_memory_stat_inactive_file_bytes="100000000",
        )
        t24_snapshot = saved_snapshot(
            "101", "t24", container_id, cgroup_path, "987654", "2026-12-08T12:00:00Z"
        )
        report, _ = build_report(
            healthy_audit(
                event_name="workflow_dispatch",
                event_schedule="",
                manual_audit_slot="adhoc",
                audit_utc_date="2026-12-09",
                audit_date_valid="true",
                confirm_read_only_inspection="true",
                comparison_phase="t48",
                current_run_id="102",
                container_id=container_id,
                cgroup_identity_path=cgroup_path,
                cgroup_identity_inode="987654",
                comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": t24_snapshot}),
                comparison_snapshot_error="none",
            )
        )

        self.assertIn("Container identity matches T0 | `yes` | `yes`", report)
        self.assertNotIn(container_id, report)
        self.assertNotIn(cgroup_path, report)
        self.assertNotIn("https://", report)
        self.assertLessEqual(len(report.encode("utf-8")), 64 * 1024)

    def test_artifact_reports_missing_t0_identity_as_unavailable(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100", "t0", "unavailable", "unavailable", "unavailable", "2026-12-07T11:30:00Z"
        )
        t24_snapshot = saved_snapshot(
            "101", "t24", container_id, cgroup_path, "987654", "2026-12-08T12:00:00Z"
        )

        report, _ = build_report(
            healthy_audit(
                comparison_phase="t48",
                container_id=container_id,
                cgroup_identity_path=cgroup_path,
                cgroup_identity_inode="987654",
                current_run_id="102",
                comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": t24_snapshot}),
                comparison_snapshot_error="none",
            )
        )

        self.assertIn("| Container identity matches T0 | `unavailable` | `unavailable` |", report)
        self.assertIn("| Cgroup path identity matches T0 | `unavailable` | `unavailable` |", report)
        self.assertIn("| Cgroup inode matches T0 | `unavailable` | `unavailable` |", report)

    def test_main_uses_diagnostic_metrics_json_for_t0_verdict(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        metric_values = {
            "app_cgroup_memory_current_bytes": "2236342272",
            "app_cgroup_memory_peak_bytes": "2282012672",
            "app_cgroup_memory_stat_anon_bytes": "1446457344",
            "app_cgroup_memory_stat_file_bytes": "686518272",
            "app_cgroup_memory_stat_inactive_file_bytes": "679534592",
            "app_cgroup_memory_stat_slab_bytes": "79534560",
            "app_cgroup_memory_stat_kernel_bytes": "103362560",
            "app_cgroup_memory_event_max": "42439",
            "app_cgroup_memory_event_oom": "0",
            "app_cgroup_memory_event_oom_kill": "0",
            "app_cgroup_memory_event_oom_group_kill": "0",
            "app_host_runtime_1_vmrss_kib": "1467792",
            "app_host_runtime_1_cpu_pct": "58.0",
        }
        values = healthy_audit(
            event_name="workflow_dispatch",
            event_schedule="",
            audit_utc_date="2026-12-09",
            audit_captured_at="2026-12-09T23:54:10Z",
            comparison_phase="t0",
            current_run_id="48434780415",
            container_id=container_id,
            cgroup_identity_path=cgroup_path,
            cgroup_identity_inode="987654",
            cgroup_current_bytes="",
            cgroup_peak_bytes="",
            cgroup_anon_bytes="",
            cgroup_file_bytes="",
            cgroup_inactive_file_bytes="",
            cgroup_slab_bytes="",
            cgroup_kernel_bytes="",
            cgroup_event_max="",
            cgroup_oom="",
            cgroup_oom_kill="",
            cgroup_oom_group_kill="",
            node_rss_kib="",
            node_cpu_pct="",
        )
        with TemporaryDirectory() as temp_dir:
            summary_path = Path(temp_dir) / "summary.md"
            artifact_path = Path(temp_dir) / "ovh-stability-report.md"
            output_path = Path(temp_dir) / "output.txt"
            environment = {key.upper(): value for key, value in values.items()}
            environment.update(
                {
                    "DIAGNOSTIC_METRICS": json.dumps(metric_values),
                    "AUDIT_UTC_DATE": "2026-12-09",
                    "REPORT_RUNNER_UTC_DATE": "2026-12-09",
                    "GITHUB_STEP_SUMMARY": str(summary_path),
                    "GITHUB_OUTPUT": str(output_path),
                    "OVH_AUDIT_REPORT_PATH": str(artifact_path),
                }
            )
            with patch.dict(os.environ, environment, clear=True):
                self.assertEqual(main(), 0)

            report = artifact_path.read_text()
            self.assertIn("**Verdict: NO-GO**", report)
            self.assertNotIn("**OVH memory incomplete:**", report)
            self.assertIn("cgroup memory.events max pressure count is 42439", report)
            self.assertIn("| 42439 / 0 / 0 / 0 |", report)
            self.assertIn("| 2236342272 / 2282012672 B | 2236342272 / 2282012672 B |", report)
            self.assertIn("| 1467792 KiB | 1467792 KiB |", report)
            self.assertIn("42.93% / 58.0%", report)
            self.assertNotIn("node_cpu_pct is missing or unavailable", report)
            self.assertEqual(output_path.read_text().strip(), "audit_verdict=NO-GO")
            self.assertEqual(report, summary_path.read_text())

    def test_main_writes_the_same_report_to_the_artifact_path(self):
        values = healthy_audit()
        with TemporaryDirectory() as temp_dir:
            summary_path = Path(temp_dir) / "summary.md"
            artifact_path = Path(temp_dir) / "ovh-stability-report.md"
            environment = {key.upper(): value for key, value in values.items()}
            environment.update(
                {
                    "GITHUB_STEP_SUMMARY": str(summary_path),
                    "OVH_AUDIT_REPORT_PATH": str(artifact_path),
                }
            )
            with patch.dict(os.environ, environment, clear=True):
                self.assertEqual(main(), 0)

            self.assertEqual(artifact_path.read_text(), summary_path.read_text())

    def test_main_writes_artifact_for_no_go_and_incomplete_verdicts(self):
        cases = (
            (healthy_audit(cgroup_event_max="1"), "NO-GO"),
            (healthy_audit(log_capture_available="false"), "INCOMPLETE"),
        )
        for values, expected_verdict in cases:
            with self.subTest(expected_verdict=expected_verdict), TemporaryDirectory() as temp_dir:
                summary_path = Path(temp_dir) / "summary.md"
                artifact_path = Path(temp_dir) / "ovh-stability-report.md"
                output_path = Path(temp_dir) / "output.txt"
                environment = {key.upper(): value for key, value in values.items()}
                environment.update(
                    {
                        "GITHUB_STEP_SUMMARY": str(summary_path),
                        "GITHUB_OUTPUT": str(output_path),
                        "OVH_AUDIT_REPORT_PATH": str(artifact_path),
                    }
                )
                with patch.dict(os.environ, environment, clear=True):
                    self.assertEqual(main(), 0)

                artifact = artifact_path.read_text()
                self.assertIn(f"**Verdict: {expected_verdict}**", artifact)
                self.assertEqual(artifact, summary_path.read_text())
                self.assertEqual(output_path.read_text().strip(), f"audit_verdict={expected_verdict}")

    def test_workflow_uploads_a_short_lived_report_artifact(self):
        repo_root = Path(__file__).resolve().parents[2]
        workflow = (repo_root / ".github/workflows/audit-ovh-resources.yml").read_text()

        self.assertIn("OVH_AUDIT_REPORT_PATH: ${{ runner.temp }}/ovh-stability-report.md", workflow)
        self.assertIn("actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02", workflow)
        self.assertIn("retention-days: 7", workflow)
        self.assertIn("BASELINE_T0_RUN_ID: ${{ inputs.baseline_t0_run_id }}", workflow)
        self.assertIn("BASELINE_T24_RUN_ID: ${{ inputs.baseline_t24_run_id }}", workflow)
        self.assertIn("heap_sample_result: ${{ steps.heap_sample.outcome }}", workflow)
        self.assertIn("memory_series_result: ${{ steps.memory_points.outcome }}", workflow)
        for step_id in ("heap_sample", "memory_points"):
            step = workflow.split(f"id: {step_id}", 1)[1].split("\n      - name:", 1)[0]
            self.assertIn("continue-on-error: true", step)
        report_job = workflow.split("\n  report:\n", 1)[1].split("\n  audit-gate:\n", 1)[0]
        self.assertIn("if: always() && steps.render.outcome == 'success'", report_job)
    def test_t48_report_compares_against_t1_without_stale_cleanup_notice(self):
        report, status = build_report(healthy_audit())

        self.assertEqual(status, 0)
        self.assertIn("**Verdict: GO**", report)
        self.assertIn("T+1 reference", report)
        self.assertIn("625580 KiB", report)
        self.assertNotIn("Temporary schedule cleanup required", report)
        self.assertIn("cannot calculate an HTTP 5xx rate", report)
        self.assertIn("2026-11-22T15:45:38Z", report)
        self.assertIn("T+24 catch-up (2h39 late)", report)
        self.assertIn("Cgroup memory.events max / oom / oom-kill / group-kill", report)
        self.assertIn("| Cgroup memory.events max / oom / oom-kill / group-kill | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |", report)
        self.assertIn("anon` is cgroup anonymous memory, not a V8 heap measurement", report)
        self.assertIn("Cgroup hors inactive_file (pas le heap)", report)
        self.assertIn("1014181888", report)
        self.assertIn("not Node RSS or a V8 heap size", report)
        self.assertIn("Memory capture UTC: `2026-11-23T13:12:00Z`", report)

    def test_t0_comparison_phase_records_exact_container_and_cgroup_identity(self):
        report, status = build_report(
            healthy_audit(
                comparison_phase="t0",
                container_id="a" * 64,
                cgroup_identity_path=f"/system.slice/docker-{'a' * 64}.scope",
                cgroup_identity_inode="987654",
            )
        )

        self.assertEqual(status, 0)
        self.assertIn("T0/T+24/T+48 identity comparison: **BASELINE RECORDED**", report)
        self.assertIn("Container identity matches T0 | `yes` | `yes`", report)
        self.assertNotIn("a" * 64, report)
        self.assertNotIn("987654", report)

    def test_report_drops_dynamic_resource_labels_and_raw_marker_values(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        report, status = build_report(
            healthy_audit(
                container_id=container_id,
                cgroup_identity_path=cgroup_path,
                cgroup_identity_inode="987654",
                diagnostic_metrics=json.dumps({
                    "app_container_id": container_id,
                    "app_cgroup_identity_path": cgroup_path,
                    "app_cgroup_identity_inode": "987654",
                    "docker_container_resource_1_name": "container-private-marker",
                    "docker_container_resource_1_cpu_pct": "12.34",
                    "docker_container_resource_1_memory_used_bytes": "41943040",
                    "host_service_resource_1_name": "service-private-marker.service",
                    "host_service_resource_1_cpu_ns": "9400000",
                    "app_unknown_private_marker": "/var/private/path raw-log-marker",
                }),
            )
        )

        self.assertIn("docker_container_resource_1_cpu_pct", report)
        self.assertIn("host_service_resource_1_cpu_ns", report)
        for marker in (
            "container-private-marker",
            "service-private-marker",
            "app_unknown_private_marker",
            "/var/private/path",
            "raw-log-marker",
        ):
            self.assertNotIn(marker, report)

    def test_t24_comparison_requires_matching_container_and_cgroup_identity(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100", "t0", container_id, cgroup_path, "987654", "2026-11-20T13:12:00Z"
        )
        report, status = build_report(
            healthy_audit(
                comparison_phase="t24",
                baseline_t0_run_id="100",
                container_id=container_id,
                cgroup_identity_path=cgroup_path,
                cgroup_identity_inode="987654",
                current_run_id="101",
                comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": None}),
                comparison_snapshot_error="none",
            )
        )

        self.assertEqual(status, 0)
        self.assertIn("T0/T+24/T+48 identity comparison: **COMPARABLE**", report)

    def test_t24_report_shows_memory_event_deltas_only_for_comparable_snapshots(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100", "t0", container_id, cgroup_path, "987654", "2026-11-20T13:12:00Z",
            app_cgroup_memory_event_max="3",
            app_cgroup_memory_event_oom="1",
            app_cgroup_memory_event_oom_kill="0",
            app_cgroup_memory_event_local_max="2",
            app_cgroup_memory_event_local_oom="1",
            app_cgroup_memory_event_local_oom_kill="0",
        )
        report, status = build_report(
            healthy_audit(
                comparison_phase="t24",
                baseline_t0_run_id="100",
                container_id=container_id,
                cgroup_identity_path=cgroup_path,
                cgroup_identity_inode="987654",
                current_run_id="101",
                cgroup_event_max="6",
                cgroup_oom="1",
                cgroup_oom_kill="1",
                diagnostic_metrics=json.dumps({
                    "app_cgroup_memory_event_local_max": "4",
                    "app_cgroup_memory_event_local_oom": "1",
                    "app_cgroup_memory_event_local_oom_kill": "1",
                }),
                comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": None}),
                comparison_snapshot_error="none",
            )
        )

        self.assertEqual(status, 1)
        self.assertIn("**OVH memory verdict: NO-GO**", report)
        self.assertIn("### memory.events counter deltas", report)
        self.assertIn("| `memory.events:max` | T0 → T+24 | `3 → 6` | `+3` |", report)
        self.assertIn("| `memory.events:oom` | T0 → T+24 | `1 → 1` | `+0` |", report)
        self.assertIn("| `memory.events:oom_kill` | T0 → T+24 | `0 → 1` | `+1` |", report)
        self.assertIn("| `memory.events.local:max` | T0 → T+24 | `2 → 4` | `+2` |", report)

    def test_t48_report_shows_each_event_delta_interval(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100", "t0", container_id, cgroup_path, "987654", "2026-12-01T10:00:00Z",
            app_cgroup_memory_event_max="2",
            app_cgroup_memory_event_oom="0",
            app_cgroup_memory_event_oom_kill="0",
            app_cgroup_memory_event_local_max="1",
            app_cgroup_memory_event_local_oom="0",
            app_cgroup_memory_event_local_oom_kill="0",
        )
        t24_snapshot = saved_snapshot(
            "101", "t24", container_id, cgroup_path, "987654", "2026-12-02T10:00:00Z",
            app_cgroup_memory_event_max="5",
            app_cgroup_memory_event_oom="1",
            app_cgroup_memory_event_oom_kill="1",
            app_cgroup_memory_event_local_max="4",
            app_cgroup_memory_event_local_oom="1",
            app_cgroup_memory_event_local_oom_kill="1",
        )
        report, status = build_report(
            healthy_audit(
                comparison_phase="t48",
                baseline_t0_run_id="100",
                baseline_t24_run_id="101",
                container_id=container_id,
                cgroup_identity_path=cgroup_path,
                cgroup_identity_inode="987654",
                audit_captured_at="2026-12-03T10:00:00Z",
                current_run_id="102",
                cgroup_event_max="8",
                cgroup_oom="1",
                cgroup_oom_kill="2",
                diagnostic_metrics=json.dumps({
                    "app_cgroup_memory_event_local_max": "6",
                    "app_cgroup_memory_event_local_oom": "1",
                    "app_cgroup_memory_event_local_oom_kill": "2",
                }),
                comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": t24_snapshot}),
                comparison_snapshot_error="none",
            )
        )

        self.assertEqual(status, 1)
        self.assertIn("**OVH memory verdict: NO-GO**", report)
        self.assertIn("| `memory.events:max` | T0 → T+24 | `2 → 5` | `+3` |", report)
        self.assertIn("| `memory.events:max` | T+24 → T+48 | `5 → 8` | `+3` |", report)
        self.assertIn("| `memory.events.local:oom_kill` | T+24 → T+48 | `1 → 2` | `+1` |", report)

    def test_cgroup_or_container_identity_change_invalidates_comparison_interval(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100", "t0", container_id, cgroup_path, "987654", "2026-12-01T10:00:00Z"
        )
        t24_snapshot = saved_snapshot(
            "101", "t24", container_id, cgroup_path, "987654", "2026-12-02T10:00:00Z"
        )
        report, status = build_report(
            healthy_audit(
                comparison_phase="t48",
                container_id="b" * 64,
                cgroup_identity_path=f"/system.slice/docker-{'b' * 64}.scope",
                cgroup_identity_inode="123456",
                current_run_id="102",
                comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": t24_snapshot}),
                comparison_snapshot_error="none",
            )
        )

        self.assertEqual(status, 2)
        self.assertIn("T0/T+24/T+48 identity comparison: **INVALIDATED**", report)
        self.assertIn("T+48 interval is invalidated because container/cgroup identity changed", report)
        self.assertIn("### memory.events counter deltas", report)
        self.assertIn("memory.events:max` | T0 → T+24", report)
        self.assertNotIn("T+24 → T+48", report)

    def test_t48_requires_each_identity_component_to_match_t0(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100", "t0", container_id, cgroup_path, "987654", "2026-12-01T10:00:00Z"
        )
        t24_snapshot = saved_snapshot(
            "101", "t24", container_id, cgroup_path, "987654", "2026-12-02T10:00:00Z"
        )
        changed_identities = (
            {
                "container_id": "b" * 64,
                "cgroup_identity_path": f"/system.slice/docker-{'b' * 64}.scope",
            },
            {"cgroup_identity_path": f"/alternate.slice/docker-{container_id}.scope"},
            {"cgroup_identity_inode": "123456"},
        )
        for changed_identity in changed_identities:
            with self.subTest(changed_identity=changed_identity):
                values = {
                    "comparison_phase": "t48",
                    "container_id": container_id,
                    "cgroup_identity_path": cgroup_path,
                    "cgroup_identity_inode": "987654",
                    "current_run_id": "102",
                    "comparison_snapshots": json.dumps({"t0": t0_snapshot, "t24": t24_snapshot}),
                    "comparison_snapshot_error": "none",
                }
                values.update(changed_identity)
                report, status = build_report(healthy_audit(**values))

                self.assertEqual(status, 2)
                self.assertIn("T0/T+24/T+48 identity comparison: **INVALIDATED**", report)
                self.assertIn("T+48 interval is invalidated because container/cgroup identity changed", report)

    def test_t48_reuses_t0_and_t24_log_snapshots_for_dynamic_comparison(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        t0_snapshot = saved_snapshot(
            "100", "t0", container_id, cgroup_path, "987654", "2026-12-01T10:00:00Z"
        )
        t24_snapshot = saved_snapshot(
            "101", "t24", container_id, cgroup_path, "987654", "2026-12-02T10:00:00Z"
        )
        report, status = build_report(
            healthy_audit(
                comparison_phase="t48",
                baseline_t0_run_id="100",
                baseline_t24_run_id="101",
                container_id=container_id,
                cgroup_identity_path=cgroup_path,
                cgroup_identity_inode="987654",
                audit_captured_at="2026-12-03T10:00:00Z",
                current_run_id="102",
                comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": t24_snapshot}),
                comparison_snapshot_error="none",
            )
        )

        self.assertEqual(status, 0)
        self.assertIn("T0/T+24/T+48 identity comparison: **COMPARABLE**", report)
        self.assertIn("Elapsed T+24 from T0: `24.00` hours", report)
        self.assertIn("elapsed T+48 from T0: `48.00` hours", report)
        self.assertIn("| `app_cgroup_memory_current_bytes` | `754720768` | `754720768` | `754720768` |", report)

    def test_t24_comparison_with_missing_or_unsafe_snapshot_is_incomplete(self):
        report, status = build_report(
            healthy_audit(
                comparison_phase="t24",
                container_id="a" * 64,
                cgroup_identity_path="/system.slice/docker-a.scope",
                cgroup_identity_inode="123456",
                comparison_snapshots='{"t0":null,"t24":null}',
                comparison_snapshot_error="t0_snapshot_unavailable_or_invalid",
            )
        )

        self.assertEqual(status, 2)
        self.assertIn("T0/T+24/T+48 identity comparison: **INCOMPLETE**", report)
        self.assertIn("t0_snapshot_unavailable_or_invalid", report)

    def test_memory_growth_over_t48_ceiling_is_no_go(self):
        report, status = build_report(
            t48_audit(node_rss_kib="800000")
        )

        self.assertEqual(status, 1)
        self.assertIn("**Verdict: NO-GO**", report)
        self.assertIn("**OVH memory verdict: NO-GO**", report)
        self.assertIn("T+48 Node RSS is above 125% of the T0 baseline", report)
        self.assertIn("/ 0 / 0 / 0 |", report)

    def test_t48_anonymous_memory_growth_is_no_go_without_oom(self):
        report, status = build_report(
            t48_audit(cgroup_anon_bytes="900000000")
        )

        self.assertEqual(status, 1)
        self.assertIn("**OVH memory verdict: NO-GO**", report)
        self.assertIn("T+48 cgroup anonymous memory is above 125% of the T0 baseline", report)
        self.assertIn("Cgroup memory.events max / oom / oom-kill / group-kill", report)
        self.assertIn(" / 0 / 0 / 0 |", report)

    def test_t48_cache_growth_can_explain_cgroup_total_without_becoming_heap(self):
        report, status = build_report(
            t48_audit(
                cgroup_current_bytes="1800000000",
                cgroup_anon_bytes="480000000",
                cgroup_file_bytes="1300000000",
                cgroup_inactive_file_bytes="1250000000",
                node_rss_kib="625580",
            )
        )

        self.assertEqual(status, 0)
        self.assertIn("**OVH memory verdict: GO**", report)
        self.assertIn("1250000000 B", report)
        self.assertIn("550000000 B", report)
        self.assertIn("only the cgroup total excluding this file-cache category", report)

    def test_t48_cgroup_memory_max_pressure_is_no_go_without_oom(self):
        report, status = build_report(t48_audit(cgroup_event_max="1"))

        self.assertEqual(status, 1)
        self.assertIn("cgroup memory.events max pressure count increased from 0 to 1 (+1)", report)
        self.assertIn("| Cgroup memory.events max / oom / oom-kill / group-kill | 0 / 0 / 0 / 0 | 1 / 0 / 0 / 0 |", report)

    def _historical_audit(self, **overrides):
        values = {
            "cgroup_event_max": "73629",
            "cgroup_current_bytes": "2271846400",
            "cgroup_peak_bytes": "2291945472",
            "cgroup_inactive_file_bytes": "333983744",
        }
        diagnostic = {
            "app_cgroup_memory_max_bytes": overrides.pop("memory_max", "2684354560"),
            "app_cgroup_psi_memory_full_avg60": overrides.pop("psi", "0.00"),
        }
        values.update(overrides)
        return healthy_audit(diagnostic_metrics=json.dumps(diagnostic), **values)

    def test_historical_max_counter_with_healthy_margin_is_a_note_not_no_go(self):
        report, status = build_report(self._historical_audit())

        self.assertEqual(status, 0)
        self.assertIn("**OVH memory verdict: GO**", report)
        self.assertIn("Historical note: cumulative cgroup memory.events:max is 73629", report)

    def test_historical_max_counter_with_active_saturation_stays_no_go(self):
        saturated_peak, _ = build_report(self._historical_audit(cgroup_peak_bytes="2600000000"))
        psi, _ = build_report(self._historical_audit(psi="2.50"))
        no_margin_data, no_margin_status = build_report(healthy_audit(cgroup_event_max="73629"))

        self.assertIn("**OVH memory verdict: NO-GO**", saturated_peak)
        self.assertIn("**OVH memory verdict: NO-GO**", psi)
        self.assertEqual(no_margin_status, 1)
        self.assertIn("cgroup memory.events max pressure count is 73629", no_margin_data)

    def test_historical_max_counter_in_comparable_interval_only_fails_on_increase(self):
        container_id = "a" * 64
        cgroup_path = f"/system.slice/docker-{container_id}.scope"
        for current_max, expected_status in (("73629", 0), ("73630", 1)):
            with self.subTest(current_max=current_max):
                t0_snapshot = saved_snapshot(
                    "100", "t0", container_id, cgroup_path, "987654", "2026-11-20T13:12:00Z",
                    app_cgroup_memory_event_max="73629",
                )
                report, status = build_report(
                    healthy_audit(
                        comparison_phase="t24",
                        baseline_t0_run_id="100",
                        container_id=container_id,
                        cgroup_identity_path=cgroup_path,
                        cgroup_identity_inode="987654",
                        current_run_id="101",
                        cgroup_event_max=current_max,
                        comparison_snapshots=json.dumps({"t0": t0_snapshot, "t24": None}),
                        comparison_snapshot_error="none",
                    )
                )
                self.assertEqual(status, expected_status)
                if expected_status == 0:
                    self.assertIn("remained unchanged at 73629", report)

    def test_t48_unexplained_cgroup_growth_is_no_go(self):
        report, status = build_report(
            t48_audit(
                cgroup_current_bytes="1800000000",
                cgroup_anon_bytes="480000000",
                cgroup_file_bytes="600000000",
                cgroup_inactive_file_bytes="500000000",
                node_rss_kib="625580",
            )
        )

        self.assertEqual(status, 1)
        self.assertIn("**OVH memory verdict: NO-GO**", report)
        self.assertIn("T+48 cgroup outside inactive_file is above 125% of the T0 baseline", report)

    def test_t48_remainder_over_limit_is_no_go_even_when_total_is_under_limit(self):
        report, status = build_report(
            t48_audit(
                cgroup_current_bytes="900000000",
                cgroup_anon_bytes="500000000",
                cgroup_file_bytes="350000000",
                cgroup_inactive_file_bytes="100000000",
                node_rss_kib="625580",
            )
        )

        self.assertLess(900_000_000, int(754_720_768 * 1.25))
        self.assertGreater(800_000_000, int((754_720_768 - 167_886_848) * 1.25))
        self.assertEqual(status, 1)
        self.assertIn("**OVH memory verdict: NO-GO**", report)
        self.assertIn("T+48 cgroup outside inactive_file is above 125% of the T0 baseline", report)
        self.assertIn("this cgroup remainder is not a heap measurement", report)

    def test_t48_invalid_current_or_cache_metrics_are_incomplete_not_go(self):
        report, status = build_report(
            t48_audit(cgroup_current_bytes="800000000", cgroup_inactive_file_bytes="900000000")
        )

        self.assertEqual(status, 2)
        self.assertIn("**OVH memory verdict: INCOMPLETE**", report)
        self.assertIn("cgroup current and inactive_file are missing or inconsistent", report)
        self.assertNotIn("**Verdict: GO**", report)

    def test_oom_signature_is_no_go(self):
        report, status = build_report(
            healthy_audit(v8_heap_oom="true", cgroup_oom_kill="1")
        )

        self.assertEqual(status, 1)
        self.assertIn("V8 heap OOM signature", report)
        self.assertIn("cgroup_oom_kill is 1", report)

    def test_neon_auth_402_keeps_memory_verdict_independent_at_t24_and_t48(self):
        for schedule, utc_date in (
            ("6 13 22 11 *", "2026-11-22"),
            ("6 13 23 11 *", "2026-11-23"),
        ):
            with self.subTest(schedule=schedule):
                report, status = build_report(
                    healthy_audit(
                        event_name="schedule",
                        event_schedule=schedule,
                        audit_utc_date=utc_date,
                        auth_session_status="402",
                        audit_result="failure",
                    )
                )

                self.assertEqual(status, 1)
                self.assertIn("Audit job: `failure`", report)
                self.assertIn("**OVH memory verdict: GO**", report)
                self.assertIn("**Neon Auth verdict: NO-GO**", report)
                self.assertIn("Neon Auth session endpoint returned HTTP 402", report)
                self.assertIn("**Verdict: NO-GO**", report)
                self.assertNotIn("**OVH memory NO-GO reasons:**", report)

    def test_missing_metrics_and_skipped_run_are_incomplete(self):
        report, status = build_report(
            {
                "audit_result": "skipped",
                "event_name": "workflow_dispatch",
                "confirm_read_only_inspection": "false",
                "manual_audit_slot": "adhoc",
            }
        )

        self.assertEqual(status, 2)
        self.assertIn("**Verdict: INCOMPLETE**", report)
        self.assertIn("required read-only confirmation", report)
        self.assertIn("node_rss_kib is missing or unavailable", report)

    def test_missing_health_or_v8_classification_is_incomplete(self):
        report, status = build_report(
            healthy_audit(container_health="", v8_heap_oom="")
        )

        self.assertEqual(status, 2)
        self.assertIn("**Verdict: INCOMPLETE**", report)
        self.assertIn("Docker health status is missing", report)
        self.assertIn("V8 OOM log classification is missing", report)

    def test_missing_log_capture_makes_v8_classification_unverified(self):
        report, status = build_report(
            healthy_audit(log_capture_available="false")
        )

        self.assertEqual(status, 2)
        self.assertIn("recent production logs could not be captured", report)
        self.assertNotIn("a V8 heap OOM signature was found", report)

    def test_unavailable_boolean_values_are_incomplete_not_no_go(self):
        report, status = build_report(
            healthy_audit(container_oom_killed="unavailable", v8_heap_oom="unavailable")
        )

        self.assertEqual(status, 2)
        self.assertIn("Docker OOM-killed state is missing", report)
        self.assertIn("V8 OOM log classification is missing or unavailable", report)
        self.assertNotIn("**NO-GO reasons:**", report)

    def test_wrong_year_or_date_is_incomplete(self):
        report, status = build_report(
            healthy_audit(audit_utc_date="2027-11-23", audit_date_valid="false")
        )

        self.assertEqual(status, 2)
        self.assertIn("expected UTC date 2026-11-23", report)

    def test_manual_recovery_slot_is_reported(self):
        report, status = build_report(
            healthy_audit(
                event_name="workflow_dispatch",
                event_schedule="",
                audit_utc_date="2026-11-22",
                manual_audit_slot="2026-11-22-13-06-utc",
                confirm_read_only_inspection="true",
            )
        )

        self.assertEqual(status, 0)
        self.assertIn("2026-11-22-13-06-utc", report)

    def test_manual_recovery_slot_cannot_be_reused_on_another_utc_date(self):
        report, status = build_report(
            healthy_audit(
                event_name="workflow_dispatch",
                event_schedule="",
                audit_utc_date="2026-11-24",
                manual_audit_slot="2026-11-22-13-06-utc",
                confirm_read_only_inspection="true",
            )
        )

        self.assertEqual(status, 2)
        self.assertIn("manual recovery expected UTC date 2026-11-22", report)

    def test_missing_audit_date_or_failed_inspection_is_incomplete_never_go(self):
        report, status = build_report(
            healthy_audit(audit_utc_date="", audit_result="failure")
        )

        self.assertEqual(status, 2)
        self.assertIn("**Verdict: INCOMPLETE**", report)
        self.assertNotIn("**Verdict: GO**", report)
        self.assertIn("runner UTC date is missing or invalid", report)

    def test_manual_dispatch_without_confirmation_cannot_be_go(self):
        report, status = build_report(
            {
                "audit_result": "skipped",
                "event_name": "workflow_dispatch",
                "audit_utc_date": "2026-11-21",
                "manual_audit_slot": "adhoc",
                "confirm_read_only_inspection": "false",
            }
        )

        self.assertEqual(status, 2)
        self.assertIn("**Verdict: INCOMPLETE**", report)
        self.assertNotIn("**Verdict: GO**", report)

    def test_github_step_environment_names_are_normalized(self):
        values = {key.upper(): value for key, value in healthy_audit().items()}
        report, status = build_report(normalize_environment(values))

        self.assertEqual(status, 0)
        self.assertIn("**Verdict: GO**", report)
        self.assertIn("Audit UTC date: `2026-11-23`", report)

    def test_missing_memory_capture_timestamp_is_incomplete_not_go(self):
        report, status = build_report(healthy_audit(audit_captured_at=""))

        self.assertEqual(status, 2)
        self.assertIn("**OVH memory verdict: INCOMPLETE**", report)
        self.assertIn("memory capture UTC timestamp is missing", report)
        self.assertNotIn("**Verdict: GO**", report)

    def test_start_time_mismatch_is_incomplete_for_separate_gate(self):
        values = healthy_audit(
            container_started_at="2026-12-02T00:00:00Z",
            node_rss_kib="900000",
            cgroup_anon_bytes="900000000",
            cgroup_current_bytes="1800000000",
            cgroup_inactive_file_bytes="500000000",
        )
        with TemporaryDirectory() as temp_dir:
            summary_path = Path(temp_dir) / "summary.md"
            output_path = Path(temp_dir) / "output.txt"
            environment = {key.upper(): value for key, value in values.items()}
            environment.update(
                {
                    "GITHUB_STEP_SUMMARY": str(summary_path),
                    "GITHUB_OUTPUT": str(output_path),
                }
            )
            with patch.dict(os.environ, environment, clear=True):
                self.assertEqual(main(), 0)

            report = summary_path.read_text()
            output = output_path.read_text()
            self.assertIn("**Verdict: INCOMPLETE**", report)
            self.assertIn("container start time differs from the T+1 reference; memory measurements are not comparable", report)
            self.assertNotIn("exceeds 125% of the T+1 reference", report)
            self.assertEqual(output.strip(), "audit_verdict=INCOMPLETE")

    def test_absolute_memory_and_health_signals_remain_no_go_when_start_time_differs(self):
        cases = (
            (
                {"container_oom_killed": "true"},
                "Docker reports the production container was OOM-killed",
            ),
            ({"cgroup_oom": "1"}, "cgroup_oom is 1"),
            (
                {"cgroup_event_max": "1"},
                "cgroup memory.events max pressure count is 1",
            ),
            ({"container_health": "unhealthy"}, "Docker health is not healthy"),
        )
        for overrides, expected_reason in cases:
            with self.subTest(expected_reason=expected_reason):
                report, status = build_report(
                    healthy_audit(
                        container_started_at="2026-12-02T00:00:00Z",
                        **overrides,
                    )
                )

                self.assertEqual(status, 1)
                self.assertIn("**OVH memory verdict: NO-GO**", report)
                self.assertIn(expected_reason, report)

    def test_report_rendering_io_error_remains_a_technical_failure(self):
        values = healthy_audit()
        with TemporaryDirectory() as temp_dir:
            environment = {key.upper(): value for key, value in values.items()}
            environment["GITHUB_STEP_SUMMARY"] = temp_dir
            with patch.dict(os.environ, environment, clear=True):
                with self.assertRaises(IsADirectoryError):
                    main()

    def test_workflow_keeps_manual_confirmation_and_removes_temporary_schedules(self):
        repo_root = Path(__file__).resolve().parents[2]
        workflow = (repo_root / ".github/workflows/audit-ovh-resources.yml").read_text()

        for cron in (
            "6 19 21 11 *",
            "6 13 22 11 *",
            "6 13 23 11 *",
            "21 19 21 11 *",
            "21 13 22 11 *",
            "21 13 23 11 *",
        ):
            self.assertNotIn(f"cron: '{cron}'", workflow)
        self.assertNotIn("  schedule:", workflow)
        self.assertNotIn("github.event.schedule", workflow)
        self.assertNotIn("  watchdog:", workflow)
        self.assertNotIn("Report missing, failed, or incomplete scheduled audit", workflow)
        self.assertIn("workflow_dispatch:", workflow)
        self.assertIn("environment: ovh-preproduction", workflow)
        inspect_job = workflow.split("\n  inspect:\n", 1)[1].split("\n  report:\n", 1)[0]
        report_job = workflow.split("\n  report:\n", 1)[1].split("\n  audit-gate:\n", 1)[0]
        self.assertNotIn("actions: read", inspect_job)
        self.assertIn("actions: read", report_job)
        self.assertIn("permissions:\n  contents: read", workflow)
        self.assertNotIn("contents: write", workflow)
        self.assertIn("github.event_name == 'workflow_dispatch'", inspect_job)
        self.assertIn("inputs.confirm_read_only_inspection", inspect_job)
        self.assertIn("confirm_read_only_inspection:\n        description:", workflow)
        self.assertIn("        required: true", workflow)
        self.assertIn("        type: boolean", workflow)
        self.assertIn("always() &&\n      github.event_name == 'workflow_dispatch'", workflow)
        self.assertIn("Probe essential production HTTPS routes", workflow)
        self.assertIn("bash scripts/deployment/probe_ovh_https.sh", workflow)
        self.assertIn("cgroup_anon_bytes: ${{ steps.diagnostics.outputs.app_cgroup_memory_stat_anon_bytes }}", workflow)
        self.assertIn("cgroup_event_max: ${{ steps.diagnostics.outputs.app_cgroup_memory_event_max }}", workflow)
        self.assertIn("ovh_audit_snapshots.py sanitize", workflow)
        snapshots = (repo_root / "scripts/deployment/ovh_audit_snapshots.py").read_text()
        self.assertIn("for _key in CGROUP_STAT_BYTE_KEYS", snapshots)
        self.assertIn("for _key in CGROUP_STAT_COUNTER_KEYS", snapshots)
        self.assertIn("memory_captured_at: ${{ steps.diagnostics.outputs.audit_memory_captured_at }}", workflow)
        self.assertIn("AUDIT_CAPTURED_AT: ${{ needs.inspect.outputs.memory_captured_at }}", workflow)
        self.assertNotIn("AUDIT_CAPTURED_AT: ${{ needs.inspect.outputs.audit_memory_captured_at }}", workflow)
        self.assertNotIn("github.run_started_at", workflow)
        self.assertIn("date -u +%F", workflow)
        self.assertIn("audit_utc_date", workflow)

    def test_caddy_observability_note_handles_available_and_absent_logs_without_changing_verdict(self):
        absent_report, absent_status = build_report(
            healthy_audit(
                caddy_access_logs_available="false",
                diagnostic_metrics=json.dumps(
                    {
                        "caddy_access_logs_available": "false",
                        "caddy_access_logs_reason": "no_access_events_in_recent_6h",
                    }
                ),
            )
        )
        self.assertEqual(absent_status, 0)
        self.assertIn("**Verdict: GO**", absent_report)
        self.assertIn("cannot calculate an HTTP 5xx rate", absent_report)
        self.assertIn("deploy/production/Caddyfile.production", absent_report)
        self.assertIn("/data/lunidex-access.json", absent_report)
        self.assertNotIn("has no `log` directive", absent_report)

        available_report, available_status = build_report(
            healthy_audit(
                caddy_access_logs_available="true",
                diagnostic_metrics=json.dumps(
                    {
                        "caddy_access_logs_available": "true",
                        "caddy_access_logs_reason": "available",
                        "caddy_access_log_request_count": "42",
                        "caddy_route_family_public_profile_page_count": "30",
                        "caddy_status_2xx_count": "40",
                        "caddy_status_5xx_count": "2",
                    }
                ),
            )
        )
        self.assertEqual(available_status, 0)
        self.assertIn("**Verdict: GO**", available_report)
        self.assertIn("`caddy_access_log_request_count=42`", available_report)
        self.assertIn("`caddy_status_5xx_count=2`", available_report)
        self.assertNotIn("cannot calculate an HTTP 5xx rate", available_report)

if __name__ == "__main__":
    unittest.main()
