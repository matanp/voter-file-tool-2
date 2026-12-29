-- One ACTIVE member per seat. This fails if two already share one. Count them first:
--   SELECT "committeeListId", "termId", "seatNumber", count(*) FROM "CommitteeMembership"
--   WHERE "status" = 'ACTIVE' AND "seatNumber" IS NOT NULL GROUP BY 1, 2, 3 HAVING count(*) > 1;
CREATE UNIQUE INDEX "CommitteeMembership_one_active_per_seat_key"
ON "CommitteeMembership"("committeeListId", "termId", "seatNumber")
WHERE "status" = 'ACTIVE' AND "seatNumber" IS NOT NULL;
