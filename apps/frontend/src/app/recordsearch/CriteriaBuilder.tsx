"use client";
import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Cross2Icon, PlusIcon } from "@radix-ui/react-icons";
import type { DropdownLists } from "@prisma/client";

import { SearchRow } from "~/components/search/SearchRow";
import { Button } from "~/components/ui/button";
import { SEARCH_FIELDS } from "~/lib/constants/searchFields";
import { SEARCH_CONFIG } from "~/lib/searchConfiguration";
import { searchCriteria } from "~/lib/searchCriteria";
import { getAvailableFields, isSearchableRow } from "~/lib/searchHelpers";
import {
  focusedInputWithPendingChip,
  keepPendingChipFocus,
} from "~/lib/pendingChip";
import type { SearchField, SearchFieldValue } from "~/types/searchFields";

const EDITOR_ID = "search-filter-editor";

/** The id of a filter's chip, which the editor is anchored to and hands focus back to. */
export const filterChipId = (rowId: string) => `search-filter-${rowId}`;

/** A row's chip text: "Party: DEM", or "First name: Alex, Last name: Sample" for a compound row. */
function chipLabel(row: SearchField): string {
  if (row.name === "empty") return "New filter";
  return searchCriteria([row]).join(", ") || row.displayName;
}

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600";

export interface CriteriaBuilderProps {
  rows: SearchField[];
  /** The row being edited in the filter popover (a bottom sheet on phones). */
  editingId: string | null;
  onEdit: (rowId: string) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  /** Done, Escape, or a click or focus outside the editor. */
  onClose: () => void;
  /** Enter in a single-value input of the editor, which sits outside the form. */
  onSubmit: () => void;
  onFieldChange: (index: number, fieldName: string) => void;
  onValueChange: (
    index: number,
    value: SearchFieldValue,
    compoundIndex?: number,
  ) => void;
  dropdownList: DropdownLists;
  addButtonRef: React.RefObject<HTMLButtonElement | null>;
  /** The search form. Its buttons close or switch the editor themselves, on click. */
  formRef: React.RefObject<HTMLFormElement | null>;
  /** Phones edit in a bottom sheet instead of a popover. */
  asSheet: boolean;
}

/**
 * The advanced search criteria as removable chips plus "Add filter". A chip or
 * "Add filter" opens one editor (field picker and inputs) for that row.
 *
 * Rows without a usable value get no chip, except the one being edited.
 */
export function CriteriaBuilder({
  rows,
  editingId,
  onEdit,
  onAdd,
  onRemove,
  onClose,
  onSubmit,
  onFieldChange,
  onValueChange,
  dropdownList,
  addButtonRef,
  formRef,
  asSheet,
}: CriteriaBuilderProps) {
  const editingIndex = rows.findIndex((row) => row.id === editingId);
  const editingRow = editingIndex === -1 ? undefined : rows[editingIndex];

  // The last row edited, so the editor stays put while it closes and focus can
  // go back to its chip.
  const lastEditedId = React.useRef<string | null>(null);
  if (editingId) lastEditedId.current = editingId;

  // A new anchor per row, so an editor that switches rows moves to the other chip.
  const anchorId = lastEditedId.current;
  const anchorRef = React.useMemo(
    () => ({
      current: {
        getBoundingClientRect: () => {
          const chip = anchorId
            ? document.getElementById(filterChipId(anchorId))
            : null;
          return (
            (chip ?? addButtonRef.current)?.getBoundingClientRect() ??
            new DOMRect()
          );
        },
      },
    }),
    [anchorId, addButtonRef],
  );

  // Opening moves focus into the editor; switching an open one to another row does it here.
  const openRowId = React.useRef<string | null>(null);
  React.useEffect(() => {
    const switched =
      editingId && openRowId.current && openRowId.current !== editingId;
    openRowId.current = editingId;
    if (switched) {
      document
        .getElementById(EDITOR_ID)
        ?.querySelector<HTMLElement>("button, input")
        ?.focus();
    }
  }, [editingId]);

  // A click outside, or on one of the form's buttons, moves focus where it lands; anything else
  // returns it to the chip.
  const interactedOutside = React.useRef(false);
  const onInteractOutside = (event: Event) => {
    const { target } = event;
    // On touch this arrives after the click, which may have removed the chip it was on.
    if (
      target instanceof Element &&
      (!target.isConnected ||
        (target.closest("button") && formRef.current?.contains(target)))
    ) {
      event.preventDefault();
      return;
    }
    interactedOutside.current = true;
  };
  const restoreFocus = (event: Event) => {
    event.preventDefault();
    if (interactedOutside.current) {
      interactedOutside.current = false;
      return;
    }
    if (formRef.current?.contains(document.activeElement)) return;
    const chip = lastEditedId.current
      ? document.getElementById(filterChipId(lastEditedId.current))
      : null;
    (chip ?? addButtonRef.current)?.focus();
  };

  // Enter would submit the form, but the editor is portalled out of it. Multi-value
  // inputs handle Enter themselves (it adds the typed value) and prevent it.
  const submitOnEnter = (event: React.KeyboardEvent) => {
    if (
      event.key !== "Enter" ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      !(event.target instanceof HTMLInputElement) ||
      event.target.type === "checkbox"
    ) {
      return;
    }
    event.preventDefault();
    onSubmit();
  };

  const editor = editingRow && (
    <>
      <SearchRow
        key={editingRow.id}
        row={editingRow}
        index={editingIndex}
        dropdownList={dropdownList}
        availableFields={getAvailableFields(
          rows,
          SEARCH_FIELDS,
          editingRow.name,
        ).filter((field) => field.value !== "empty")}
        onFieldChange={onFieldChange}
        onValueChange={onValueChange}
        onRemoveRow={onRemove}
        canRemove={isSearchableRow(editingRow)}
      />
      <div className="mt-4 flex justify-end">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Done
        </Button>
      </div>
    </>
  );

  const visible = rows.flatMap((row, index) =>
    isSearchableRow(row) || row.id === editingId ? [{ row, index }] : [],
  );

  return (
    <>
      <ul className="flex min-h-9 min-w-0 flex-wrap items-center gap-1.5">
        {visible.map(({ row, index }) => {
          const label = chipLabel(row);
          const editing = row.id === editingId;
          return (
            <li
              key={row.id ?? `fallback-key-${index}`}
              className={`flex min-w-0 max-w-full items-center rounded-full border text-sm sm:max-w-[24rem] ${
                editing
                  ? "border-slate-500 bg-slate-100 text-slate-900"
                  : "border-slate-300 bg-white text-slate-700"
              }`}
            >
              <button
                id={row.id ? filterChipId(row.id) : undefined}
                type="button"
                aria-haspopup="dialog"
                aria-expanded={editing}
                aria-controls={editing ? EDITOR_ID : undefined}
                title={label}
                onClick={() => row.id && onEdit(row.id)}
                className={`min-w-0 truncate rounded-full py-1 pl-3 hover:text-slate-900 ${
                  isSearchableRow(row) ? "pr-1" : "pr-3"
                } ${focusRing}`}
              >
                <span className="sr-only">Edit filter </span>
                {label}
              </button>
              {isSearchableRow(row) && (
                <button
                  type="button"
                  onClick={() => onRemove(index)}
                  aria-label={`Remove filter ${label}`}
                  title={SEARCH_CONFIG.titles.removeCriteria}
                  className={`mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200 hover:text-slate-900 ${focusRing}`}
                >
                  <Cross2Icon className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
        <li>
          <button
            ref={addButtonRef}
            type="button"
            onClick={onAdd}
            aria-haspopup="dialog"
            title={SEARCH_CONFIG.titles.addCriteria}
            className={`inline-flex items-center gap-1 rounded-full border border-dashed border-slate-400 py-1 pl-2 pr-3 text-sm text-slate-700 hover:border-slate-500 hover:bg-slate-50 hover:text-slate-900 ${focusRing}`}
          >
            <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {SEARCH_CONFIG.ariaLabels.addCriteria}
          </button>
        </li>
      </ul>

      <PopoverPrimitive.Root
        open={editingRow !== undefined && !asSheet}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <PopoverPrimitive.Anchor virtualRef={anchorRef} />
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            id={EDITOR_ID}
            aria-label="Filter"
            align="start"
            sideOffset={6}
            collisionPadding={8}
            onInteractOutside={onInteractOutside}
            onMouseDown={keepPendingChipFocus}
            onCloseAutoFocus={restoreFocus}
            onKeyDown={submitOnEnter}
            className="z-50 max-h-[var(--radix-popover-content-available-height)] w-[min(29rem,calc(100vw-1rem))] overflow-y-auto rounded-md border border-slate-200 bg-white p-4 text-slate-950 shadow-md outline-none"
          >
            {editor}
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>

      {/* Not modal: the field inputs open their own lists outside the sheet,
          which a modal's scroll lock would stop from scrolling. */}
      <DialogPrimitive.Root
        open={editingRow !== undefined && asSheet}
        modal={false}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogPrimitive.Portal>
          {/* Closes on click, not pointerdown, so the click can't land on what's under it. */}
          <div
            aria-hidden="true"
            className="fixed inset-0 z-50 bg-black/40"
            onMouseDown={(event) => {
              if (focusedInputWithPendingChip()) event.preventDefault();
            }}
            onClick={onClose}
          />
          <DialogPrimitive.Content
            id={EDITOR_ID}
            onPointerDownOutside={(event) => event.preventDefault()}
            onInteractOutside={onInteractOutside}
            onMouseDown={keepPendingChipFocus}
            onCloseAutoFocus={restoreFocus}
            onKeyDown={submitOnEnter}
            className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto rounded-t-xl border-t bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg outline-none"
          >
            <DialogPrimitive.Title className="mb-3 text-base font-semibold">
              Filter
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">
              Pick a field and what to search for.
            </DialogPrimitive.Description>
            {editor}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
