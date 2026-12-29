import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class PythonProjectAndPinningTests(unittest.TestCase):
    def test_pinned_requirements_use_exact_versions(self) -> None:
        req_files = [
            ROOT / "requirements.txt",
            ROOT / "requirements-dev.txt",
            ROOT / "windows_desktop_app" / "requirements.txt",
        ]
        pin_pattern = re.compile(r"^[A-Za-z0-9_.\-]+==[A-Za-z0-9_.\-+]+$")

        for req_path in req_files:
            self.assertTrue(req_path.exists(), f"Missing {req_path}")
            lines = [
                line.strip()
                for line in req_path.read_text(encoding="utf-8").splitlines()
                if line.strip() and not line.strip().startswith("#") and not line.strip().startswith("-r ")
            ]
            self.assertGreater(len(lines), 0, f"{req_path} must declare pinned packages")
            for line in lines:
                self.assertRegex(
                    line,
                    pin_pattern,
                    f"Dependency '{line}' in {req_path.name} must use exact '==' pinning",
                )

    def test_all_python_scripts_compile_without_syntax_warnings(self) -> None:
        py_files = [
            ROOT / "elis_windows_bridge.py",
            ROOT / "windows_desktop_app" / "mh_it_desktop.py",
            ROOT / "windows_desktop_app" / "watchdog_supervisor.py",
            ROOT / "scripts" / "mh_it_suite.py",
        ]
        for py_file in py_files:
            self.assertTrue(py_file.exists(), f"Missing Python script {py_file}")
            proc = subprocess.run(
                [sys.executable, "-W", "error::SyntaxWarning", "-m", "py_compile", str(py_file)],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(
                proc.returncode,
                0,
                f"py_compile failed or emitted SyntaxWarning for {py_file.name}: {proc.stderr}",
            )

    def test_generated_bridge_template_has_no_duplicate_actions_or_bad_escapes(self) -> None:
        system_ts = (ROOT / "server" / "system.ts").read_text(encoding="utf-8")
        self.assertEqual(system_ts.count('if action == "save_report_files":'), 1)
        self.assertEqual(system_ts.count('if action == "list_desktop_reports":'), 1)
        self.assertEqual(system_ts.count('if action == "open_desktop_reports_folder":'), 1)
        self.assertIn('r"""\nELIS Windows 11 Desktop Bridge (v2)', system_ts)


if __name__ == "__main__":
    unittest.main()
