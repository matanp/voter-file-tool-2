/**
 * The NYS BOE statewide voter file (NYSVOTER FOIL export), layout v2.6.
 *
 * Every record has these 47 fields, in this order, CSV with every field in double quotes,
 * CR-LF line endings, Latin-1 bytes and no header row. The names are the layout's own,
 * lower-cased, and double as the staging table's column names.
 */
export const STATEWIDE_FIELDS = [
  "lastname",
  "firstname",
  "middlename",
  "namesuffix",
  "raddnumber",
  "rhalfcode",
  "rpredirection",
  "rstreetname",
  "rpostdirection",
  "rapartmenttype",
  "rapartment",
  "raddrnonstd",
  "rcity",
  "rzip5",
  "rzip4",
  "mailadd1",
  "mailadd2",
  "mailadd3",
  "mailadd4",
  "dob",
  "gender",
  "enrollment",
  "otherparty",
  "countycode",
  "ed",
  "ld",
  "towncity",
  "ward",
  "cd",
  "sd",
  "ad",
  "lastvoterdate",
  "prevyearvoted",
  "prevcounty",
  "prevaddress",
  "prevname",
  "countyvrnumber",
  "regdate",
  "vrsource",
  "idrequired",
  "idmet",
  "status",
  "reasoncode",
  "inact_date",
  "purge_date",
  "sboeid",
  "voterhistory",
] as const;

export type StatewideField = (typeof STATEWIDE_FIELDS)[number];

/**
 * How a `StatewideVoter` column is filled from a file field.
 * - `required`: a key, copied exactly as given; a blank value fails the load (NOT NULL).
 * - `text`: trimmed; blank or whitespace-only becomes NULL.
 * - `upper`: trimmed and upper-cased; blank becomes NULL.
 * - `date`: trimmed `YYYYMMDD` to a date; blank becomes NULL.
 */
export type ColumnTransform = "required" | "text" | "upper" | "date";

export interface ColumnMapping {
  column: string;
  field: StatewideField;
  transform: ColumnTransform;
}

/**
 * The file fields kept in `StatewideVoter`. Left out on purpose: the mailing address,
 * VRSOURCE, IDREQUIRED, IDMET, PREVYEARVOTED and PURGE_DATE (always empty in the 2025-06-30
 * file), and VoterHistory, whose shape isn't decided yet. Adding one is a column in the Prisma
 * model, a line here and a re-run.
 */
export const STATEWIDE_VOTER_COLUMNS: readonly ColumnMapping[] = [
  { column: "countyCode", field: "countycode", transform: "required" },
  { column: "VRCNUM", field: "countyvrnumber", transform: "required" },
  { column: "sboeid", field: "sboeid", transform: "required" },
  { column: "lastName", field: "lastname", transform: "text" },
  { column: "firstName", field: "firstname", transform: "text" },
  { column: "middleName", field: "middlename", transform: "text" },
  { column: "nameSuffix", field: "namesuffix", transform: "text" },
  { column: "houseNumber", field: "raddnumber", transform: "text" },
  { column: "halfCode", field: "rhalfcode", transform: "text" },
  { column: "preDirection", field: "rpredirection", transform: "text" },
  { column: "streetName", field: "rstreetname", transform: "text" },
  { column: "postDirection", field: "rpostdirection", transform: "text" },
  { column: "apartmentType", field: "rapartmenttype", transform: "text" },
  { column: "apartment", field: "rapartment", transform: "text" },
  { column: "addressNonStandard", field: "raddrnonstd", transform: "text" },
  { column: "city", field: "rcity", transform: "text" },
  { column: "zip5", field: "rzip5", transform: "text" },
  { column: "zip4", field: "rzip4", transform: "text" },
  { column: "dob", field: "dob", transform: "date" },
  { column: "gender", field: "gender", transform: "text" },
  { column: "enrollment", field: "enrollment", transform: "text" },
  { column: "otherParty", field: "otherparty", transform: "upper" },
  { column: "electionDistrict", field: "ed", transform: "text" },
  { column: "legDistrict", field: "ld", transform: "text" },
  { column: "townCity", field: "towncity", transform: "text" },
  { column: "ward", field: "ward", transform: "text" },
  { column: "congressionalDistrict", field: "cd", transform: "text" },
  { column: "senateDistrict", field: "sd", transform: "text" },
  { column: "assemblyDistrict", field: "ad", transform: "text" },
  { column: "status", field: "status", transform: "text" },
  { column: "reasonCode", field: "reasoncode", transform: "text" },
  { column: "inactiveDate", field: "inact_date", transform: "date" },
  { column: "prevCounty", field: "prevcounty", transform: "text" },
  { column: "prevName", field: "prevname", transform: "text" },
  { column: "prevAddress", field: "prevaddress", transform: "text" },
  { column: "regDate", field: "regdate", transform: "date" },
  { column: "lastVoterDate", field: "lastvoterdate", transform: "date" },
];
