# Development Scripts

For full local dev (DB + R2 + report-server + frontend), see [docs/LOCAL_DEVELOPMENT.md](../docs/LOCAL_DEVELOPMENT.md).

## Script Structure

Scripts live in two places:

| Location | Purpose | Examples |
|----------|---------|----------|
| **`scripts/`** (repo root) | Shared dev/deploy scripts | `dev.sh`, `setup-dev-db.sh`, `deploy-lightsail.sh` |
| **`scripts/`** (report server) | Install guards used by provisioning and `deploy-lightsail.sh` | `pnpm-install-low-memory.sh` (store check + low-concurrency `pnpm install` + Chrome for the PDF reports), `check-pnpm-store.sh` (aborts if the pnpm store moved) |
| **`scripts/`** (report server deploy) | Deploy `origin/main`, not your local checkout, to the report server; needs a `report-server` host in your `~/.ssh/config` | `pnpm deploy:report-server` (runs `deploy-lightsail.sh` on the server) |
| **`scripts/`** (tracker) | Link a worktree's `.scratch` to the live issue tracker; see `docs/agents/issue-tracker.md` | `link-scratch.sh`, `git-hooks/post-checkout` and `git-hooks/pre-push` (copy into `.git/hooks/`) |
| **`scripts/`** (production database) | Apply pending migrations to production; maintainer only, see [docs/LOCAL_DEVELOPMENT.md](../docs/LOCAL_DEVELOPMENT.md#migrating-production) | `db-deploy-prod.mjs` (`pnpm db:deploy:prod`) |
| **`scripts/`** (after a merge) | Wait until production, or the report server, runs a commit; `--help` lists the exit codes | `wait-for-deploy.sh <sha>`, `wait-for-deploy.sh <sha> --report-server` |
| **`scripts/`** (local file storage) | Shell functions that run `rclone serve s3` over a folder in place of R2; sourced, not run | `local-storage.sh` (used by `serve.sh --local-storage` and `scripts/local/start`) |
| **`scripts/local/`** | Run the app day to day on one computer: a production build that keeps running, with backups; see [its README](local/README.md) | `start`, `stop`, `backup`, `restore`, `save`, `commit-skill`, `go-back`, `extensions-migrate`, `load-roster` |
| **`scripts/review/`** | Whole-app review tooling | `pnpm review:freeze`, `review:scans`, `review:gate`, `review:doctor` |
| **`apps/frontend/scripts/`** | App-specific one-off scripts | `seedLtedCrosswalk.ts` (LTED crosswalk from Excel), `buildBoundaryFile.py` (map boundary file from the county shapefile), `buildAddressPoints.py` and `checkBoundaryFile.ts` (check that file against a term, and turn its map on); steps are at the top of each script |
| **`apps/frontend/prisma/`** | Prisma seed (standard location) | `seed.ts` |

### Whole-app reviews

See `skills/whole-app-review/SKILL.md` (base), vector overlays under `skills/whole-app-*-review/`, and methodologies under `docs/review/`.

```bash
# Vector names: architecture, trust, domain-invariants, contracts, validation,
# pii, async-reliability, migration, operations
MODEL_SLUG=<your-model-slug> pnpm review:freeze architecture
pnpm review:scans architecture
pnpm review:gate docs/WHOLE_APP_ARCHITECTURE_REVIEW_<model-slug>_YYYY-MM-DD.md

# Trust boundary vector
MODEL_SLUG=<your-model-slug> pnpm review:freeze trust
pnpm review:scans trust
pnpm review:route-inventory

# Validation & testability vector (+ test map)
MODEL_SLUG=<your-model-slug> pnpm review:freeze validation
pnpm review:scans validation
pnpm review:test-map

# Contracts / report-heavy reviews
pnpm review:report-matrix

# Tooling/docs sanity check
pnpm review:doctor
```

Artifacts live under `.review/runs/<run-id>/` (active run: read `.review/current`). Files include
`product-files.txt`, `scan-*.txt`, `basis.txt`, `test-coverage-map.txt`, `api-route-inventory.tsv`,
`report-contract-matrix.tsv` (gitignored).

**How to run from workspace root:**

```bash
pnpm dev                         # Postgres + report-server + frontend (scripts/dev.sh; --port N, --report-port M, --no-db, --log-dir DIR, --keep-logs K); logs in logs/web.log, logs/report.log
pnpm db:setup                    # Docker DB setup (or ./scripts/setup-dev-db.sh)
pnpm db:setup --fresh            # Same, with --fresh flag
pnpm check:test-types            # Typecheck every package that has tests, tests included (runs in CI)
pnpm check:api-routes            # Every API method uses exactly one auth wrapper (runs in CI)
pnpm check:locks                 # No new FOR UPDATE on a table a foreign key points at, since origin/main (runs in CI)
pnpm db:seed-lted-crosswalk      # LTED crosswalk seed (optional path as arg)
pnpm db:seed-lted-crosswalk -- path/to/2024\ LTED\ Matrix.xlsx
```

**From frontend directory** (`cd apps/frontend`), you can also run:

```bash
pnpm db:setup                    # Same as root (uses ../../scripts/...)
pnpm db:seed                     # Prisma seed (privileged users, config)
pnpm db:seed-lted-crosswalk      # LTED crosswalk seed
```

## setup-dev-db.sh

Automated script to set up your development database environment with Docker and Prisma.

### Prerequisites

- Docker Desktop installed and running
- `.env` file in `apps/frontend/` with required variables (see below)
- pnpm installed

### Required Environment Variables

Your `apps/frontend/.env` file must contain:

```bash
POSTGRES_USER=your_user
POSTGRES_PASSWORD=your_password
POSTGRES_DB=your_database
POSTGRES_PORT=5432
POSTGRES_PRISMA_URL=postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:${POSTGRES_PORT}/${POSTGRES_DB}
```

### Usage

#### From workspace root:

```bash
pnpm db:setup                       # Use existing database if present
pnpm db:setup --fresh               # Remove old volume, start fresh
pnpm db:setup --help                # Show usage info
# Or directly:
./scripts/setup-dev-db.sh           # Use existing database if present
./scripts/setup-dev-db.sh --fresh   # Remove old volume, start fresh
./scripts/setup-dev-db.sh --help    # Show usage info
```

#### From frontend directory:

```bash
cd apps/frontend
pnpm db:setup           # Use existing database if present
pnpm db:setup --fresh   # Remove old volume, start fresh
```

### What the Script Does

1. **Checks Docker daemon** - Verifies Docker Desktop is running
2. **Validates environment** - Checks for `.env` file and required variables, and stops if `POSTGRES_PRISMA_URL` isn't the local database
3. **Handles existing data** - Prompts you to keep or remove existing database
4. **Manages containers** - Stops, removes, and starts Docker containers
5. **Waits for Postgres** - Ensures database is ready before proceeding
6. **Runs migrations** - Applies all Prisma migrations
7. **Seeds database** - Automatically adds privileged users (mpresberg@gmail.com as Developer)
8. **Rebuilds packages** - Updates shared packages that depend on Prisma

### Options Explained

#### Default Behavior (no flags)
- If no database volume exists: Creates new database with migrations
- If database volume exists: Prompts you to keep or remove it

#### `--fresh` Flag
- Always removes existing database volume
- Creates clean database with migrations
- No prompts - fully automated

#### `--help` Flag
- Shows usage information
- Lists all available options
- Provides examples

### Common Issues

#### "Docker daemon is not running"
**Solution**: Open Docker Desktop and wait for it to fully start before running the script.

#### "Cannot connect to the Docker daemon"
**Solution**: This usually means Docker Desktop is starting up. Wait a few seconds and try again.

#### ".env file not found"
**Solution**: Create a `.env` file in `apps/frontend/` with the required variables listed above.

#### "Missing required environment variables"
**Solution**: Ensure all required variables are set in your `.env` file.

#### "POSTGRES_PRISMA_URL must point at the local database"
**Solution**: The setup script and `pnpm db_migrate` only migrate `localhost` or `127.0.0.1`, on `POSTGRES_PORT`. Use the `POSTGRES_PRISMA_URL` shown above.

#### "Postgres failed to become ready"
**Solution**: 
- Check container logs: `docker logs vft-postgres-1`
- Ensure port is not already in use
- Try running with `--fresh` flag

### Manual Database Operations

#### Connect to database:
```bash
pnpm dbconnect
```

#### View container logs:
```bash
docker logs vft-postgres-1
```

#### Stop database without removing data:
```bash
docker compose down   # from the repo root
```

#### Remove database and all data:
```bash
docker compose down -v   # from the repo root; deletes the vft_pgdata volume
```

#### Run migrations manually:
```bash
cd apps/frontend
pnpm db_migrate
```

#### Seed database manually:
```bash
cd apps/frontend
pnpm db:seed
```

#### Verify privileged users:
```bash
cd apps/frontend
pnpm dbconnect
# Then in psql:
SELECT * FROM "PrivilegedUser";
```

### Development Workflow

#### First-time setup (from repo root):
```bash
pnpm db:setup
# or: ./scripts/setup-dev-db.sh
```

#### Starting work (database already exists):
```bash
pnpm dev    # from the repo root; starts the database and both servers
```

#### After pulling new migrations:
```bash
cd apps/frontend
pnpm db_migrate
```

Then restart `pnpm dev` if it was running.

#### Reset database (testing/debugging):
```bash
pnpm db:setup --fresh
# or: ./scripts/setup-dev-db.sh --fresh
```

## Database Seeding

The setup script automatically seeds the database with initial privileged users after running migrations.

### Default Privileged Users

- **mpresberg@gmail.com** - Developer privileges

### Local Admin (`SEED_LOCAL_ADMIN=1`)

With `SEED_LOCAL_ADMIN=1` set, the seed also upserts a fake Admin for machines without Google sign-in: user id
`local-admin`, email `local-admin@example.invalid`, no jurisdictions and no `PrivilegedUser` row. Sign in as it with
`apps/frontend/.claude/skills/run-frontend/session.sh --db <name> --user local-admin Admin`, where `<name>` is the
local database you seeded (`--user` needs `--db`). Unset, the seed doesn't create it. Never set the flag in a deployed
environment.

```bash
cd apps/frontend
SEED_LOCAL_ADMIN=1 pnpm db:seed
```

### How Seeding Works

1. When you run `pnpm db_migrate` or the setup script, Prisma automatically executes `prisma/seed.ts`
2. The seed file uses `upsert` operations, so it's safe to run multiple times
3. Existing users are updated, new users are created
4. Seeding happens after all migrations are applied

### Privilege System

The application uses a two-table privilege system:

1. **PrivilegedUser table**: Pre-authorizes users by email before they sign in
2. **User table**: Created when a user signs in via Google OAuth
3. **Auth flow**: When a privileged user signs in, the system automatically grants them their assigned privilege level

### Privilege Levels

- **Developer**: Highest level access (full system control)
- **Admin**: Administrative access
- **RequestAccess**: Requested but not yet granted
- **ReadAccess**: Default for new users (read-only)

### Adding More Privileged Users

Edit `apps/frontend/prisma/seed.ts` and add additional upsert operations:

```typescript
const anotherUser = await prisma.privilegedUser.upsert({
  where: { email: 'user@example.com' },
  update: { privilegeLevel: PrivilegeLevel.Admin },
  create: {
    email: 'user@example.com',
    privilegeLevel: PrivilegeLevel.Admin,
  },
});
```

Then run:
```bash
cd apps/frontend
pnpm db:seed
```
