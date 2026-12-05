import json
import os
import unittest
from pathlib import Path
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

    def test_url_parameter_report_contains_only_fixed_flags(self):
        report = diagnostic.url_parameter_report(DIRECT_URL)
        rendered = json.dumps(report)

        self.assertEqual(
            report,
            {
                "url_parsed": True,
                "startup_options_absent": True,
                "tls_forced_by_client": True,
            },
        )
        self.assertNotIn("fixture-user", rendered)
        self.assertNotIn("fixture-password", rendered)
        self.assertNotIn("ep-diagnostic", rendered)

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

    def test_contract_0003_failure_does_not_skip_0007_or_0009(self):
        calls = []

        def execute(query, stage):
            calls.append(stage)
            self.assertTrue(query.startswith("BEGIN READ ONLY;"))
            if stage == "contract_0003":
                raise diagnostic.DiagnosticFailure("sql", "42601")
            migration = {
                "contract_0007": "migration_0007",
                "contract_0009": "migration_0009",
            }[stage]
            return {
                flag: False
                for flag in diagnostic.CONTRACT_FLAG_ALLOWLIST[migration]
            }

        outcomes = diagnostic.run_contract_steps(execute)

        self.assertEqual(calls, ["contract_0003", "contract_0007", "contract_0009"])
        self.assertEqual(
            (outcomes["migration_0003"].failure_category, outcomes["migration_0003"].failure_sqlstate),
            ("sql", "42601"),
        )
        self.assertEqual(set(outcomes["migration_0007"].flags), set(diagnostic.CONTRACT_0007_FLAG_ALLOWLIST))
        self.assertEqual(set(outcomes["migration_0009"].flags), set(diagnostic.CONTRACT_0009_FLAG_ALLOWLIST))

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
        report = diagnostic.render_report({
            "url_parameters": {
                "url_parsed": True,
                "startup_options_absent": True,
                "tls_forced_by_client": True,
            },
            "pooler_endpoint": False,
            "tls_active": True,
            "transaction_read_only": True,
            "minimal_query_ok": True,
            "contracts": {
                name: diagnostic.ContractStageResult(
                    flags={flag: False for flag in flags}
                )
                for name, flags in diagnostic.CONTRACT_FLAG_ALLOWLIST.items()
            },
            "registries": {
                name: {"exists": False, "shape_ok": False}
                for name in diagnostic.ALLOWED_REGISTRIES
            },
        })

        self.assertIn("do not prove applied migration IDs or order on Neon", report)
        self.assertIn("or migration idempotence", report)

    def test_libpq_environment_does_not_inherit_startup_options(self):
        config = diagnostic.parse_connection_url(DIRECT_URL)
        with patch.dict(os.environ, {"PG" + "OPTIONS": "-c default_transaction_read_only=off"}):
            env = diagnostic.psql_environment(config, Path("/tmp/pgpass-test"), sslmode="verify-full")

        self.assertEqual(
            set(env),
            {"PATH", "HOME", "PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSFILE", "PGSSLMODE", "PGSSLROOTCERT"},
        )
        self.assertEqual(env["PGSSLMODE"], "verify-full")


class WorkflowSafetyTests(unittest.TestCase):
    def test_secret_diagnostic_is_gated_by_preflight_and_fixed_environment(self):
        workflow = Path(".github/workflows/diagnose-neon-schema-read-only.yml").read_text()

        self.assertIn("pull_request:", workflow)
        diagnostic_job = workflow.split("  diagnose:", 1)[1]
        self.assertRegex(diagnostic_job, r"\n    needs: preflight\n")
        self.assertIn("environment: ovh-production", workflow)
        self.assertIn("github.event_name == 'workflow_dispatch'", workflow)
        self.assertEqual(workflow.count("secrets.NEON_DATABASE_URL"), 1)
        self.assertNotIn("PG" + "OPTIONS", workflow)
        self.assertNotIn("upload-artifact", workflow)
        preflight_job = workflow.split("  preflight:", 1)[1].split("  diagnose:", 1)[0]
        self.assertNotIn("secrets.", preflight_job)


if __name__ == "__main__":
    unittest.main()
