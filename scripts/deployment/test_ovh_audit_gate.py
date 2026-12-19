import re
import unittest
from pathlib import Path

from ovh_audit_gate import audit_gate_decision


class OvhAuditGateTests(unittest.TestCase):
    def test_workflow_transmits_verdict_and_checks_out_gate_script(self):
        repo_root = Path(__file__).resolve().parents[2]
        workflow = (repo_root / ".github/workflows/audit-ovh-resources.yml").read_text()
        report_job = workflow.split("\n  report:\n", 1)[1].split("\n  audit-gate:\n", 1)[0]
        gate_job = workflow.split("\n  audit-gate:\n", 1)[1]

        self.assertIn("audit_verdict: ${{ steps.render.outputs.audit_verdict }}", report_job)
        self.assertIn("id: render", report_job)
        self.assertIn("always() &&\n      github.event_name == 'workflow_dispatch'", gate_job)
        self.assertIn("needs: [inspect, report]", gate_job)
        self.assertIn("AUDIT_VERDICT: ${{ needs.report.outputs.audit_verdict }}", gate_job)
        self.assertIn("INSPECT_RESULT: ${{ needs.inspect.result }}", gate_job)
        checkout_match = re.search(r"actions/checkout@[0-9a-f]{40}(?:\s|$)", gate_job)
        self.assertIsNotNone(checkout_match)
        self.assertLess(checkout_match.start(), gate_job.index("python3 scripts/deployment/ovh_audit_gate.py"))

    def test_go_requires_successful_report_and_inspection(self):
        self.assertEqual(audit_gate_decision("success", "success", "GO"), (True, "Audit gate: GO."))
        self.assertEqual(audit_gate_decision("success", "failure", "GO")[0], False)

    def test_no_go_and_incomplete_remain_gate_failures(self):
        for verdict in ("NO-GO", "INCOMPLETE"):
            with self.subTest(verdict=verdict):
                success, message = audit_gate_decision("success", "success", verdict)
                self.assertFalse(success)
                self.assertIn(verdict, message)

    def test_technical_report_failure_remains_a_gate_failure(self):
        success, message = audit_gate_decision("failure", "success", "GO")
        self.assertFalse(success)
        self.assertIn("report job: failure", message)

    def test_missing_or_unrecognized_verdict_fails_closed(self):
        success, message = audit_gate_decision("success", "success", "")
        self.assertFalse(success)
        self.assertIn("did not emit a recognized verdict", message)


if __name__ == "__main__":
    unittest.main()
