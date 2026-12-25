import { type VoterRecord } from "@prisma/client";
import {
  formatHalfAddress,
  formatVoterStreetAddress,
  VILLAGE_WARD_LABEL,
} from "@voter-file-tool/shared-validators";
import { getVillageWard } from "~/lib/voterRecordFormatters";
import { formatCalendarDateNumeric } from "~/lib/dateUtils";

export interface FieldConfig {
  name: string;
  head: string;
  size: string;
  /** What the field shows for one record, in a table cell. */
  value: (record: VoterRecord) => React.ReactNode;
}

/** Voter fields a search can be shown by; `extractFieldNamesFromSearchQuery` keeps only these. */
export const fields: FieldConfig[] = [
  {
    name: "VRCNUM",
    head: "Voter ID",
    size: "w-[15ch]",
    value: (record: VoterRecord) => record.VRCNUM,
  },
  {
    name: "houseNum",
    head: "House Number",
    size: "w-[15ch]",
    value: (record: VoterRecord) => record.houseNum,
  },
  {
    name: "street",
    head: "Street",
    size: "w-[25ch]",
    value: (record: VoterRecord) => record.street,
  },
  {
    name: "apartment",
    head: "Apartment",
    size: "w-[15ch]",
    value: (record: VoterRecord) => record.apartment,
  },
  {
    name: "halfAddress",
    head: "Half Address",
    size: "w-[15ch]",
    value: (record: VoterRecord) => formatHalfAddress(record.halfAddress),
  },
  {
    name: "city",
    head: "City",
    size: "w-[20ch]",
    value: (record: VoterRecord) => record.city,
  },
  {
    name: "state",
    head: "State",
    size: "w-[10ch]",
    value: (record: VoterRecord) => record.state,
  },
  {
    name: "zipCode",
    head: "Zip Code",
    size: "w-[15ch]",
    value: (record: VoterRecord) => record.zipCode,
  },
  {
    name: "zipSuffix",
    head: "Zip Suffix",
    size: "w-[15ch]",
    value: (record: VoterRecord) => record.zipSuffix,
  },
  {
    name: "telephone",
    head: "Telephone",
    size: "w-[18ch]",
    value: (record: VoterRecord) => record.telephone,
  },
  {
    name: "email",
    head: "Email",
    size: "w-[30ch]",
    value: (record: VoterRecord) => record.email,
  },
  {
    name: "party",
    head: "Party",
    size: "w-[15ch]",
    value: (record: VoterRecord) => record.party,
  },
  {
    name: "gender",
    head: "Gender",
    size: "w-[10ch]",
    value: (record: VoterRecord) => record.gender,
  },
  {
    name: "DOB",
    head: "DOB",
    size: "w-[20ch]",
    value: (record: VoterRecord) =>
      record.DOB ? formatCalendarDateNumeric(record.DOB) : "",
  },
  {
    name: "countyLegDistrict",
    head: "County Leg District",
    size: "w-[20ch]",
    value: (record: VoterRecord) => record.countyLegDistrict,
  },
  {
    name: "stateAssmblyDistrict",
    head: "State Assembly District",
    size: "w-[25ch]",
    value: (record: VoterRecord) => record.stateAssmblyDistrict,
  },
  {
    name: "stateSenateDistrict",
    head: "State Senate District",
    size: "w-[25ch]",
    value: (record: VoterRecord) => record.stateSenateDistrict,
  },
  {
    name: "congressionalDistrict",
    head: "Congressional District",
    size: "w-[25ch]",
    value: (record: VoterRecord) => record.congressionalDistrict,
  },
  {
    name: "CC_WD_Village",
    head: VILLAGE_WARD_LABEL,
    size: "w-[20ch]",
    value: (record: VoterRecord) => getVillageWard(record) ?? "",
  },
  {
    name: "electionDistrict",
    head: "Election District",
    size: "w-[20ch]",
    value: (record: VoterRecord) => record.electionDistrict,
  },
  {
    name: "townCode",
    head: "Town Code",
    size: "w-[15ch]",
    value: (record: VoterRecord) => record.townCode,
  },
  {
    name: "statevid",
    head: "Statevid",
    size: "w-[15ch]",
    value: (record: VoterRecord) => record.statevid,
  },
  {
    name: "L_T",
    head: "L_T",
    size: "w-[10ch]",
    value: (record: VoterRecord) => record.L_T,
  },
  {
    name: "originalRegDate",
    head: "Original Reg Date",
    size: "w-[20ch]",
    value: (record: VoterRecord) =>
      record.originalRegDate
        ? formatCalendarDateNumeric(record.originalRegDate)
        : "",
  },
  {
    name: "hasDiscrepancy",
    head: "Has Discrepancy",
    size: "w-[15ch]",
    value: (record: VoterRecord) => (record.hasDiscrepancy ? "Yes" : "No"),
  },
  {
    name: "Address",
    head: "Address",
    size: "w-[35ch]",
    value: (record: VoterRecord) => formatVoterStreetAddress(record),
  },
] as const;

// Export the type for field names
export type FieldName = (typeof fields)[number]["name"];
