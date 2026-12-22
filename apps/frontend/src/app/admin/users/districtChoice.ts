import type { ComboboxItem } from "~/components/ui/BaseCombobox";

// Not "": the combobox sends "" when a pick is cleared, and a cleared pick must never grant the whole town.
const ALL_DISTRICTS = "all";

export const DISTRICT_NEEDED_MESSAGE =
  "Pick a district to add, or “All districts” for the whole city or town.";

export function districtItems(legDistricts: number[]): ComboboxItem[] {
  return [
    { value: ALL_DISTRICTS, label: "All districts" },
    ...legDistricts.map((n) => ({ value: String(n), label: String(n) })),
  ];
}

/** `null` is the whole town, as in the database; `undefined` is no usable choice, which must not be saved. */
export function parseDistrictChoice(choice: string): number | null | undefined {
  if (choice === ALL_DISTRICTS) return null;
  if (choice.trim() === "") return undefined;
  const legDistrict = Number(choice);
  return Number.isNaN(legDistrict) ? undefined : legDistrict;
}
