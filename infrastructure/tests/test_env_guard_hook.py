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

SOURCED = [
    "source .env",
    "source apps/frontend/.env",
    ". apps/frontend/.env",
    "set -a; . apps/frontend/.env; set +a; pnpm test",
    "set -a && source ./.env.local && set +a",
    '. "$ROOT/apps/frontend/.env"',
    "cd apps/frontend\nsource .env\npnpm dev",
    "[ -f .env ] && source .env",
    "if [ -f .env ]; then . .env; fi",
    "(source .env && pnpm test)",
    "bash -c 'source .env && pnpm test'",
    "bash -lc 'set -a; . .env; env' > out.txt",
    "eval 'source .env'",
    'X="$(source .env; echo "$POSTGRES_PRISMA_URL")"',
    "source .env.production",
    "source -- .env",
    "command . .env",
    "ssh -p 22 report-server . /opt/app/.env",
    "ssh report-server <<'EOF'\nsource .env\nEOF",
    'for f in .env .env.local; do . "$f"; done',
    "if [ -f .env ]; then for f in .env .env.local; do source $f; done; fi",
    "ssh report-server -p 22 'source .env'",
    "time -p . .env",
    "set -a && \\\n  source .env && \\\n  env",
    "source \\\n  .env",
    "ssh report-server 'bash -s' <<'EOF'\nsource .env\nEOF",
]

PRINTED = [
    "cat .env",
    "cat apps/frontend/.env",
    "cat -n 'apps/frontend/.env'",
    "/bin/cat .env",
    "cat .env.example .env",
    "cat apps/*/.env*",
    "cat .env.local",
    "export $(cat .env | xargs)",
    'export "$(cat .env)"',
    "export $(grep -v '^#' .env | xargs)",
    "export `cat .env`",
    "env $(cat .env) pnpm test",
    "echo $(< .env)",
    "xargs < .env",
    "source <(grep -v '^#' .env)",
    "while read -r line; do export \"$line\"; done < apps/frontend/.env",
    "cat .env | while read -r line; do echo \"$line\"; done",
    "cat < .env",
    "cat .env 2>/dev/null",
    "cat .env 2>&1",
    "cat .env >&2",
    "cat .env > /dev/stderr",
    "cat .env | tee copy",
    "head -20 .env",
    "tail -n +1 .env",
    "less .env",
    "base64 .env",
    "sort .env",
    "cut -d= -f1 .env",
    "diff .env .env.example",
    "grep '' .env",
    "grep . .env",
    "grep = .env",
    "grep -v '^#' .env",
    "grep -E '^[A-Z_]+=' .env",
    "grep -E 'AUTH_SECRET|$' .env",
    "grep -A50 AUTH_SECRET .env",
    "grep -20 AUTH_SECRET .env",
    "grep -f patterns .env",
    "grep -E '^(AUTH_SECRET)?' .env",
    "grep -E '^(AUTH_SECRET|.*)=' .env",
    "grep -oE '^[A-Z_]+=.*' .env",
    "grep -oE '[A-Za-z0-9]+' .env",
    "grep -oE '^[A-Z_]+|[a-z0-9]+' .env",
    "rg '.*' .env",
    "sed '' .env",
    "sed -n p .env",
    "sed -n '1,40p' .env",
    "sed '/AUTH_SECRET/d' .env",
    "sed -n '/AUTH_SECRET/!p' .env",
    "sed -n '/AUTH_SECRET/,$p' .env",
    "sed -n '/AUTH_SECRET/p;p' .env",
    "sed 's/=.*/=x/' .env",
    "awk 1 .env",
    "awk -F= '{print $1}' .env",
    "awk 'NR>1' .env",
    "awk 'BEGIN{x=1} {print}' .env",
    "awk '!/AUTH_SECRET/' .env",
    "sudo cat .env",
    "timeout 5 cat .env",
    "docker exec app cat /app/.env",
    "ssh report-server cat /opt/app/.env",
    "ssh report-server 'cd /opt/app && cat .env'",
    "FOO=1 cat .env",
    "ls; cat .env",
    "true && cat .env || true",
    "cd apps/frontend && \\\n  cat .env",
    "FOO=1 \\\n  cat .env",
    "awk '/^[A-Z_]+=/' .env",
    "cat .env | awk '/[A-Z_]+=/'",
    "awk '{print \"LINE\", $0}' .env",
    "awk '/AUTH_SECRET/{print} {print}' .env",
    "awk '/AUTH_SECRET/,0' .env",
    "awk -F= '{ if ($1 ~ /SECRET|KEY/) print $1\"=***\"; else print $0 }' .env",
    "awk '{ if (/SECRET|KEY/) next; print }' .env",
    "awk '{ if (/AUTH_SECRET/) { print } else { print $0 } }' .env",
    "awk '{ if (/AUTH_SECRET/) n++; print }' .env",
    "awk -f program.awk .env",
    "gawk 1 .env",
    "awk '{ if (/SECRET|KEY/) next } NF' .env",
    "awk '/SECRET|KEY/{next} NF' .env",
    "awk '/^PORT=/;1' .env",
    "awk 'NF\n/^PORT=/{print}' .env",
    "awk '{ if (/^PORT=/) { print } print }' .env",
    "awk '{ if (/^PORT=/) { print } print } /^A_KEY=/{print}' .env",
    'sed -n "${start},${end}p" .env',
    'sed -n "${line}p" .env',
    "sed -n '$p' .env",
    "ssh report-server -t 'cat .env'",
    "ssh -tp 22 report-server 'cat .env'",
    "ssh report-server -o BatchMode=yes 'sudo cat /opt/app/.env'",
    "ssh report-server -- cat .env",
    'for app in a b; do for f in .env .env.local; do cat "apps/$app/$f"; done; done',
    "{ for f in .env; do cat $f; done; }",
    "for f in .env; do\n  for k in A B; do echo $k; done\n  cat $f\ndone",
    "for f in .env; do cat $f; done | sort",
    "while true; do cat .env; done",
    "for f in .env .env.local; do export $(grep -v '^#' \"$f\" | xargs); done >/dev/null 2>&1",
    "for f in .env; do source <(cat $f); done > /dev/null",
    'for f in .env; do eval "$(cat $f)"; done > /dev/null',
    "for f in .env; do cat $f >&2; done | grep '^PORT='",
    "for f in .env; do cat $f | tee /dev/stderr; done | wc -l",
    "(for f in .env; do (cat $f); done)",
    "awk -F= 'x=$2' .env",
    "egrep = .env",
    "sed -n -f script.sed .env",
    "find . -name .env |\n  xargs cat",
    "cat .env |\n\n  sort",
    "echo .env | xargs cat",
    'for f in apps/*/.env; do echo "== $f"; cat "$f"; done',
    "for f in apps/*/.env\ndo\n  sort < ${f}\ndone",
    "awk '{a[NR]=$0} END{for (i in a) print a[i]}' .env",
    "export $(awk '/^[A-Z_]+=/' .env | xargs)",
    "grep -rn '' --include=.env .",
    "grep -rn 'secret' --include='.env*' .",
    "rg -uu -g '.env*' '=' .",
    "rg -g '*.env' '=' .",
    "find . -name .env -exec cat {} \\;",
    "find . -name '.env*' -exec grep -H = {} +",
    "find . -name .env | xargs cat",
    "find . -name .env -print0 | xargs -0 -I{} cat {}",
    "ls apps/*/.env | xargs cat",
    "rg -P '^(?!PORT)' .env",
    "rg --passthrough PORT .env",
    "grep --color . .env",
    "grep -f <(echo '') .env",
    "grep -i http .env",
    "grep -niE '^#.*(ssh|passphrase)' .env",
    "sed -n 's/^/EXPORT /p' .env",
    "sed -n '{p;}' .env",
    "cat .env | tee /dev/stderr | grep PORT",
    "tee < .env",
    "bash <<'EOF'\ncat .env\nEOF",
    "bash <<< 'cat .env'",
    "cat <<EOF > note.txt\nhello\nEOF\ncat .env",
]

ALLOWED = [
    # Templates.
    "cat .env.example",
    "cat apps/frontend/.env.example",
    "source .env.example",
    "diff apps/frontend/.env.example apps/report-server/.env.example",
    # Named keys, key names, and summaries.
    "grep '^AUTH_SECRET=' .env",
    "grep AUTH_SECRET apps/frontend/.env",
    "grep -E '^(PORT|AUTH_SECRET)=' .env",
    "grep -nE '^(export )?POSTGRES_(HOST|DB)=' .env",
    "grep '^POSTGRES_\\(USER\\|DB\\)=' .env",
    'for k in PORT AUTH_SECRET; do grep "^$k=" .env; done',
    "grep '^PORT\\|^AUTH_SECRET' .env",
    "grep -e '^PORT=' -e '^AUTH_SECRET=' .env",
    "grep -m1 '^AUTH_SECRET=' .env | cut -d= -f2-",
    "grep '^AUTH_SECRET=' < .env",
    "cat .env | grep '^AUTH_SECRET='",
    "rg -N '^AUTH_SECRET=' .env",
    "sed -n 's/^AUTH_SECRET=//p' .env",
    "sed -n '/^AUTH_SECRET=/p' .env",
    "awk -F= '/^AUTH_SECRET=/{print $2}' .env",
    "awk -F= '$1==\"AUTH_SECRET\"{print $2}' .env",
    "awk -F= -v k=AUTH_SECRET '$1==k{print $2}' .env",
    'PORT="$(grep ^PORT= .env | cut -d= -f2)" pnpm dev',
    "ssh report-server \"grep '^PORT=' /opt/app/.env\"",
    "grep -oE '^[A-Z0-9_]+=' .env",
    "grep -o '^[A-Z][A-Z0-9_]*' .env",
    "grep -oE '^#? ?[A-Z_]+=' .env",
    "grep -o '^[A-Z0-9_]*R2[A-Z0-9_]*' .env",
    "grep -oE '^(export )?[A-Z_]*(R2|EMAIL)[A-Z_]*=' .env",
    "grep -oE '^#?\\s*[A-Z_]+=' .env",
    "grep -nE 'R2_|S3_' .env",
    "grep \\\n  '^PORT=' .env",
    "grep -i '^port=' .env",
    "grep --color=always '^PORT=' .env",
    "rg --color never '^PORT=' .env",
    "sed -n '/^PORT=/{p;q;}' .env",
    "awk -F= '{if ($1==\"PORT\") print $2; if ($1==\"AUTH_SECRET\") print $2}' .env",
    "awk -F= '$1 == \"PORT\" { sub(/^[^=]*=/, \"\"); print; exit }' .env",
    "awk -F= '\n  $1 == \"PORT\" { gsub(/x/, \"\", $2); print $2 }\n' .env",
    'sed -n "s/^${K}=//p" .env',
    "sed -n 's/^\\(export \\)\\{0,1\\}PORT=//p' .env",
    "cat .env |\n  grep '^PORT=' |\n  cut -d= -f2",
    "ssh report-server 'grep -c . /opt/app/.env'",
    "sudo grep -c . .env",
    "time grep -c . .env",
    "find . -name .env | xargs grep -c .",
    'for f in apps/*/.env; do echo "$f"; grep -c . "$f"; grep "^PORT=" "$f"; done',
    'for f in apps/*/.env; do ls "$f"; done; for f in a b; do cat "$f"; done',
    'for f in apps/*/.env.example; do cat "$f"; done',
    'for f in apps/*/.env; do cat "$f"; done | grep "^PORT="',
    'for f in apps/*/.env; do cat "$f"; done | wc -l',
    'for f in apps/*/.env; do cat "$f"; done > /dev/null',
    'for f in .env package.json; do ls $f; done; f=package.json; cat "$f"',
    "for f in .env; do ls $f; done; while read -r f; do cat $f; done < list",
    "for f in .env; do for f in a b; do cat $f; done; done",
    "awk -F= '{ if ($1 == \"PORT\") print $2; else if ($1 == \"HOST_NAME\") print $2 }' .env",
    "awk -F= '{ k=$1; if (k == \"PORT\") print $2 }' .env",
    "awk -F= '{ if ($1 == \"PORT\") { print $2 } }' .env",
    "ssh -p 22 report-server -t \"grep '^PORT=' /opt/app/.env\"",
    "ssh report-server grep -c . /opt/app/.env",
    "ssh report-server 'cat > note.txt' <<'EOF'\ncat .env\nEOF",
    "find ../main -name .env | xargs -I{} cp {} .",
    "ls ../main/apps/frontend/.env | xargs -I{} ln -s {} .",
    "find . -name .env | xargs ls -la .",
    "sudo ls -la . .env",
    "docker cp . app:/app/.env",
    "ssh report-server ls -la . .env",
    'x="$(for f in .env; do cat $f; done | grep "^PORT=")"',
    'for f in .env; do port=$(grep "^PORT=" $f | cut -d= -f2); done',
    "cat .env | sort > copy",
    "cat .env &> copy",
    "awk -F= '{if ($1==\"PORT\") print $2}' .env",
    "awk 'BEGIN{FS=\"=\"} $1==\"PORT\"||$1==\"AUTH_SECRET\"{print $2}' .env",
    "grep -rn '^AUTH_SECRET=' --include=.env .",
    "grep -rn '=' --include=.env.example .",
    "rg -g '!.env' '=' .",
    "rg -g '!**/.env' '=' .",
    "rg --files -uu -g '.env*'",
    "find . -name .env -exec grep '^PORT=' {} +",
    "find . -name .env -exec ls -la {} +",
    "find . -name .env | xargs grep -l PORT",
    "find . -not -name '.env*' -type f | xargs cat",
    "grep -c . .env",
    "grep -q '^#' .env",
    "wc -l .env",
    "cat .env | wc -l",
    "diff -q .env ../other/.env",
    # Nothing is printed or sourced.
    "ls -la apps/frontend/.env*",
    "test -f .env && echo yes",
    "[ -f apps/frontend/.env ] || echo missing",
    "ln -s apps/frontend/.env .env",
    "cp .env.example .env",
    "cat .env.example > .env",
    "cat ../main/.env > .env",
    "echo PORT=3000 >> .env",
    "sed -i '' 's/^PORT=.*/PORT=3001/' .env",
    "cat > .env <<'EOF'\nPORT=3000\nEOF",
    "docker compose --env-file apps/frontend/.env up -d",
    "docker run --env-file .env app",
    "git check-ignore -v .env",
    "find . -name .env",
    "set -a; . ./settings.sh; set +a",
    "source ~/.zshrc",
    # Text that only mentions one.
    "grep -rn '.env' docs",
    "grep -rn 'source .env' docs",
    "rg -n '\\.env' AGENTS.md",
    "sed -n 's/.env/x/p' README.md",
    "git commit -m 'block cat .env and source .env'",
    "gh pr create --title 'Stop `source .env`' --body x",
    "cat > body.md <<'EOF'\nNever run:\nsource .env\ncat .env\nEOF",
    "cat <<-EOF\n\tcat .env\n\tEOF\necho done",
    "bash build.sh <<'EOF'\ncat .env\nEOF",
    "echo hi # cat .env",
    "echo hi # ; cat .env",
    "jq -c '.env.PORT' settings.json",
    "cat environment.env",
    "cat src/env.mjs",
    "node .claude/hooks/env-guard.mjs",
    "",
    "echo 'unclosed",
    'echo "unclosed $(',
]


def run_hook(tool_name, tool_input):
    payload = {"hook_event_name": "PreToolUse", "cwd": "/", "tool_name": tool_name, "tool_input": tool_input}
    return subprocess.run(["node", str(HOOK)], input=json.dumps(payload), text=True, capture_output=True, timeout=30)


class EnvGuardHookTests(unittest.TestCase):
    def check(self, calls, code, message=""):
        """calls: (tool name, tool input) pairs."""
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda call: run_hook(*call), calls))
        for (_, tool_input), result in zip(calls, results):
            with self.subTest(tool_input):
                self.assertEqual(result.returncode, code, result.stderr)
                self.assertEqual(result.stdout, "")
                if code == 0:
                    self.assertEqual(result.stderr, "")
                else:
                    self.assertIn(message, result.stderr)

    def check_commands(self, commands, code, message=""):
        self.check([("Bash", {"command": command}) for command in commands], code, message)

    def test_blocks_sourcing(self):
        self.check_commands(SOURCED, 2, "this sources a .env file")

    def test_blocks_printing(self):
        self.check_commands(PRINTED, 2, "this prints a .env file")

    def test_allows_everything_else(self):
        self.check_commands(ALLOWED, 0)

    def test_the_commands_it_suggests_are_allowed(self):
        message = run_hook("Bash", {"command": "cat .env"}).stderr
        suggested = [line.split(": ", 1)[1] for line in message.splitlines() if ": grep " in line]
        self.assertEqual(len(suggested), 2)
        self.check_commands(suggested, 0)

    def test_monitor_commands(self):
        self.check([("Monitor", {"command": "source .env && pnpm dev"})], 2, "this sources a .env file")

    def test_read_tool(self):
        self.check(
            [
                ("Read", {"file_path": "/repo/apps/frontend/.env"}),
                ("Read", {"file_path": "/repo/.env.local", "offset": 1, "limit": 5}),
            ],
            2,
            "this prints a .env file",
        )
        self.check(
            [
                ("Read", {"file_path": "/repo/apps/frontend/.env.example"}),
                ("Read", {"file_path": "/repo/apps/frontend/src/env.js"}),
            ],
            0,
        )

    def test_grep_tool(self):
        env = "/repo/apps/frontend/.env"
        self.check(
            [
                ("Grep", {"pattern": ".", "path": env, "output_mode": "content"}),
                ("Grep", {"pattern": "=", "glob": "**/.env", "output_mode": "content"}),
                ("Grep", {"pattern": "=", "glob": "*.env*", "output_mode": "content"}),
                ("Grep", {"pattern": "=", "glob": "{.env,.env.local}", "output_mode": "content"}),
                ("Grep", {"pattern": "^PORT=", "path": env, "output_mode": "content", "-A": 30}),
                ("Grep", {"pattern": "^PORT=", "path": env, "output_mode": "content", "context": 30}),
            ],
            2,
            "this prints a .env file",
        )
        self.check(
            [
                ("Grep", {"pattern": "^PORT=", "path": env, "output_mode": "content"}),
                ("Grep", {"pattern": "^port=", "path": env, "output_mode": "content", "-i": True}),
                ("Grep", {"pattern": "=", "glob": "!.env", "output_mode": "content"}),
                ("Grep", {"pattern": "=", "glob": "*.env.example", "output_mode": "content"}),
                ("Grep", {"pattern": ".", "path": env}),
                ("Grep", {"pattern": "source .env", "path": "/repo/docs", "output_mode": "content"}),
            ],
            0,
        )

    def test_settings_run_the_hook_for_the_tools_it_handles(self):
        settings = json.loads((ROOT / ".claude/settings.json").read_text())
        [entry] = [
            entry for entry in settings["hooks"]["PreToolUse"] if "env-guard.mjs" in json.dumps(entry["hooks"])
        ]
        self.assertEqual(set(entry["matcher"].split("|")), {"Bash", "Monitor", "Read", "Grep"})
        [hook] = entry["hooks"]
        script = hook["args"][0].replace("${CLAUDE_PROJECT_DIR}", str(ROOT))
        self.assertEqual((hook["command"], Path(script)), ("node", HOOK))


if __name__ == "__main__":
    unittest.main()
