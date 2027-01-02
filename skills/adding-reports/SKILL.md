---
name: adding-reports
description: Add or extend report types in voter-file-tool (API schema, registry, drawer form, New report menu entry, report-server worker). Use when adding a new report, wiring generateReport, the Generate report drawer, scoped report URLs, ReportType enum migrations, or report-server processJob handlers.
---

# Adding Reports

Read [skills/auth-check-patterns/SKILL.md](../auth-check-patterns/SKILL.md) before auth, jurisdiction scope, or role-gated UI work.

Behavior reference: [docs/SRS/REPORT_PARAMETER_MATRIX.md](../../docs/SRS/REPORT_PARAMETER_MATRIX.md).

## Pick the path first

| Report kind | Examples | Primary checklist |
| --- | --- | --- |
| **Jurisdiction-scoped** | `committeeRoster`, `signInSheet`, `vacancyReport`, … | [Scoped report checklist](#scoped-report-checklist) |
| **Other** | `voterList`, `absenteeReport`, `designatedPetition`, `ldCommittees`, `voterImport` | [Non-scoped report checklist](#non-scoped-report-checklist) |

**Footgun:** `committee-reports/` = legacy **`ldCommittees`**. `committee-roster-reports/` = scoped **`committeeRoster`**. Both map to Prisma `CommitteeReport` — verify the `type` literal and route folder before editing.

---

## Scoped report checklist

Use when the report has `scope: "jurisdiction" | "countywide"` and Leader jurisdiction enforcement.

```
- [ ] 1. Prisma ReportType enum + migration + REPORT_TYPE_LABELS label
- [ ] 2. Core registry (shared-validators)
- [ ] 3. Zod schema variant
- [ ] 4. Frontend UI registry + form messages
- [ ] 5. ScopedReportForm extras (if any)
- [ ] 6. Deep-link route
- [ ] 7. New report menu entry (via UI registry order)
- [ ] 8. Report-server worker branch
- [ ] 9. Tests + illegible-bug checklist
```

### 1. Prisma `ReportType` + migration

Add the enum value in [apps/frontend/prisma/schema.prisma](../../apps/frontend/prisma/schema.prisma), then create a **new** migration (never edit old migration SQL):

```bash
pnpm --filter voter-file-tool db_migrate
pnpm run build:packages
```

### 2. Core registry (`shared-validators`)

Add one entry to [packages/shared-validators/src/scopeReportRegistry.ts](../../packages/shared-validators/src/scopeReportRegistry.ts):

```ts
myNewReport: {
  jurisdictionLabel: 'my new reports',   // API 403 message text
  prismaReportType: 'MyNewReport',       // must match Prisma enum
  filename: 'myNewReport',             // filename segment
  format: { kind: 'select', options: ['pdf', 'xlsx'], default: 'xlsx' },
  // or: format: { kind: 'fixed', value: 'pdf' },
  extraFields: [],                     // e.g. ['dateFrom', 'dateTo']
},
```

This auto-feeds:

- `ScopeReportType` / `SCOPE_REPORT_TYPES` (via `keyof typeof`)
- scope slice of [reportTypeMapping.ts](../../packages/shared-validators/src/reportTypeMapping.ts)
- `getScopeReportJurisdictionLabel()`

**Do not** put `href`, page copy, or `minPrivilege` here — report-server imports this package.

Add/extend [scopeReportRegistry.test.ts](../../packages/shared-validators/src/__tests__/scopeReportRegistry.test.ts) so registry, mapping, and labels stay aligned.

### 3. Zod schema variant

In [packages/shared-validators/src/schemas/report.ts](../../packages/shared-validators/src/schemas/report.ts):

1. Add `myNewReportReportSchema` using `...scopeFieldsBase.shape` when scoped.
2. Append it to the `generateReportVariants` tuple (source of `generateReportSchema` and `enrichedReportDataSchema`).

Jurisdiction rule: `scope: "jurisdiction"` requires non-empty `cityTown` — enforced by the union-level `superRefine` on `generateReportSchema` / `enrichedReportDataSchema`. Per-field extras (date range, filters) belong on the variant schema.

Add parse/reject tests in [schemas/report.test.ts](../../packages/shared-validators/src/__tests__/schemas/report.test.ts).

### 4. Frontend UI registry + messages

**UI metadata** — [apps/frontend/src/components/reports/scopeReportUiRegistry.ts](../../apps/frontend/src/components/reports/scopeReportUiRegistry.ts):

```ts
myNewReport: {
  gridTitle: 'My New Report',          // menu item and drawer title
  gridDescription: '...',              // under both; Leaders read it, so no "(admins)"
  minPrivilege: PrivilegeLevel.Leader, // display/filter ONLY — not authorization
  defaultNamePrefix: 'My New Report',
},
```

Append the key to `SCOPE_REPORT_UI_ORDER`.

**Copy/messaging** — [scopeReportFormSpecs.ts](../../apps/frontend/src/components/reports/scopeReportFormSpecs.ts): error text, submit label.

The form's choices come from `GET /api/reports/formOptions` (`withPrivilege` Leader), which calls [loadScopedReportFormData.ts](../../apps/frontend/src/lib/loadScopedReportFormData.ts) with the actual privilege. An Admin-only scoped report (e.g. `petitionOutcomesReport`) passes `PrivilegeLevel.Admin` to `reportDeepLinkPage` in its route and sets the type's `MIN_PRIVILEGE` entry in [reportJobs.ts](../../apps/frontend/src/app/api/lib/reportJobs.ts) to Admin; every other scoped type's entry is RequestAccess. Don't derive either from `minPrivilege`.

### 5. `ScopedReportForm` extras

[ScopedReportForm.tsx](../../apps/frontend/src/components/reports/ScopedReportForm.tsx) owns shared scope/city/LD/format/submit UI. It is the body and footer of [GenerateReportDrawer.tsx](../../apps/frontend/src/components/reports/GenerateReportDrawer.tsx), which closes once the job starts; the top bar ([ReportStatusMenu.tsx](../../apps/frontend/src/components/reports/ReportStatusMenu.tsx)) then follows every report; there is no page version. For report-specific fields:

- Add state + JSX block guarded by `type === "myNewReport"`
- Extend `validate()` and `ERROR_FIELDS` for extra required fields, and spread `errors.fieldProps(...)` on the control
- Extend `buildPayload()` switch with typed `ScopedReportData` branch
- Start the state from `saved` (an earlier report's options), so a failed row's "Edit options" fills it in. `ScopedReportForm.test.tsx` submits every type's saved options and expects them back

Format control: driven by `SCOPE_REPORT_REGISTRY[type].format` (select or hidden fixed PDF).

### 6. Deep-link route

Add [apps/frontend/src/app/my-new-reports/page.tsx](../../apps/frontend/src/app):

```tsx
import { reportDeepLinkPage } from "~/components/reports/reportDeepLinkPage";

export default reportDeepLinkPage("myNewReport");
```

It checks the actual privilege (Leader by default), then redirects to `/reports?new=myNewReport`, which opens the drawer. Add the path to `REPORT_PATH_PREFIXES` in [header.tsx](../../apps/frontend/src/app/components/header.tsx).

### 7. New report menu entry

[NewReportMenu.tsx](../../apps/frontend/src/components/reports/NewReportMenu.tsx) lists `SCOPE_REPORT_UI_ORDER` on `/reports` and, for Admins, in the committees workspace, so the UI registry is enough. Leaders get only `MEETING_MATERIALS` in the workspace; add a type there if they print it for a meeting. [reportTypeLinks.ts](../../apps/frontend/src/components/reports/reportTypeLinks.ts) maps each Prisma `ReportType` to its form, for a failed row's "Open form".

To open the drawer from another place, use `useReportDrawer` + `GenerateReportDrawer`, and pass the place's town and LD as `scope`. It's only a default: the server checks the submitted scope.

### 8. Report-server worker

In [apps/report-server/src/index.ts](../../apps/report-server/src/index.ts) `processJob`:

1. Add `fetch*Data` + row type in [committeeMappingHelpers.ts](../../apps/report-server/src/committeeMappingHelpers.ts) (or appropriate module).
2. Add HTML/XLSX generators in [utils.ts](../../apps/report-server/src/utils.ts) or a dedicated module.
3. Wire a new `else if (jobData.type === 'myNewReport')` branch (or register in `scopeReportHandlers/` when that follow-up lands).
4. Time its stages with [jobTimings.ts](../../apps/report-server/src/jobTimings.ts): wrap the fetch in `timeStage('database', …)` and the HTML or workbook in `timeStage('build', …)`. Printing and uploading are timed already. Stages must not nest.

Preserve existing asymmetries (e.g. `committeeRoster` shares `ldCommittees` XLSX wiring).

**Before refactoring render paths:** check that the report's output has a snapshot, in [htmlSnapshots.test.ts](../../apps/report-server/pdf-validation/src/__tests__/htmlSnapshots.test.ts) for PDF and [xlsxSnapshots.test.ts](../../apps/report-server/src/__tests__/xlsxSnapshots.test.ts) for Excel. They call the generators directly, so they don't cover the wiring in `processJob`.

Jobs only the worker may queue (e.g. `boeEligibilityFlagging`) go in `WorkerJob` in [jobOrchestration.ts](../../apps/report-server/src/jobOrchestration.ts), never in `enrichedReportDataSchema`: that is what `/start-job` accepts.

### 9. Tests

| Layer | What to add |
| --- | --- |
| `shared-validators` | Registry alignment; schema parse/reject; jurisdiction without `cityTown` |
| `POST /api/generateReport` | 400 missing `cityTown`; Leader cross-jurisdiction 403; happy path |
| Form choices | Leader empty jurisdictions fail-closed; DB-side filter ([loadScopedReportFormData.test.ts](../../apps/frontend/src/__tests__/lib/loadScopedReportFormData.test.ts)) |
| Deep-link route | Opens for its roles, denied below ([reportDeepLinkPage.test.tsx](../../apps/frontend/src/__tests__/components/reports/reportDeepLinkPage.test.tsx)) |
| Form | Payload/validation via `ScopedReportForm` parametrized test |
| report-server | Fetch/transform unit tests; a `quick` PDF fixture in `pdf-validation/src/fixtures/`, which gets an HTML snapshot; a case in `xlsxSnapshots.test.ts` for an Excel format |

Run:

```bash
pnpm run build:packages
pnpm --filter voter-file-tool test
pnpm --filter node-pdf-generation test
```

Before merge, run the illegible-bug checklist in [apps/frontend/src/app/api/AGENTS.md](../../apps/frontend/src/app/api/AGENTS.md).

---

## Non-scoped report checklist

Use when the report does **not** use jurisdiction scope (search-based, file upload, payload form, admin-only legacy, etc.).

```
- [ ] 1. Prisma ReportType enum + migration + REPORT_TYPE_LABELS label (if new DB type)
- [ ] 2. Zod variant in generateReportVariants
- [ ] 3. REPORT_TYPE_MAPPINGS entry in reportTypeMapping.ts (non-scope section)
- [ ] 4. Dedicated form/page (no ScopedReportForm)
- [ ] 5. `FULL_PAGE_REPORT_LINKS` and `REPORT_FORMS` entries in reportTypeLinks.ts
- [ ] 6. report-server processJob branch
- [ ] 7. Tests
```

Key files same as scoped for schema/mapping/API, but **no** `scopeReportRegistry` / `SCOPE_REPORT_UI` entry.

API route: [apps/frontend/src/app/api/generateReport/route.ts](../../apps/frontend/src/app/api/generateReport/route.ts) — wrap with `withPrivilege`, validate via `generateReportSchema`, and add the type to `MIN_PRIVILEGE` in [reportJobs.ts](../../apps/frontend/src/app/api/lib/reportJobs.ts) (a missing entry doesn't compile).

---

## API flow (all report types)

```mermaid
flowchart LR
  Form[Client form] -->|POST generateReportSchema| API[generateReport route]
  API -->|create Report row| DB[(Prisma Report)]
  API -->|gzip enriched payload| Worker[report-server processJob]
  Worker -->|webhook| Complete[reportComplete]
```

- Request body: `generateReportSchema`
- Worker payload: `enrichedReportDataSchema` (+ `reportAuthor`, `jobId`)
- Rerun: `generateReport` saves a scoped report's request in `Report.options`. "Try again" on a failed one posts to `/api/reports/[id]/rerun`, which checks the saved options against the current schema, checks access again and reuses the row. Other types' options aren't saved, because they can hold voters' names or searches. A schema change that old options fail turns their "Try again" into "Open form"
- `jobId` is the report's id, plus a suffix on a rerun (`reportJobId.ts`). `reportComplete` ignores an answer from an earlier attempt
- Filename: `generateReportFilename()` + `getFilenameReportType()`
- Analytics: a new form requests its job with `useGenerateReport` (`~/hooks/useGenerateReport`), not `useApiMutation`, so the job records `report_requested`. The top bar (`ReportStatusMenu`) then follows the job and records `report_completed` / `report_failed`. A form mounts `ReportStatusTracker` only to use its own finished file or to show why its job failed. `useGenerateReport.test.ts` fails if any other code posts to `/api/generateReport`.

---

## Auth invariants (scoped reports)

| Concern | Rule |
| --- | --- |
| API / deep-link route | Actual session privilege from `auth()` |
| Form scope defaults / menu visibility | `GlobalContext.actingPrivilege` |
| Leader data scope | `loadScopedReportFormData` + `validateReportJurisdictionAccess` |
| Menu `minPrivilege` | Display only — never authorization source |

Leaders with no jurisdictions or missing `user.id` → fail closed (empty committee list).

---

## Compile-time guards

Every new Prisma `ReportType`, scoped or not, needs a user-facing label in `REPORT_TYPE_LABELS` in [reportUtils.ts](../../apps/frontend/src/components/reports/reportUtils.ts); `tsc` fails until it has one.

After adding a scoped schema with `scopeFieldsBase`, TypeScript `_ScopeExhaustive` in [report.ts](../../packages/shared-validators/src/schemas/report.ts) errors if the new type is missing from `SCOPE_REPORT_REGISTRY` / `SCOPE_REPORT_TYPES`.

When adding a registry entry, always add the matching Zod variant in the same PR.
