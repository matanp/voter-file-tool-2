# API routes

## Illegible-bug checklist

Run this before merging API, auth, role-gated UI, report, upload, invite, committee membership or audit-log changes. `pnpm check:api-routes` already checks that every route method uses one auth wrapper.

- Negative auth: tests cover unauthenticated, insufficient privilege, and cross-user/cross-scope access.
- State race: find-then-write flows use transactions, unique constraints, conditional updates, or P2002 handling.
- Validation: request bodies go through `readJson(req, schema)` and query params through `schema.parse`, not TypeScript casts.
- Errors: handlers throw (`HttpError`, typed errors) and let the wrapper's `routeErrorResponse` reply `{ error }` and report 500s to Sentry; no catch-all try/catch in a route.
- Data scope: list/file/report/PII responses prove owner, jurisdiction, or privilege scope.
- Audit/state invariants: privileged mutations preserve audit and domain invariants.
