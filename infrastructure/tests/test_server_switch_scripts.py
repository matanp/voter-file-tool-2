"""Tests for copy-env.sh, finish-jobs.sh and set-boe-scan.sh, with stand-ins for ssh, sudo, sleep and PM2."""
from pathlib import Path
import os
import shutil
import signal
import subprocess
import tempfile
import time
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
APP = "opt/voter-file-tool/apps/report-server"
NAMES = (
    "CALLBACK_URL WEBHOOK_SECRET START_JOB_SECRET POSTGRES_PRISMA_URL "
    "R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET_NAME"
).split()
COMPLETE = "".join(f"{name}=value\n" for name in NAMES)
START = "2026-12-24 10:00:00 +00:00: Server is running on http://0.0.0.0:8080\n"
EMPTY = "2026-12-24 10:00:00 +00:00: Job queue is empty\n"
QUEUED = "2026-12-24 10:00:00 +00:00: Queued voterImport job abc\n"


class ScriptTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="switch-test-")
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name).resolve()
        (self.work / "bin").mkdir()
        self.env = {**os.environ, "PATH": f"{self.work / 'bin'}:{os.environ['PATH']}"}

    def stand_in(self, name, body):
        path = self.work / "bin" / name
        path.write_text(f"#!/bin/bash\n{body}\n")
        path.chmod(0o755)


class CopyEnvTests(ScriptTest):
    def setUp(self):
        super().setUp()
        for host in ("old", "new"):
            (self.work / host / APP).mkdir(parents=True)
        self.source = self.work / "old" / APP / ".env"
        self.target = self.work / "new" / APP / ".env"
        self.target.write_text("KEEP=me\n")
        # Runs the remote command locally, under the folder that stands for that server.
        self.stand_in("ssh", f'exec bash -c "${{2//\\/opt\\//{self.work}/$1/opt/}}"')

    def copy(self):
        return subprocess.run(
            ["bash", str(SCRIPTS / "copy-env.sh"), "old", "new"],
            env=self.env, text=True, capture_output=True, timeout=20,
        )

    def assert_refused(self, result):
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("✅", result.stdout)
        self.assertEqual(self.target.read_text(), "KEEP=me\n")
        self.assertEqual([p.name for p in self.target.parent.iterdir()], [".env"])

    def test_copies_with_the_scan_off(self):
        self.source.write_text(COMPLETE + "BOE_FLAGGING_RESCAN_ENABLED=true")
        result = self.copy()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            self.target.read_text(),
            COMPLETE + "BOE_FLAGGING_RESCAN_ENABLED=true\nBOE_FLAGGING_RESCAN_ENABLED=false\n",
        )
        self.assertEqual(self.target.stat().st_mode & 0o777, 0o600)
        self.assertEqual([p.name for p in self.target.parent.iterdir()], [".env"])

    def test_refuses_when_the_source_has_no_file(self):
        self.assert_refused(self.copy())

    def test_refuses_when_the_source_connection_drops_after_the_settings(self):
        self.source.write_text(COMPLETE)
        ssh = self.work / "bin/ssh"
        ssh.write_text(ssh.read_text().replace(
            "exec", f'[ "$1" = old ] && {{ cat "{self.source}"; exit 255; }}\nexec', 1))
        self.assert_refused(self.copy())

    def test_refuses_a_missing_or_empty_setting(self):
        empty = ["{0}=\n", '{0}=""\n', "{0}= # todo\n", "{0}=a\n{0}=\n"]
        cases = [(name, "") for name in NAMES] + [(NAMES[0], line) for line in empty]
        for name, line in cases:
            with self.subTest(name=name, line=line):
                self.source.write_text(COMPLETE.replace(f"{name}=value\n", line.format(name)))
                result = self.copy()
                self.assert_refused(result)
                self.assertIn(name, result.stderr)


class ServerScriptTest(ScriptTest):
    def setUp(self):
        super().setUp()
        scripts = self.work / "infrastructure/scripts"
        scripts.mkdir(parents=True)
        for name in ("finish-jobs.sh", "set-boe-scan.sh"):
            shutil.copy(SCRIPTS / name, scripts)
        app = self.work / "apps/report-server"
        (app / "logs").mkdir(parents=True)
        self.log = app / "logs/pm2-out.log"
        self.log.write_text(START + EMPTY)
        self.dotenv = app / ".env"
        self.dotenv.write_text("A=1\nBOE_FLAGGING_RESCAN_ENABLED=false\nB=2")
        self.calls = self.work / "calls"
        self.calls.write_text("")
        self.stand_in("sudo", f'echo "$*" >> "{self.calls}"')
        self.stand_in("sleep", "exec /bin/sleep 0.05")
        self.pm2("enabled")

    def pm2(self, scan, *, then=EMPTY, status=0):
        self.stand_in("pm2", (
            f'echo "pm2 $*" >> "{self.calls}"\n'
            f'printf "%s\\n" "x: Recurring BOE eligibility re-scan {scan}" >> "{self.log}"\n'
            f'printf "%s" "{then}" >> "{self.log}"\nexit {status}'
        ))

    def start(self, name, *args):
        process = subprocess.Popen(
            ["bash", str(self.work / "infrastructure/scripts" / name), *args],
            env=self.env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            # Its own group, to signal the way a terminal does. A test run in the background ignores SIGINT, and
            # the script would inherit that.
            start_new_session=True, preexec_fn=lambda: signal.signal(signal.SIGINT, signal.SIG_DFL),
        )
        self.addCleanup(self.stop, process)
        return process

    def stop(self, process):
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGKILL)
            process.communicate()

    def finish(self, process):
        out, err = process.communicate(timeout=20)
        return process.returncode, out + err

    def called(self):
        return self.calls.read_text().splitlines()

    def wait_for_calls(self, *calls):
        deadline = time.time() + 10
        while self.called() != list(calls):
            self.assertLess(time.time(), deadline, self.called())
            time.sleep(0.02)


class FinishJobsTests(ServerScriptTest):
    def test_leaves_nginx_stopped_once_idle(self):
        code, output = self.finish(self.start("finish-jobs.sh"))
        self.assertEqual(code, 0, output)
        self.assertEqual(self.called(), ["systemctl stop nginx"])

    def test_waits_for_the_queue_to_empty(self):
        self.log.write_text(START + EMPTY + QUEUED)
        process = self.start("finish-jobs.sh")
        self.wait_for_calls("systemctl stop nginx")
        time.sleep(0.5)
        self.assertIsNone(process.poll())
        with self.log.open("a") as log:
            log.write(EMPTY)
        self.assertEqual(self.finish(process)[0], 0)

    def test_a_server_that_does_not_log_its_queue_never_counts_as_idle(self):
        self.log.write_text(START + EMPTY + START)
        process = self.start("finish-jobs.sh")
        self.wait_for_calls("systemctl stop nginx")
        time.sleep(0.5)
        self.assertIsNone(process.poll())

    def test_an_empty_log_is_not_idle_and_is_reported_once(self):
        self.log.write_text("")
        process = self.start("finish-jobs.sh")
        self.wait_for_calls("systemctl stop nginx")
        time.sleep(0.5)
        os.killpg(process.pid, signal.SIGTERM)
        self.assertEqual(self.finish(process)[1].count("Last queue message: none"), 1)

    def test_starts_nginx_again_when_interrupted(self):
        self.log.write_text(START + EMPTY + QUEUED)
        for sig in (signal.SIGINT, signal.SIGHUP, signal.SIGTERM):
            with self.subTest(sig=sig):
                self.calls.write_text("")
                process = self.start("finish-jobs.sh")
                self.wait_for_calls("systemctl stop nginx")
                os.killpg(process.pid, sig)
                self.assertNotEqual(self.finish(process)[0], 0)
                self.assertEqual(self.called(), ["systemctl stop nginx", "systemctl start nginx"])


class SetBoeScanTests(ServerScriptTest):
    def test_restarts_between_stopping_and_starting_nginx(self):
        code, output = self.finish(self.start("set-boe-scan.sh", "on"))
        self.assertEqual(code, 0, output)
        self.assertEqual(
            self.called(), ["systemctl stop nginx", "pm2 restart report-server", "systemctl start nginx"]
        )
        self.assertEqual(self.dotenv.read_text(), "A=1\nB=2\nBOE_FLAGGING_RESCAN_ENABLED=true\n")
        self.assertEqual(self.dotenv.stat().st_mode & 0o777, 0o600)

    def test_fails_when_the_log_shows_the_other_setting(self):
        code, output = self.finish(self.start("set-boe-scan.sh", "off"))
        self.assertNotEqual(code, 0)
        self.assertNotIn("✅ The daily", output)
        self.assertEqual(self.called()[-1], "systemctl start nginx")

    def test_fails_and_starts_nginx_when_the_restart_fails(self):
        self.pm2("enabled", status=1)
        self.assertNotEqual(self.finish(self.start("set-boe-scan.sh", "on"))[0], 0)
        self.assertEqual(self.called()[-1], "systemctl start nginx")

    def test_fails_when_the_server_does_not_come_back(self):
        self.pm2("enabled", then="")
        self.assertNotEqual(self.finish(self.start("set-boe-scan.sh", "on"))[0], 0)
        self.assertEqual(self.called()[-1], "systemctl start nginx")

    def test_an_interrupted_wait_changes_nothing(self):
        self.log.write_text(START + EMPTY + QUEUED)
        before = self.dotenv.read_text()
        process = self.start("set-boe-scan.sh", "on")
        self.wait_for_calls("systemctl stop nginx")
        time.sleep(0.2)
        os.killpg(process.pid, signal.SIGINT)
        self.assertNotEqual(self.finish(process)[0], 0)
        self.assertEqual(self.called(), ["systemctl stop nginx", "systemctl start nginx"])
        self.assertEqual(self.dotenv.read_text(), before)

    def test_changes_nothing_without_a_valid_argument(self):
        self.assertEqual(self.finish(self.start("set-boe-scan.sh"))[0], 2)
        self.assertEqual(self.called(), [])


if __name__ == "__main__":
    unittest.main()
