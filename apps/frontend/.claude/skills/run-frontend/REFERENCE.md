# run-frontend reference

Read the section you need from [SKILL.md](SKILL.md). Shell paths are relative to `apps/frontend/`.

## Human path (full stack)

Follow [Local Development](../../../../../docs/LOCAL_DEVELOPMENT.md#one-command-pnpm-dev).
`pnpm dev` from the repo root starts Postgres, the report-server and the frontend together, builds
missing shared packages, checks ports, and connects the two servers. It reads database URLs from the
apps' environment files, so point both apps at the local database first. Sign in with Google at
http://localhost:3000. Other ports need their OAuth redirect URI registered.

## Other services

`serve.sh` starts only Next.js unless you pass `--with-report-server`, which also starts the report-server
on the same database (`serve.sh --help`).

For report, upload or letter flows, add `--local-storage`. It keeps their files in a folder on this machine, through
`rclone serve s3` (1.76 or later; `brew install rclone`), and points both servers at it:

```bash
.claude/skills/run-frontend/serve.sh --with-report-server --local-storage
```

- A file's key is its path under `~/.local/share/voter-file-tool/app-files/vft-local/`, so you can open it there.
  The files hold voter data, and nothing cleans them up. `--storage-dir` picks another folder.
- Reports and letters the database lists from before stay in R2, so their links are dead under this flag. The ones
  made with the flag are dead in a run without it.
- Two runs at once need their own `--storage-port`: rclone accepts uploads from one frontend origin only.

Without the flag, both apps use the R2 bucket in their `.env` files, which must be a dev bucket
([Local Development](../../../../../docs/LOCAL_DEVELOPMENT.md#r2-object-storage)).

See the [deployment settings](../../../../../README.md#manual-setup) for
the production architecture.

## Gotchas

- **Auth is Google-only, using Auth.js v5 database sessions.** A `Session` row plus an
  `authjs.session-token` cookie is a full login. `Session."updatedAt"` has no DB default, so inserts
  must set it.
- **Real roles differ from the Developer's acting role.** `session.sh Leader` uses a real Leader's
  server privileges and jurisdiction. A Developer's `actingPrivilege` only changes the client UI; the
  server still treats them as a Developer. See
  [auth-check-patterns](../../../../../skills/auth-check-patterns/SKILL.md) when reviewing role-gated
  behavior.
- **A Leader with one committee scope skips the scope picker.** Check `session.sh --list` for each
  Leader's jurisdiction rather than assuming one. The Developer sees every committee and the admin
  controls.
- **Below 768 the main nav is inside the hamburger menu,** so `getByRole('navigation')` finds nothing
  until you click `button "Open menu"`. The links are then in `dialog "Menu"`. `steps/header-menu.mjs`
  shoots the bar and the open menu.
- **Record search results** are the buttons in `list "Voter records"` at every width. From 768 up a
  row's details show in `region "Voter details"`; below it they open in a `dialog` named after the voter.
- **Workspace committee rows** have accessible text like `Rochester ED 12/4 seats filled2 pending`: the
  town is sr-only and the ED and count run together, so `/ED 1\b/` misses. Click by
  `hasText: 'seats filled'`.
- **`--full` on the committees workspace** gives a tall repeating image, because the workspace is a
  fixed-height layout with inner scroll panes. Use viewport shots there.
- **The first hit on each route compiles it in `next dev`** (10–30s). The driver waits up to 180s.

## Troubleshooting

- `null value in column "updatedAt" of relation "Session"`: set `"updatedAt"` on insert (`session.sh`
  does).
- `locator.click: Timeout` on a committee row: see the row-text gotcha above.
- A result screenshot shows grey bars: you caught the loading skeleton. Wait for
  the real rows (on record search, the `Voter records` list).
- `playwright-core not found`: run the install line from SKILL.md's Prerequisites. `PW_DIR` must match.
- An upload fails in the browser with a CORS error under `--local-storage`: the page's origin isn't the one
  `serve.sh` printed. Open the app on that exact host and port.
- `serve.sh: port 3000 is in use`: often another worktree's `next dev`. Use `serve.sh --port 3100` and
  pass `--base http://localhost:3100` to the driver. If that server runs from this same checkout, serve from another
  worktree instead: two `next dev`s in one checkout share `.next`.
