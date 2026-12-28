import type {
  CalendarDate,
  NUMBER_FIELDS,
  COMPUTED_BOOLEAN_FIELDS,
  DATE_FIELDS,
  STRING_FIELDS,
} from "@voter-file-tool/shared-validators";

export type BaseFieldType =
  | "String"
  | "Number"
  | "Boolean"
  | "DateTime"
  | "DateRange"
  | "DateOfBirth"
  | "Dropdown"
  | "Street"
  | "CityTown";

export type DateRange = {
  startDate?: CalendarDate;
  endDate?: CalendarDate;
};

export type DateOfBirthValue = {
  mode: "single" | "range";
  singleDate?: CalendarDate;
  range?: DateRange;
  extendBefore?: boolean;
  extendAfter?: boolean;
};

/** A `DateTime` field's value is a `CalendarDate`; only the field's type tells it from text. */
export type SearchFieldValue =
  | string
  | DateRange
  | DateOfBirthValue
  | number
  | boolean
  | string[]
  | undefined;

export interface BaseSearchField {
  name:
    | (typeof NUMBER_FIELDS)[number]
    | (typeof COMPUTED_BOOLEAN_FIELDS)[number]
    | (typeof DATE_FIELDS)[number]
    | (typeof STRING_FIELDS)[number]
    | "lastUpdateRange"
    | "originalRegDateRange"
    | "empty";
  displayName: string;
  compoundType: false;
  type: BaseFieldType;
  value?: SearchFieldValue;
  id?: string;
  allowMultiple?: boolean;
}

export interface CompoundSearchField {
  name: string;
  displayName: string;
  compoundType: true;
  fields: BaseSearchField[];
  id?: string;
}

export type SearchField = BaseSearchField | CompoundSearchField;
