import type { SearchField, BaseSearchField } from "~/types/searchFields";
import type { FieldName } from "~/app/recordsearch/fieldsConfig";
import { fields } from "~/app/recordsearch/fieldsConfig";

// Map additional criteria flags to fields to add to output display
const ADDITIONAL_CRITERIA_TRUE_TO_FIELD: Readonly<
  Partial<Record<BaseSearchField["name"], FieldName>>
> = {
  hasEmail: "email",
  hasInvalidEmail: "email",
  hasPhone: "telephone",
} as const;

/**
 * Extracts field names from a search query, including nested compound fields
 * @param searchQuery - Array of SearchField objects
 * @returns Array of field names that should be displayed in the table
 */
export function extractFieldNamesFromSearchQuery(
  searchQuery: SearchField[],
): FieldName[] {
  const fieldNames = new Set<FieldName>();

  searchQuery.forEach((field) => {
    if (field.compoundType && field.fields) {
      // For compound fields, add all sub-fields
      field.fields.forEach((subField) => {
        if (
          subField.name &&
          subField.name !== "empty" &&
          isValidFieldName(subField.name)
        ) {
          fieldNames.add(subField.name);
        }
        if (field.name === "additionalCriteria" && subField.value === true) {
          const mappedFieldName =
            ADDITIONAL_CRITERIA_TRUE_TO_FIELD[subField.name];
          if (mappedFieldName) {
            fieldNames.add(mappedFieldName);
          }
        }
      });
    } else if (
      field.name &&
      field.name !== "empty" &&
      isValidFieldName(field.name)
    ) {
      fieldNames.add(field.name);
    }
  });

  return Array.from(fieldNames);
}

/**
 * Checks if a field name is valid for display in the table
 * @param fieldName - The field name to check
 * @returns True if the field name is valid
 */
function isValidFieldName(fieldName: string): fieldName is FieldName {
  return fields.some((field) => field.name === fieldName);
}
