import { useState, useCallback } from "react";
import type {
  BaseSearchField,
  SearchField,
  SearchFieldValue,
} from "~/types/searchFields";
import { SearchFieldProcessor } from "./searchFieldProcessor";
import { filterMeaningfulRows, isSearchableRow } from "./searchHelpers";
import { useAnnouncementHandlers } from "./searchEventHandlers";

/**
 * Helper function to compare SearchFieldValue objects for equality.
 * Compares date ranges and arrays by their contents.
 */
function isValueEqual(a: SearchFieldValue, b: SearchFieldValue): boolean {
  // Handle undefined/null cases
  if (a === undefined && b === undefined) return true;
  if (a === null && b === null) return true;
  if (a === undefined || b === undefined) return false;
  if (a === null || b === null) return false;

  // Handle DateRange objects
  if (
    typeof a === "object" &&
    typeof b === "object" &&
    a !== null &&
    b !== null
  ) {
    // Check if both are DateRange objects
    const aIsDateRange = "startDate" in a || "endDate" in a;
    const bIsDateRange = "startDate" in b || "endDate" in b;

    if (aIsDateRange && bIsDateRange) {
      return a.startDate === b.startDate && a.endDate === b.endDate;
    }

    // If one is DateRange and the other isn't, they're not equal
    if (aIsDateRange || bIsDateRange) return false;
  }

  // Handle arrays
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, index) => isValueEqual(item, b[index]));
  }
  if (Array.isArray(a) || Array.isArray(b)) return false;

  // Handle primitive types
  return a === b;
}

/**
 * Local search form state management hook.
 * Handles the internal state of search form rows and values.
 */
export const useLocalSearchState = (initialRows: SearchField[] = []) => {
  // The builder starts with no criteria, unless a search is restored; each one is added as a filter.
  const [searchRows, setSearchRows] = useState<SearchField[]>(initialRows);

  // Use announcement handlers hook
  const { announcement, ...announcementHandlers } = useAnnouncementHandlers();

  /**
   * Adds a row, after the others.
   */
  const addSearchRow = useCallback((row: SearchField) => {
    setSearchRows((prev) => [...prev, row]);
  }, []);

  /**
   * Removes a search row at the specified index.
   */
  const removeSearchRow = useCallback(
    (index: number) => {
      setSearchRows((prev) => {
        if (prev.length === 1) {
          announcementHandlers.announceCriteriaCleared();
          return [];
        }

        const updatedRows = [...prev];
        updatedRows.splice(index, 1);
        announcementHandlers.announceCriteriaRemoved(index, updatedRows.length);
        return updatedRows;
      });
    },
    [announcementHandlers],
  );

  /**
   * Changes the value for a specific search row.
   * Optimized with early returns and better state management.
   */
  const changeValue = useCallback(
    (index: number, value: SearchFieldValue, compoundIndex?: number) => {
      setSearchRows((prev) => {
        const updatedRow = prev[index];
        if (!updatedRow) return prev;

        // Early return if value hasn't changed - improved comparison
        if (!updatedRow.compoundType) {
          if (isValueEqual(updatedRow.value, value)) return prev;
        } else if (compoundIndex !== undefined) {
          const targetField = updatedRow.fields[compoundIndex];
          if (targetField && isValueEqual(targetField.value, value))
            return prev;
        }

        const withValue = <T extends BaseSearchField>(field: T): T => ({
          ...field,
          value: SearchFieldProcessor.normalizeForStorage(value, field),
        });
        const newRow: SearchField = updatedRow.compoundType
          ? {
              ...updatedRow,
              fields: updatedRow.fields.map((field, i) =>
                i === compoundIndex ? withValue(field) : field,
              ),
            }
          : withValue(updatedRow);

        // The other rows keep their values as they are.
        return prev.map((row, i) => (i === index ? newRow : row));
      });
    },
    [],
  );

  /**
   * The rows a search uses: the filled ones, without their blank sub-fields.
   */
  const submitSearch = useCallback(
    (rows: SearchField[] = searchRows) => {
      return filterMeaningfulRows(rows.filter(isSearchableRow));
    },
    [searchRows],
  );

  /**
   * Replaces all the rows.
   */
  const setSearchRowsDirect = useCallback((rows: SearchField[]) => {
    setSearchRows(rows);
  }, []);

  return {
    // State
    searchRows,
    announcement,

    // Actions
    addSearchRow,
    removeSearchRow,
    changeValue,
    submitSearch,
    setSearchRowsDirect,
  };
};

export type SearchState = ReturnType<typeof useLocalSearchState>;
