---
name: auth-check-patterns
description: Implement or review authentication, authorization, privilege checks, role-gated UI, or Developer acting-as behavior in voter-file-tool. Use when modifying API routes, server-side data scope, audit roles, or client-side privilege visibility.
---

# Auth Check Patterns

Keep actual privilege and acting privilege separate.

| Context | Use | Source |
| --- | --- | --- |
| API authorization, mutations, data scoping, PII, audit identity | Actual privilege | `session.user.privilegeLevel` |
| Client-only visibility, navigation, controls, and role simulation | Acting privilege | `GlobalContext.actingPrivilege` |

## Enforce real authority on the server

- Wrap protected API routes with `withPrivilege(requiredLevel, handler)`.
- Use the actual session privilege for Server Component access decisions, database query scope, mutations, and audit records.
- In Server Components and the helpers they call, read the session with `getServerSession()` (`~/lib/serverSession`), not `auth()`. The root layout already looks it up, and `getServerSession` shares that one lookup across the render. Route handlers keep calling `auth()` through `withPrivilege`.
- Never accept, persist, or trust `actingPrivilege` in an API request. It is browser state and is not an authorization credential.
- Change an account's privilege only through `setPrivilegeGrant` (`~/lib/privilegeGrant`). It writes the grant and `User.privilegeLevel` together, and lets only a Developer lower an Admin.
- Use `hasPrivilegeFor(actual, required)` rather than ad hoc comparisons when the hierarchy is relevant.

```ts
export const POST = withPrivilege(PrivilegeLevel.Admin, handler);
```

- Type a gated handler's session as `PrivilegedSession`: `withPrivilege` has checked `privilegeLevel`, so use it as is. Never write a fallback like `session.user.privilegeLevel ?? PrivilegeLevel.Admin`; an audit row must not invent a role. `"Authenticated"` handlers get `SessionWithUser`, where `privilegeLevel` may be missing.

## Write audit rows in the mutation's transaction

- A mutation of membership, petition, seat or other compliance-critical state writes its domain rows and its audit row in one `$transaction`. Make no external call (R2, Ably) before the commit, unless the route undoes it when the write fails, as `committee/exitReport` does with the copied resignation letter.
- Call `logAuditEventOrThrow(tx, { actor, action, entity, before, after, metadata })` with that transaction's client. `actor` is `{ userId, userRole }` from the actual session. Use best-effort `logAuditEvent(prisma, …)` only for reference data such as election dates and office names, after the change has committed; never pass it a transaction client.
- Cover each route that uses `logAuditEventOrThrow` in its `*.pg.integration.test.ts` with `expectRollsBackWhenAuditFails(prisma, { run, snapshot })` from `src/__tests__/utils/auditRollback.ts`. It blocks AuditLog inserts and checks that the route didn't report success and that the rows `snapshot` reads didn't change.

## Simulate roles only in client UI

- In a `"use client"` component, use `useContext(GlobalContext)` and gate UI with `actingPrivilege`.
- Use it for role-gated links, buttons, report cards, and client `AuthCheck` behavior.
- Do not use the session role for these UI-only checks; doing so makes a Developer acting as a lower role still see privileged UI.

```ts
const { actingPrivilege } = useContext(GlobalContext);
const canManage = hasPrivilegeFor(actingPrivilege, PrivilegeLevel.Admin);
```

## Handle the server/client boundary deliberately

`actingPrivilege` exists only in React/localStorage (stored under the key `"actingPermissions"`). A Server Component cannot safely use it. Do not replace server authorization with acting privilege just to make the simulation match.

If a feature requires full server-rendered role simulation, first design a server-readable, Developer-validated acting-role mechanism. Keep actual privilege as the ceiling for every operation.

## Review checklist

- Does every API route use `withPrivilege` or the appropriate authenticated wrapper?
- Are server-side data queries and audit roles based on actual privilege?
- Are client-only role gates based on `actingPrivilege`?
- Does a Developer acting as `ReadAccess` lose the Admin navigation and privileged controls, while real API authorization remains unchanged?

## Canonicalize email identity

Auth identity (`User.email`, `PrivilegedUser.email`, `Invite.email`) is case-insensitive.

- **Store and query** with `canonicalizeAuthEmail()` from `@voter-file-tool/shared-validators`.
- **Validate API input** with `canonicalEmailSchema` (not raw `z.string().email()`).
- **Compare emails** with `authEmailsEqual(a, b)` — never raw `===`.
- In NextAuth callbacks, normalize `user.email` once at entry and write back before adapter persistence; normalize `session.user.email` in the session callback.
- Back with a data migration to lowercase existing rows; add a DB-level case-insensitive uniqueness constraint when schema changes are planned.

Do not use these helpers for voter-record or report email fields unless those flows are explicitly scoped the same way.
