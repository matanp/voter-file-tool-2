# Voter File Tool

Voter file management, report generation (PDF/XLSX), and committee membership governance.
Import [Monroe County BOE voter files](https://www.monroecounty.gov/boefiles/files), run designated petition and absentee reports, and manage committee membership.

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
- **SRS implementation roadmap** → [docs/SRS/SRS_IMPLEMENTATION_ROADMAP.md](docs/SRS/SRS_IMPLEMENTATION_ROADMAP.md)
- **SRS ticket index / status** → [docs/SRS/tickets/README.md](docs/SRS/tickets/README.md)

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
