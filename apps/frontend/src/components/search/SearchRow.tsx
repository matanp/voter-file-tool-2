import React, { useCallback } from "react";
import { Cross2Icon } from "@radix-ui/react-icons";
import { Button } from "~/components/ui/button";
import { ComboboxDropdown } from "~/components/ui/ComboBox";
import { FieldRenderer } from "./FieldRenderer";
import { CompoundFieldRenderer } from "./CompoundFieldRenderer";
import type { SearchFieldValue } from "~/types/searchFields";
import { SEARCH_CONFIG } from "~/lib/searchConfiguration";
import type { SearchRowComponentProps } from "~/lib/searchRowTypes";
import { createAccessibilityProps } from "~/lib/searchEventHandlers";

export const SearchRow: React.FC<SearchRowComponentProps> = ({
  row,
  index,
  dropdownList,
  availableFields,
  onFieldChange,
  onValueChange,
  onRemoveRow,
  canRemove,
}) => {
  const handleFieldChange = useCallback(
    (value: string) => {
      onFieldChange(index, value);
    },
    [onFieldChange, index],
  );

  const handleValueChange = useCallback(
    (value: SearchFieldValue, compoundIndex?: number) => {
      onValueChange(index, value, compoundIndex);
    },
    [onValueChange, index],
  );

  const handleRemoveClick = useCallback(
    () => onRemoveRow(index),
    [onRemoveRow, index],
  );

  const removeButtonProps = createAccessibilityProps("removeCriteria");

  return (
    <div
      // The field picker and remove button on the first line, the value inputs under them. It sits
      // in the criteria builder's filter popover (a bottom sheet on phones), so it has no frame.
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-3"
      role="group"
      aria-label={SEARCH_CONFIG.ariaLabels.searchCriteria(index)}
    >
      <div className="flex min-w-0 flex-row items-center">
        <label htmlFor={`field-selector-${index}`} className="sr-only">
          Select search field for criteria {index + 1}
        </label>
        <ComboboxDropdown
          id={`field-selector-${index}`}
          items={availableFields as Array<{ label: string; value: string }>}
          initialValue={row.name}
          displayLabel={row.displayName}
          onSelect={handleFieldChange}
          ariaLabel={`Select search field for criteria ${index + 1}`}
        />
      </div>

      {canRemove && (
        <Button
          variant="ghost"
          size="icon"
          className="text-slate-500"
          onClick={handleRemoveClick}
          title={SEARCH_CONFIG.titles.removeCriteria}
          aria-label={removeButtonProps["aria-label"]}
          type="button"
        >
          <Cross2Icon className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}

      {(row.compoundType || row.name !== "empty") && (
        <div className="col-span-2 flex min-w-0 flex-col gap-2">
          {!row.compoundType && (
            <FieldRenderer
              field={row}
              dropdownList={dropdownList}
              onValueChange={handleValueChange}
              index={index}
            />
          )}

          {row.compoundType && (
            <CompoundFieldRenderer
              field={row}
              dropdownList={dropdownList}
              onValueChange={handleValueChange}
              rowIndex={index}
            />
          )}
        </div>
      )}
    </div>
  );
};
