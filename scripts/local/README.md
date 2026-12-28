# Running the app on one computer

Commands for using the app day to day on local data, by someone who doesn't develop it, usually through an agent. For
development, use `pnpm dev` (see [docs/LOCAL_DEVELOPMENT.md](../../docs/LOCAL_DEVELOPMENT.md)).

| Command | What it does |
|---|---|
| `start` | Starts Postgres, file storage, the report server and a production build of the app. Builds first if the commit changed |
| `stop` | Stops what `start` started, except Postgres |
| `backup` | Backs up the whole database, as an undo backup (10 kept) or a routine one (3 kept) |
| `restore` | Puts the database back to a backup |

Each has `--help`. They run on Linux (including WSL2) and macOS, and need:

- Docker, Node.js 22.12 or later, and pnpm
- rclone 1.76 or later. Ubuntu 24.04's own package is older, so use [rclone's installer](https://rclone.org/install/)
- on Linux, the system libraries Chrome uses to make PDFs. `infrastructure/scripts/01-install-dependencies.sh` lists them
  for Ubuntu 24.04, under "Puppeteer/Chrome". Install only those: the rest of that script sets up a server
- `apps/frontend/.env`, filled in

**Settings:** copy `settings.example.env` to `settings.env`.

## Database migrations

`start` doesn't apply them. After `start` or `restore` says that the database lacks some of the code's migrations, and on a
new database, run this from the repo's root. It needs the packages that the first `start` installs, and like the other
commands it refuses a database that isn't on this computer. The app has to be stopped: connections it opened before a
migration can fail afterwards.

```sh
scripts/local/stop &&
  scripts/local/backup --undo "Before the database migrations" &&
  url=$(node scripts/local/database-url.mjs apps/frontend) &&
  (cd apps/frontend && POSTGRES_PRISMA_URL=${url%%$'\n'*} pnpm exec prisma migrate deploy) &&
  scripts/local/start
```

If the database has migrations that the code doesn't, this won't remove them: update the code.

## Rules

A downstream copy depends on these commands, so a change to an option, an exit code, a backup's files or the default
settings needs care.

- **Output** is plain English that an agent can pass on. A failure exits with a code other than 0. No voter data
  beyond counts: errors from the database go to a log, because they can quote rows.
- **Local only.** `database-url.mjs` refuses a database host that isn't this computer. Take the address from
  `load_database`, and never source a `.env` file.
- **Nothing about one person's machine** in the code. Add a setting instead.
- **Folders can be on a Windows drive and have spaces** in their names, so quote every path. Never keep a
  lock there: they aren't reliable on a Windows drive.
- **Bash 3.2 or later**, which is what macOS has.

`smoke-test.sh` covers them in CI, against its own Postgres and made-up data. It leaves out the build and the servers, so
after changing `start`, run it for real.
