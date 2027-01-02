# Local Development

Single reference for starting the voter-file-tool locally: database, R2, report-server, and frontend.

## Prerequisites

- **Node.js 22.12 or later** (nvm recommended; the report-server requires it, and Vercel builds the frontend on 24.x)
- **pnpm**
- **Docker Desktop** (optional; only if using local database. `pnpm dev` starts it on macOS)

## Database

Choose one:

### Option A – Local Docker

- Follow [scripts/README.md](../scripts/README.md): run `./scripts/setup-dev-db.sh` from the repo root.
- Ensure `apps/frontend/.env` has `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT`, and `POSTGRES_PRISMA_URL` (see [apps/frontend/.env.example](../apps/frontend/.env.example)).
- If the database already exists: run `pnpm dev`, which starts it, then `pnpm db_migrate` after pulling new migrations, then restart `pnpm dev`: connections opened before a migration can fail after it.
- The compose file is `compose.yaml` at the repo root: `postgres:17` (Neon production's major), container `vft-postgres-1`, data in the named volume `vft_pgdata`. It takes `POSTGRES_*` from `apps/frontend/.env`: the scripts pass it with `--env-file`, and `setup-dev-db.sh` links a root `.env` to it (`ln -s apps/frontend/.env .env`) so a bare `docker compose` works.
- Postgres accepts connections from this machine only. A branch whose `compose.yaml` publishes the port without `127.0.0.1` opens it to the whole network again, and restarts it, when you run `pnpm dev` or `setup-dev-db.sh` there. Merge `main` into that branch first.

#### Moving from the old container

Before the root `compose.yaml`, local Postgres ran as `frontend-postgres-1`, with its data in an anonymous volume. `pnpm dev` and `setup-dev-db.sh` stop if that container exists and `vft_pgdata` doesn't. To move the data, from the repo root:

```sh
docker start frontend-postgres-1 &&
until docker exec frontend-postgres-1 pg_isready -q -h 127.0.0.1; do sleep 1; done &&
docker exec frontend-postgres-1 sh -c 'pg_dumpall -U "$POSTGRES_USER"' > ~/vft-pg-backup.sql &&
docker update --restart=no frontend-postgres-1 && docker stop frontend-postgres-1 &&
docker compose --env-file apps/frontend/.env up -d &&
until docker exec vft-postgres-1 pg_isready -q -h 127.0.0.1; do sleep 1; done &&
docker exec -i vft-postgres-1 sh -c 'psql -q -U "$POSTGRES_USER" -d postgres' < ~/vft-pg-backup.sql
```

- The steps are chained, so a failure stops the rest. If a step before the last one fails, fix it and run the block again.
- If the last step (the restore) is interrupted, don't just run it again: that can duplicate rows. Empty the new database first with `docker compose --env-file apps/frontend/.env down -v`, then run the block again. This deletes `vft_pgdata`, so only do it while the old container still has your data.
- If it keeps waiting for a database, press Ctrl-C and check `docker logs` for that container.
- If `vft_pgdata` already exists, first check which database has your data. These steps are for an empty `vft_pgdata`: don't restore over data you need. Stop `vft-postgres-1` before starting the old container, since both use the same port.
- "already exists" errors for the role and the default database are expected.
- `pg_dumpall` skips `vft_ust_base`. Rebuild it with `reset-ust-db.sh --rebuild-base`.
- **`docker rm -v frontend-postgres-1` deletes the old data for good.** Run it only after checking the new database, or if you don't need the old data.
- A branch older than the root `compose.yaml` recreates the old container when you run `pnpm dev` there. Merge `main` into that branch.

### Synthetic data

`pnpm db:synthetic` builds `vft_synthetic` in the same local Postgres: about 6,000 invented voters in four Monroe towns (ROCHESTER LD 17 and 25, PENFIELD, GREECE, PERINTON), spread unevenly like the real county (EDs from 15 to 1,200 voters, a different party mix in each town), two committee terms, committees with full, partial and empty rosters, users for every role, two invites and the eligibility flags a BOE re-scan raises. Use it for screenshots, QA and anything that leaves your machine. Nobody in it is real.

```sh
pnpm db:synthetic                       # vft_synthetic, seed 1, ~25 s
pnpm db:synthetic --seed 7 --db mine_synthetic
apps/frontend/.claude/skills/run-frontend/serve.sh --db vft_synthetic
apps/frontend/.claude/skills/run-frontend/session.sh --db vft_synthetic --user syn-leader-rochester-17 Leader
```

- It drops and recreates the database every run. It only runs against localhost, and only on a database whose name ends `_synthetic`.
- It takes the server from `--url`, else `POSTGRES_PRISMA_URL` in the process env, else the `vft-postgres-1` container. It never reads `apps/frontend/.env`.
- The same seed and code give the same data. Invite expiry and import dates are relative to the build time; terms are fixed (`2024-2026` past, `2026-2028` active).
- Personas (IDs, emails, jurisdictions in each term) are listed in `apps/frontend/scripts/synthetic/personas.json`; refer to them by key or ID. The town and district layout, with the scenario each ED carries, is in `scripts/synthetic/geography.ts`.
- When the build finishes it writes a JSON marker as the database comment (`select shobj_description(oid, 'pg_database') from pg_database where datname = current_database()`). A database with no marker is a half-finished build.
- CI builds it on every PR that changes more than Markdown, compares row counts with the generator and loads a few pages as each persona. To run that check here, start the app on the database, then from `apps/frontend` run `pnpm db:synthetic:smoke --url http://localhost:3000` with `POSTGRES_PRISMA_URL` set to it. The pages and the text they must show are in `scripts/synthetic/smoke.ts`; a new persona needs an entry there.
- `pnpm test:e2e` runs three flows in a headless browser against the same app and database: a Leader's candidate is accepted onto a roster, a reported exit is confirmed, and record search finds a voter by name and by birth date. CI runs it after the page loads. From `apps/frontend`, set `POSTGRES_PRISMA_URL`, and `E2E_BASE_URL` if the app isn't on port 3000; the first time, run `PLAYWRIGHT_SKIP_BROWSER_GC=1 pnpm exec playwright install --only-shell chromium`. Without that variable, the install can delete browsers that other tools use. Each run fills one seat in ROCHESTER LD 17 ED 4 and empties one in ED 1, so rebuild the database after four runs, and before `db:synthetic:smoke`, which checks the row counts. A failed test leaves a trace in `apps/frontend/.test-results/e2e`. The flows are in `apps/frontend/e2e/`.
- Voters go through the real import (`parseVoterFileFromPath`, twice, so the archive has two versions) and flags through `runBoeEligibilityFlagging`. Committee members are seeded as imported rows with no history.

### Option B – Connect to a remote database

- Set `POSTGRES_PRISMA_URL` in both `apps/frontend/.env` and `apps/report-server/.env` to the connection string of a remote dev copy, not production.
- No Docker required.
- `setup-dev-db.sh` and `pnpm db_migrate` refuse a remote database, so neither can migrate it.

### Migrating production

`pnpm db:deploy:prod` applies this checkout's pending migrations to the production database. The maintainer runs it by hand; agents don't. It fetches `main`, shows the host, branch, commit and the SQL of each pending migration, and applies them only after you type `prod`. It then prints the UTC time to use as a Neon restore point. `apps/frontend/.env` plays no part, so leave production URLs out of it.

When to run it:

- **Additive migrations** (new table, nullable column, enum value): from the PR branch, up to date with `main`, just before merging.
- **Drops and renames:** first ship code that no longer uses the old column, then migrate.
- **Changes to a column's type:** like additive ones if the running code works with the new type. Straight after the migration, close the app's open connections in Neon's SQL editor. Until they close, their saved query plans can make every query that returns the column fail with `cached plan must not change result type`. The apps reconnect by themselves, after at most one failed query per connection. If this returns no rows, the app connects as another role: put that role in place of `current_user`.

  ```sql
  SELECT pg_terminate_backend(pid) FROM pg_stat_activity
  WHERE datname = current_database() AND usename = current_user AND pid <> pg_backend_pid();
  ```

It reads the credentials from two macOS Keychain items. Create each once; the command prompts for the value.

The direct Neon host, without `-pooler`:

```sh
security add-generic-password -a "$USER" -s vft-prod-db-host -w
```

The password for `neondb_owner`:

```sh
security add-generic-password -a neondb_owner -s vft-prod-db -T "" -w
```

`-T ""` makes macOS ask before every read of the password. Choose **Allow**, never **Always Allow**, which would let any process running as you read it. To replace a value, run `security delete-generic-password -s <name>`, then create it again.

It stops without changing anything if the checkout lacks a migration that is on `main`, has uncommitted migrations, or the database has a failed migration or one the checkout lacks.

While it applies migrations, Prisma briefly puts the database URL, password included, in a process's arguments, where any user on the Mac can read it with `ps`.

**If a deploy fails,** Prisma refuses to run again until the failed migration is resolved. In Neon's SQL editor, check whether any of its changes were applied and undo them. Then mark it as rolled back, which is what `prisma migrate resolve --rolled-back` does:

```sql
UPDATE _prisma_migrations SET rolled_back_at = now()
WHERE migration_name = '<name>' AND finished_at IS NULL AND rolled_back_at IS NULL;
```

Fix the migration, commit it, and run `pnpm db:deploy:prod` again.

## R2 (object storage)

Use a **separate dev R2 instance** in the cloud (different bucket/credentials from production).

- Set the same R2 variables in **both** apps:
  - `apps/frontend/.env`
  - `apps/report-server/.env`
- Variables: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`.

To work without a bucket, start the app with `apps/frontend/.claude/skills/run-frontend/serve.sh --with-report-server --local-storage`, which keeps the files in a folder on your machine (needs `rclone` 1.76 or later; see `serve.sh --help`).

## Report-server

- **Location:** `apps/report-server`
- **Env:** Copy `apps/report-server/.env.example` to `.env` and fill in values. For local dev, `CALLBACK_URL` should point at your frontend (e.g. `http://localhost:3000/api/reportComplete`).
- **Scheduler:** BOE re-scan runs on a recurring schedule by default (`BOE_FLAGGING_RESCAN_INTERVAL_HOURS=24`). Set `BOE_FLAGGING_RESCAN_ENABLED=false` in local `.env` if you want manual-only runs.
- **Run:** `pnpm dev` (listens on port 8080 by default). CSS is built automatically; if needed, run `pnpm build:css` once.
- **`yauzl` dependency:** no code here imports it, but keep it. Puppeteer needs it to unpack Chrome on a server without `unzip`.

## Frontend

- **Location:** `apps/frontend`
- **Env:** Copy `apps/frontend/.env.example` to `.env` and fill in all required values. For local report-server, set `PDF_SERVER_URL=http://localhost:8080`.
- **Run:** `pnpm dev` (Next.js, usually port 3000).

## Quick start checklist

1. **Database:** Either run `./scripts/setup-dev-db.sh` (Docker) or set `POSTGRES_PRISMA_URL` in both app `.env` files to a remote DB.
2. **R2:** Set R2 env vars in both `apps/frontend/.env` and `apps/report-server/.env` (dev bucket).
3. **Run everything:** `pnpm dev` from the repo root.

## One command: `pnpm dev`

`pnpm dev [--port N] [--report-port M] [--no-db]` from the repo root ([scripts/dev.sh](../scripts/dev.sh)):

- Starts Docker Desktop if it isn't running, then `docker compose up -d` on the root `compose.yaml` (the same container `setup-dev-db.sh` created). `--no-db` skips this when using a remote database.
- Starts the frontend on port N (default 3000) and the report-server on M (default N+1), and links them by setting `PDF_SERVER_URL`, `NEXTAUTH_URL`, `PORT` and `CALLBACK_URL`. These override the values in the `.env` files. So does `START_JOB_SECRET`, which is new each run unless your shell sets it.
- Builds the workspace packages (`pnpm run build:packages`) if any haven't been built yet.
- Exits with an error if either port is already taken.
- Prefixes output with `[web]` / `[report]`. Ctrl-C stops both servers; Postgres keeps running.

On a port other than 3000, Google sign-in needs `http://localhost:N/api/auth/callback/google` listed as an authorized redirect URI on the OAuth client.

Running each app on its own (above) still works, but reports need the same `START_JOB_SECRET` in both `.env` files.

## Troubleshooting

- **Database:** See [scripts/README.md](../scripts/README.md) for Docker issues, migrations, and seeding.
- **Report-server “declaration file” / module not found:** Build workspace packages first: from repo root run `pnpm run build:packages`, or from `apps/report-server` run `pnpm run prestart` (or `pnpm start` once, which runs prestart).
