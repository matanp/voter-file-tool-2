"use client";
import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Cross2Icon, PlusIcon } from "@radix-ui/react-icons";
import type { DropdownLists } from "@prisma/client";

import { SearchRow } from "~/components/search/SearchRow";
import { Button } from "~/components/ui/button";
import { UNREADABLE_DATE_ATTR } from "~/components/ui/datePicker";
import { usePlaced } from "~/components/ui/usePlaced";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "~/components/ui/command";
import { useAboveKeyboard } from "~/hooks/useAboveKeyboard";
import { blankPrompt } from "~/lib/blankFilters";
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

/**
 * Whether the open editor holds a date that can't be read, such as 2/30/1990. If so, shows its
 * error and focuses it. Closing or searching then would drop the date without a word.
 */
export function holdForUnreadableDate(): boolean {
  const field = document.querySelector<HTMLElement>(
    `#${EDITOR_ID} input[${UNREADABLE_DATE_ATTR}]`,
  );
  // The field shows its error once it has been left.
  field?.blur();
  field?.focus();
  return field !== null;
}

/** The id of a filter's chip, which the editor is anchored to and hands focus back to. */
export const filterChipId = (rowId: string) => `search-filter-${rowId}`;

/** `editingId` while "Add filter" shows the list of fields. */
export const ADDING_FILTER = "add";

/** What a filled row searches for: "DEM", or "First name: Alex, Last name: Sample". */
function valueText(row: SearchField): string {
  const criteria = searchCriteria([row]);
  // With one input the chip's field name already says what the value is.
  return row.compoundType && row.fields.length > 1
    ? criteria.join(", ")
    : (criteria[0]?.replace(/^[^:]+: /, "") ?? "");
}

/** The editor holds nothing but a list to choose from (Zip Code, Party). */
const isListOnly = (row: SearchField) =>
  !row.compoundType && row.type === SEARCH_CONFIG.fieldTypes.DROPDOWN;

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600";

export interface CriteriaBuilderProps {
  rows: SearchField[];
  /**
   * The row being edited in the filter popover (a bottom sheet on phones), or `ADDING_FILTER`
   * while it lists the fields to add.
   */
  editingId: string | null;
  onEdit: (rowId: string) => void;
  onAdd: () => void;
  onPickField: (fieldName: string) => void;
  onRemove: (index: number) => void;
  /** Done, Escape, or a click or focus outside the editor. */
  onClose: () => void;
  /** Enter in a single-value input of the editor, which sits outside the form. */
  onSubmit: () => void;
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
 * The advanced search criteria as removable chips plus "Add filter", which lists the fields that
 * have no filter yet. Picking one adds its chip and opens its editor, as clicking a chip does.
 *
 * A row without a usable value keeps its chip, which shows that it is blank.
 */
export function CriteriaBuilder({
  rows,
  editingId,
  onEdit,
  onAdd,
  onPickField,
  onRemove,
  onClose,
  onSubmit,
  onValueChange,
  dropdownList,
  addButtonRef,
  formRef,
  asSheet,
}: CriteriaBuilderProps) {
  const editingIndex = rows.findIndex((row) => row.id === editingId);
  const editingRow = editingIndex === -1 ? undefined : rows[editingIndex];
  const adding = editingId === ADDING_FILTER;
  const isOpen = adding || editingRow !== undefined;
  const [backdrop, setBackdrop] = React.useState<HTMLDivElement | null>(null);
  const aboveKeyboard = useAboveKeyboard(backdrop);
  // Its list opens with the editor and takes the focus. Focusing anything else would close it.
  const opensList =
    editingRow !== undefined &&
    isListOnly(editingRow) &&
    !isSearchableRow(editingRow);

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
    if (switched && !opensList) {
      document
        .getElementById(EDITOR_ID)
        ?.querySelector<HTMLElement>("button, input")
        ?.focus();
    }
    // Only for the row that was just opened, not when its value changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);
  const editorRef = React.useRef<HTMLDivElement>(null);
  const placed = usePlaced(isOpen && !asSheet, editorRef, anchorRef);
  React.useEffect(() => {
    const popover = editorRef.current;
    if (!placed || opensList || popover?.contains(document.activeElement))
      return;
    popover
      ?.querySelector<HTMLElement>("button, input")
      ?.focus({ preventScroll: true });
    // Only as it opens. The effect above handles switching rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placed]);
  const onOpenAutoFocus = (event: Event) => {
    if (opensList) event.preventDefault();
  };
  // The default is "Find a field", which opens a phone's keyboard over the list of fields.
  const onSheetOpenAutoFocus = (event: Event) => {
    onOpenAutoFocus(event);
    if (!adding) return;
    event.preventDefault();
    document.getElementById(EDITOR_ID)?.focus();
  };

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

  const available = getAvailableFields(rows, SEARCH_FIELDS);
  const editor = adding ? (
    <FieldList fields={available} onPick={onPickField} />
  ) : editingRow ? (
    <>
      <SearchRow
        key={editingRow.id}
        row={editingRow}
        index={editingIndex}
        dropdownList={dropdownList}
        onValueChange={onValueChange}
        listStartsOpen={opensList}
      />
      <div className="mt-4 flex justify-end">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Done
        </Button>
      </div>
    </>
  ) : null;
  const title = editingRow?.displayName ?? "Add";

  return (
    <>
      <ul className="flex min-h-9 min-w-0 flex-wrap items-center gap-1.5">
        {rows.map((row, index) => (
          <FilterChip
            key={row.id ?? `fallback-key-${index}`}
            row={row}
            editing={row.id === editingId}
            onEdit={() => row.id && onEdit(row.id)}
            onRemove={() => onRemove(index)}
          />
        ))}
        <li>
          <button
            ref={addButtonRef}
            type="button"
            onClick={onAdd}
            aria-haspopup="dialog"
            aria-expanded={adding}
            aria-controls={adding ? EDITOR_ID : undefined}
            title={SEARCH_CONFIG.titles.addCriteria}
            className={`inline-flex h-8 items-center gap-1 rounded-full pl-2 pr-3 text-sm text-slate-700 hover:bg-slate-100 hover:text-slate-900 ${
              adding ? "bg-slate-100 text-slate-900" : ""
            } ${focusRing}`}
          >
            <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {SEARCH_CONFIG.ariaLabels.addCriteria}
          </button>
        </li>
      </ul>

      <PopoverPrimitive.Root
        open={isOpen && !asSheet}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <PopoverPrimitive.Anchor virtualRef={anchorRef} />
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            ref={editorRef}
            id={EDITOR_ID}
            aria-label={`${title} filter`}
            align="start"
            sideOffset={6}
            collisionPadding={8}
            onInteractOutside={onInteractOutside}
            onMouseDown={keepPendingChipFocus}
            onOpenAutoFocus={(event) => event.preventDefault()}
            // Back in the editor after a click outside that didn't close it.
            onFocus={() => {
              interactedOutside.current = false;
            }}
            onCloseAutoFocus={restoreFocus}
            onKeyDown={submitOnEnter}
            // 33rem keeps the line under each date of a range from wrapping, which would move Done.
            className={`z-50 max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-md border border-slate-200 bg-white text-slate-950 shadow-md outline-none ${
              adding ? "w-60" : "w-[min(33rem,calc(100vw-1rem))] p-4"
            }`}
          >
            {!adding && (
              <p className="mb-2 text-sm font-medium" aria-hidden="true">
                {title}
              </p>
            )}
            {/* These lists scroll or open as they mount, so they wait for `placed`. */}
            {placed || !(adding || opensList) ? (
              editor
            ) : (
              <div
                style={{
                  height: adding
                    ? fieldListHeight(available.length)
                    : undefined,
                }}
              />
            )}
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>

      {/* Not modal: the field inputs open their own lists outside the sheet,
          which a modal's scroll lock would stop from scrolling. */}
      <DialogPrimitive.Root
        open={isOpen && asSheet}
        modal={false}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogPrimitive.Portal>
          {/* Closes on click, not pointerdown, so the click can't land on what's under it. */}
          <div
            ref={setBackdrop}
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
            onOpenAutoFocus={onSheetOpenAutoFocus}
            onFocus={() => {
              interactedOutside.current = false;
            }}
            onCloseAutoFocus={restoreFocus}
            onKeyDown={submitOnEnter}
            style={aboveKeyboard}
            className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto rounded-t-xl border-t bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg outline-none"
          >
            <DialogPrimitive.Title className="mb-3 text-base font-semibold">
              {title}
              <span className={adding ? undefined : "sr-only"}> filter</span>
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">
              {adding ? "Pick a field." : "Pick what to search for."}
            </DialogPrimitive.Description>
            {editor}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}

/** A filter: its field, then a dashed slot to fill in, or the value it searches for. */
function FilterChip({
  row,
  editing,
  onEdit,
  onRemove,
}: {
  row: SearchField;
  editing: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const filled = isSearchableRow(row);
  const text = filled ? valueText(row) : blankPrompt(row);
  // Borders and padding take the same room in every state, so a change moves nothing.
  const chip = editing
    ? "border-slate-700 bg-white ring-2 ring-slate-300"
    : filled
      ? "border-slate-300 bg-slate-100 hover:border-slate-400"
      : "border-slate-300 bg-white hover:border-slate-400";
  const slot = editing
    ? "border-transparent border-b-slate-700"
    : filled
      ? "border-transparent"
      : "rounded border-dashed border-slate-500";
  return (
    <li
      className={`flex h-8 min-w-0 max-w-full items-center rounded-full border text-sm sm:max-w-[24rem] ${chip}`}
    >
      <button
        id={row.id ? filterChipId(row.id) : undefined}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={editing}
        aria-controls={editing ? EDITOR_ID : undefined}
        aria-label={`${editing ? "Editing" : "Edit"} filter ${row.displayName}: ${filled ? "" : "blank, "}${text}`}
        title={filled ? `${row.displayName}: ${text}` : undefined}
        onClick={onEdit}
        className={`flex h-full min-w-0 items-center gap-1 rounded-full pl-3 ${focusRing}`}
      >
        <span className="shrink-0 text-slate-600">{row.displayName}</span>
        <span
          className={`min-w-0 truncate border px-1.5 leading-5 ${slot} ${
            filled ? "font-semibold text-slate-900" : "text-slate-500"
          }`}
        >
          {text}
        </span>
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${row.displayName} filter`}
        title={SEARCH_CONFIG.titles.removeCriteria}
        className={`mx-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200 hover:text-slate-900 ${focusRing}`}
      >
        <Cross2Icon className="h-3 w-3" aria-hidden="true" />
      </button>
    </li>
  );
}

/** About the height of `FieldList` in px: its search box, then rows of 32 up to its 300 limit. */
const fieldListHeight = (count: number) =>
  37 + Math.min(300, Math.max(count, 1) * 32 + 8);

/** The fields to add a filter for. */
function FieldList({
  fields,
  onPick,
}: {
  fields: Array<{ label: string; value: string }>;
  onPick: (fieldName: string) => void;
}) {
  return (
    <Command
      filter={(label, search) =>
        label.toLowerCase().includes(search.toLowerCase()) ? 1 : 0
      }
    >
      <CommandInput
        placeholder="Find a field"
        aria-label="Find a field"
        className="h-9"
      />
      <CommandList>
        <CommandEmpty>
          {fields.length > 0
            ? "No field with that name"
            : "Every field has a filter"}
        </CommandEmpty>
        <CommandGroup>
          {fields.map((field) => (
            <CommandItem
              key={field.value}
              value={field.label}
              onSelect={() => onPick(field.value)}
            >
              {field.label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}
