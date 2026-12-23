# Risk tiers

Two kinds of change need specific tests before their PR is ready to merge. The `ship-ticket` and `blind-review` skills
classify each change against this file.

Classify by what the change does, not by its path: an API route change that fits neither kind isn't risky. A change can be
both kinds. A pure move or rename, and a change to only docs, comments or tests, is neither.

## Access to data

The change alters who can see or change something, or sends voter data somewhere it didn't go before: a new role, page, file
link, log, analytics event or outside service. Narrowing access counts too. Hiding or showing a control by
`actingPrivilege` doesn't count when what the server allows and sends is unchanged.

**Proof:**

- a test that a privilege below the required one is refused
- where access is limited by jurisdiction, a test that a Leader is refused another jurisdiction's data, or doesn't get it
- for a new destination, a test of exactly which fields are sent

## Background jobs and imports

The change alters how a report job or an import starts, retries, finishes or writes rows. What a report looks like doesn't
count.

**Proof:** a test for each of these the change can affect:

- the same job, callback or file arriving twice
- a retry after a failure
- a stop partway through: what is left behind, and what the next run does with it
- for an import that reads a file made elsewhere, reading a fixture in the real format with invented people, such as those in
  `apps/frontend/src/__tests__/fixtures/rosterFormats/`

## What counts as proof

- The test fails if the protection is removed. One that mocks the check it claims to cover isn't proof.
- An existing test counts if it covers the changed code.
- Only the user can waive proof. Until they do, the PR stays a draft.
