import type { SearchField, BaseSearchField } from "~/types/searchFields";

// Map additional criteria flags to fields to add to output display
const ADDITIONAL_CRITERIA_TRUE_TO_FIELD: Readonly<
  Partial<Record<BaseSearchField["name"], string>>
> = {
  hasEmail: "email",
  hasInvalidEmail: "email",
  hasPhone: "telephone",
} as const;

/**
 * The names of the fields a search used, sub-fields included. A ticked additional criterion also
 * adds the field it is about, so results can show that field.
 */
export function extractFieldNamesFromSearchQuery(
  searchQuery: SearchField[],
): string[] {
  const fieldNames = new Set<string>();

  searchQuery.forEach((field) => {
    if (field.compoundType && field.fields) {
      // For compound fields, add all sub-fields
      field.fields.forEach((subField) => {
        fieldNames.add(subField.name);
        if (field.name === "additionalCriteria" && subField.value === true) {
          const mappedFieldName =
            ADDITIONAL_CRITERIA_TRUE_TO_FIELD[subField.name];
          if (mappedFieldName) {
            fieldNames.add(mappedFieldName);
          }
        }
      });
    } else {
      fieldNames.add(field.name);
    }
  });

  return Array.from(fieldNames);
}
