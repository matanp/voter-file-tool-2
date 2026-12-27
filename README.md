# Voter File Tool

Voter file management, report generation (PDF/XLSX), and committee membership governance.
Import BOE voter files, run designated petition and absentee reports, and manage committee membership.

## Tech Stack

- **Frontend:** Next.js, Prisma
- **Report server:** Node/Express, Puppeteer (PDF generation)
- **Storage:** Cloudflare R2, Neon Postgres
- **Realtime:** Ably (report status)

## Monorepo Structure

```
apps/
├── frontend/        # Next.js app (Vercel)
└── report-server/   # PDF/report generation (Lightsail)
packages/
├── extensions/     # Extension point for a private copy; empty here
├── shared-prisma/  # Prisma types
├── shared-validators/
└── voter-import-processor/
```

## Documentation

- **Local development** → [docs/LOCAL_DEVELOPMENT.md](docs/LOCAL_DEVELOPMENT.md)
- **Data files the app loads** → [docs/data-sources.md](docs/data-sources.md)
- **Deployment** → [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md), [infrastructure/DEPLOYMENT_SETUP.md](infrastructure/DEPLOYMENT_SETUP.md)
- **Shared Prisma** → [docs/SHARED_PRISMA_ARCHITECTURE.md](docs/SHARED_PRISMA_ARCHITECTURE.md)
- **SRS implementation roadmap** → [docs/SRS/SRS_IMPLEMENTATION_ROADMAP.md](docs/SRS/SRS_IMPLEMENTATION_ROADMAP.md)
- **SRS ticket index / status** → [docs/SRS/tickets/README.md](docs/SRS/tickets/README.md)

## Current Phase 1 Follow-Up Tickets (SRS)

- [1.R.1 Leader Privilege Escalation](docs/SRS/tickets/1.R.1-leader-privilege-escalation.md) (P0)
- [1.R.2 requestAdd Resubmission for Non-Active Memberships](docs/SRS/tickets/1.R.2-requestAdd-resubmission-non-active.md) (P1)
- [1.R.3 Replacement Flow Not Implemented in handleRequest](docs/SRS/tickets/1.R.3-replacement-flow-not-implemented.md) (P1)
- [1.R.4 Bulk Import Incompatible with Phase 1 Schema](docs/SRS/tickets/1.R.4-bulk-import-phase1-incompatible.md) (P1)
- [1.R.5 Source-of-Truth Split](docs/SRS/tickets/1.R.5-source-of-truth-split.md) (P1)
- [1.R.6 Audit Tests Fail](docs/SRS/tickets/1.R.6-audit-tests-fail.md) (P2)
- [1.R.7 Capacity + Seat Assignment Non-Atomic](docs/SRS/tickets/1.R.7-capacity-seat-assignment-non-atomic.md) (P2)

## Contributing

See [docs/LOCAL_DEVELOPMENT.md](docs/LOCAL_DEVELOPMENT.md) for setup, then run `pnpm dev` from the root to start Postgres, the report-server and the frontend together. It builds the workspace packages first if they haven't been built; after changing one, run `pnpm run build:packages`.

## Manual setup

Settings that are made in a dashboard rather than in this repo. Variable names are in each app's `.env.example`; values live in the dashboards below.

- **Vercel** (project `voter-file-tool-2`): root directory `apps/frontend`, Node 24.x, install command `cd ../.. && pnpm install --filter=./apps/frontend --filter=./packages/shared-prisma --filter=./packages/shared-validators`, build command `pnpm run build`; production env vars; domains. Could move to `apps/frontend/vercel.json`.
- **Neon**: production Postgres; its connection string is `POSTGRES_PRISMA_URL` in Vercel and on the report-server.
- **Cloudflare R2**: buckets and API tokens (`R2_*` in both apps).
- **AWS Lightsail**: the Ubuntu server, its ports and static IP are in Terraform (`infrastructure/ubuntu-report-server`); see [UBUNTU_RUNBOOK.md](infrastructure/UBUNTU_RUNBOOK.md). The report-server's `.env` lives only on the server: edit it there, then `pm2 restart report-server`. The root `main.tf` describes the older server and can no longer be applied.
- **Google Cloud**: OAuth client (`AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`) and its authorized redirect URIs, including each local port in use.
- **Ably**, **Resend**, **PostHog**: API keys (`ABLY_API_KEY`, `RESEND_API_KEY`, `NEXT_PUBLIC_POSTHOG_KEY`); Resend sending domain. `APP_URL` and `CRON_SECRET` in Vercel production are also needed to send email, and `EMAIL_ALLOWED_TO` says who may be emailed: nobody until it is set.
- **Sentry**: org `matan-co`, project `voter-file-tool` (named in `apps/frontend/next.config.ts`); alerts and auth token.
- **GitHub**: repo settings, secrets and branch protection (workflows are in `.github/workflows/`).
