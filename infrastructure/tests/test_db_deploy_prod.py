"""Tests for scripts/db-deploy-prod.mjs, on a throwaway Postgres container with a stub `security` command.

Needs Docker, and pnpm install for the Prisma CLI. The stub comes first on PATH, so the real Keychain is never read.
Run with python3 -m unittest discover -s infrastructure/tests -v (CI runs this in .github/workflows/test.yml).
"""
import errno
import os
from pathlib import Path
import pty
import shutil
import subprocess
import tempfile
import time
import unittest


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/db-deploy-prod.mjs"
PASSWORD = "p@ss/w%rd#1"
ENCODED_PASSWORD = "p%40ss%2Fw%25rd%231"
PROMPT = 'Type "prod"'

# Serves items from files in $STUB, and exits 44 like the real command when one is missing.
SECURITY = """#!/bin/sh
[ "$1 $2 $4" = "find-generic-password -s -w" ] || exit 2
echo "$3" >> "$STUB/reads"
[ -f "$STUB/$3" ] || exit 44
cat "$STUB/$3"
"""

SCHEMA = 'datasource db {\n  provider = "postgresql"\n  url = env("POSTGRES_PRISMA_URL")\n}\n'


class DbDeployProdTests(unittest.TestCase):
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
        temp = tempfile.TemporaryDirectory(prefix="db-deploy-prod-test-")
        self.addCleanup(temp.cleanup)
        work = Path(temp.name).resolve()
        self.stub = work / "stub"
        self.stub.mkdir()
        (self.stub / "security").write_text(SECURITY)
        (self.stub / "security").chmod(0o755)
        (self.stub / "vft-prod-db-host").write_text(self.host + "\n")
        (self.stub / "vft-prod-db").write_text(PASSWORD + "\n")
        self.env = {
            **os.environ,
            "PATH": f"{self.stub}{os.pathsep}{os.environ['PATH']}",
            "STUB": str(self.stub),
            "DEBUG": "*",  # The script must turn Prisma's debug output off.
            "GIT_CONFIG_GLOBAL": os.devnull,
            **{f"GIT_{who}_{key}": "test@example.invalid"
               for who in ("AUTHOR", "COMMITTER") for key in ("NAME", "EMAIL")},
        }

        self.repo = work / "repo"
        self.migrations = self.repo / "apps/frontend/prisma/migrations"
        self.migrations.mkdir(parents=True)
        (self.repo / "scripts").mkdir()
        shutil.copy(SCRIPT, self.repo / "scripts")
        (self.repo / "apps/frontend/node_modules").symlink_to(ROOT / "apps/frontend/node_modules")
        (self.repo / "apps/frontend/prisma/schema.prisma").write_text(SCHEMA)
        # The script must win over a URL in .env.
        (self.repo / "apps/frontend/.env").write_text("POSTGRES_PRISMA_URL=postgresql://x:x@localhost:1/wrong\n")
        (self.migrations / "migration_lock.toml").write_text('provider = "postgresql"\n')
        self.git("init", "-q", "-b", "main")
        self.git("init", "-q", "--bare", str(work / "origin.git"))
        self.git("remote", "add", "origin", str(work / "origin.git"))
        self.add_migration("20260101000000_first", "CREATE TABLE first (id int);")
        self.git("push", "-q", "origin", "main")
        self.psql("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")

    def git(self, *args):
        subprocess.run(["git", *args], cwd=self.repo, env=self.env, check=True, capture_output=True)

    def psql(self, sql):
        return subprocess.run(
            ["docker", "exec", self.container, "psql", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "neondb_owner",
             "-d", "neondb", "-c", sql], check=True, text=True, capture_output=True).stdout.strip()

    def add_migration(self, name, sql):
        (self.migrations / name).mkdir()
        (self.migrations / name / "migration.sql").write_text(sql + "\n")
        self.git("add", "scripts", "apps/frontend/prisma")
        self.git("commit", "-q", "-m", name)

    def run_script(self, answer=None, before_answer=None):
        """Run the script in a terminal; type `answer` at the prompt. Returns (exit code, output)."""
        pid, terminal = pty.fork()
        if pid == 0:
            try:
                os.chdir(self.repo)
                os.execvpe("node", ["node", "scripts/db-deploy-prod.mjs"], self.env)
            finally:
                os._exit(127)
        output = b""
        prompted = False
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
            if not prompted and PROMPT.encode() in output:
                prompted = True
                if before_answer:
                    before_answer()
                os.write(terminal, b"\x04" if answer is None else answer.encode() + b"\n")
        os.close(terminal)
        code = os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])
        text = output.decode().replace("\r\n", "\n")
        self.assertNotIn(PASSWORD, text)
        self.assertNotIn(ENCODED_PASSWORD, text)
        return code, text

    def assert_stopped(self, result, message):
        code, output = result
        self.assertEqual(code, 1, output)
        self.assertIn(message, output)
        self.assertNotIn("Neon restore point", output)

    def keychain_reads(self):
        reads = self.stub / "reads"
        return reads.read_text().split() if reads.exists() else []

    def table_exists(self, name):
        return self.psql(f"SELECT to_regclass('public.{name}') IS NOT NULL") == "t"

    def test_applies_pending_after_confirmation_then_has_nothing_to_do(self):
        code, output = self.run_script("prod")
        self.assertEqual(code, 0, output)
        for expected in (self.host, "Branch: main", "CREATE TABLE first (id int);", "Pending (1):\n20260101000000_first"):
            self.assertIn(expected, output)
        self.assertRegex(output, r"Neon restore point: \d{4}-\d\d-\d\dT[\d:.]+Z")
        self.assertTrue(self.table_exists("first"))

        code, output = self.run_script("prod")
        self.assertEqual(code, 0, output)
        self.assertIn("Nothing to do.", output)
        self.assertNotIn(PROMPT, output)

    def test_anything_but_prod_applies_nothing(self):
        for answer in ("yes", "", None):
            with self.subTest(answer=answer):
                self.assert_stopped(self.run_script(answer), "Cancelled")
                self.assertFalse(self.table_exists("first"))

    def test_no_terminal(self):
        result = subprocess.run(["node", "scripts/db-deploy-prod.mjs"], cwd=self.repo, env=self.env, text=True,
                                input="prod\n", capture_output=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("by hand in a terminal", result.stderr)
        self.assertEqual(self.keychain_reads(), [])

    def test_missing_keychain_items(self):
        for item in ("vft-prod-db", "vft-prod-db-host"):
            with self.subTest(item=item):
                (self.stub / item).unlink()
                code, output = self.run_script("prod")
                self.assertEqual(code, 1)
                self.assertRegex(output, rf"security add-generic-password .*-s {item} .*-w\n")

    def test_pooled_host_stops_before_reading_the_password(self):
        (self.stub / "vft-prod-db-host").write_text("ep-example-pooler.example.invalid\n")
        self.assert_stopped(self.run_script("prod"), "pooled Neon host")
        self.assertEqual(self.keychain_reads(), ["vft-prod-db-host"])

    def test_url_in_the_host_item_is_not_printed(self):
        (self.stub / "vft-prod-db-host").write_text(f"postgresql://u:{ENCODED_PASSWORD}@example.invalid/neondb\n")
        self.assert_stopped(self.run_script("prod"), "must be a host name only")
        self.assertEqual(self.keychain_reads(), ["vft-prod-db-host"])

    def test_checkout_missing_a_migration_from_main(self):
        self.add_migration("20260102000000_second", "SELECT 1;")
        self.git("push", "-q", "origin", "main")
        self.git("reset", "-q", "--hard", "HEAD~1")
        self.assert_stopped(self.run_script("prod"), "20260102000000_second")
        self.assertEqual(self.keychain_reads(), [])

    def test_uncommitted_migration(self):
        (self.migrations / "20260102000000_draft").mkdir()
        (self.migrations / "20260102000000_draft/migration.sql").write_text("SELECT 1;\n")
        self.assert_stopped(self.run_script("prod"), "Uncommitted changes")
        self.assertEqual(self.keychain_reads(), [])

    def test_pending_folder_that_git_status_does_not_show(self):
        (self.migrations / "20260102000000_empty").mkdir()
        self.assert_stopped(self.run_script("prod"), "Remove or commit them:\n20260102000000_empty")

    def test_migration_written_while_the_prompt_was_open(self):
        def write():
            (self.migrations / "20260102000000_late").mkdir()
            (self.migrations / "20260102000000_late/migration.sql").write_text("CREATE TABLE late (id int);\n")
        self.assert_stopped(self.run_script("prod", before_answer=write), "Uncommitted changes")
        self.assertFalse(self.table_exists("first"))
        self.assertFalse(self.table_exists("late"))

    def test_escape_sequences_in_sql_are_not_printed(self):
        self.add_migration("20260102000000_hidden", "SELECT 1; -- \x1b[8mhidden")
        output = self.run_script("no")[1]
        self.assertIn("SELECT 1; -- \ufffd[8mhidden", output)

    def test_database_migrated_while_the_prompt_was_open(self):
        self.add_migration("20260102000000_second", "CREATE TABLE second (id int);")
        self.assertEqual(self.run_script("prod")[0], 0)
        self.add_migration("20260103000000_third", "CREATE TABLE third (id int);")

        def undo_second():
            self.psql("DROP TABLE second; DELETE FROM _prisma_migrations WHERE migration_name LIKE '%second'")
        self.assert_stopped(self.run_script("prod", before_answer=undo_second), "pending migrations changed")
        self.assertFalse(self.table_exists("third"))

    def test_escape_sequences_in_the_commit_subject_are_not_printed(self):
        self.git("commit", "-q", "--allow-empty", "-m", "subject \x1b[8mhidden")
        self.assertIn("subject \ufffd[8mhidden", self.run_script("no")[1])

    def test_stray_schema_does_not_change_which_migrations_run(self):
        stray = self.repo / "apps/frontend/migrations/20260109000000_stray"
        stray.mkdir(parents=True)
        (stray / "migration.sql").write_text("CREATE TABLE stray (id int);\n")
        shutil.copy(self.migrations / "migration_lock.toml", stray.parent)
        (self.repo / "apps/frontend/schema.prisma").write_text(SCHEMA)
        code, output = self.run_script("prod")
        self.assertEqual(code, 0, output)
        self.assertTrue(self.table_exists("first"))
        self.assertFalse(self.table_exists("stray"))

    def test_checkout_changed_while_the_prompt_was_open(self):
        def switch():
            self.add_migration("20260102000000_second", "CREATE TABLE second (id int);")
        self.assert_stopped(self.run_script("prod", before_answer=switch), "checkout changed")
        self.assertFalse(self.table_exists("first"))

    def test_wrong_password_stops_before_the_prompt(self):
        (self.stub / "vft-prod-db").write_text("wrong\n")
        code, output = self.run_script("prod")
        self.assertEqual(code, 1)
        self.assertIn("Authentication failed", output)
        self.assertNotIn(PROMPT, output)

    def test_failed_migration_stops_even_with_another_pending(self):
        self.add_migration("20260102000000_broken", "SELECT no_such_column;")
        code, output = self.run_script("prod")
        self.assertEqual(code, 1)
        self.assertIn("migrate deploy failed", output)

        self.assert_stopped(self.run_script("prod"), "Failed migration in the database: 20260102000000_broken")
        self.add_migration("20260103000000_next", "SELECT 1;")
        self.assert_stopped(self.run_script("prod"), "Failed migration in the database: 20260102000000_broken")

    def roll_back_failed_migration(self):
        """Fail 20260102000000_retry, then mark it as rolled back the way docs/LOCAL_DEVELOPMENT.md says."""
        self.add_migration("20260102000000_retry", "SELECT no_such_column;")
        self.assertEqual(self.run_script("prod")[0], 1)
        self.psql("UPDATE _prisma_migrations SET rolled_back_at = now() "
                  "WHERE migration_name = '20260102000000_retry' AND finished_at IS NULL AND rolled_back_at IS NULL")

    def test_rolled_back_migration_is_pending_again(self):
        self.roll_back_failed_migration()
        (self.migrations / "20260102000000_retry/migration.sql").write_text("CREATE TABLE retry (id int);\n")
        self.git("commit", "-qam", "fix")
        self.add_migration("20260103000000_next", "CREATE TABLE next (id int);")
        code, output = self.run_script("prod")
        self.assertEqual(code, 0, output)
        for expected in ("Pending (2)", "CREATE TABLE retry (id int);", "CREATE TABLE next (id int);"):
            self.assertIn(expected, output)
        self.assertTrue(self.table_exists("retry"))
        self.assertIn("Nothing to do.", self.run_script("prod")[1])

    def test_rolled_back_migration_can_be_replaced(self):
        self.roll_back_failed_migration()
        self.git("rm", "-qr", "apps/frontend/prisma/migrations/20260102000000_retry")
        self.add_migration("20260103000000_replacement", "CREATE TABLE replacement (id int);")
        code, output = self.run_script("prod")
        self.assertEqual(code, 0, output)
        self.assertTrue(self.table_exists("replacement"))

    def test_password_is_not_in_process_arguments_before_the_deploy(self):
        engine = next((ROOT / "node_modules/.pnpm").glob("@prisma+engines@*/node_modules/@prisma/engines/schema-engine-*"))
        wrapper = self.stub / "engine"
        wrapper.write_text(f'#!/bin/sh\necho "args: $*" >> "$STUB/engine-args"\nexec "{engine}" "$@"\n')
        wrapper.chmod(0o755)
        self.env["PRISMA_SCHEMA_ENGINE_BINARY"] = str(wrapper)
        self.assert_stopped(self.run_script("no"), "Cancelled")
        arguments = (self.stub / "engine-args").read_text()
        self.assertIn("args:", arguments)
        self.assertNotIn(ENCODED_PASSWORD, arguments)

    def test_database_has_a_migration_this_checkout_lacks(self):
        self.git("checkout", "-q", "-b", "other")
        self.add_migration("20260102000000_other", "SELECT 1;")
        self.assertEqual(self.run_script("prod")[0], 0)
        self.git("checkout", "-q", "main")
        message = "The database has migrations this checkout lacks: 20260102000000_other"
        self.assert_stopped(self.run_script("prod"), message)
        self.add_migration("20260103000000_mine", "SELECT 1;")
        self.assert_stopped(self.run_script("prod"), message)


if __name__ == "__main__":
    unittest.main()
