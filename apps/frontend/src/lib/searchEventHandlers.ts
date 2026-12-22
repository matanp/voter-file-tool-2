import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  SearchField,
  SearchFieldValue,
  BaseSearchField,
  DateOfBirthValue,
} from "~/types/searchFields";
import { SEARCH_CONFIG } from "./searchConfiguration";
import { SearchFieldProcessor } from "./searchFieldProcessor";
import type { SearchState } from "./useSearchState";
import { focusedInputWithPendingChip } from "~/lib/pendingChip";

const runNow = (run: () => void) => run();

/**
 * Hook for creating submit handlers for search functionality.
 *
 * Text typed in a criteria builder input only joins the rows as a chip when the input loses focus.
 * If a submit arrives while such text is pending, the input is blurred first and the search runs
 * once the chip is in the rows, so one Search (or Ctrl/Cmd+Enter) searches what's typed.
 *
 * `whenRowsSettled` delays a submit while an input that was already blurred (the filter editor
 * closing on the same click) still has a chip on its way to the rows.
 */
export const useSubmitHandler = (
  searchState: SearchState,
  onSubmit: (filteredRows: SearchField[]) => Promise<void>,
  isAuthenticated: boolean,
  whenRowsSettled: (run: () => void) => void = runNow,
) => {
  const submitNow = useCallback(() => {
    const filteredRows = searchState.submitSearch(searchState.searchRows);
    onSubmit(filteredRows).catch((error) => {
      console.error("Error submitting search:", error);
    });
  }, [searchState, onSubmit]);

  const latestSubmit = useRef(submitNow);
  useLayoutEffect(() => {
    latestSubmit.current = submitNow;
  }, [submitNow]);

  const waitingForChip = useRef(false);
  const submitIfWaiting = useCallback(() => {
    if (!waitingForChip.current) return;
    waitingForChip.current = false;
    latestSubmit.current();
  }, []);

  // Runs the waiting submit once the blurred input's chip has reached the rows.
  useEffect(submitIfWaiting, [searchState.searchRows, submitIfWaiting]);

  return useCallback(
    (event?: React.FormEvent<HTMLFormElement>) => {
      event?.preventDefault();

      if (!isAuthenticated) {
        return;
      }

      const pending = focusedInputWithPendingChip();
      if (pending) {
        waitingForChip.current = true;
        pending.blur();
        // Blurring adds nothing when the text repeats an existing chip, so the rows don't change.
        window.setTimeout(submitIfWaiting, 100);
        return;
      }
      whenRowsSettled(() => latestSubmit.current());
    },
    [isAuthenticated, whenRowsSettled, submitIfWaiting],
  );
};

/**
 * Hook for creating keyboard shortcut handlers for search functionality.
 */
export const useKeyboardHandlers = (
  searchState: SearchState,
  onSubmit: (filteredRows: SearchField[]) => Promise<void>,
  isAuthenticated: boolean,
  {
    onAddCriteria,
    whenRowsSettled,
  }: {
    /** What the add-criteria shortcut does; without it the shortcut does nothing. */
    onAddCriteria?: () => void;
    whenRowsSettled?: (run: () => void) => void;
  } = {},
) => {
  const handleSubmit = useSubmitHandler(
    searchState,
    onSubmit,
    isAuthenticated,
    whenRowsSettled,
  );

  return useCallback(
    (event: KeyboardEvent) => {
      const { submit, addCriteria } = SEARCH_CONFIG.keyboardShortcuts;

      // Submit shortcut (Ctrl+Enter or Cmd+Enter)
      if (
        (event.ctrlKey || event.metaKey) === submit.ctrl &&
        event.key === submit.key
      ) {
        event.preventDefault();
        handleSubmit();
        return;
      }

      // Add criteria shortcut (Ctrl+Shift+Plus or Cmd+Shift+Plus)
      if (
        onAddCriteria &&
        (event.ctrlKey || event.metaKey) === addCriteria.ctrl &&
        event.shiftKey === addCriteria.shift &&
        (event.key === addCriteria.key || event.key === "=")
      ) {
        event.preventDefault();
        onAddCriteria();
        return;
      }
    },
    [handleSubmit, onAddCriteria],
  );
};

/**
 * Hook for creating field change handlers for SearchRow components.
 */
export const useFieldChangeHandlers = (searchState: SearchState) => {
  const handleFieldChange = useCallback(
    (index: number, fieldName: string) => {
      searchState.changeField(index, fieldName);
    },
    [searchState],
  );

  const handleValueChange = useCallback(
    (index: number, value: SearchFieldValue, compoundIndex?: number) => {
      searchState.changeValue(index, value, compoundIndex);
    },
    [searchState],
  );

  const handleRemoveRow = useCallback(
    (index: number) => {
      searchState.removeSearchRow(index);
    },
    [searchState],
  );

  return {
    handleFieldChange,
    handleValueChange,
    handleRemoveRow,
  };
};

/**
 * Hook for creating input change handlers for different field types.
 */
export const useInputHandlers = (
  onValueChange: (value: SearchFieldValue) => void,
  field: BaseSearchField,
) => {
  const handleStringInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const processedValue = SearchFieldProcessor.normalizeForStorage(
        e.target.value,
        field,
      );
      onValueChange(processedValue);
    },
    [onValueChange, field],
  );

  const handleNumberInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const processedValue = SearchFieldProcessor.normalizeForStorage(
        e.target.value,
        field,
      );
      onValueChange(processedValue);
    },
    [onValueChange, field],
  );

  const handleCheckboxChange = useCallback(
    (checked: boolean | "indeterminate") => {
      const processedValue = SearchFieldProcessor.normalizeForStorage(
        checked,
        field,
      );
      onValueChange(processedValue);
    },
    [onValueChange, field],
  );

  const handleDateChange = useCallback(
    (date: Date | undefined) => {
      const processedValue = SearchFieldProcessor.normalizeForStorage(
        date,
        field,
      );
      onValueChange(processedValue);
    },
    [onValueChange, field],
  );

  const handleDateRangeChange = useCallback(
    (range: { startDate?: Date; endDate?: Date }) => {
      const processedValue = SearchFieldProcessor.normalizeForStorage(
        range,
        field,
      );
      onValueChange(processedValue);
    },
    [onValueChange, field],
  );

  const handleDropdownChange = useCallback(
    (value: string | string[]) => {
      const processedValue = SearchFieldProcessor.normalizeForStorage(
        value,
        field,
      );
      onValueChange(processedValue);
    },
    [onValueChange, field],
  );

  const handleMultiStringChange = useCallback(
    (values: string[]) => {
      const processedValue = SearchFieldProcessor.normalizeForStorage(
        values,
        field,
      );
      onValueChange(processedValue);
    },
    [onValueChange, field],
  );

  const handleDateOfBirthChange = useCallback(
    (value: DateOfBirthValue) => {
      const processedValue = SearchFieldProcessor.normalizeForStorage(
        value,
        field,
      );
      onValueChange(processedValue);
    },
    [onValueChange, field],
  );

  return {
    handleStringInputChange,
    handleNumberInputChange,
    handleCheckboxChange,
    handleDateChange,
    handleDateRangeChange,
    handleDateOfBirthChange,
    handleDropdownChange,
    handleMultiStringChange,
  };
};

/**
 * Hook for creating announcement handlers for accessibility.
 * Manages its own announcement state internally.
 */
export const useAnnouncementHandlers = (): {
  announcement: string;
  announceCriteriaRemoved: (index: number, remainingCount: number) => void;
  announceCriteriaCleared: () => void;
} => {
  const [announcement, setAnnouncement] = useState<string>("");

  const announceCriteriaRemoved = useCallback(
    (index: number, remainingCount: number) => {
      const message = SEARCH_CONFIG.announcements.criteriaRemoved(
        index,
        remainingCount,
      );
      setAnnouncement(message);
    },
    [],
  );

  const announceCriteriaCleared = useCallback(() => {
    const message = SEARCH_CONFIG.announcements.criteriaCleared;
    setAnnouncement(message);
  }, []);

  return {
    announcement,
    announceCriteriaRemoved,
    announceCriteriaCleared,
  };
};

/**
 * Hook for managing keyboard shortcuts with proper cleanup.
 */
export const useKeyboardShortcuts = (
  handlers: ReturnType<typeof useKeyboardHandlers>,
) => {
  const handlersRef = useRef(handlers);

  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      handlersRef.current(event);
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);
};

/**
 * Hook for managing form submission with proper error handling.
 */
export const useFormSubmission = (
  onSubmit: (filteredRows: SearchField[]) => Promise<void>,
  searchState: SearchState,
  isAuthenticated: boolean,
  whenRowsSettled?: (run: () => void) => void,
) => {
  const handleSubmit = useSubmitHandler(
    searchState,
    onSubmit,
    isAuthenticated,
    whenRowsSettled,
  );

  const handleFormSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      handleSubmit(event);
    },
    [handleSubmit],
  );

  return {
    handleSubmit,
    handleFormSubmit,
  };
};

/**
 * Utility function to create consistent aria labels and titles.
 */
export const createAccessibilityProps = (
  type: "addCriteria" | "submitSearch" | "removeCriteria",
  isAuthenticated?: boolean,
) => {
  switch (type) {
    case "addCriteria":
      return {
        "aria-label": SEARCH_CONFIG.ariaLabels.addCriteria,
        title: SEARCH_CONFIG.titles.addCriteria,
      };
    case "submitSearch":
      return {
        "aria-label": SEARCH_CONFIG.ariaLabels.submitSearch(
          isAuthenticated ?? false,
        ),
        title: SEARCH_CONFIG.titles.submitSearch(isAuthenticated ?? false),
      };
    case "removeCriteria":
      return {
        "aria-label": SEARCH_CONFIG.ariaLabels.removeCriteria,
        title: SEARCH_CONFIG.titles.removeCriteria,
      };
    default:
      return {};
  }
};
