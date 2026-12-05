import json
import os
import unittest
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


class RenderOvhStabilityReportTests(unittest.TestCase):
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
        self.assertIn("cgroup hors inactive_file (pas le heap)", report)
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
        self.assertIn(f"`{'a' * 64}`", report)
        self.assertIn("`987654`", report)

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
            "100", "t0", container_id, cgroup_path, "987654", "2026-12-01T10:00:00Z"
        )
        report, status = build_report(
            healthy_audit(
                comparison_phase="t24",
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
            "100", "t0", container_id, cgroup_path, "987654", "2026-12-01T10:00:00Z",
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
            healthy_audit(node_rss_kib="800000")
        )

        self.assertEqual(status, 1)
        self.assertIn("**Verdict: NO-GO**", report)
        self.assertIn("**OVH memory verdict: NO-GO**", report)
        self.assertIn("exceeds 125% of the T+1 reference", report)
        self.assertIn("/ 0 / 0 / 0 |", report)

    def test_t48_anonymous_memory_growth_is_no_go_without_oom(self):
        report, status = build_report(
            healthy_audit(cgroup_anon_bytes="900000000")
        )

        self.assertEqual(status, 1)
        self.assertIn("**OVH memory verdict: NO-GO**", report)
        self.assertIn("cgroup anonymous memory exceeds 125% of the T+1 reference", report)
        self.assertIn("Cgroup memory.events max / oom / oom-kill / group-kill", report)
        self.assertIn(" / 0 / 0 / 0 |", report)

    def test_t48_cache_growth_can_explain_cgroup_total_without_becoming_heap(self):
        report, status = build_report(
            healthy_audit(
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
        report, status = build_report(healthy_audit(cgroup_event_max="1"))

        self.assertEqual(status, 1)
        self.assertIn("cgroup memory.events max pressure count is 1", report)
        self.assertIn("| Cgroup memory.events max / oom / oom-kill / group-kill | 0 / 0 / 0 / 0 | 1 / 0 / 0 / 0 |", report)

    def test_t48_unexplained_cgroup_growth_is_no_go(self):
        report, status = build_report(
            healthy_audit(
                cgroup_current_bytes="1800000000",
                cgroup_anon_bytes="480000000",
                cgroup_file_bytes="600000000",
                cgroup_inactive_file_bytes="500000000",
                node_rss_kib="625580",
            )
        )

        self.assertEqual(status, 1)
        self.assertIn("**OVH memory verdict: NO-GO**", report)
        self.assertIn("cgroup outside inactive_file exceeds 125% of the T+1 reference", report)

    def test_t48_remainder_over_limit_is_no_go_even_when_total_is_under_limit(self):
        report, status = build_report(
            healthy_audit(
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
        self.assertIn("cgroup outside inactive_file exceeds 125% of the T+1 reference", report)
        self.assertIn("this cgroup remainder is not a heap measurement", report)

    def test_t48_invalid_current_or_cache_metrics_are_incomplete_not_go(self):
        report, status = build_report(
            healthy_audit(cgroup_current_bytes="800000000", cgroup_inactive_file_bytes="900000000")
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

if __name__ == "__main__":
    unittest.main()
