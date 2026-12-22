import type { SearchField } from "~/types/searchFields";

/**
 * What a filter with no usable value says: `prompt` in its chip, `noun` in the notes about a
 * search that left it out.
 */
const WORDING: Record<
  string,
  { prompt: string; noun: string; plural?: boolean }
> = {
  VRCNUM: { prompt: "enter an ID", noun: "voter ID" },
  name: { prompt: "enter a name", noun: "name" },
  address: { prompt: "enter an address", noun: "address" },
  cityTown: { prompt: "choose a city", noun: "city or town" },
  zipCode: { prompt: "choose a zip code", noun: "zip code" },
  DOB: { prompt: "pick a date", noun: "date of birth" },
  district: { prompt: "choose a district", noun: "district" },
  party: { prompt: "choose a party", noun: "party" },
  additionalCriteria: {
    prompt: "choose an option",
    noun: "additional criteria",
    plural: true,
  },
};

export const blankPrompt = (row: SearchField): string =>
  WORDING[row.name]?.prompt ?? "enter a value";

const nounList = new Intl.ListFormat("en-US", { type: "conjunction" });
const nouns = (rows: SearchField[]) =>
  nounList.format(
    rows.map((row) => WORDING[row.name]?.noun ?? row.displayName.toLowerCase()),
  );

/** After a search that ran on the filled filters: "Left out zip code and party, still blank." */
export const leftOutNote = (blanks: SearchField[]): string =>
  `Left out ${nouns(blanks)}, still blank.`;

/** After a Search with only blank filters: "Nothing was searched: zip code is still blank." */
export const nothingSearchedNote = (blanks: SearchField[]): string => {
  const plural =
    blanks.length > 1 || blanks.some((row) => WORDING[row.name]?.plural);
  return `Nothing was searched: ${nouns(blanks)} ${plural ? "are" : "is"} still blank.`;
};
