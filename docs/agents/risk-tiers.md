# Risk tiers

Two kinds of change need specific tests before their PR is ready to merge. The `ship-ticket` and `blind-review` skills
classify each change against this file.

Classify by what the change does, not by its path: an API route change that fits neither kind isn't risky. A change can be
both kinds. A pure move or rename, and a change to only docs, comments or tests, is neither. When a change is mostly moved
code, look for the behaviour that did change.

## Access to data

The change does one of these:

- It alters who the server lets see or change something, wider or narrower.
- It gives people data the server didn't give them before, on a new or an existing page, route or file link. This covers
  voter records and anything about a named person, such as committee membership.
- It sends voter data, or errors and logs that could contain it, somewhere the changed code didn't send it before: a log,
  an analytics event, an outside service. This counts even when the change also strips the voter data out, because the
  stripping needs the test.

Hiding or showing a control by `actingPrivilege` doesn't count when what the server allows and sends is unchanged.

**Proof,** where it applies:

- the change sets or relies on a required privilege: a test that a lower one is refused, or doesn't get the data
- the data is limited by jurisdiction: a test that a Leader is refused another jurisdiction's data, or doesn't get it
- voter data, or an error or log that could contain it, goes somewhere new: a test of exactly which fields are
  sent, or one that puts invented voter data in every input and finds none of it in what is sent

## Background jobs and imports

The change alters when a report job or an import starts, retries or finishes, or which rows it writes. What a report looks
like doesn't count, and neither does a change to an error message or status code alone.

**Proof,** for each of these whose outcome the change alters:

- the same job, callback or file arrives twice; also both at once, if nothing prevents that
- it runs again after a failure, whether the system or a person starts it
- it stops partway: what is left behind, and what the next run does with it. If everything is in one transaction, a test
  that it rolls back covers both of those.
- the change alters how a file made elsewhere is read or matched: a fixture in the real format with invented people, such as
  those in `apps/frontend/src/__tests__/fixtures/rosterFormats/`. The test checks what gets saved or skipped for each row,
  including awkward ones such as a name with a suffix, not only that every row was read.

## What counts as proof

- The test fails if the protection is removed. One that mocks the check it claims to cover isn't proof: a mocked privilege
  check doesn't prove a refusal, and a mocked database doesn't prove a rollback.
- An existing test counts if it covers the changed code. A test of a shared wrapper counts only for a change inside the
  wrapper. A route whose required privilege is new or changed needs its own test, which uses the real `hasPrivilegeFor` (as
  Jest tests do by default) and checks that the level just below is refused.
- Say why each item left out doesn't apply.
- Only the user can waive proof that applies. Until they do, the PR stays a draft.
