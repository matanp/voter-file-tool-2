import React, { useCallback } from "react";
import { FieldRenderer } from "./FieldRenderer";
import { CompoundFieldRenderer } from "./CompoundFieldRenderer";
import type { SearchFieldValue } from "~/types/searchFields";
import { SEARCH_CONFIG } from "~/lib/searchConfiguration";
import type { SearchRowComponentProps } from "~/lib/searchRowTypes";

/** The value inputs of one search filter. */
export const SearchRow: React.FC<SearchRowComponentProps> = ({
  row,
  index,
  dropdownList,
  onValueChange,
  listStartsOpen,
}) => {
  const handleValueChange = useCallback(
    (value: SearchFieldValue, compoundIndex?: number) => {
      onValueChange(index, value, compoundIndex);
    },
    [onValueChange, index],
  );

  return (
    <div
      className="flex min-w-0 flex-col gap-2"
      role="group"
      aria-label={SEARCH_CONFIG.ariaLabels.searchCriteria(index)}
    >
      {row.compoundType ? (
        <CompoundFieldRenderer
          field={row}
          dropdownList={dropdownList}
          onValueChange={handleValueChange}
          rowIndex={index}
        />
      ) : (
        <FieldRenderer
          field={row}
          dropdownList={dropdownList}
          onValueChange={handleValueChange}
          index={index}
          listStartsOpen={listStartsOpen}
        />
      )}
    </div>
  );
};
