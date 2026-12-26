import type { DropdownLists } from "@prisma/client";
import type { SearchField } from "~/types/searchFields";
import {
  addIdsIfMissing,
  filterMeaningfulRows,
  isSearchableRow,
} from "~/lib/searchHelpers";
import { leftOutNote, nothingSearchedNote } from "~/lib/blankFilters";
import { SEARCH_FIELDS } from "~/lib/constants/searchFields";
import { restoreEmptySubFields } from "~/lib/savedRecordSearch";
import { searchCriteria } from "~/lib/searchCriteria";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import {
  ADDING_FILTER,
  CriteriaBuilder,
  holdForUnreadableDate,
} from "./CriteriaBuilder";
import { SEARCH_CONFIG } from "~/lib/searchConfiguration";
import { useSearchState } from "~/lib/useSearchState";
import {
  useKeyboardHandlers,
  useKeyboardShortcuts,
  useFormSubmission,
} from "~/lib/searchEventHandlers";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  focusedInputWithPendingChip,
  keepPendingChipFocus,
} from "~/lib/pendingChip";
import {
  mergeQuickNameIntoRows,
  moveQuickNameIntoRows,
  quickNameFromRows,
  type QuickName,
} from "~/lib/quickNameSearch";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SearchMode } from "~/lib/useSearchModePreference";
import {
  RECORD_SEARCH_FIRST_NAME_PARAM,
  RECORD_SEARCH_LAST_NAME_PARAM,
} from "~/lib/recordSearchUrl";

/** How long to wait when blur does not change the rows, matching the submit handler. */
const PENDING_CHIP_WAIT_MS = 100;

interface VoterRecordSearchProps {
  handleSubmit: (searchQuery: SearchField[]) => Promise<void>;
  dropdownList: DropdownLists;
  isAuthenticated: boolean;
  /** "simple" shows only the name box; "advanced" shows only the criteria builder. */
  mode: SearchMode;
  onModeChange: (mode: SearchMode) => void;
  /** Names to start the simple search with; the search runs once on load. */
  initialQuickName?: QuickName | null;
  /** An already searched search to fill the form with; it isn't run, and wins over `initialQuickName`. */
  restoredRows?: SearchField[];
  /**
   * The criteria a search would use now, as `searchCriteria` texts, whenever they change. The
   * results page compares them with the searched ones to show that results are out of date.
   */
  onCriteriaChange?: (criteria: string[]) => void;
  /**
   * What the last Search said about blank filters, or "". The results page shows it, because on
   * phones this form folds away after a search.
   */
  onBlankNoteChange?: (note: string) => void;
}

/**
 * Text typed in a builder input reaches the rows as a chip, a moment after the input is blurred.
 * Closing the filter editor blurs it, and the same click may go on to search or switch modes.
 */
function useChipSettling(rows: SearchField[]) {
  const settling = useRef(false);
  const queue = useRef<Array<() => void>>([]);

  const flush = useCallback(() => {
    if (!settling.current) return;
    settling.current = false;
    const runs = queue.current;
    queue.current = [];
    runs.forEach((run) => run());
  }, []);
  // The chip is in the rows.
  useEffect(flush, [rows, flush]);

  /** Runs `run` now, or once a blurred input's chip is in the rows. */
  const whenRowsSettled = useCallback((run: () => void) => {
    if (settling.current) queue.current.push(run);
    else run();
  }, []);

  /**
   * Blurs an input with typed text, then runs `run` when its chip is in the rows. Otherwise runs
   * it on the next tick, so an input that has just been blurred (Tab) can add its chip before
   * `run` unmounts it.
   */
  const settleThen = useCallback(
    (run: () => void) => {
      const pending = focusedInputWithPendingChip();
      if (!pending) {
        window.setTimeout(run, 0);
        return;
      }
      settling.current = true;
      queue.current.push(run);
      pending.blur();
      // Blurring adds nothing when the text repeats an existing chip, so the rows don't change.
      window.setTimeout(flush, PENDING_CHIP_WAIT_MS);
    },
    [flush],
  );

  /** Runs `run` with typed text in the rows: at once if there is none. For click handlers. */
  const commitThen = useCallback(
    (run: () => void) => {
      if (focusedInputWithPendingChip()) settleThen(run);
      else whenRowsSettled(run);
    },
    [settleThen, whenRowsSettled],
  );

  return { whenRowsSettled, settleThen, commitThen };
}

const VoterRecordSearch: React.FC<VoterRecordSearchProps> = (props) => {
  const {
    handleSubmit,
    isAuthenticated,
    mode,
    onModeChange,
    restoredRows,
    onCriteriaChange,
    onBlankNoteChange,
  } = props;
  const initialQuickName = restoredRows ? null : props.initialQuickName;
  // A simple search is only the name box, so the builder starts empty.
  const [initialRows] = useState(() =>
    restoredRows && mode === "advanced"
      ? restoreEmptySubFields(restoredRows)
      : [],
  );
  const searchState = useSearchState(initialRows);
  const [quickName, setQuickName] = useState<QuickName>(() =>
    restoredRows && mode === "simple"
      ? quickNameFromRows(restoredRows)
      : (initialQuickName ?? { firstName: "", lastName: "" }),
  );
  const isSimple = mode === "simple";
  const { submitSearchWithContext, searchRows, setSearchRowsDirect } =
    searchState;
  const searchRowsRef = useRef(searchRows);
  searchRowsRef.current = searchRows;
  const quickNameRef = useRef(quickName);
  quickNameRef.current = quickName;

  // The builder row open in the filter editor, or `ADDING_FILTER`.
  const [editingId, setEditingId] = useState<string | null>(null);
  const editingIdRef = useRef(editingId);
  editingIdRef.current = editingId;
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const modeToggleRef = useRef<HTMLButtonElement>(null);
  const focusBuilderOnOpen = useRef(false);

  useEffect(() => {
    if (!isSimple && focusBuilderOnOpen.current) {
      focusBuilderOnOpen.current = false;
      formRef.current
        ?.querySelector<HTMLButtonElement>("fieldset button")
        ?.focus();
    }
  }, [isSimple]);

  // The Search button, when it was clicked with the editor open. Focusing it at once would add
  // typed text as a chip before the submit handler sees it.
  const focusOnSearch = useRef<HTMLElement | null>(null);
  const asSheet = !useIsDesktop();
  const { addSearchRow, changeValue, removeSearchRow } = searchState;
  const { whenRowsSettled, settleThen, commitThen } =
    useChipSettling(searchRows);

  const closeEditor = useCallback(() => {
    if (holdForUnreadableDate()) return;
    const closingId = editingIdRef.current;
    settleThen(() => {
      // Another filter may have been opened meanwhile.
      if (editingIdRef.current === closingId) setEditingId(null);
    });
  }, [settleThen]);

  const openNewFilter = useCallback(() => {
    if (editingIdRef.current === ADDING_FILTER) closeEditor();
    else if (!holdForUnreadableDate())
      settleThen(() => setEditingId(ADDING_FILTER));
  }, [closeEditor, settleThen]);

  const addFilter = useCallback(
    (fieldName: string) => {
      const template = SEARCH_FIELDS.find((field) => field.name === fieldName);
      if (!template) return;
      const row = addIdsIfMissing(template);
      addSearchRow(row);
      setEditingId(row.id ?? null);
    },
    [addSearchRow],
  );

  const editFilter = useCallback(
    (rowId: string) => {
      if (rowId === editingIdRef.current) closeEditor();
      else if (!holdForUnreadableDate()) commitThen(() => setEditingId(rowId));
    },
    [closeEditor, commitThen],
  );

  const removeFilter = useCallback(
    (index: number) => {
      // The filter being edited can go, unreadable date and all.
      const removesEdited =
        searchRowsRef.current[index]?.id === editingIdRef.current;
      if (!removesEdited && holdForUnreadableDate()) return;
      commitThen(() => {
        setEditingId(null);
        removeSearchRow(index);
        // The chip and its buttons are gone; keep focus in the builder.
        addButtonRef.current?.focus();
      });
    },
    [commitThen, removeSearchRow],
  );

  // What Search would search for now, in the form the results page shows.
  const draftCriteria = useMemo(
    () =>
      searchCriteria(
        filterMeaningfulRows(
          isSimple ? mergeQuickNameIntoRows([], quickName) : searchRows,
        ),
      ),
    [isSimple, quickName, searchRows],
  );
  const draftKey = JSON.stringify(draftCriteria);

  // The blank filters the last Search named, and what it searched for. The note goes once the
  // form would search for something else, and stops naming a filter that was removed.
  const [searchedBlanks, setSearchedBlanks] = useState<{
    draftKey: string;
    ids: Array<string | undefined>;
  } | null>(null);
  const blankNote = useMemo(() => {
    // The simple search has no filters to fill in.
    if (isSimple || searchedBlanks?.draftKey !== draftKey) return "";
    const blanks = searchRows.filter(
      (row) => !isSearchableRow(row) && searchedBlanks.ids.includes(row.id),
    );
    if (blanks.length === 0) return "";
    return draftCriteria.length > 0
      ? leftOutNote(blanks)
      : nothingSearchedNote(blanks);
  }, [draftCriteria, draftKey, isSimple, searchRows, searchedBlanks]);
  const onBlankNoteChangeRef = useRef(onBlankNoteChange);
  onBlankNoteChangeRef.current = onBlankNoteChange;
  useEffect(() => {
    onBlankNoteChangeRef.current?.(blankNote);
  }, [blankNote]);

  // Simple mode is the name box alone; advanced mode is the criteria builder alone. The name box
  // is plain text inputs, so whatever is typed is used on the first Search, with no chip-on-blur
  // step. The builder's rows stay in state while hidden, for when the user switches back to
  // advanced, but never filter a simple search.
  const submitRows = useCallback(
    async (filteredRows: SearchField[]) => {
      if (holdForUnreadableDate()) {
        focusOnSearch.current = null;
        return;
      }
      focusOnSearch.current?.focus();
      focusOnSearch.current = null;
      setEditingId(null);
      const blanks = isSimple
        ? []
        : searchRows.filter((row) => !isSearchableRow(row));
      setSearchedBlanks({ draftKey, ids: blanks.map((row) => row.id) });
      // Only blank filters, so there is nothing to search for.
      if (blanks.length > 0 && filteredRows.length === 0) return;
      await handleSubmit(
        submitSearchWithContext(
          isSimple ? mergeQuickNameIntoRows([], quickName) : filteredRows,
        ),
      );
    },
    [
      draftKey,
      handleSubmit,
      submitSearchWithContext,
      quickName,
      isSimple,
      searchRows,
    ],
  );

  const onCriteriaChangeRef = useRef(onCriteriaChange);
  onCriteriaChangeRef.current = onCriteriaChange;
  useEffect(() => {
    onCriteriaChangeRef.current?.(JSON.parse(draftKey) as string[]);
  }, [draftKey]);

  // Runs the deep-linked name search once, as soon as the session allows searching.
  const initialSearchRunRef = useRef(false);
  useEffect(() => {
    if (!initialQuickName || !isAuthenticated || initialSearchRunRef.current) {
      return;
    }
    initialSearchRunRef.current = true;
    // Drop the names (only) from the URL so a reload after a later search doesn't rerun this one.
    const url = new URL(window.location.href);
    url.searchParams.delete(RECORD_SEARCH_FIRST_NAME_PARAM);
    url.searchParams.delete(RECORD_SEARCH_LAST_NAME_PARAM);
    window.history.replaceState(null, "", url);
    void handleSubmit(
      submitSearchWithContext(mergeQuickNameIntoRows([], initialQuickName)),
    );
  }, [
    initialQuickName,
    isAuthenticated,
    handleSubmit,
    submitSearchWithContext,
  ]);

  // Moves the name between the box and the builder, then reports the new mode.
  const applyModeChange = useCallback(
    (next: SearchMode, rows: SearchField[]) => {
      setEditingId(null);
      if (next === "advanced") {
        setSearchRowsDirect(moveQuickNameIntoRows(rows, quickNameRef.current));
      } else {
        setQuickName(quickNameFromRows(rows));
      }
      onModeChange(next);
    },
    [onModeChange, setSearchRowsDirect],
  );
  const applyModeChangeRef = useRef(applyModeChange);
  applyModeChangeRef.current = applyModeChange;

  // Carry the name across the switch, including one typed in the editor this click closed.
  const handleModeChange = useCallback(
    (next: SearchMode) => {
      if (holdForUnreadableDate()) return;
      commitThen(() => {
        focusBuilderOnOpen.current = next === "advanced";
        // The closing editor may still have the focus when returning to simple search.
        if (next === "simple") modeToggleRef.current?.focus();
        applyModeChangeRef.current(next, searchRowsRef.current);
      });
    },
    [commitThen],
  );

  const keyboardHandlers = useKeyboardHandlers(
    searchState,
    submitRows,
    isAuthenticated,
    { onAddCriteria: isSimple ? undefined : openNewFilter, whenRowsSettled },
  );

  useKeyboardShortcuts(keyboardHandlers);

  const { handleFormSubmit } = useFormSubmission(
    submitRows,
    searchState,
    isAuthenticated,
    whenRowsSettled,
  );

  const searchButton = (
    <Button
      type="submit"
      className={isSimple ? "max-sm:col-span-2" : "sm:shrink-0"}
      disabled={!isAuthenticated}
      aria-label={
        isAuthenticated
          ? undefined
          : SEARCH_CONFIG.ariaLabels.submitSearch(isAuthenticated)
      }
      title={SEARCH_CONFIG.titles.submitSearch(isAuthenticated)}
    >
      Search
    </Button>
  );

  return (
    <div>
      <form
        ref={formRef}
        onSubmit={(event) => {
          // Enter in the editor submits without a submitter, and focus returns to the chip.
          focusOnSearch.current = editingIdRef.current
            ? ((event.nativeEvent as SubmitEvent).submitter ?? null)
            : null;
          handleFormSubmit(event);
        }}
        onMouseDown={keepPendingChipFocus}
        // Both modes fit on one line from sm up: the inputs or chips, Search, then the mode link.
        className={
          isSimple
            ? "flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end sm:gap-4"
            : "flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:gap-4"
        }
        role="search"
        aria-label={SEARCH_CONFIG.ariaLabels.searchForm}
      >
        {isSimple && (
          <div
            className="grid min-w-0 grid-cols-2 items-end gap-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,14rem)_auto]"
            role="group"
            aria-label="Search by name"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="quick-first-name" className="text-sm font-medium">
                First name
              </label>
              <Input
                id="quick-first-name"
                type="text"
                autoComplete="off"
                autoCapitalize="words"
                enterKeyHint="search"
                value={quickName.firstName}
                onChange={(e) =>
                  setQuickName((prev) => ({
                    ...prev,
                    firstName: e.target.value,
                  }))
                }
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="quick-last-name" className="text-sm font-medium">
                Last name
              </label>
              <Input
                id="quick-last-name"
                type="text"
                autoComplete="off"
                autoCapitalize="words"
                enterKeyHint="search"
                value={quickName.lastName}
                onChange={(e) =>
                  setQuickName((prev) => ({
                    ...prev,
                    lastName: e.target.value,
                  }))
                }
              />
            </div>
            {searchButton}
          </div>
        )}

        {!isSimple && (
          <>
            <fieldset className="m-0 min-w-0 border-0 p-0 sm:max-w-3xl sm:flex-1">
              <legend className="sr-only">Search criteria</legend>
              <CriteriaBuilder
                rows={searchRows}
                editingId={editingId}
                onEdit={editFilter}
                onAdd={openNewFilter}
                onPickField={addFilter}
                onRemove={removeFilter}
                onClose={closeEditor}
                onSubmit={() => formRef.current?.requestSubmit()}
                onValueChange={changeValue}
                dropdownList={props.dropdownList}
                addButtonRef={addButtonRef}
                formRef={formRef}
                asSheet={asSheet}
              />
            </fieldset>
            {searchButton}
          </>
        )}

        <div className="flex items-center sm:min-h-9">
          <ModeToggle
            ref={modeToggleRef}
            mode={mode}
            onModeChange={handleModeChange}
          />
        </div>
      </form>

      {/* Screen reader announcements */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        role="status"
      >
        {searchState.announcement}
      </div>
    </div>
  );
};

/** Link that switches record search between the name box and the criteria builder. */
const ModeToggle: React.FC<{
  ref: React.Ref<HTMLButtonElement>;
  mode: SearchMode;
  onModeChange: (mode: SearchMode) => void;
}> = ({ ref, mode, onModeChange }) => (
  <button
    ref={ref}
    type="button"
    className="rounded-sm text-sm text-slate-600 underline-offset-4 hover:text-slate-900 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
    onClick={() => onModeChange(mode === "simple" ? "advanced" : "simple")}
  >
    {mode === "simple" ? "Advanced search →" : "← Simple search"}
  </button>
);

export default VoterRecordSearch;
