import type { SearchField, SearchFieldValue } from "~/types/searchFields";
import type { DropdownLists } from "@prisma/client";

/**
 * Props interface for the SearchRow component.
 * Defines the contract for search row rendering and interaction.
 */
export interface SearchRowComponentProps {
  /** The search field configuration for this row */
  row: SearchField;
  /** The index of this row in the search form */
  index: number;
  /** Available dropdown options for various field types */
  dropdownList: DropdownLists;
  /** Callback when the field value changes */
  onValueChange: (
    index: number,
    value: SearchFieldValue,
    compoundIndex?: number,
  ) => void;
  /** Show a multi-select dropdown field's list as soon as it mounts. */
  listStartsOpen?: boolean;
}
