import json
import os
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import diagnose_schema_contracts as diagnostic


DIRECT_URL = (
    "postgresql://fixture-user:fixture-password@"
    "ep-diagnostic.us-east-1.aws.neon.tech/lunidex?sslmode=verify-full"
)
POOLER_URL = (
    "postgresql://fixture-user:fixture-password@"
    "ep-diagnostic-pooler.us-east-1.aws.neon.tech/lunidex?sslmode=require"
)
PREFLIGHT_URL = "postgresql://postgres:diagnostics-only@127.0.0.1:5432/postgres"


class ConnectionParsingTests(unittest.TestCase):
    def test_direct_and_pooler_classification_are_booleans(self):
        direct = diagnostic.parse_connection_url(DIRECT_URL)
        pooler = diagnostic.parse_connection_url(POOLER_URL)

        self.assertIs(direct.pooler_endpoint, False)
        self.assertIs(pooler.pooler_endpoint, True)

    def test_url_diagnostics_are_booleans_and_never_contain_identifiers(self):
        direct_config, direct = diagnostic.inspect_connection_url(DIRECT_URL)
        pooler_config, pooler = diagnostic.inspect_connection_url(POOLER_URL)
        rendered = json.dumps({"direct": direct.as_dict(), "pooler": pooler.as_dict()})

        self.assertIs(direct.url_valid, True)
        self.assertIs(direct.startup_options_present, False)
        self.assertIs(direct.direct_endpoint, True)
        self.assertIs(direct.pooler_endpoint, False)
        self.assertIs(pooler.direct_endpoint, False)
        self.assertIs(pooler.pooler_endpoint, True)
        self.assertIs(direct_config.pooler_endpoint, False)
        self.assertIs(pooler_config.pooler_endpoint, True)
        self.assertNotIn("fixture-user", rendered)
        self.assertNotIn("fixture-password", rendered)
        self.assertNotIn("ep-diagnostic", rendered)

    def test_options_presence_is_reported_without_echoing_its_value(self):
        url = DIRECT_URL + "&options=-c%20private_setting=1"

        with self.assertRaises(diagnostic.DiagnosticFailure) as caught:
            diagnostic.inspect_connection_url(url)

        self.assertEqual(caught.exception.category, "startup_parameter")
        self.assertEqual(caught.exception.phase, "url_validation")
        self.assertIs(caught.exception.url_diagnostics.startup_options_present, True)
        rendered = diagnostic.render_url_preflight(caught.exception.url_diagnostics)
        self.assertNotIn("private_setting", rendered)
        self.assertNotIn("fixture-password", rendered)

    def test_startup_options_are_rejected_without_echoing_url(self):
        url = DIRECT_URL + "&options=-c%20statement_timeout%3D0"

        with self.assertRaises(diagnostic.DiagnosticFailure) as caught:
            diagnostic.parse_connection_url(url)

        self.assertEqual(caught.exception.category, "startup_parameter")
        self.assertIsNone(caught.exception.sqlstate)
        self.assertNotIn("fixture-password", str(caught.exception))

    def test_invalid_urls_have_a_parsing_category_only(self):
        with self.assertRaises(diagnostic.DiagnosticFailure) as caught:
            diagnostic.parse_connection_url("not a database URL containing private text")

        self.assertEqual(caught.exception.category, "parsing")
        self.assertIsNone(caught.exception.sqlstate)
        self.assertEqual(caught.exception.phase, "url_validation")
        self.assertIs(caught.exception.url_diagnostics.url_valid, False)


class PreflightGuardTests(unittest.TestCase):
    def test_preflight_requires_github_actions_and_fixed_service_url(self):
        config = diagnostic.validate_preflight_target(PREFLIGHT_URL, "true")
        self.assertEqual(config.host, "127.0.0.1")
        self.assertEqual(config.port, 5432)
        self.assertEqual(config.database, "postgres")

        with self.assertRaises(diagnostic.DiagnosticFailure):
            diagnostic.validate_preflight_target(PREFLIGHT_URL, None)
        with self.assertRaises(diagnostic.DiagnosticFailure):
            diagnostic.validate_preflight_target(PREFLIGHT_URL, "false")

    def test_preflight_rejects_ambiguous_local_database_before_writing(self):
        local_url = "postgresql://postgres:diagnostics-only@localhost:5432/postgres"
        with patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}):
            with patch.object(diagnostic.subprocess, "run") as subprocess_run:
                with self.assertRaises(diagnostic.DiagnosticFailure):
                    diagnostic.run_preflight(local_url)
                subprocess_run.assert_not_called()


class ClassificationTests(unittest.TestCase):
    def test_only_structured_sqlstate_lines_are_extracted(self):
        self.assertEqual(
            diagnostic.extract_sqlstate("ERROR: 42601\n"),
            "42601",
        )
        self.assertIsNone(diagnostic.extract_sqlstate("ERROR: 42601: raw message text\n"))
        self.assertIsNone(
            diagnostic.extract_sqlstate("FATAL: password authentication failed for user private-name")
        )

    def test_categories_use_sqlstate_and_fixed_stage_only(self):
        cases = {
            "08P01": "startup_parameter",
            "28P01": "auth",
            "42501": "permissions",
            "57014": "timeout",
            "42601": "sql",
            "08006": "connection",
        }
        for state, expected in cases.items():
            with self.subTest(state=state):
                category, safe_state = diagnostic.classify_sqlstate(state, "contracts")
                self.assertEqual(category, expected)
                self.assertEqual(safe_state, state)

        self.assertEqual(
            diagnostic.classify_sqlstate("42704", "tls"),
            ("startup_parameter", "42704"),
        )
        for state in ("22023", "42704"):
            with self.subTest(state=state, stage="backend_tls_observation"):
                self.assertEqual(
                    diagnostic.classify_sqlstate(state, "backend_tls_observation"),
                    ("startup_parameter", state),
                )
        self.assertEqual(
            diagnostic.classify_sqlstate("42704", "contracts"),
            ("sql", "42704"),
        )

    def test_missing_sqlstate_never_uses_raw_error_text(self):
        raw_error = "could not connect to private-host as private-user"
        state = diagnostic.extract_sqlstate(raw_error)
        classification = diagnostic.classify_sqlstate(state, "connection")

        self.assertEqual(classification, ("connection", None))
        self.assertNotIn(raw_error, classification)
        self.assertEqual(diagnostic.classify_sqlstate(None, "tls"), ("connection", None))

    def test_libpq_dns_refused_tls_and_timeout_markers_are_allowlisted_and_redacted(self):
        cases = (
            (
                'psql: error: could not translate host name "secret-db.neon.tech" to address: Name or service not known\n',
                "connection",
                "secret-db.neon.tech",
            ),
            (
                'psql: error: connection to server at "secret-db.neon.tech" (192.0.2.7), port 5432 failed: Connection refused\n',
                "connection",
                "secret-db.neon.tech",
            ),
            (
                'psql: error: connection to server at "secret-db.neon.tech" (192.0.2.7), port 5432 failed: SSL error: certificate verify failed\n',
                "tls",
                "secret-db.neon.tech",
            ),
            (
                'psql: error: connection to server at "secret-db.neon.tech" (192.0.2.7), port 5432 failed: timeout expired\n',
                "timeout",
                "secret-db.neon.tech",
            ),
        )
        for stderr, expected_category, private_host in cases:
            with self.subTest(category=expected_category):
                category, sqlstate = diagnostic.classify_psql_failure(stderr, "tls")
                safe_output = json.dumps({"category": category, "sqlstate": sqlstate})
                self.assertEqual(category, expected_category)
                self.assertIsNone(sqlstate)
                self.assertNotIn(private_host, safe_output)
                self.assertNotIn("192.0.2.7", safe_output)

    def test_startup_parameter_and_auth_markers_hide_parameter_and_user(self):
        cases = (
            (
                'psql: error: unsupported startup parameter: "private_setting_name"\n',
                "startup_parameter",
                "private_setting_name",
            ),
            (
                'FATAL: unsupported startup parameter: private_setting_name\n',
                "startup_parameter",
                "private_setting_name",
            ),
            (
                'psql: error: password authentication failed for user "private-role-name"\n',
                "auth",
                "private-role-name",
            ),
            (
                'FATAL: password authentication failed for user private-role-name\n',
                "auth",
                "private-role-name",
            ),
            (
                'psql: error: connection to server at "private-host.neon.tech" (192.0.2.4), port 5432 failed: FATAL: password authentication failed for user "private-role-name"\n',
                "auth",
                "private-role-name",
            ),
        )
        for stderr, expected_category, private_value in cases:
            with self.subTest(category=expected_category):
                category, sqlstate = diagnostic.classify_psql_failure(stderr, "tls")
                safe_output = json.dumps({"category": category, "sqlstate": sqlstate})
                self.assertEqual(category, expected_category)
                self.assertIsNone(sqlstate)
                self.assertNotIn(private_value, safe_output)
                self.assertNotIn("private-host.neon.tech", safe_output)

    def test_sqlstate_takes_precedence_over_libpq_markers(self):
        stderr = 'FATAL: 08P01\npsql: error: SSL error: certificate verify failed\n'

        self.assertEqual(
            diagnostic.classify_psql_failure(stderr, "tls"),
            ("startup_parameter", "08P01"),
        )

    def test_host_text_cannot_inject_a_tls_classification(self):
        stderr = (
            'psql: error: connection to server at '
            '"fake-certificate verify failed.neon.tech" (192.0.2.9), '
            'port 5432 failed: Connection refused\n'
        )

        self.assertEqual(
            diagnostic.classify_psql_failure(stderr, "tls"),
            ("connection", None),
        )


class ReadOnlyQueryTests(unittest.TestCase):
    def test_every_query_has_its_own_bounded_read_only_transaction(self):
        queries = [
            diagnostic.TLS_SELECT,
            diagnostic.READ_ONLY_SELECT,
            diagnostic.MINIMAL_SELECT,
            diagnostic.CONTRACT_0003_SELECT,
            diagnostic.CONTRACT_0007_SELECT,
            diagnostic.CONTRACT_0009_SELECT,
            diagnostic.CONTRACT_0013_SELECT,
            diagnostic.REGISTRY_SELECT,
            *diagnostic.HISTORY_SELECTS.values(),
        ]

        for query in queries:
            with self.subTest(query_start=query[:36]):
                transaction = diagnostic.read_only_transaction(query)
                self.assertTrue(transaction.startswith("BEGIN READ ONLY;\n"))
                self.assertEqual(transaction.count("SET LOCAL "), 3)
                self.assertIn("current_setting('transaction_read_only')", transaction)
                self.assertTrue(transaction.rstrip().endswith("ROLLBACK;"))
                self.assertNotIn("COMMIT;", transaction)

    def test_contract_failure_does_not_skip_other_contracts(self):
        calls = []

        def execute(query, stage):
            calls.append(stage)
            self.assertTrue(query.startswith("BEGIN READ ONLY;"))
            if stage == "contract_0003":
                raise diagnostic.DiagnosticFailure("sql", "42601")
            migration = {
                "contract_0007": "migration_0007",
                "contract_0009": "migration_0009",
                "contract_0013": "migration_0013",
            }[stage]
            return {
                flag: False
                for flag in diagnostic.CONTRACT_FLAG_ALLOWLIST[migration]
            }

        outcomes = diagnostic.run_contract_steps(execute)

        self.assertEqual(calls, ["contract_0003", "contract_0007", "contract_0009", "contract_0013"])
        self.assertEqual(
            (outcomes["migration_0003"].failure_category, outcomes["migration_0003"].failure_sqlstate),
            ("sql", "42601"),
        )
        self.assertEqual(set(outcomes["migration_0007"].flags), set(diagnostic.CONTRACT_0007_FLAG_ALLOWLIST))
        self.assertEqual(set(outcomes["migration_0009"].flags), set(diagnostic.CONTRACT_0009_FLAG_ALLOWLIST))
        self.assertEqual(set(outcomes["migration_0013"].flags), set(diagnostic.CONTRACT_0013_FLAG_ALLOWLIST))

    def test_wrapper_rejects_multiple_statements_and_non_selects(self):
        for unsafe in (
            "DELETE FROM public.users",
            "SELECT 1; DELETE FROM public.users",
            "WITH changed AS (DELETE FROM public.users RETURNING 1) SELECT 1",
        ):
            with self.subTest(query=unsafe):
                with self.assertRaises(diagnostic.DiagnosticFailure):
                    diagnostic.read_only_transaction(unsafe)

    def test_migration_history_queries_return_aggregate_counts_only(self):
        for query in diagnostic.HISTORY_SELECTS.values():
            self.assertIn("'row_count'", query)
            self.assertIn("count(*)::bigint", query)
            self.assertNotIn("SELECT version", query)
            self.assertNotIn("SELECT name", query)

    def test_report_states_that_registry_counts_do_not_prove_applied_order(self):
        progress = diagnostic.DiagnosticProgress(
            url=diagnostic.UrlDiagnostics(
                url_valid=True,
                startup_options_present=False,
                pooler_endpoint=False,
                direct_endpoint=True,
            ),
            client_tls_verified=True,
            backend_tls=True,
            transaction_read_only=True,
            minimal_query_ok=True,
            phase="complete",
            contracts={
                name: diagnostic.ContractStageResult(flags={flag: False for flag in flags})
                for name, flags in diagnostic.CONTRACT_FLAG_ALLOWLIST.items()
            },
            registries={
                name: {"exists": False, "shape_ok": False}
                for name in diagnostic.ALLOWED_REGISTRIES
            },
        )
        report = diagnostic.render_report(progress)

        self.assertIn("do not prove applied migration IDs or order on Neon", report)
        self.assertIn("or migration idempotence", report)
        self.assertIn("Client TLS verified by sslmode=verify-full: yes", report)
        self.assertIn("Backend TLS observed by pg_stat_ssl: yes", report)

    def test_libpq_environment_does_not_inherit_startup_options(self):
        # The URL requests only `require`; the diagnostic still pins verify-full.
        config = diagnostic.parse_connection_url(POOLER_URL)
        with patch.dict(os.environ, {"PG" + "OPTIONS": "-c default_transaction_read_only=off"}):
            env = diagnostic.psql_environment(config, Path("/tmp/pgpass-test"), sslmode="verify-full")

        self.assertEqual(
            set(env),
            {"PATH", "HOME", "PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSFILE", "PGSSLMODE", "PGSSLROOTCERT"},
        )
        self.assertEqual(env["PGSSLMODE"], "verify-full")


class DiagnosticProgressTests(unittest.TestCase):
    @staticmethod
    def synthetic_runner(calls):
        def execute(sql, phase):
            calls.append(phase)
            if not sql.startswith("BEGIN READ ONLY;") or not sql.rstrip().endswith("ROLLBACK;"):
                raise AssertionError("diagnostic query did not use a bounded read-only transaction")
            if phase == "backend_tls_observation":
                return {"tls_active": False}
            if phase == "read_only_transaction":
                return {"transaction_read_only": True}
            if phase == "minimal_query":
                return {"minimal_query_ok": True}
            if phase.startswith("contract_"):
                migration = {
                    "contract_0003": "migration_0003",
                    "contract_0007": "migration_0007",
                    "contract_0009": "migration_0009",
                    "contract_0013": "migration_0013",
                }[phase]
                return {key: True for key in diagnostic.CONTRACT_FLAG_ALLOWLIST[migration]}
            if phase == "migration_registry":
                candidates = []
                for registry, flags in diagnostic.ALLOWED_REGISTRIES.items():
                    candidates.append({
                        "registry": registry,
                        "exists": False,
                        "is_table": False,
                        **{flag: False for flag in flags},
                    })
                return {"candidates": candidates}
            raise AssertionError("unexpected synthetic diagnostic phase")

        return execute

    def test_backend_tls_false_is_reported_without_failing_client_tls(self):
        calls = []
        events = []
        progress, failed = diagnostic.run_diagnostic(
            DIRECT_URL,
            query_runner=self.synthetic_runner(calls),
            on_url_validated=lambda state: events.append(diagnostic.render_url_preflight(state.url)),
        )

        self.assertFalse(failed)
        self.assertEqual(progress.client_tls_verified, True)
        self.assertEqual(progress.backend_tls, False)
        self.assertEqual(progress.failure_category, None)
        self.assertEqual(progress.phase, "complete")
        self.assertEqual(events[0], diagnostic.render_url_preflight(progress.url))
        self.assertEqual(calls[0], "backend_tls_observation")
        report = diagnostic.render_report(progress)
        self.assertIn("Client TLS verified by sslmode=verify-full: yes", report)
        self.assertIn("Backend TLS observed by pg_stat_ssl: no", report)
        self.assertNotIn("fixture-user", report)
        self.assertNotIn("fixture-password", report)
        self.assertNotIn("ep-diagnostic", report)

    def test_certificate_and_handshake_failures_have_safe_phase_and_category(self):
        failures = (
            'psql: error: connection to server at "private-host.neon.tech" (192.0.2.15), '
            'port 5432 failed: SSL error: certificate verify failed\n',
            'psql: error: SSL error: tlsv1 alert handshake failure\n',
        )
        for stderr in failures:
            with self.subTest(stderr=stderr):
                with patch.object(
                    diagnostic.subprocess,
                    "run",
                    return_value=SimpleNamespace(returncode=2, stderr=stderr, stdout=""),
                ):
                    with self.assertRaises(diagnostic.DiagnosticFailure) as caught:
                        diagnostic.run_read_only_query(
                            "SELECT 1;", "backend_tls_observation", {}
                        )
                failure = caught.exception

                def fail_query(_sql, _phase):
                    raise failure

                progress, failed = diagnostic.run_diagnostic(
                    DIRECT_URL,
                    query_runner=fail_query,
                )
                report = diagnostic.render_report(progress)
                self.assertTrue(failed)
                self.assertEqual(progress.phase, "client_tls_verification")
                self.assertEqual(progress.failure_category, "tls")
                self.assertFalse(progress.client_tls_verified)
                self.assertNotIn("private-host.neon.tech", report)
                self.assertNotIn("192.0.2.15", report)

    def test_dns_refused_and_connect_timeout_use_client_connection_phase(self):
        failures = (
            (
                'psql: error: could not translate host name "private-host.neon.tech" '
                'to address: Name or service not known\n',
                "connection",
            ),
            (
                'psql: error: connection to server at "private-host.neon.tech" (192.0.2.15), '
                'port 5432 failed: Connection refused\n',
                "connection",
            ),
            (
                'psql: error: connection to server at "private-host.neon.tech" (192.0.2.15), '
                'port 5432 failed: timeout expired\n',
                "timeout",
            ),
        )
        for stderr, expected_category in failures:
            with self.subTest(category=expected_category, stderr=stderr):
                with patch.object(
                    diagnostic.subprocess,
                    "run",
                    return_value=SimpleNamespace(returncode=2, stderr=stderr, stdout=""),
                ):
                    with self.assertRaises(diagnostic.DiagnosticFailure) as caught:
                        diagnostic.run_read_only_query(
                            "SELECT 1;", "backend_tls_observation", {}
                        )
                failure = caught.exception

                def fail_query(_sql, _phase):
                    raise failure

                progress, failed = diagnostic.run_diagnostic(
                    DIRECT_URL, query_runner=fail_query
                )
                report = diagnostic.render_report(progress)
                self.assertTrue(failed)
                self.assertEqual(progress.phase, "client_connection")
                self.assertEqual(progress.failure_category, expected_category)
                self.assertIsNone(progress.client_tls_verified)
                self.assertNotIn("private-host.neon.tech", report)
                self.assertNotIn("192.0.2.15", report)

    def test_startup_parameter_and_auth_responses_use_client_connection_phase(self):
        failures = (
            (
                'psql: error: unsupported startup parameter: "private_setting_name"\n',
                "startup_parameter",
                None,
                "private_setting_name",
            ),
            ("FATAL: 08P01\n", "startup_parameter", "08P01", None),
            (
                'FATAL: password authentication failed for user "private-role-name"\n',
                "auth",
                None,
                "private-role-name",
            ),
            ("FATAL: 28P01\n", "auth", "28P01", None),
        )
        for stderr, expected_category, expected_state, private_value in failures:
            with self.subTest(category=expected_category, sqlstate=expected_state):
                with patch.object(
                    diagnostic.subprocess,
                    "run",
                    return_value=SimpleNamespace(returncode=2, stderr=stderr, stdout=""),
                ):
                    with self.assertRaises(diagnostic.DiagnosticFailure) as caught:
                        diagnostic.run_read_only_query(
                            "SELECT 1;", "backend_tls_observation", {}
                        )
                failure = caught.exception

                def fail_query(_sql, _phase):
                    raise failure

                progress, failed = diagnostic.run_diagnostic(
                    DIRECT_URL, query_runner=fail_query
                )
                report = diagnostic.render_report(progress)
                self.assertTrue(failed)
                self.assertEqual(progress.phase, "client_connection")
                self.assertEqual(progress.failure_category, expected_category)
                self.assertEqual(progress.sqlstate, expected_state)
                self.assertTrue(progress.client_tls_verified)
                self.assertIn(f"Phase: client_connection", report)
                self.assertIn(f"category={expected_category}", report)
                if expected_state:
                    self.assertIn(f"SQLSTATE={expected_state}", report)
                if private_value:
                    self.assertNotIn(private_value, report)

    def test_sql_permission_and_timeout_failures_keep_the_query_category(self):
        for category, state in (("sql", "42601"), ("permissions", "42501"), ("timeout", "57014")):
            with self.subTest(category=category):
                calls = []

                def execute(sql, phase):
                    if phase == "backend_tls_observation":
                        calls.append(phase)
                        return {"tls_active": True}
                    if phase == "read_only_transaction":
                        calls.append(phase)
                        raise diagnostic.DiagnosticFailure(
                            category, state, phase=phase, server_responded=True
                        )
                    raise AssertionError("later diagnostic phases must not run after a required check fails")

                progress, failed = diagnostic.run_diagnostic(DIRECT_URL, query_runner=execute)
                report = diagnostic.render_report(progress)
                self.assertTrue(failed)
                self.assertEqual(progress.phase, "read_only_transaction")
                self.assertEqual(progress.failure_category, category)
                self.assertEqual(progress.sqlstate, state)
                self.assertTrue(progress.client_tls_verified)
                self.assertIn(f"category={category}; SQLSTATE={state}", report)

    def test_server_query_errors_during_backend_tls_observation_keep_that_phase(self):
        for category, state in (("sql", "42601"), ("permissions", "42501"), ("timeout", "57014")):
            with self.subTest(category=category):
                progress, failed = diagnostic.run_diagnostic(
                    DIRECT_URL,
                    query_runner=lambda _sql, phase: (_ for _ in ()).throw(
                        diagnostic.DiagnosticFailure(
                            category, state, phase=phase, server_responded=True
                        )
                    ),
                )
                report = diagnostic.render_report(progress)
                self.assertTrue(failed)
                self.assertEqual(progress.phase, "backend_tls_observation")
                self.assertEqual(progress.failure_category, category)
                self.assertEqual(progress.sqlstate, state)
                self.assertTrue(progress.client_tls_verified)
                self.assertIn(f"Phase: backend_tls_observation", report)
                self.assertIn(f"category={category}; SQLSTATE={state}", report)

    def test_connection_failure_returns_partial_safe_url_report_before_connecting(self):
        events = []

        def execute(_sql, phase):
            events.append(("connect", phase))
            raise diagnostic.DiagnosticFailure("connection", phase=phase)

        progress, failed = diagnostic.run_diagnostic(
            POOLER_URL,
            query_runner=execute,
            on_url_validated=lambda state: events.append(("url", state.url.as_dict())),
        )
        report = diagnostic.render_report(progress)

        self.assertTrue(failed)
        self.assertEqual(events[0][0], "url")
        self.assertEqual(events[1], ("connect", "backend_tls_observation"))
        self.assertEqual(progress.phase, "client_connection")
        self.assertEqual(progress.failure_category, "connection")
        self.assertIs(progress.url.pooler_endpoint, True)
        self.assertIs(progress.url.direct_endpoint, False)
        self.assertIn("Client TLS verified by sslmode=verify-full: not established", report)
        self.assertNotIn("fixture-user", report)
        self.assertNotIn("fixture-password", report)
        self.assertNotIn("ep-diagnostic", report)

    def test_startup_options_are_reported_before_any_connection(self):
        url = DIRECT_URL + "&options=-c%20private_parameter=secret-value"
        calls = []
        progress, failed = diagnostic.run_diagnostic(
            url,
            query_runner=lambda _sql, _phase: calls.append("connected"),
            on_url_validated=lambda state: calls.append(state.url.as_dict()),
        )
        report = diagnostic.render_report(progress)

        self.assertTrue(failed)
        self.assertEqual(len(calls), 1)
        self.assertTrue(calls[0]["url_valid"])
        self.assertTrue(calls[0]["startup_options_present"])
        self.assertEqual(progress.phase, "url_validation")
        self.assertEqual(progress.failure_category, "startup_parameter")
        self.assertNotIn("private_parameter", report)
        self.assertNotIn("secret-value", report)


class WorkflowSafetyTests(unittest.TestCase):
    def test_github_preflight_is_source_neutral_and_uses_ephemeral_postgresql(self):
        workflow = Path(".github/workflows/postgres-reconciliation-preflight.yml").read_text()

        self.assertIn("pull_request:", workflow)
        self.assertIn("workflow_dispatch:", workflow)
        self.assertRegex(workflow, r"image: (?:mirror\.gcr\.io/library/)?postgres:17")
        self.assertIn("LUNIDEX_EPHEMERAL_POSTGRES: 'true'", workflow)
        self.assertIn("python3 scripts/neon/test_corrective_migrations.py", workflow)
        self.assertNotIn("MIGRATION_SOURCE_DATABASE_URL", workflow)
        self.assertNotIn("NEON_DATABASE_URL", workflow)
        self.assertNotIn("environment: ovh-production", workflow)
        self.assertNotIn("secrets.", workflow)
        self.assertNotIn("PG" + "OPTIONS", workflow)
        self.assertNotIn("upload-artifact", workflow)

    def test_historical_source_diagnostic_remains_bounded_and_not_in_ci(self):
        diagnostic = Path("scripts/neon/diagnose_schema_contracts.py").read_text()
        self.assertIn('os.environ.get("MIGRATION_SOURCE_DATABASE_URL", "")', diagnostic)
        workflow_text = "\n".join(Path(path).read_text() for path in (
            ".github/workflows/ci.yml",
            ".github/workflows/postgres-reconciliation-preflight.yml",
        ))
        self.assertNotIn("secrets.MIGRATION_SOURCE_DATABASE_URL", workflow_text)


if __name__ == "__main__":
    unittest.main()
