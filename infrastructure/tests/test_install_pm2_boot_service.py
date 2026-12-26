"""Tests for infrastructure/scripts/install-pm2-boot-service.sh, with stand-ins for sudo, nvm, PM2 and systemctl."""
from pathlib import Path
import os
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/install-pm2-boot-service.sh"


class InstallPm2BootServiceTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="pm2-boot-test-")
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name).resolve()
        self.home = self.work / "home"
        self.node_bin = self.home / "node/bin"
        self.calls = self.work / "pm2-calls"
        self.write(self.work / "bin/sudo", 'shift 2; exec "$@"')
        self.write(self.home / ".nvm/nvm.sh", f'nvm() {{ PATH="{self.node_bin}:$PATH"; }}')

    def write(self, path, body):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"#!/bin/bash\n{body}\n")
        path.chmod(0o755)

    def run_script(self, *, enabled, pm2_status=0):
        self.write(self.node_bin / "pm2", f'echo "$HOME $*" >> "{self.calls}"; exit {pm2_status}')
        self.write(self.work / "bin/systemctl", f"exit {0 if enabled else 1}")
        return subprocess.run(
            ["bash", str(SCRIPT), "appuser", str(self.home)],
            env={**os.environ, "PATH": f"{self.work / 'bin'}:{os.environ['PATH']}"},
            text=True, capture_output=True,
        )

    def test_installs_the_service_for_the_app_user(self):
        result = self.run_script(enabled=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            self.calls.read_text(), f"/root startup systemd -u appuser --hp {self.home}\n"
        )

    def test_fails_when_the_service_is_not_enabled(self):
        result = self.run_script(enabled=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("not enabled", result.stderr)

    def test_fails_when_pm2_cannot_install_it(self):
        self.assertNotEqual(self.run_script(enabled=True, pm2_status=1).returncode, 0)


if __name__ == "__main__":
    unittest.main()
