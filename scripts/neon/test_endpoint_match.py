#!/usr/bin/env python3
"""Synthetic-only tests for the endpoint comparison; no environment URL used."""

from __future__ import annotations

import io
import os
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

from compare_endpoint import endpoint_matches, main


class EndpointMatchTests(unittest.TestCase):
    def test_exact_main_endpoint_matches(self) -> None:
        self.assertTrue(endpoint_matches(
            "postgresql://synthetic-user:synthetic-password@"
            "ep-small-sky-a2sibw01.fake.neon.tech/synthetic-db?sslmode=require"
        ))

    def test_different_endpoint_does_not_match(self) -> None:
        self.assertFalse(endpoint_matches(
            "postgresql://synthetic-user:synthetic-password@"
            "ep-other.fake.neon.tech/synthetic-db"
        ))

    def test_pooler_endpoint_for_main_project_matches(self) -> None:
        self.assertTrue(endpoint_matches(
            "postgresql://synthetic-user:synthetic-password@"
            "ep-small-sky-a2sibw01-pooler.fake.neon.tech/synthetic-db"
        ))

    def test_matching_label_on_non_neon_domain_does_not_match(self) -> None:
        self.assertFalse(endpoint_matches(
            "postgresql://synthetic-user:synthetic-password@"
            "ep-small-sky-a2sibw01.attacker.test/synthetic-db"
        ))

    def test_invalid_or_incomplete_url_does_not_match(self) -> None:
        for value in (
            "",
            "not-a-url",
            "postgresql://ep-small-sky-a2sibw01.fake.neon.tech/synthetic-db",
            "postgresql://synthetic-user:synthetic-password@"
            "ep-small-sky-a2sibw01.fake.neon.tech:invalid/synthetic-db",
        ):
            with self.subTest(value=value):
                self.assertFalse(endpoint_matches(value))

    def test_command_reports_only_a_boolean(self) -> None:
        synthetic = (
            "postgresql://synthetic-user:synthetic-password@"
            "ep-small-sky-a2sibw01.fake.neon.tech/synthetic-db"
        )
        output = io.StringIO()
        with patch.dict(os.environ, {"NEON_DATABASE_URL": synthetic}):
            with redirect_stdout(output):
                result = main()
        self.assertEqual(result, 0)
        self.assertEqual(output.getvalue(), "endpoint_match=true\n")
        self.assertNotIn("fake.neon.tech", output.getvalue())
        self.assertNotIn("synthetic-password", output.getvalue())


if __name__ == "__main__":
    unittest.main()
