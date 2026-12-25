"""Tests for scripts/db-check-prod.mjs, on a throwaway Postgres container with a stub `security` command.

Needs Docker and psql. The stub comes first on PATH, so the real Keychain is never read.
"""
import errno
import os
from pathlib import Path
import pty
import subprocess
import tempfile
import time
import unittest


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/db-check-prod.mjs"
PASSWORD = "p@ss/w%rd#1"

# Serves items from files in $STUB, and exits 44 like the real command when one is missing.
SECURITY = """#!/bin/sh
[ "$1 $2 $4" = "find-generic-password -s -w" ] || exit 2
echo "$3" >> "$STUB/reads"
[ -f "$STUB/$3" ] || exit 44
cat "$STUB/$3"
"""


class DbCheckProdTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # The script requires TLS, so use the self-signed certificate that ships in the image.
        cls.container = subprocess.run(
            ["docker", "run", "-d", "--rm", "-p", "127.0.0.1::5432",
             "-e", "POSTGRES_USER=neondb_owner", "-e", f"POSTGRES_PASSWORD={PASSWORD}", "-e", "POSTGRES_DB=neondb",
             "postgres:17", "-c", "fsync=off", "-c", "ssl=on",
             "-c", "ssl_cert_file=/etc/ssl/certs/ssl-cert-snakeoil.pem",
             "-c", "ssl_key_file=/etc/ssl/private/ssl-cert-snakeoil.key"],
            check=True, text=True, stdout=subprocess.PIPE).stdout.strip()
        cls.addClassCleanup(subprocess.run, ["docker", "rm", "-f", "-v", cls.container], capture_output=True)
        # -h: during initialization the server listens only on its Unix socket.
        for _ in range(120):
            if subprocess.run(["docker", "exec", cls.container, "pg_isready", "-q", "-h", "127.0.0.1"]).returncode == 0:
                port = subprocess.run(["docker", "port", cls.container, "5432/tcp"], text=True, capture_output=True)
                if port.stdout:
                    # Refuse connections without TLS.
                    subprocess.run(["docker", "exec", cls.container, "sh", "-c",
                                    "sed -i 's/^host all all all/hostssl all all all/' $PGDATA/pg_hba.conf && "
                                    "grep -q '^hostssl all all all' $PGDATA/pg_hba.conf && "
                                    "psql -qU neondb_owner -d neondb -c 'SELECT pg_reload_conf()'"],
                                   check=True, capture_output=True)
                    cls.host = "localhost:" + port.stdout.splitlines()[0].rsplit(":", 1)[1]
                    return
            time.sleep(0.5)
        raise RuntimeError("Postgres did not start")

    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="db-check-prod-test-")
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name).resolve()
        self.stub = self.work / "stub"
        self.stub.mkdir()
        (self.stub / "security").write_text(SECURITY)
        (self.stub / "security").chmod(0o755)
        (self.stub / "vft-prod-db-host").write_text(self.host + "\n")
        (self.stub / "vft-prod-db").write_text(PASSWORD + "\n")
        self.env = {
            **os.environ,
            "PATH": f"{self.stub}{os.pathsep}{os.environ['PATH']}",
            "STUB": str(self.stub),
        }
        self.env.pop("INIT_CWD", None)
        self.psql("DROP SCHEMA public CASCADE; CREATE SCHEMA public; "
                  "CREATE TABLE voter (id int); INSERT INTO voter VALUES (1), (2);")

    def psql(self, sql):
        return subprocess.run(
            ["docker", "exec", self.container, "psql", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "neondb_owner",
             "-d", "neondb", "-c", sql], check=True, text=True, capture_output=True).stdout.strip()

    def run_script(self, *paths):
        """Run the script in a terminal. Returns (exit code, output)."""
        command = ["node", str(SCRIPT), *paths]
        pid, terminal = pty.fork()
        if pid == 0:
            try:
                os.chdir(self.work)
                os.execvpe(command[0], command, self.env)
            finally:
                os._exit(127)
        output = b""
        while True:
            try:
                chunk = os.read(terminal, 4096)
            except OSError as error:  # Linux reports the closed terminal as EIO, macOS as an empty read.
                if error.errno != errno.EIO:
                    raise
                break
            if not chunk:
                break
            output += chunk
        os.close(terminal)
        code = os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])
        text = output.decode().replace("\r\n", "\n")
        self.assertNotIn(PASSWORD, text)
        return code, text

    def keychain_reads(self):
        reads = self.stub / "reads"
        return reads.read_text().split() if reads.exists() else []

    def write(self, name, sql):
        (self.work / name).write_text(sql)
        return name

    def saved(self):
        return sorted((self.work / "data").glob("*.out"))

    def assert_refused(self, sql, message):
        code, output = self.run_script(self.write("check.sql", sql))
        self.assertEqual(code, 1, output)
        self.assertIn(message, output)
        self.assertEqual(self.keychain_reads(), [])

    def test_prints_and_saves_each_file(self):
        self.write("one.sql", "-- It's a comment; DELETE\nSELECT 'a;b' AS label, count(*) FROM voter;\n")
        self.write("two.sql", "WITH v AS (SELECT 7 AS seven) SELECT seven FROM v;")
        code, output = self.run_script("one.sql", "two.sql")
        self.assertEqual(code, 0, output)
        self.assertIn(self.host, output)
        self.assertRegex(output, r"a;b +\| +2")
        one, two = self.saved()
        self.assertRegex(one.read_text(), r"a;b +\| +2")
        self.assertIn("seven", two.read_text())

    def test_other_statements_are_refused_before_the_keychain_is_read(self):
        for sql in ("DELETE FROM voter;", "SELECT 1; COMMIT; SELECT 2;", "SELECT 1; SET transaction_read_only = off;",
                    "/* SELECT */ DROP TABLE voter;", "SELECT 1; BEGIN;"):
            with self.subTest(sql=sql):
                self.assert_refused(sql, "may hold only SELECT and WITH")

    def test_psql_commands_and_dollar_quotes_are_refused(self):
        for sql in ("SELECT 1;\n\\! touch ran\n", "SELECT 1 \\gexec\n", "SELECT $$;$$;", "SELECT $x$;$x$;"):
            with self.subTest(sql=sql):
                self.assert_refused(sql, "backslash or a dollar quote")

    def test_writes_inside_a_query_fail(self):
        delete = "WITH gone AS (DELETE FROM voter RETURNING id) SELECT count(*) FROM gone;"
        for sql in (delete, "SELECT id INTO copied FROM voter;",
                    "SELECT set_config('transaction_read_only', 'off', true); " + delete):
            with self.subTest(sql=sql):
                code, output = self.run_script(self.write("check.sql", sql))
                self.assertEqual(code, 1, output)
                self.assertRegex(output, "read-only transaction|read-write mode must be set before any query")
                self.assertEqual(self.psql("SELECT count(*) FROM voter"), "2")
                self.assertEqual(self.saved(), [])

    def test_file_written_for_plain_psql(self):
        self.write("psql.sql", "\\pset pager off\nBEGIN READ ONLY;\nSELECT count(*) FROM voter;\nROLLBACK;\n")
        code, output = self.run_script("psql.sql")
        self.assertEqual(code, 0, output)
        self.assertEqual(len(self.saved()), 1)

    def test_no_terminal(self):
        result = subprocess.run(["node", str(SCRIPT), self.write("check.sql", "SELECT 1;")], cwd=self.work,
                                env=self.env, text=True, input="", capture_output=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("by hand in a terminal", result.stderr)
        self.assertEqual(self.keychain_reads(), [])

    def test_missing_file_and_no_file(self):
        for paths, message in (((), "Name at least one SQL file"), (("absent.sql",), "Couldn't read")):
            with self.subTest(paths=paths):
                code, output = self.run_script(*paths)
                self.assertEqual(code, 1)
                self.assertIn(message, output)

    def test_wrong_password(self):
        (self.stub / "vft-prod-db").write_text("wrong\n")
        code, output = self.run_script(self.write("check.sql", "SELECT 1;"))
        self.assertEqual(code, 1)
        self.assertIn("authentication failed", output)


if __name__ == "__main__":
    unittest.main()
