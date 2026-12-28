"""Tests for .claude/hooks/env-guard.mjs, fed fixed hook input. The commands are never run, and no .env file is opened.

Run with python3 -m unittest discover -s infrastructure/tests -v (CI runs this in .github/workflows/test.yml).
"""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import unittest


ROOT = Path(__file__).resolve().parents[2]
HOOK = ROOT / ".claude/hooks/env-guard.mjs"

REFUSED = [
    "source .env",
    ". apps/frontend/.env",
    "set -a; . apps/frontend/.env; set +a; pnpm test",
    "set -a && \\\n  source ./.env.local && \\\n  pnpm dev",
    '. "$ROOT/apps/frontend/.env"',
    "cd apps/frontend\nsource '.env'\npnpm dev",
    "if [ -f .env ]; then . .env; fi",
    "(source .env && pnpm test)",
    "cat .env",
    "cat -n apps/frontend/.env 2>/dev/null",
    "cat .env.example .env",
    "cat apps/*/.env*",
    "head -20 .env",
    "tail -n +1 .env | sort",
    "less .env",
    "export $(cat .env | xargs)",
    'export "$(cat .env)"',
    'X="$(cat "$ROOT/.env")"',
    "export `cat .env`",
    "export $(grep -v '^#' .env | xargs)",
    "grep -vE '^\\s*(#|$)' apps/frontend/.env",
    "FOO=1 cat .env",
    "# Check what's in the env\nsource .env\npsql -c 'select 1'",
    "cat > note.txt <<'EOF'\nhello\nEOF\ncat .env",
]

ALLOWED = [
    "cat .env.example",
    "source .env.example",
    "grep '^AUTH_SECRET=' .env",
    'PORT="$(grep ^PORT= .env | cut -d= -f2)" pnpm dev',
    "grep -oE '^[A-Z0-9_]+=' .env",
    "wc -l .env",
    "ls -la apps/frontend/.env*",
    "[ -f .env ] && echo yes",
    "ln -s ../main/apps/frontend/.env apps/frontend/.env",
    "cat ../main/.env > .env",
    "cat README.md\nln -s ../main/.env .env",
    "git diff | grep -v x\nls -la .env",
    "cat > .env <<'EOF'\nPORT=3000\nEOF",
    "sed -i '' 's/^PORT=.*/PORT=3001/' .env",
    "docker compose --env-file apps/frontend/.env up -d",
    "source ~/.zshrc",
    "cat environment.env README.md",
    # Text that only mentions one.
    "git status --short | grep -v '.env'",
    "grep -rn 'source .env' docs",
    "git commit -m 'block cat .env; source .env'",
    "git commit -m \"$(cat <<'EOF'\nblock agents:\nsource .env\ncat .env\nEOF\n)\"",
    "cat > body.md <<'EOF'\nNever run:\nsource .env\nEOF",
    "echo hi # cat .env",
    "cat README.md # then compare with .env",
    "# don't worry\ngit commit -m 'x\nsource .env\n'",
    "",
]


def run_hook(tool_name, tool_input):
    payload = {"hook_event_name": "PreToolUse", "cwd": "/", "tool_name": tool_name, "tool_input": tool_input}
    return subprocess.run(["node", str(HOOK)], input=json.dumps(payload), text=True, capture_output=True, timeout=30)


class EnvGuardHookTests(unittest.TestCase):
    def check(self, calls, code):
        """calls: (tool name, tool input) pairs."""
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda call: run_hook(*call), calls))
        for (_, tool_input), result in zip(calls, results):
            with self.subTest(tool_input):
                self.assertEqual(result.returncode, code, result.stderr)
                self.assertEqual(result.stderr.startswith("Blocked: "), code == 2, result.stderr)

    def test_refuses_sourcing_or_printing_the_file(self):
        self.check([("Bash", {"command": command}) for command in REFUSED], 2)

    def test_allows_everything_else(self):
        self.check([("Bash", {"command": command}) for command in ALLOWED], 0)

    def test_the_commands_it_suggests_are_allowed(self):
        message = run_hook("Bash", {"command": "cat .env"}).stderr
        suggested = [line.split(": ", 1)[1] for line in message.splitlines() if ": grep " in line]
        self.assertEqual(len(suggested), 2)
        self.check([("Bash", {"command": command}) for command in suggested], 0)

    def test_read_tool(self):
        self.check([("Read", {"file_path": f"/my repo/{name}"}) for name in (".env", ".env.local")], 2)
        self.check([("Read", {"file_path": f"/my repo/{name}"}) for name in (".env.example", "src/env.js")], 0)

    def test_settings_run_the_hook(self):
        settings = json.loads((ROOT / ".claude/settings.json").read_text())
        [entry] = [
            entry for entry in settings["hooks"]["PreToolUse"] if "env-guard.mjs" in json.dumps(entry["hooks"])
        ]
        self.assertEqual(set(entry["matcher"].split("|")), {"Bash", "Monitor", "Read"})
        [hook] = entry["hooks"]
        script = hook["args"][0].replace("${CLAUDE_PROJECT_DIR}", str(ROOT))
        self.assertEqual((hook["command"], Path(script)), ("node", HOOK))


if __name__ == "__main__":
    unittest.main()
