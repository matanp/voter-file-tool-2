-- CreateTable
CREATE TABLE "StatewideVoter" (
    "countyCode" TEXT NOT NULL,
    "VRCNUM" TEXT NOT NULL,
    "sboeid" TEXT NOT NULL,
    "lastName" TEXT,
    "firstName" TEXT,
    "middleName" TEXT,
    "nameSuffix" TEXT,
    "houseNumber" TEXT,
    "halfCode" TEXT,
    "preDirection" TEXT,
    "streetName" TEXT,
    "postDirection" TEXT,
    "apartmentType" TEXT,
    "apartment" TEXT,
    "addressNonStandard" TEXT,
    "city" TEXT,
    "zip5" TEXT,
    "zip4" TEXT,
    "dob" DATE,
    "gender" TEXT,
    "enrollment" TEXT,
    "otherParty" TEXT,
    "electionDistrict" TEXT,
    "legDistrict" TEXT,
    "townCity" TEXT,
    "ward" TEXT,
    "congressionalDistrict" TEXT,
    "senateDistrict" TEXT,
    "assemblyDistrict" TEXT,
    "status" TEXT,
    "reasonCode" TEXT,
    "inactiveDate" DATE,
    "prevCounty" TEXT,
    "prevName" TEXT,
    "prevAddress" TEXT,
    "regDate" DATE,
    "lastVoterDate" DATE,
    "importedFrom" DATE NOT NULL,
    "lastSeenImportId" INTEGER NOT NULL,
    "missingFromLatestImport" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "StatewideVoter_pkey" PRIMARY KEY ("countyCode","VRCNUM")
);

-- CreateTable
CREATE TABLE "StatewideVoterImport" (
    "id" SERIAL NOT NULL,
    "snapshotDate" DATE NOT NULL,
    "sourceFile" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "loadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StatewideVoterImport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StatewideVoter_sboeid_idx" ON "StatewideVoter"("sboeid");

-- CreateIndex
CREATE INDEX "StatewideVoter_lastName_firstName_dob_idx" ON "StatewideVoter"("lastName", "firstName", "dob");

-- CreateIndex
CREATE UNIQUE INDEX "StatewideVoterImport_snapshotDate_key" ON "StatewideVoterImport"("snapshotDate");

-- AddForeignKey
ALTER TABLE "StatewideVoter" ADD CONSTRAINT "StatewideVoter_lastSeenImportId_fkey" FOREIGN KEY ("lastSeenImportId") REFERENCES "StatewideVoterImport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

