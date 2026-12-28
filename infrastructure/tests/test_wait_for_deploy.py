"""Tests for scripts/wait-for-deploy.sh, with curl and gh replaced by stubs and a throwaway git repo.

Run with python3 -m unittest discover -s infrastructure/tests -v (CI runs this in .github/workflows/test.yml).
"""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[2] / "scripts/wait-for-deploy.sh"

# For the report server's /version, prints $STUB/version. For the home page,
# prints the page for the commit named in $STUB/live; fails like an outage when that file is missing.
# With $STUB/live-once present, only the first read works.
CURL = """#!/bin/sh
case "$*" in *//reports.*/version)
  [ -f "$STUB/live-once" ] && [ -f "$STUB/was-read" ] && exit 22
  touch "$STUB/was-read"
  exec cat "$STUB/version" 2>/dev/null ;;
esac
[ -f "$STUB/live" ] || exit 22
[ -f "$STUB/live-once" ] && [ -f "$STUB/was-read" ] && exit 22
touch "$STUB/was-read"
echo "<meta name=\\"baggage\\" content=\\"sentry-environment=vercel-production,sentry-release=$(cat "$STUB/live"),x=1\\"/>"
"""
# gh api repos/<owner>/<repo>/commits/<sha>/status: prints the state in $STUB/<sha>, "none" by default.
# With $STUB/gh-down present, prints an error body and fails, as gh does on an HTTP error.
GH = """#!/bin/sh
[ -f "$STUB/gh-down" ] && { echo '{"message":"rate limited"}'; exit 1; }
sha=${2%/status}; sha=${sha##*/}
cat "$STUB/$sha" 2>/dev/null || echo none
"""


class WaitForDeployTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="wait-for-deploy-test-")
        self.addCleanup(temp.cleanup)
        work = Path(temp.name).resolve()
        self.stub = work / "stub"
        self.stub.mkdir()
        for name, body in (("curl", CURL), ("gh", GH)):
            (self.stub / name).write_text(body)
            (self.stub / name).chmod(0o755)
        self.env = {
            **os.environ,
            "STUB": str(self.stub),
            "PATH": f"{self.stub}:{os.environ['PATH']}",
            "GIT_CONFIG_GLOBAL": os.devnull,
            **{f"GIT_{who}_{what}": "test@example.com" for who in ("AUTHOR", "COMMITTER") for what in ("NAME", "EMAIL")},
        }
        self.origin, self.clone = work / "origin", work / "clone"
        self.git(work, "init", "-q", "-b", "main", str(self.origin))
        self.first, self.second, self.third = (self.commit() for _ in range(3))
        self.git(work, "clone", "-q", str(self.origin), str(self.clone))

    def git(self, cwd, *args):
        result = subprocess.run(["git", *args], cwd=cwd, env=self.env, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def commit(self, message="change"):
        self.git(self.origin, "commit", "-q", "--allow-empty", "-m", message)
        return self.git(self.origin, "rev-parse", "HEAD")

    def set_live(self, sha):
        (self.stub / "live").write_text(sha)

    def set_build(self, sha, state):
        (self.stub / sha).write_text(state + "\n")

    def wait(self, *args):
        return subprocess.run(
            ["bash", str(SCRIPT), *args], cwd=self.clone, env=self.env, text=True, capture_output=True, timeout=60
        )

    def assert_result(self, result, code, name, live):
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        self.assertTrue(result.stdout.endswith(f"live_sha: {live}\nresult: {name}\n"), result.stdout)

    def test_live_commit_and_its_ancestor_succeed(self):
        self.set_live(self.second)
        self.assert_result(self.wait(self.second), 0, "live", self.second)
        self.assert_result(self.wait(self.first[:10]), 0, "live", self.second)

    def test_live_commit_newer_than_the_checkout_is_fetched(self):
        self.set_live(self.commit())
        self.assertEqual(self.wait(self.first).returncode, 0)

    def test_older_live_commit_times_out(self):
        self.set_live(self.first)
        self.set_build(self.second, "pending")
        self.assert_result(self.wait(self.second, "--timeout", "1", "--interval", "1"), 4, "timed-out", self.first)

    def test_failed_build_stops_early(self):
        self.set_live(self.first)
        self.set_build(self.third, "failure")
        self.assert_result(self.wait(self.third), 3, "build-failed", self.first)

    def test_failed_build_keeps_waiting_while_a_later_commit_can_go_live(self):
        self.set_live(self.first)
        self.set_build(self.second, "failure")
        for tip_state in ("none", "pending", "success"):
            self.set_build(self.third, tip_state)
            self.assertEqual(self.wait(self.second, "--timeout", "0").returncode, 4, tip_state)
        self.set_build(self.third, "error")
        self.assertEqual(self.wait(self.second, "--timeout", "0").returncode, 3)

    def test_later_commit_without_a_status_counts_only_at_the_tip(self):
        self.set_live(self.first)
        fourth = self.commit()
        self.set_build(self.second, "failure")
        self.set_build(fourth, "failure")
        self.assertEqual(self.wait(self.second, "--timeout", "0").returncode, 3)

    def test_later_commit_that_lacks_the_target_cannot_bring_it_live(self):
        self.set_live(self.first)
        self.git(self.origin, "checkout", "-q", "-b", "feature")
        target = self.commit()
        self.git(self.origin, "checkout", "-q", "main")
        unrelated = self.commit("unrelated")  # same parent as target, so the same message could give the same SHA
        self.git(self.origin, "merge", "-q", "--no-ff", "-m", "merge", "feature")
        merge = self.git(self.origin, "rev-parse", "HEAD")
        for sha, state in ((target, "failure"), (unrelated, "success"), (merge, "failure")):
            self.set_build(sha, state)
        self.assertEqual(self.wait(target, "--timeout", "0").returncode, 3)

    def test_failed_last_read_is_still_a_timeout(self):
        self.set_live(self.first)
        (self.stub / "live-once").touch()
        self.assert_result(self.wait(self.second, "--timeout", "1", "--interval", "1"), 4, "timed-out", self.first)

    def test_github_error_is_not_a_failed_build(self):
        self.set_live(self.first)
        (self.stub / "gh-down").touch()
        result = self.wait(self.second, "--timeout", "0")
        self.assert_result(result, 4, "timed-out", self.first)
        self.assertIn("Vercel status of that commit: unknown.", result.stdout)

    def test_unreadable_live_commit(self):
        self.assert_result(self.wait(self.first, "--interval", "1"), 5, "unreadable", "unknown")
        self.assert_result(self.wait(self.first, "--timeout", "0"), 5, "unreadable", "unknown")
        self.set_live("not-a-sha")
        self.assertEqual(self.wait(self.first, "--timeout", "0").returncode, 5)

    def set_report_server(self, commit):
        (self.stub / "version").write_text(json.dumps({"commit": commit, "startedAt": "x"}, separators=(",", ":")))

    def test_report_server_is_compared_by_ancestry_and_not_with_the_site(self):
        self.set_live(self.third)
        self.set_report_server(self.second)
        for sha in (self.first, self.second):
            self.assert_result(self.wait(sha, "--report-server"), 0, "live", self.second)
        self.assert_result(self.wait("--report-server", self.third, "--timeout", "0"), 4, "timed-out", self.second)

    def test_report_server_ignores_vercel(self):
        self.set_report_server(self.first)
        self.set_build(self.third, "failure")
        result = self.wait(self.third, "--report-server", "--timeout", "0")
        self.assert_result(result, 4, "timed-out", self.first)
        self.assertNotIn("Vercel", result.stdout)

    def test_report_server_may_be_down_for_longer_than_the_site(self):
        result = self.wait(self.first, "--report-server", "--timeout", "6", "--interval", "1")
        self.assert_result(result, 5, "unreadable", "unknown")
        self.assertIn("(6 in a row)", result.stdout)

    def test_report_server_that_goes_down_and_stays_down_is_unreadable(self):
        self.set_report_server(self.first)
        (self.stub / "live-once").touch()
        result = self.wait(self.second, "--report-server", "--timeout", "7", "--interval", "1")
        self.assert_result(result, 5, "unreadable", self.first)

    def test_report_server_without_a_commit_is_unreadable(self):
        self.set_report_server(None)
        self.assert_result(self.wait(self.first, "--report-server", "--timeout", "0"), 5, "unreadable", "unknown")

    def test_bad_arguments(self):
        for args in ([], ["deadbeef"], [self.first, "--timeout"], [self.first, "--timeout", "x"],
                     [self.first, "--interval", "0"], [self.first, self.second], ["--nope"]):
            self.assertEqual(self.wait(*args).returncode, 2, args)


if __name__ == "__main__":
    unittest.main()
