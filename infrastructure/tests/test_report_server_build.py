"""Tests for the commit that apps/report-server/build.sh records, with pnpm replaced by a stub.

Run with python3 -m unittest discover -s infrastructure/tests -v (CI runs this in .github/workflows/test.yml).
"""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


BUILD = Path(__file__).resolve().parents[2] / "apps/report-server/build.sh"

# Stands in for tsc, which moves the checkout when $MOVE_CHECKOUT is set, then for Tailwind, which fails when
# $CSS_EXIT is set.
PNPM = """#!/bin/sh
case "$*" in
  "exec tsc"*)
    mkdir -p dist.next && touch dist.next/index.js
    [ -z "$MOVE_CHECKOUT" ] || git commit -q --allow-empty -m "moved during the build" ;;
  "run build:css") exit "${CSS_EXIT:-0}" ;;
esac
"""


class ReportServerBuildTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="report-server-build-test-")
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name).resolve()
        self.app = self.work / "app"
        self.app.mkdir()
        stub = self.work / "bin/pnpm"
        stub.parent.mkdir()
        stub.write_text(PNPM)
        stub.chmod(0o755)
        self.env = {
            **os.environ,
            "PATH": f"{stub.parent}:{os.environ['PATH']}",
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CEILING_DIRECTORIES": str(self.work),
            **{f"GIT_{who}_{what}": "test@example.com" for who in ("AUTHOR", "COMMITTER") for what in ("NAME", "EMAIL")},
        }

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.app, env=self.env, text=True, capture_output=True, check=True).stdout

    def commit(self):
        self.git("commit", "-q", "--allow-empty", "-m", "change")
        return self.git("rev-parse", "HEAD")

    def build(self, **env):
        return subprocess.run(["bash", str(BUILD)], cwd=self.app, env={**self.env, **env}, text=True, capture_output=True)

    def test_records_the_commit_and_a_failed_build_keeps_the_old_one(self):
        self.git("init", "-q")
        first = self.commit()
        self.assertEqual(self.build().returncode, 0)
        self.assertEqual((self.app / "dist/commit").read_text(), first)
        second = self.commit()
        self.assertNotEqual(self.build(CSS_EXIT="1").returncode, 0)
        self.assertEqual((self.app / "dist/commit").read_text(), first)
        self.assertEqual(self.build().returncode, 0)
        self.assertEqual((self.app / "dist/commit").read_text(), second)

    def test_a_checkout_that_moves_during_the_build_keeps_the_commit_it_started_from(self):
        self.git("init", "-q")
        started_from = self.commit()
        self.assertEqual(self.build(MOVE_CHECKOUT="1").returncode, 0)
        self.assertNotEqual(self.git("rev-parse", "HEAD"), started_from)
        self.assertEqual((self.app / "dist/commit").read_text(), started_from)

    def test_builds_without_a_commit_outside_a_checkout(self):
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((self.app / "dist/index.js").exists())
        self.assertFalse((self.app / "dist/commit").exists())


if __name__ == "__main__":
    unittest.main()
