---
name: run-frontend
description: Run, start, launch, or screenshot the voter-file-tool frontend (Next.js) locally and drive it signed in as a Leader/Admin/Developer without Google login. Use to see a UI change in the real app, take screenshots at phone/tablet/desktop widths, check horizontal overflow, or get a mobile baseline of record search or committees.
---

# Run the frontend

Runs `next dev` for `apps/frontend` against the **local** Docker Postgres, signs you in by inserting a
database session and setting its cookie, and takes screenshots with a Playwright driver. It starts only
Next.js, unless you add `--with-report-server`; for the full stack, other services, gotchas and
troubleshooting see [REFERENCE.md](REFERENCE.md).
Shell paths below are relative to `apps/frontend/`.

Files in `.claude/skills/run-frontend/`: `serve.sh` (start server), `session.sh` (fake login),
`driver.mjs` (screenshots + overflow check), `steps/*.mjs` (scripted flows), `persona-signin.md`
(signing a persona in through Chrome).

## Two rules

- **Screenshots of real data contain voter PII** (names, phones, emails, addresses). Keep them in
  `$TMPDIR` or the gitignored `data/`, and never commit or upload them. For shots that leave the
  machine, use `steps/record-search-synthetic.mjs`, which mocks the search with made-up voters.
- **`apps/frontend/.env` can hold remote (possibly production) DB URLs.** `serve.sh` passes the local
  `POSTGRES_PRISMA_URL` in the process env, which wins over `.env`. Don't run `next dev` bare.

## Prerequisites

- Node.js 24.x, pnpm, installed workspace dependencies, and the frontend env values from `.env.example`.
- Shared packages built from the repo root with `pnpm run build:packages` (and rebuilt after changing
  them). `serve.sh` doesn't build them.
- Docker container `frontend-postgres-1` running, with current migrations and data for the flow you
  want. `serve.sh` finds its published port for container port 5432.
- At least one local `User` per role you want. Google sign-in creates users; this helper only creates
  sessions for existing ones. Check with `.claude/skills/run-frontend/session.sh --list`.
- playwright-core installed outside the repo, and a Playwright Chromium in
  `~/Library/Caches/ms-playwright` or `~/.cache/ms-playwright` (or set `CHROME_PATH`):
  ```bash
  export PW_DIR="${TMPDIR:-/tmp}/run-frontend-pw"
  mkdir -p "$PW_DIR" && npm --prefix "$PW_DIR" i playwright-core@1.59.0
  ```

## Run

1. Start the server in the background. `--workspace` sets `COMMITTEES_WORKSPACE=1`, which production
   uses; without it the helper forces the flag off and you get the legacy `/committees` page.
   ```bash
   .claude/skills/run-frontend/serve.sh --workspace        # run_in_background
   curl -s -o /dev/null -w "%{http_code}\n" --retry 15 --retry-connrefused --retry-delay 2 --max-time 180 http://localhost:3000/
   ```
   `serve.sh` exits if its port is taken. If 3000 is (often another worktree's `next dev`), add
   `--port 3100` and pass `--base http://localhost:3100` to every driver call. Its first log line
   (`${TMPDIR:-/tmp}/run-frontend-<port>.log`, or `$LOG`) names the URL and database; check it, since a
   response alone could come from another server. Other options:
   - `--db NAME`: a database in `frontend-postgres-1` other than the container's `POSTGRES_DB`
     (`postgres1`). Pass the same `--db` to every `session.sh` call, or the token lands in the wrong DB.
   - `--host HOST`: serve on `http://HOST:PORT`. It sets `NEXTAUTH_URL` and `AUTH_URL`, so invite links
     and auth redirects point at this server, and binds `next dev` to 127.0.0.1.
   - `--with-report-server [--report-port M]`: also starts `apps/report-server` (default port 8081) on
     the same DB, with its callback pointed at this server, the same `WEBHOOK_SECRET` (from the env or
     `apps/frontend/.env`), and its scheduled BOE re-scan off. It logs to
     `${TMPDIR:-/tmp}/run-frontend-report-<port>.log` (or `$REPORT_LOG`) and uploads to the R2 bucket in
     `apps/report-server/.env`. Stopping `serve.sh` (INT, TERM or HUP) stops both. After a `kill -9`, the
     servers keep their ports; stop them by PID from `lsof -tiTCP:<port> -sTCP:LISTEN`.
2. Sign in. This prints a token for the first local user with that privilege:
   ```bash
   TOK=$(.claude/skills/run-frontend/session.sh Leader)    # or Developer / Admin
   ```
   To pick a user, use `--db NAME --user ID Leader`, or `--db NAME --jurisdiction "ROCHESTER 17" Leader`
   (active term; it fails unless exactly one such user matches). `--list`, `--cleanup` and sign-in all take
   `--db NAME`.
3. Screenshot. The driver prints `file  scrollWidth/clientWidth`, plus `OVERFLOW` when the page is wider
   than the screen:
   ```bash
   OUT=${TMPDIR:-/tmp}/run-frontend-shots
   node .claude/skills/run-frontend/driver.mjs --token "$TOK" --out "$OUT" --sizes 375 \
     --steps .claude/skills/run-frontend/steps/record-search-quick-name.mjs /recordsearch
   node .claude/skills/run-frontend/driver.mjs --token "$TOK" --out "$OUT" --sizes 375,1280 \
     --steps .claude/skills/run-frontend/steps/committee-detail.mjs /committees
   ```
   Without `--steps` it just loads each path. `--full` takes full-page shots, and `--sizes` defaults to
   `375,768,1280`. Open the PNGs and **look at them**.
   To script a new flow, write `steps/<name>.mjs` exporting `async (page, { width, snap }) => {}`.
   `snap('name')` saves `<out>/name-<width>.png`.
4. Clean up: run `.claude/skills/run-frontend/session.sh --cleanup` (with your `--db`), then stop the
   background `serve.sh` task.

## Persona runs

Simulated-user runs use their own database and a host that shares no cookies with `localhost`. Always pass
`--db vft_ust` to both scripts; neither refuses `postgres1`, so a missing `--db` writes to the developer's
database:
```bash
.claude/skills/run-frontend/serve.sh --workspace --db vft_ust --port 3003 --host ust.localhost --with-report-server
```
Sign personas in with [persona-signin.md](persona-signin.md), which explains why the host is `ust.localhost`.
