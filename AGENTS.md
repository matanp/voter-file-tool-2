# Agent Guidance

Before changing or reviewing authentication, authorization, privileges, or role-gated UI, read [skills/auth-check-patterns/SKILL.md](skills/auth-check-patterns/SKILL.md).

Before adding or extending report types (API schema, scoped pages, grid cards, report-server handlers), read [skills/adding-reports/SKILL.md](skills/adding-reports/SKILL.md).

When writing, changing or reviewing code comments, follow "Code comments" in [CLAUDE.md](CLAUDE.md).

Before adding or materially changing tests, read [skills/test-type-safety/SKILL.md](skills/test-type-safety/SKILL.md).

Before merging API, auth, role-gated UI, report, upload, invite, committee membership, or audit-log changes, run the illegible-bug checklist:

- Trust boundary: every route is `withPrivilege`, `withBackendCheck`, or `withPublic`.
- Negative auth: tests cover unauthenticated, insufficient privilege, and cross-user/cross-scope access.
- State race: find-then-write flows use transactions, unique constraints, conditional updates, or P2002 handling.
- Validation: request bodies go through `readJson(req, schema)` and query params through `schema.parse`, not TypeScript casts.
- Errors: handlers throw (`HttpError`, typed errors) and let the wrapper's `routeErrorResponse` reply `{ error }` and report 500s to Sentry; no catch-all try/catch in a route. Client toasts show `readableErrorMessage(error)`, never `error.message`.
- Data scope: list/file/report/PII responses prove owner, jurisdiction, or privilege scope.
- Audit/state invariants: privileged mutations preserve audit and domain invariants.
