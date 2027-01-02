# Data sources

The kinds of data file this app reads: how to tell what a file is, what loads it, and in what order.

This repo is public. Never commit a data file, or copy names, addresses, voter IDs or sample rows from one into the
repo, an issue or a PR. `data/` folders are ignored by git.

An **LTED** is one election district (ED) within a legislative district (LD). In these files it is written as one number:
the LD followed by the three-digit ED, so `17002` is LD 17, ED 2. The Board of Elections is the **BOE**, and the county
party committee is **MCDC**.

## Which file is this?

Check the content, not just the name. If nothing matches, don't load the file.

| What you see | It is | Loads with |
| --- | --- | --- |
| `.txt`, comma-separated, no header row, 39 to 54 fields | [Voter file, Monroe](#monroe) | Admin > Voter Import |
| `.csv`, 89 columns, header starts `Voter Id`, `First Name` | [Voter file, Onondaga](#onondaga) | Admin > Voter Import, in an Onondaga database |
| `.xlsx` with a `NEW_LTED_Matrix` sheet, or `town`, `ward`, `district` and `stleg_dist` columns | [LTED crosswalk](#lted-crosswalk) | Admin > LTED Crosswalk |
| `.xlsx` whose first sheet has `LTED` and `Weighted Vote` columns | [Weighted table](#weighted-table) | Admin > Weighted Table |
| `.txt` (tabs) or `.csv` (commas), 52 fields, header starts `voter`, `id`, `name` | [BOE elected list](#boe-elected-list-boe-elected-list) | `bulkLoadCommittees`; no page |
| `.xlsx` with `Committee`, `Serve LT`, `Serve ED` and `voter id` columns | [Committee export workbook](#committee-export-workbook-committee-export-xlsx-archived) | Archived: don't load |
| `.csv` with a header that includes `Ballot Request Type` and `Voter T/W/D` | [Absentee CSV](#absentee-csv) | Admin > Absentee Report; not saved to the database |
| `AllNYSVoters_YYYYMMDD.zip`, or a `.txt` with 47 quoted fields and no header | [Statewide file](#statewide-file-allnysvoters) | Not loadable through the app |
| A BOE file of changes only | [Change file](#change-files) | Don't load |

## Load order

Load only the kinds you have a new file for, in this order:

1. **LTED crosswalk, then weighted table.** The weighted table uses the crosswalk when more than one town has the same LD
   and ED.
2. **Voter file.**
3. **Missing committees.** Not a file: the "Missing committees" card on Admin > Committee Terms creates a committee, with
   empty seats, for each ED in the voter file that has none in the active term.
4. **Roster.** It matches people to the voter file by voter ID, so voters must be loaded first.
5. **BOE eligibility flags.** Not a file: this checks committee members against the voter file. It runs after each
   successful voter import, and every 24 hours by default while the report server is running. After a roster, run it from
   Admin > Eligibility Flags with "Run eligibility check".

**Weights only reach committees that already exist in the active term.** In a new database or a new term, import the
weighted table after step 3 instead. If a roster then creates more committees, import it again.

Steps 1, 3 and 4 work on the active Committee Term (the crosswalk doesn't belong to a term). Check which term is active
first, on Admin > Committee Terms.

## Voter file

- **What it is:** the county's registered voters, one row each, from the county BOE.
- **Layouts:** each county's file has its own columns, described by a layout in
  `packages/voter-import-processor/src/layouts/`. The person importing picks the layout, and the page offers only those
  for this database's county.
- **This database's county** is Monroe unless `DATABASE_COUNTY_CODE` holds another two-digit state code. The site and the
  report server each read it, so set it on both.
- **How often:** on request; expected monthly.
- **Name:** no known pattern. The upload page takes `.txt` and `.csv`, up to 500 MB.
- **Loads with:** Admin > Voter Import. The import runs on the report server, and its progress is on the Reports page.

### What the import refuses

It checks these before it writes anything:

- a layout for another county
- a header or a number of columns that doesn't fit the layout
- anything below that is wrong in the first 5,000 rows

Any row stops the import if its number of columns differs from the first row's, its voter ID isn't in the county's format,
a date isn't a real day written `mm/dd/yyyy` or is blank where the layout doesn't allow that, or its status is one the
layout doesn't accept. Voters are saved 5,000 at a time, and the full batches before that row stay saved. Blank lines and
rows whose cells are all empty are skipped.

**Check the order of the date parts before loading:** in a `dd/mm/yyyy` file, a date such as `05/03/2012` gives no error and
is saved wrong. The import stops at the first day above 12.

Neither county's file says which county it is for, so a different county's file in exactly the same format isn't caught.

### Monroe

- **Format:** comma-separated, no header row. Fields are read by position, so their order must be exactly:

  1. `VRCNUM` (the county voter ID)
  2. `lastName`
  3. `firstName`
  4. `middleInitial`
  5. `suffixName`
  6. `houseNum`
  7. `street`
  8. `apartment`
  9. `halfAddress`
  10. `resAddrLine2`
  11. `resAddrLine3`
  12. `city`
  13. `state`
  14. `zipCode`
  15. `zipSuffix`
  16. `telephone`
  17. `email`
  18. `mailingAddress1`
  19. `mailingAddress2`
  20. `mailingAddress3`
  21. `mailingAddress4`
  22. `mailingCity`
  23. `mailingState`
  24. `mailingZip`
  25. `mailingZipSuffix`
  26. `party`
  27. `gender`
  28. `DOB`
  29. `L_T` (the LD)
  30. `electionDistrict`
  31. `countyLegDistrict`
  32. `stateAssmblyDistrict`
  33. `stateSenateDistrict`
  34. `congressionalDistrict`
  35. `CC_WD_Village`
  36. `townCode`
  37. `lastUpdate`
  38. `originalRegDate`
  39. `statevid` (the state voter ID)

  These are the app's names for the fields; they don't appear in the file. Up to 15 vote-history columns follow, which
  the import doesn't read. The voter ID is 9 digits. Fields 28, 37 and 38 must be `mm/dd/yyyy` in every row.
- **Files from before 2020** have no email column, and the import refuses them.

### Onondaga

- **Format:** comma-separated, 89 columns, with a header row that must match exactly. Town, Ward and District each appear
  twice, first as a number, then as a name.
- **Where the app's fields differ from the file's:**
  - `L_T` is the ward, saved as three digits. `000` means the town has no wards.
  - `CC_WD_Village` is `COUNCIL` and the council district's number in Syracuse, and the village's name elsewhere.
  - `lastUpdate`, `email` and `resAddrLine3` have no column, so they stay empty.
- **Town names are wrong in the app for now.** `townCode` is the file's town number, and the app knows only Monroe's town
  codes: Camillus is `030`, which is Hamlin in Monroe. Don't set up committees in an Onondaga database until the app has
  that county's town list.
- **Status:** the import doesn't save it, and refuses a file with any code but `A`.
- **Cleaned on the way in:** what Excel did to the file (`1/2` turned into `2-Jan`, leading zeros lost), house numbers with
  a letter or fraction, and incomplete ZIP+4 endings. The import counts each kind of change. Hover over the record count
  on the Reports page to see them.

### Year and entry number

Each import has a year and an entry number, which together say which file is newer: 2026 entry 4 is newer than 2026 entry
3, and 2027 entry 1 is newer than both. The page suggests the next number. The year can be last year, this year or next
year.

- **A newer pair** adds new voters, updates existing ones, and saves a copy of every row to the voter archive under that
  pair. Voters who aren't in the file are kept unchanged.
- **An older pair** than the latest import is refused. In the importer itself, a pair no higher than the one saved on a
  voter doesn't update that voter.
- **The same pair as the latest import** needs confirmation. It first deletes that pair's rows from the archive, then
  archives the new file in their place. It adds voters who are missing, but doesn't update voters already saved from that
  pair. Use it only to finish an import of the same file that failed partway; give a different file the next number.
- **Skipping ahead, or using next year,** also needs confirmation, because lower pairs can't be imported afterwards.

### Change files

Load only full files. The importer has no support for change files (names like `CDL_DAT_CHG`):

- It has no way to read a row as a removal. It only adds and updates voters.
- It treats every import as the full list. After a partial file, committee members who aren't in it are older than the
  latest import, so the eligibility check flags them as possibly inactive.

**Unknown:** the layout of the BOE's change files. The code doesn't describe it. One with the same 39 fields would import
without an error, with the problems above.

## LTED crosswalk

- **What it is:** the town and the assembly, state senate, congressional and county legislative districts of each LTED.
  Also called the LTED Matrix. From MCDC.
- **How often:** typically at the start of a term, and after redistricting.
- **Name:** `2024 LTED Matrix.xlsx` is the known example.
- **Format:** `.xlsx`. Reads the `NEW_LTED_Matrix` sheet, or the first sheet if there isn't one. The header is the first
  row, and names must match exactly:

  | Column | Needed | Holds |
  | --- | --- | --- |
  | `town` or `Town` | Yes | Monroe County town code, such as `080` |
  | `ward` or `Ward` | Yes | LD |
  | `district` or `District` | Yes | ED |
  | `stleg_dist` | Yes | Assembly district |
  | `stsen_dist` | No | State senate district |
  | `cong_dist` | No | Congressional district |
  | `othr_dist1` | No | County legislative district |

  The known file also has `LTED` and `othr_dist2`, which this import ignores.
- **Loads with:** Admin > LTED Crosswalk, "Import LTED Matrix". It adds and updates rows, and never deletes any. A row
  with a missing value or an unknown town code is skipped and reported. A blank optional value clears the stored one.

`pnpm db:seed-lted-crosswalk` reads the same file but deletes the whole crosswalk first. Use the page for updates.

## Weighted table

- **What it is:** the voting weight of one committee seat in each LTED. From MCDC.
- **How often:** no fixed schedule; for example, after an election. The known files are dated January 2025 and January
  2026.
- **Name:** has changed: `Weighted Table 20250110.xlsx`, then `Base Committee Weight by LTED 20260109.xlsx`.
- **Format:** `.xlsx`. Reads only the first sheet, with the header in its first row:

  | Column | Holds |
  | --- | --- |
  | `LTED` (or `Lted`, `lted`) | LD and three-digit ED as one number; leading zeros are optional |
  | `Weighted Vote` (or `Weight`, `weight`) | Weight per seat: a number, 0 or more |

  Both are needed. Other columns are ignored.
- **Loads with:** Admin > Weighted Table. It sets the weight on the active term's committees and all their seats.
  Skipped rows are listed with the reason and change nothing. Rows with no matching committee are normal, because the
  file can include subtotals and LTEDs that have no committee.

## Committee rosters

Who sits on each committee. The formats are the entries in `ROSTER_FORMATS`
(`apps/frontend/src/app/api/admin/bulkLoadCommittees/rosterFormats/index.ts`):

| Format | Term | Status |
| --- | --- | --- |
| `boe-elected-list` | 2026–2028 | Current |
| `committee-export-xlsx` | 2024–2026 | Archived: the import refuses it |

### Loading a roster

Rosters have no page. Put the file directly in `apps/frontend/data/`, then, signed in as an Admin on a locally run app,
send `POST /api/admin/bulkLoadCommittees`:

```json
{ "format": "boe-elected-list", "fileName": "<file name>", "dryRun": true }
```

`dryRun` is `true` unless you send `false`. A dry run reports what would change and writes nothing. Read it before
applying. The endpoint isn't available on Vercel. It writes to whichever database the local app is connected to, so check
that first.

- **The roster always goes into the active term.** The import doesn't check which term the file is for, so check it
  yourself: loading an old roster would remove current members.
- **It replaces the membership of each committee it lists.** Active members the file leaves out are removed. Committees
  the file doesn't mention keep their members.
- **A rejected row counts as missing from the file.** If that person is an active member of a committee the file lists,
  applying removes them. Fix rejected rows before applying.
- **People who don't match the voter file aren't seated.** A voter ID that isn't loaded, or a name or address that
  differs, goes to Admin > Discrepancies.
- **Nothing is applied if a committee would have more members than it has seats.**

### BOE elected list (`boe-elected-list`)

- **What it is:** the BOE's "Elected County Committee List" for a term.
- **How often:** unknown. The known file is for the 2026–2028 term.
- **Name:** `Elected County Committee List 2026 - 2028 .txt` is the known example.
- **Format:** tab-separated as delivered, or comma-separated if converted. The header and every row must have 52 fields.
  Fields must not contain the separator: quotes aren't treated specially.

**The header names don't match the data under them**, so columns are read by position:

| Position | Holds |
| --- | --- |
| 1 (headed `voter`) | Voter ID, up to 9 digits; leading zeros may be missing |
| 2 (headed `id`) | Full name |
| 3 | Street address |
| 5, 6, 7 | City, state, ZIP |
| 25 | `ELECTED` or `APPOINTED` |
| 26 | Committee, as `TOWN/LD/ED-CC-Party`, such as `PERINTON/058/014-CC-Democratic` |

A row with a bad value in position 1, 25 or 26 is rejected and reported; the rest still load. If no row has a committee
in position 26, the whole file is refused.

### Committee export workbook (`committee-export-xlsx`, archived)

- **What it is:** a county export of committee members for the 2024–2026 term. The code doesn't say which office made it.
- **How often:** unknown. The known files are dated 2025-05-15 and 2026-04-16.
- **Name:** `Committee-File-2025-05-15.xlsx` is a known example.
- **Format:** `.xlsx`, first sheet, header in the first row. Needs all of `Committee`, `Serve LT`, `Serve ED`, `name`,
  `res address1`, `res city`, `res state`, `res zip`, `voter id` and `election type`. `Committee` is a town name, or `LD`
  and a number for Rochester. `election type` starts with `Primary Election` or `Executive Committee Appointed`.
- **Loads with:** nothing in the app. Its term is already loaded. The parser is kept for scripts and seeding.

## Absentee CSV

- **What it is:** absentee ballot requests, one row each. **It isn't loaded into the database.** It is the input to one
  report, so it has no place in the load order.
- **Issuer and how often:** unknown; the code doesn't say.
- **Name:** no known pattern. The page takes only `.csv`, up to 50 MB.
- **Format:** comma-separated, UTF-8, with a header row. All 65 headers in `ABSENTEE_STANDARD_BALLOT_REQUEST_HEADERS`
  (`apps/report-server/src/reportTypes/absenteeStandardBallotRequest.ts`) must be there, in any order. They include
  `Voter Id`, `Voter T/W/D`, `Ballot Request Type`, `Ballot Last Issued Date`, `Ballot Last Received Date` and
  `Election Code`. Extra columns are ignored.
- **Used by:** Admin > Absentee Report, which makes the Absentee Ward/Town Report.

## Statewide file (AllNYSVoters)

- **What it is:** every voter in New York State, from the state BOE through a FOIL (public records) request.
- **How often:** unknown.
- **Name:** `AllNYSVoters_YYYYMMDD.zip`, where the date is the snapshot date. The zip holds one `.txt` and a layout PDF.
- **Format:** comma-separated, no header, Latin-1, 47 fields, each in double quotes. The first field is the last name, not
  a voter ID, and dates are `YYYYMMDD`. The full field list is in
  `packages/voter-import-processor/src/statewide/layout.ts`.

**Don't load it as a voter file.** No admin page takes it, and its layout is different. A separate developer script,
`load:statewide` in `packages/voter-import-processor`, copies it to its own table, `StatewideVoter`, which no page uses.
It never touches the county voters.
