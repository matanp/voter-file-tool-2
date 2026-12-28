-- Calendar Dates become `date` columns. The cast drops the time and keeps the UTC day, whatever the
-- session's time zone, because the old columns are timestamps without a zone.
--
-- Each ALTER rewrites its table and blocks reads and writes on it until the whole migration commits,
-- so there is one per table. The archive goes first because only imports use it: the rest of the app
-- keeps working through the longest rewrite.
ALTER TABLE "VoterRecordArchive"
  ALTER COLUMN "DOB" TYPE DATE USING "DOB"::date,
  ALTER COLUMN "lastUpdate" TYPE DATE USING "lastUpdate"::date,
  ALTER COLUMN "originalRegDate" TYPE DATE USING "originalRegDate"::date;

ALTER TABLE "VoterRecord"
  ALTER COLUMN "DOB" TYPE DATE USING "DOB"::date,
  ALTER COLUMN "lastUpdate" TYPE DATE USING "lastUpdate"::date,
  ALTER COLUMN "originalRegDate" TYPE DATE USING "originalRegDate"::date;

ALTER TABLE "CommitteeMembership"
  ALTER COLUMN "petitionPrimaryDate" TYPE DATE USING "petitionPrimaryDate"::date,
  ALTER COLUMN "resignationDateReceived" TYPE DATE USING "resignationDateReceived"::date;

ALTER TABLE "CommitteeTerm"
  ALTER COLUMN "startDate" TYPE DATE USING "startDate"::date,
  ALTER COLUMN "endDate" TYPE DATE USING "endDate"::date;

ALTER TABLE "MeetingRecord"
  ALTER COLUMN "meetingDate" TYPE DATE USING "meetingDate"::date;

-- Rebuilds the unique index, so this fails if two elections share a UTC day.
ALTER TABLE "ElectionDate"
  ALTER COLUMN "date" TYPE DATE USING "date"::date;

-- Changing a column's type deletes its planner statistics, and the rewrite doesn't make autovacuum
-- collect them again.
ANALYZE "VoterRecordArchive" ("DOB", "lastUpdate", "originalRegDate");
ANALYZE "VoterRecord" ("DOB", "lastUpdate", "originalRegDate");
