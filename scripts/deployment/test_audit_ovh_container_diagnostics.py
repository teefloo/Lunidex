import json
import unittest
from collections import Counter
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from audit_ovh_container_diagnostics import (
    CADDY_ANONYMIZED_ROUTE_FAMILIES,
    CADDY_STATUS_CLASSES,
    CGROUP_STAT_BYTE_KEYS,
    CGROUP_STAT_COUNTER_KEYS,
    parse_cgroup_memory_limit,
    parse_docker_container_inventory,
    parse_docker_container_stats,
    parse_dangling_images,
    parse_docker_system_df,
    parse_heap_sample_memory,
    parse_meminfo,
    parse_pressure,
    parse_running_services,
    parse_host_service_resources,
    parse_root_disk_free_kib,
    sanitize_cgroup_path,
    heap_sampler_status,
    heap_sampler_summary_seen,
    parse_host_node_processes,
    parse_numeric_pairs,
    parse_proc_status,
    report_caddy_access_logs,
    report_disk_resources,
    report_cgroup_memory,
    report_heap_sampler,
    report_running_host_services,
    route_family,
    summarize_caddy_access_details,
    summarize_caddy_access_logs,
    summarize_route_family_diagnostics,
)


class AuditOvhContainerDiagnosticsTests(unittest.TestCase):
    def test_root_disk_parser_returns_only_root_available_blocks(self):
        df_output = (
            "Filesystem 1024-blocks Used Available Capacity Mounted on\n"
            "/dev/private-root 1000000 750000 250000 75% /\n"
            "/dev/private-opt 500000 400000 100000 80% /opt\n"
        )

        self.assertEqual(parse_root_disk_free_kib(df_output), 250000)
        self.assertIsNone(parse_root_disk_free_kib("filesystem malformed\n/dev/root 10 9 x 90% /\n"))

    def test_docker_system_df_parser_keeps_allowlisted_categories_and_numeric_totals(self):
        docker_df = "\n".join(
            [
                json.dumps({
                    "Type": "Images",
                    "TotalCount": "8",
                    "Active": "6",
                    "Size": "12.34GB",
                    "Reclaimable": "2.50GB (20%)",
                }),
                json.dumps({
                    "Type": "Containers",
                    "TotalCount": "4",
                    "Active": "2",
                    "Size": "1.5GiB",
                    "Reclaimable": "512MiB (33%)",
                }),
                json.dumps({
                    "Type": "Build Cache",
                    "TotalCount": "42",
                    "Active": "0",
                    "Size": "4.25GB",
                    "Reclaimable": "4.25GB (100%)",
                }),
                json.dumps({
                    "Type": "Private data /mnt/secret",
                    "TotalCount": 1,
                    "Active": 0,
                    "Size": "secret-size",
                    "Reclaimable": "secret-reclaimable",
                }),
                "not-json private-volume-name",
            ]
        )

        parsed = parse_docker_system_df(docker_df)
        self.assertEqual(
            parsed,
            {
                "images": {
                    "total_count": 8,
                    "active_count": 6,
                    "size_bytes_estimate": 12_340_000_000,
                    "reclaimable_bytes_estimate": 2_500_000_000,
                },
                "containers": {
                    "total_count": 4,
                    "active_count": 2,
                    "size_bytes_estimate": 1_610_612_736,
                    "reclaimable_bytes_estimate": 536_870_912,
                },
                "build_cache": {
                    "total_count": 42,
                    "active_count": 0,
                    "size_bytes_estimate": 4_250_000_000,
                    "reclaimable_bytes_estimate": 4_250_000_000,
                },
            },
        )
        self.assertNotIn("private", json.dumps(parsed))

    def test_dangling_image_parser_aggregates_count_and_size_without_emitting_ids(self):
        dangling_images = (
            "a1b2c3d4e5f6|1.25GB\n"
            "abcdef123456|250MB\n"
            "not-an-image-id|999GB\n"
            "0123456789ab|private-size\n"
        )

        self.assertEqual(
            parse_dangling_images(dangling_images),
            {"count": 3, "size_bytes_estimate": None},
        )
        self.assertEqual(
            parse_dangling_images("a1b2c3d4e5f6|1.25GB\nabcdef123456|250MB\n"),
            {"count": 2, "size_bytes_estimate": 1_500_000_000},
        )

    def test_disk_report_emits_only_aggregate_metrics_and_redacts_identifiers(self):
        command_results = {
            ("df", "-Pk", "/"): (
                "Filesystem 1024-blocks Used Available Capacity Mounted on\n"
                "/dev/private-root 1000000 750000 250000 75% /\n"
            ),
            ("docker", "system", "df", "--format", "json"): json.dumps({
                "Type": "Images",
                "TotalCount": 2,
                "Active": 1,
                "Size": "3.00GB",
                "Reclaimable": "2.00GB (66%)",
            }) + "\n" + json.dumps({
                "Type": "Build Cache",
                "TotalCount": 10,
                "Active": 0,
                "Size": "1.00GB",
                "Reclaimable": "1.00GB (100%)",
            }) + "\n" + json.dumps({
                "Type": "private-volume-secret",
                "TotalCount": 1,
                "Active": 0,
                "Size": "private-size-token",
                "Reclaimable": "private-reclaimable-token",
            }) + "\n",
            ("docker", "image", "ls", "--filter", "dangling=true", "--format", "{{.ID}}|{{.Size}}"):
                "a1b2c3d4e5f6|1.25GB\n",
        }
        invoked_commands = []

        def fake_run_command(arguments, timeout=15):
            invoked_commands.append(tuple(arguments))
            return command_results.get(tuple(arguments))

        output = StringIO()
        with patch("audit_ovh_container_diagnostics.run_command", side_effect=fake_run_command):
            with redirect_stdout(output):
                report_disk_resources()

        report = output.getvalue()
        self.assertIn("root_fs_free_kib=250000", report)
        self.assertIn("root_fs_free_bytes=256000000", report)
        self.assertIn("docker_system_df_images_reclaimable_bytes_estimate=2000000000", report)
        self.assertIn("docker_system_df_build_cache_reclaimable_bytes_estimate=1000000000", report)
        self.assertIn("docker_dangling_images_count=1", report)
        self.assertIn("docker_dangling_images_size_bytes_estimate=1250000000", report)
        for sensitive_value in (
            "/dev/private-root",
            "a1b2c3d4e5f6",
            "private-volume-secret",
            "private-size-token",
            "private-reclaimable-token",
            "1.25GB",
        ):
            self.assertNotIn(sensitive_value, report)
        self.assertTrue(all("prune" not in argument for command in invoked_commands for argument in command))

    def test_resource_audit_workflow_invokes_the_redacted_disk_report(self):
        repo_root = Path(__file__).resolve().parents[2]
        workflow = (repo_root / ".github/workflows/audit-ovh-resources.yml").read_text()

        self.assertIn("name: Inspect production memory, disk usage, and route-family logs by diagnostic run", workflow)
        self.assertIn("< scripts/deployment/audit_ovh_container_diagnostics.py", workflow)
        self.assertIn("python3 -m unittest discover -s scripts/deployment -p 'test_audit_ovh_container_diagnostics.py'", workflow)
        self.assertIn("comparison_phase:", workflow)
        self.assertIn("baseline_t0_run_id:", workflow)
        self.assertIn("baseline_t24_run_id:", workflow)
        self.assertIn("audit_diagnostic_metrics", workflow)
        self.assertIn("ovh_audit_snapshots.py sanitize", workflow)
        self.assertIn("ovh_audit_snapshots.py format", workflow)
        self.assertNotIn('printf \'%s\\n\' "$diagnostics_output"', workflow)
        self.assertNotIn("  schedule:", workflow)
        report_job = workflow.split("\n  report:", 1)[1].split("\n  audit-gate:", 1)[0]
        inspect_job = workflow.split("\n  inspect:", 1)[1].split("\n  report:", 1)[0]
        self.assertIn("actions: read", report_job)
        self.assertNotIn("actions: read", inspect_job)
        self.assertIn("ovh_audit_snapshots.py emit", workflow)
        self.assertIn("ovh_audit_snapshots.py validate-run", workflow)
        self.assertIn("--run-id \"$run_id\" --phase \"$phase\" --archive", workflow)
        self.assertIn("Upload sanitized OVH audit report", report_job)
        self.assertIn("retention-days: 7", report_job)
        self.assertNotIn("upload-artifact", inspect_job)
        metadata_validation = workflow.index("ovh_audit_snapshots.py validate-run")
        logs_download = workflow.index('actions/runs/$run_id/logs"')
        self.assertLess(metadata_validation, logs_download)

        summary_step = workflow.split(
            "- name: Retrieve one matching allowlisted heap memory sample", 1
        )[1].split("- name: Retrieve restart-safe memory points", 1)[0]
        self.assertIn('keys = ("rss", "heapTotal", "heapUsed", "external", "arrayBuffers", "heapLimit")', summary_step)
        self.assertIn('json.dumps({"memory": {key: memory[key] for key in keys}}', summary_step)
        self.assertNotIn("print(line)", summary_step)
        memory_points_step = workflow.split(
            "- name: Retrieve restart-safe memory points", 1
        )[1].split("- name: Remove temporary SSH key", 1)[0]
        self.assertIn("re.fullmatch(r\"\\[([0-9]+)", memory_points_step)
        self.assertIn("json.dumps(values, separators=(\",\", \":\"))", memory_points_step)
        self.assertNotIn("print(line)", memory_points_step)

        host_step = workflow.split(
            "- name: Inspect host and container resources without changing services", 1
        )[1].split("- name: Inspect production memory", 1)[0]
        self.assertNotIn('printf \'%s\\n\' "$host_output"', host_step)
        for raw_output in (
            "docker events",
            "docker ps --format",
            "Health.Log",
            "systemctl list-timers",
            "{{.Image}}",
        ):
            self.assertNotIn(raw_output, host_step)
        for read_only_guard in (
            "StrictHostKeyChecking=yes",
            "audit_container_status)",
            "audit_container_started_at)",
            "audit_docker_cpu_pct)",
            "audit_host_ram_available_bytes|audit_root_fs_free_bytes)",
        ):
            self.assertIn(read_only_guard, host_step)
        for mutating_command in (
            "docker rm ", "docker stop ", "docker restart ", "docker start ",
            "systemctl start ", "systemctl stop ", "systemctl restart ",
            "systemctl enable ", "systemctl disable ",
        ):
            self.assertNotIn(mutating_command, inspect_job)
        probe = (repo_root / "scripts/deployment/probe_ovh_https.sh").read_text()
        self.assertIn("--output /dev/null", probe)
        self.assertIn("https://lunidex.app${path}", probe)
        self.assertNotIn("-X POST", probe)
        self.assertNotIn("--data", probe)

    def test_cgroup_parsers_keep_only_selected_numeric_fields(self):
        events = parse_numeric_pairs(
            "low 0\nhigh 2\noom_kill 1\nsecret_field 99\nmalformed value\n",
            ("low", "high", "oom_kill"),
        )
        self.assertEqual(events, {"low": 0, "high": 2, "oom_kill": 1})

        status = parse_proc_status(
            "Name:\tnode\nVmHWM:\t120000 kB\nVmRSS:\t80000 kB\nUid:\t1001\n"
        )
        self.assertEqual(status, {"VmHWM": "120000", "VmRSS": "80000"})

    def test_host_memory_parser_normalizes_only_available_memory_and_swap(self):
        parsed = parse_meminfo(
            "MemTotal: 4000000 kB\nMemAvailable: 1250000 kB\n"
            "SwapTotal: 512000 kB\nSwapFree: 256000 kB\nSecret: 12 kB\n"
        )

        self.assertEqual(
            parsed,
            {
                "MemAvailable": 1_280_000_000,
                "SwapTotal": 524_288_000,
                "SwapFree": 262_144_000,
            },
        )
        self.assertNotIn("Secret", parsed)

    def test_pressure_parser_keeps_only_bounded_psi_averages_and_totals(self):
        parsed = parse_pressure(
            "some avg10=1.25 avg60=2.5 avg300=3.0 total=12345 secret=host-name\n"
            "full avg10=0.00 avg60=0.05 avg300=0.10 total=678\n"
            "private avg10=99.0 total=10\n"
            "some avg10=101.0 avg60=nan avg300=4 total=999999999999999999999999\n"
        )

        self.assertEqual(
            parsed,
            {
                "some_avg10": "1.25",
                "some_avg60": "2.5",
                "some_avg300": "3.0",
                "some_total": "12345",
                "full_avg10": "0.00",
                "full_avg60": "0.05",
                "full_avg300": "0.10",
                "full_total": "678",
            },
        )

    def test_cgroup_memory_limit_and_path_sanitizers(self):
        self.assertEqual(parse_cgroup_memory_limit("max\n"), "max")
        self.assertEqual(parse_cgroup_memory_limit("2048\n"), "2048")
        self.assertEqual(parse_cgroup_memory_limit("secret\n"), "unavailable")
        self.assertEqual(
            sanitize_cgroup_path("/system.slice/docker-a1b2c3.scope"),
            "/system.slice/docker-a1b2c3.scope",
        )
        self.assertIsNone(sanitize_cgroup_path("/system.slice/../private"))
        self.assertIsNone(sanitize_cgroup_path("/system.slice/private path"))

    def test_heap_summary_parser_returns_only_six_exact_memory_counters(self):
        memory = {
            "rss": 1000,
            "heapTotal": 700,
            "heapUsed": 500,
            "external": 200,
            "arrayBuffers": 100,
            "heapLimit": 2000,
        }
        log_text = "ordinary app log\n" + (
            "LUNIDEX_HEAP_SAMPLE_SUMMARY_1234-2="
            + json.dumps({"frames": [{"sourceFile": "private.ts"}], "stacks": [], "memory": memory})
        )

        self.assertEqual(parse_heap_sample_memory(log_text, "1234-2"), memory)
        self.assertEqual(parse_heap_sample_memory(log_text, "9999-1"), {})
        self.assertEqual(
            parse_heap_sample_memory(
                "LUNIDEX_HEAP_SAMPLE_SUMMARY_1234-2="
                + json.dumps({"memory": {**memory, "private": "do-not-emit"}}),
                "1234-2",
            ),
            {},
        )

    def test_heap_memory_report_avoids_environment_and_emits_only_exact_run_counters(self):
        memory = {
            "rss": 1000,
            "heapTotal": 700,
            "heapUsed": 500,
            "external": 200,
            "arrayBuffers": 100,
            "heapLimit": 2000,
        }
        log_text = "\n".join(
            [
                "unrelated private@example.com password=secret",
                "LUNIDEX_HEAP_SAMPLE_SUMMARY_1234-2="
                + json.dumps({
                    "frames": [{"functionName": "customer@example.com", "sourceFile": "/private/data.js"}],
                    "stacks": [],
                    "memory": memory,
                }),
                "LUNIDEX_ROUTE_FAMILY_V1 run=1234-2 family=localized_pokemon method=GET",
            ]
        )
        invoked_commands = []

        def fake_run_command(arguments, timeout=15):
            invoked_commands.append(tuple(arguments))
            return log_text

        output = StringIO()
        with patch("audit_ovh_container_diagnostics.run_command", side_effect=fake_run_command):
            with redirect_stdout(output):
                report_heap_sampler("1234-2")

        report = output.getvalue()
        self.assertIn("app_node_heap_rss_bytes=1000", report)
        self.assertIn("app_route_family_localized_pokemon_count=1", report)
        self.assertNotIn("customer@example.com", report)
        self.assertNotIn("/private/data.js", report)
        self.assertNotIn("password=secret", report)
        self.assertEqual(
            invoked_commands,
            [("docker", "logs", "--since", "6h", "--tail", "5000", "lunidex-production-app")],
        )

    def test_heap_memory_report_skips_log_reads_without_an_exact_run_identifier(self):
        invoked_commands = []
        output = StringIO()
        with patch(
            "audit_ovh_container_diagnostics.run_command",
            side_effect=lambda *args, **kwargs: invoked_commands.append(args),
        ):
            with redirect_stdout(output):
                report_heap_sampler("private-run-id")

        self.assertEqual(invoked_commands, [])
        self.assertIn("app_node_heap_rss_bytes=unavailable", output.getvalue())
        self.assertNotIn("private-run-id", output.getvalue())

    def test_container_and_service_inventory_sanitizers_keep_names_and_states(self):
        inventory = parse_docker_container_inventory(
            "lunidex-caddy|running\nprivate name|running\n"
            "lunidex-old|exited\nunknown|secret-state\n"
        )
        services = parse_running_services(
            "docker.service loaded active running Docker Application Container Engine\n"
            "private unit loaded active running personal description\n"
            "ssh.service loaded active running OpenBSD Secure Shell server\n"
        )

        self.assertEqual(inventory, [("lunidex-caddy", "running"), ("lunidex-old", "exited")])
        self.assertEqual(services, ["docker.service", "ssh.service"])

    def test_docker_stats_parser_normalizes_per_container_cpu_and_memory(self):
        parsed = parse_docker_container_stats(
            "lunidex-app|1.50%|123.5MiB / 2GiB|6.03%\n"
            "lunidex-caddy|0.25%|40MiB / 256MiB|15.62%\n"
            "private service|999.0%|secret / private|secret%\n"
        )
        self.assertEqual(
            parsed,
            [
                ("lunidex-app", "1.50", 129_499_136, 2_147_483_648, "6.03"),
                ("lunidex-caddy", "0.25", 41_943_040, 268_435_456, "15.62"),
            ],
        )

    def test_systemd_resource_parser_keeps_only_validated_units_and_numeric_values(self):
        parsed = parse_host_service_resources(
            "Id=docker.service\nCPUUsageNSec=9400000\nMemoryCurrent=73400320\n\n"
            "Id=ssh.service\nCPUUsageNSec=not-a-number\nMemoryCurrent=18446744073709551615\n"
            "Id=private.service\nCPUUsageNSec=999\nMemoryCurrent=999\n",
            ["docker.service", "ssh.service"],
        )

        self.assertEqual(
            parsed,
            [
                ("docker.service", "9400000", "73400320"),
                ("ssh.service", "unavailable", "unavailable"),
            ],
        )

    def test_host_service_report_collects_only_bounded_read_only_resource_properties(self):
        list_units = ("systemctl", "list-units", "--type=service", "--state=running", "--no-legend", "--no-pager")
        show_units = (
            "systemctl", "show", "--no-pager", "--property=Id", "--property=CPUUsageNSec",
            "--property=MemoryCurrent", "docker.service", "ssh.service",
        )
        command_results = {
            list_units: (
                "docker.service loaded active running Docker\n"
                "ssh.service loaded active running SSH\n"
            ),
            show_units: (
                "Id=docker.service\nCPUUsageNSec=9400000\nMemoryCurrent=73400320\n\n"
                "Id=ssh.service\nCPUUsageNSec=1000\nMemoryCurrent=4096\n"
            ),
        }
        invoked_commands = []

        def fake_run_command(arguments, timeout=15):
            invoked_commands.append(tuple(arguments))
            return command_results.get(tuple(arguments))

        output = StringIO()
        with patch("audit_ovh_container_diagnostics.run_command", side_effect=fake_run_command):
            with redirect_stdout(output):
                report_running_host_services()

        report = output.getvalue()
        self.assertIn("host_service_resource_1_name=docker.service", report)
        self.assertIn("host_service_resource_1_cpu_ns=9400000", report)
        self.assertIn("host_service_resource_1_memory_current_bytes=73400320", report)
        self.assertIn("host_service_resource_2_name=ssh.service", report)
        self.assertTrue(all(command[0] == "systemctl" for command in invoked_commands))
        self.assertTrue(all("show-environment" not in command for command in invoked_commands))

    def test_cgroup_report_names_every_known_v2_memory_stat_key_with_its_unit(self):
        output = StringIO()
        with redirect_stdout(output):
            report_cgroup_memory(None)
        report = output.getvalue()
        expected = {
            f"app_cgroup_memory_stat_{key}_{suffix}=unavailable"
            for keys, suffix in ((CGROUP_STAT_BYTE_KEYS, "bytes"), (CGROUP_STAT_COUNTER_KEYS, "count"))
            for key in keys
        }

        self.assertEqual(len(CGROUP_STAT_BYTE_KEYS + CGROUP_STAT_COUNTER_KEYS), 71)
        self.assertTrue(expected.issubset(set(report.splitlines())))

    def test_host_process_parser_matches_next_server_comm_with_version_suffix(self):
        process_table = (
            "PID %CPU RSS COMMAND\n"
            "410 0.0 744 docker-init\n"
            "418 52.4 2125532 next-server (v22.23.4)\n"
            "419 21.0 100000 next-server (v22.23\n"
            "422 0.1 24000 sh\n"
        )
        self.assertEqual(
            parse_host_node_processes(process_table),
            [(418, "52.4", 2125532), (419, "21.0", 100000)],
        )

    def test_heap_sampler_reports_state_without_environment_values(self):
        result = heap_sampler_status(
            [
                "NODE_ENV=production",
                "LUNIDEX_HEAP_SAMPLER_DIAGNOSTIC=enabled",
                "LUNIDEX_HEAP_SAMPLER_EXPIRES_AT=2000",
                "LUNIDEX_HEAP_SAMPLER_RUN_ID=1234-2",
                "DATABASE_URL=private-value",
            ],
            now=1000,
        )
        self.assertEqual(
            result,
            {
                "enabled": "true",
                "expiry_state": "future",
                "run_id_valid": "true",
                "configured_window_active": "true",
            },
        )
        self.assertNotIn("private-value", " ".join(result.values()))
        self.assertNotIn("2000", " ".join(result.values()))

    def test_sampler_window_is_inactive_when_expired_or_run_id_is_invalid(self):
        result = heap_sampler_status(
            [
                "NODE_ENV=production",
                "LUNIDEX_HEAP_SAMPLER_DIAGNOSTIC=enabled",
                "LUNIDEX_HEAP_SAMPLER_EXPIRES_AT=1000",
                "LUNIDEX_HEAP_SAMPLER_RUN_ID=secret-run-id",
            ],
            now=1000,
        )
        self.assertEqual(result["expiry_state"], "expired")
        self.assertEqual(result["run_id_valid"], "false")
        self.assertEqual(result["configured_window_active"], "false")
        self.assertNotIn("secret-run-id", " ".join(result.values()))

    def test_sampler_log_check_returns_presence_without_returning_log_content(self):
        self.assertTrue(
            heap_sampler_summary_seen(
                "LUNIDEX_HEAP_SAMPLE_SUMMARY_1234-2={\"frames\":[\"private-source\"]}"
            )
        )
        self.assertFalse(heap_sampler_summary_seen("ordinary startup log with no diagnostic marker"))

    def test_route_family_diagnostic_counts_only_allowlisted_fields(self):
        log_text = "\n".join(
            [
                "2026-11-19T12:00:00Z LUNIDEX_ROUTE_FAMILY_V1 run=1234-5 family=localized_tcg_cards method=GET",
                "2026-11-19T12:00:00Z LUNIDEX_ROUTE_FAMILY_V1 run=1234-5 family=localized_tcg_collection method=GET",
                "2026-11-19T12:00:00Z LUNIDEX_ROUTE_FAMILY_V1 run=1234-5 family=localized_tcg method=GET",
                "2026-11-19T12:00:01Z LUNIDEX_ROUTE_FAMILY_V1 run=1234-5 family=scanner_probe method=HEAD",
                "2026-11-19T12:00:02Z LUNIDEX_ROUTE_FAMILY_V1 run=1234-5 family=secret-path method=GET",
                "2026-11-19T12:00:03Z LUNIDEX_ROUTE_FAMILY_V1 run=1234-5 family=localized_tcg method=DELETE",
                "2026-11-19T12:00:04Z LUNIDEX_ROUTE_FAMILY_V1 run=2345-6 family=localized_tcg method=GET",
                "unrelated log private-card-id /en/tcg/cards/private-card-id?token=private-query",
            ]
        )

        counts = summarize_route_family_diagnostics(log_text, "1234-5")
        summary = " ".join(f"{key}={value}" for key, value in sorted(counts.items()))

        self.assertEqual(
            counts,
            Counter({
                "localized_tcg": 1,
                "localized_tcg_cards": 1,
                "localized_tcg_collection": 1,
                "scanner_probe": 1,
            }),
        )
        self.assertEqual(summarize_route_family_diagnostics(log_text, "invalid-run-id"), Counter())
        self.assertNotIn("private-card-id", summary)
        self.assertNotIn("private-query", summary)
        self.assertNotIn("secret-path", summary)

    def test_route_family_strips_query_and_dynamic_identifiers(self):
        self.assertEqual(
            route_family("/en/pokemon/private-pokemon-id?token=private-query"),
            "localized_pokemon",
        )
        self.assertEqual(route_family("/en/tcg"), "localized_tcg_home")
        self.assertEqual(
            route_family("/en/tcg/cards/private-card-id?token=private-query"),
            "localized_tcg_cards",
        )
        self.assertEqual(route_family("/fr/tcg/sets/private-set-id"), "localized_tcg_sets")
        self.assertEqual(
            route_family("/en/tcg/collection/fr/private-set-id"),
            "localized_tcg_collection",
        )
        self.assertEqual(
            route_family("/en/tcg/sealed/market/private-product-id"),
            "localized_tcg_sealed",
        )
        self.assertEqual(
            route_family("/en/tcg/illustrators/private-artist"),
            "localized_tcg_illustrators",
        )
        self.assertEqual(route_family("/en/tcg/pull-rates/private-study"), "localized_tcg_other")
        self.assertEqual(route_family("/api/auth/callback?code=private-code"), "api_auth")
        self.assertEqual(route_family("/fr/pokedex/anything"), "localized_pokedex")
        self.assertEqual(route_family("/manifest.webmanifest"), "static_metadata")

    def test_caddy_summary_emits_only_allowlisted_route_families(self):
        raw_events = [
            {
                "logger": "http.log.access.log0",
                "msg": "handled request",
                "request": {
                    "uri": "/en/pokemon/private-pokemon-id?token=private-query",
                    "remote_ip": "203.0.113.18",
                },
            },
            {
                "logger": "http.log.access.log0",
                "msg": "handled request",
                "request": {
                    "uri": "/api/auth/session?session_id=private-session-id",
                    "remote_ip": "203.0.113.19",
                },
            },
            {"level": "info", "msg": "server running", "request": {"uri": "/private-path"}},
        ]
        available, counts = summarize_caddy_access_logs(
            "\n".join(json.dumps(event) for event in raw_events)
        )
        summary = " ".join(f"{key}={value}" for key, value in sorted(counts.items()))
        self.assertTrue(available)
        self.assertEqual(
            counts,
            Counter({"localized_pokemon": 1, "api_auth": 1}),
        )
        for sensitive_value in (
            "private-pokemon-id",
            "private-query",
            "private-session-id",
            "203.0.113.18",
            "203.0.113.19",
            "/private-path",
        ):
            self.assertNotIn(sensitive_value, summary)

    def test_non_access_caddy_logs_are_reported_as_absent(self):
        available, counts = summarize_caddy_access_logs(
            '{"level":"info","msg":"server running","logger":"admin.api"}\n'
            '{"level":"info","msg":"handled request"}\n'
            "plain text error line\n"
        )
        self.assertFalse(available)
        self.assertEqual(counts, Counter())

    def test_caddy_anonymized_json_logs_validate_allowlist_status_and_min_ts(self):
        self.assertEqual(len(CADDY_ANONYMIZED_ROUTE_FAMILIES), 27)
        self.assertEqual(CADDY_STATUS_CLASSES, ("2xx", "3xx", "4xx", "5xx", "other"))
        now = 1_797_086_520.0
        min_ts = now - 6 * 3600
        events = [
            {
                "level": "info",
                "ts": now - 10,
                "logger": "http.log.access.log0",
                "msg": "handled request",
                "duration": 0.000104584,
                "status": 200,
                "traffic_class": "unclassified",
                "http_method": "GET",
                "route_family": "public_profile_page",
            },
            {
                "level": "info",
                "ts": now - 5,
                "logger": "http.log.access.log0",
                "msg": "handled request",
                "status": 404,
                "route_family": "/secret/path?token=leaked-secret",
            },
            {
                "level": "info",
                "ts": now - 1,
                "msg": "handled request",
                "status": 503,
                "route_family": "home_page",
            },
            {
                "level": "info",
                "ts": now - 1,
                "logger": "http.log.access.log0",
                "msg": "handled request",
                "status": True,
                "route_family": "health_api",
            },
            {
                "level": "info",
                "ts": min_ts - 1,
                "logger": "http.log.access.log0",
                "msg": "handled request",
                "status": 500,
                "route_family": "neon_auth_api",
            },
            {
                "level": "info",
                "ts": True,
                "logger": "http.log.access.log0",
                "msg": "handled request",
                "status": 200,
                "route_family": "page",
            },
            {
                "level": "info",
                "ts": now - 1,
                "logger": "admin.api",
                "msg": "server running",
            },
        ]
        raw = "\n".join(json.dumps(event) for event in events)
        available, route_counts, status_counts = summarize_caddy_access_details(
            raw, min_ts=min_ts
        )
        self.assertTrue(available)
        self.assertEqual(
            route_counts,
            Counter(
                {
                    "public_profile_page": 1,
                    "unclassified": 1,
                    "home_page": 1,
                    "health_api": 1,
                }
            ),
        )
        self.assertEqual(status_counts, Counter({"2xx": 1, "4xx": 1, "5xx": 1}))
        self.assertNotIn("leaked-secret", " ".join(route_counts))
        self.assertNotIn("/secret/path", " ".join(route_counts))

    def test_report_caddy_access_logs_prefers_anonymized_file_and_falls_back_to_docker_logs(self):
        now = 1_797_086_520.0
        file_line = json.dumps(
            {
                "level": "info",
                "ts": now - 30,
                "logger": "http.log.access.log0",
                "msg": "handled request",
                "status": 200,
                "route_family": "public_profile_page",
            }
        )
        invoked_commands = []

        def fake_run_file(arguments, timeout=15):
            invoked_commands.append(tuple(arguments))
            if arguments[:3] == ["docker", "exec", "lunidex-caddy"]:
                return file_line + "\n"
            return None

        output = StringIO()
        with (
            patch("audit_ovh_container_diagnostics.time.time", return_value=now),
            patch("audit_ovh_container_diagnostics.run_command", side_effect=fake_run_file),
            redirect_stdout(output),
        ):
            report_caddy_access_logs()

        report = output.getvalue()
        self.assertEqual(
            invoked_commands,
            [("docker", "exec", "lunidex-caddy", "tail", "-n", "5000", "/data/lunidex-access.json")],
        )
        self.assertIn("caddy_access_logs_available=true", report)
        self.assertIn("caddy_access_logs_reason=available", report)
        self.assertIn("caddy_access_log_request_count=1", report)
        self.assertIn("caddy_route_family_public_profile_page_count=1", report)
        self.assertIn("caddy_status_2xx_count=1", report)
        self.assertIn("caddy_status_5xx_count=0", report)

        # Fallback to docker logs when file is absent or empty over 6h
        fallback_commands = []
        legacy_line = json.dumps(
            {
                "logger": "http.log.access.log0",
                "msg": "handled request",
                "status": 502,
                "request": {"uri": "/en/pokemon/private-name"},
            }
        )

        def fake_run_fallback(arguments, timeout=15):
            fallback_commands.append(tuple(arguments))
            if arguments[:2] == ["docker", "logs"]:
                return legacy_line + "\n"
            return None

        fallback_output = StringIO()
        with (
            patch("audit_ovh_container_diagnostics.time.time", return_value=now),
            patch("audit_ovh_container_diagnostics.run_command", side_effect=fake_run_fallback),
            redirect_stdout(fallback_output),
        ):
            report_caddy_access_logs()

        fallback_report = fallback_output.getvalue()
        self.assertEqual(
            fallback_commands,
            [
                ("docker", "exec", "lunidex-caddy", "tail", "-n", "5000", "/data/lunidex-access.json"),
                ("docker", "logs", "--since", "6h", "--tail", "5000", "lunidex-caddy"),
            ],
        )
        self.assertIn("caddy_access_logs_available=true", fallback_report)
        self.assertIn("caddy_route_family_localized_pokemon_count=1", fallback_report)
        self.assertIn("caddy_status_5xx_count=1", fallback_report)
        self.assertNotIn("private-name", fallback_report)

        # Both unavailable -> container_unavailable_or_unreadable
        unavailable_output = StringIO()
        with (
            patch("audit_ovh_container_diagnostics.run_command", return_value=None),
            redirect_stdout(unavailable_output),
        ):
            report_caddy_access_logs()
        self.assertIn("caddy_access_logs_available=false", unavailable_output.getvalue())
        self.assertIn(
            "caddy_access_logs_reason=container_unavailable_or_unreadable",
            unavailable_output.getvalue(),
        )

        # File readable with stale events and docker logs empty -> no_access_events_in_recent_6h
        stale_line = json.dumps(
            {
                "level": "info",
                "ts": now - 7 * 3600,
                "logger": "http.log.access.log0",
                "msg": "handled request",
                "status": 200,
                "route_family": "home_page",
            }
        )
        stale_output = StringIO()
        with (
            patch("audit_ovh_container_diagnostics.time.time", return_value=now),
            patch(
                "audit_ovh_container_diagnostics.run_command",
                side_effect=lambda args, timeout=15: stale_line if args[1] == "exec" else "",
            ),
            redirect_stdout(stale_output),
        ):
            report_caddy_access_logs()
        self.assertIn("caddy_access_logs_available=false", stale_output.getvalue())
        self.assertIn(
            "caddy_access_logs_reason=no_access_events_in_recent_6h",
            stale_output.getvalue(),
        )


if __name__ == "__main__":
    unittest.main()
