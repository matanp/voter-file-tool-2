# Running the app on one computer

Commands for using the app day to day on local data, by someone who doesn't develop it, usually through an agent. For
development, use `pnpm dev` (see [docs/LOCAL_DEVELOPMENT.md](../../docs/LOCAL_DEVELOPMENT.md)).

| Command | What it does |
|---|---|
| `start` | Starts Postgres, file storage, the report server and a production build of the app. Builds first if the commit changed |
| `stop` | Stops what `start` started, except Postgres |
| `backup` | Backs up the whole database, as an undo backup (10 kept) or a routine one (3 kept) |
| `restore` | Puts the database back to a backup |
| `save` | Commits the changes to the code, brings in what's new on `origin`'s `main`, and pushes |
| `commit-skill` | Commits files in `.claude/skills/`, which git ignores |
| `go-back` | Lists the saves and updates, says what going back to one would undo, and does it |
| `sync` | Takes an update from `upstream`: `start` merges and reports, `finish` builds and migrates, `finish --push` pushes, `cancel` drops it |

Each has `--help`. They run on Linux (including WSL2) and macOS, and need:

- Docker, Node.js 22.12 or later, and pnpm
- rclone 1.76 or later. Ubuntu 24.04's own package is older, so use [rclone's installer](https://rclone.org/install/)
- on Linux, the system libraries Chrome uses to make PDFs. `infrastructure/scripts/01-install-dependencies.sh` lists them
  for Ubuntu 24.04, under "Puppeteer/Chrome". Install only those: the rest of that script sets up a server
- `apps/frontend/.env`, filled in
- for `save`, `commit-skill`, `go-back` and `sync`: Git 2.38 or later, the `main` branch checked out, a remote called `origin` for the
  copy's own repo, and one called `upstream` for the repo it was made from. Git has to be able to push without asking for a password

**Settings:** copy `settings.example.env` to `settings.env`.

## Database migrations

`start` doesn't apply them; `sync finish` does, for an update. After `start` or `restore` says that the database lacks some of the code's migrations, and on a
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

## Saving and going back

**A save** is refused if it changes one of upstream's agent files (listed in `git.sh`). They're compared with the last upstream
commit this copy has merged, not with `upstream/main`: that moves with every fetch, so an ordinary save would be refused until
the next update.

It also refuses data files and files of passwords, going only by their names and size. Anything else gets through, such
as voter data in a `.json` or `.html` file, so keep exports out of the repo. Every commit that a push would send is checked, not
only the latest files.

**Checkpoints** are annotated tags, `checkpoint/<UTC time>-<kind>`, with the label as the message. `go-back` lists them.
`sync start` makes one of kind `update` just before the merge. A command that commits anything lists it with `record_own`, or
`go-back` shows it as someone else's change.

**The database** is left alone if its migrations are the ones that version's code has. Otherwise `go-back` restores the
newest backup of the same database whose migrations match that code, so a command that applies migrations has to take an undo backup just before.
If there's none left, it refuses when the database has a migration that code lacks, and otherwise takes only the code back.

Two things to keep in `go-back`:

- **It resets; it never undoes with a new commit that restores old files.** Git would count upstream's commits as merged,
  and the next update would skip them without saying so.
- **Its push names the commit it expects to replace.** A plain `--force-with-lease` passes after any fetch, and would delete a
  fix someone just pushed.

After it resets, `go-back` runs the older version's `restore` and `start`. So those two, and the settings they accept, have
to go on working when a newer `go-back` calls them.

## Updates

`sync start` leaves the merge open and uncommitted, so the conflicts can be settled over several days. `sync finish` can run
again after more changes. `.local-app/updating` records how far the update got, until it's pushed or cancelled, and
`.local-app/update-report` keeps what `sync start` printed. A newer `sync finish` or `sync cancel` can read a file that an
older `sync start` wrote, because the merge replaces the scripts, so a change to its format has to read the old one too.

**Files that git ignores** can hold voter data under any name. An update that drops an ignore rule would turn them into code to
save, so `sync start` undoes the merge and names them, `sync finish` refuses them, and `sync cancel` leaves them where they are.
`.local-app/update-old-rules` has the rules from before the update, for asking git about any path, also one made later.

**The report** always has the same headings, and says "None." under one it checked and found nothing for. A change marked
`[dev-only]` touches only docs, tests, agent files and development scripts.

**The ledger** (`LOCAL_LEDGER_FILE`) is a Markdown file that lists this copy's own changes to the app. `sync start` reads it
from the last commit, and names the entries whose files the update touches, also when they merged cleanly:

```md
## The committee page sorts by last name
Files: apps/frontend/src/app/committees/page.tsx, apps/frontend/src/app/committees/[id]/**
```

- Each `## ` heading is an entry. Its `Files:` line has paths from the repo's root, with commas between them. It can carry on
  over more lines if they're indented, hold nothing but one path, or follow a comma.
- A folder stands for everything in it. `*`, `**` and `?` work as in a shell; brackets are ordinary characters.
- An entry with no `Files:` line, or with a path that names nothing, is listed whenever the update changes a file that this
  copy changed too. That way a mistake in the ledger leads to a question, not to silence.

**The order in `sync finish`** is commit, build, back up, migrate, start. Until the build has passed, the database is
untouched. Don't apply an update's migrations by hand: `sync cancel` restores the backup that `sync finish` took, and can't undo
what it doesn't know about. The backup is kept until the update is pushed or cancelled, however many newer ones there are.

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

`smoke-test.sh`, `smoke-test-git.sh` and `smoke-test-sync.sh` cover them in CI, against their own Postgres, throwaway repos and made-up data. They leave out the build and the servers, so
after changing `start`, run it for real.
