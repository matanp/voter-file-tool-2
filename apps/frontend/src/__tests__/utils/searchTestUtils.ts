import type { QuickName } from "~/lib/quickNameSearch";
import type { SearchMode } from "~/lib/useSearchModePreference";
import React, { type ReactElement } from "react";
import {
  render,
  screen,
  within,
  type RenderOptions,
} from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import type {
  SearchField,
  SearchFieldValue,
  BaseSearchField,
  CompoundSearchField,
} from "~/types/searchFields";
import type { DropdownLists } from "@prisma/client";
import { VoterSearchProvider } from "~/contexts/VoterSearchContext";
import { SEARCH_FIELDS } from "~/lib/constants/searchFields";

// Utility functions to extract fields from real SEARCH_FIELDS constant
export const findSearchFieldByName = (
  name: string,
): SearchField | undefined => {
  return SEARCH_FIELDS.find((field) => field.name === name);
};

export const findBaseSearchFieldByName = (
  name: string,
): BaseSearchField | undefined => {
  const field = findSearchFieldByName(name);
  if (field && !field.compoundType) {
    return field;
  }
  return undefined;
};

export const findCompoundSearchFieldByName = (
  name: string,
): CompoundSearchField | undefined => {
  const field = findSearchFieldByName(name);
  if (field?.compoundType) {
    return field;
  }
  return undefined;
};

export const findBaseSearchFieldInCompound = (
  compoundName: string,
  baseFieldName: string,
): BaseSearchField | undefined => {
  const compoundField = findCompoundSearchFieldByName(compoundName);
  if (compoundField?.fields) {
    return compoundField.fields.find((field) => field.name === baseFieldName);
  }
  return undefined;
};

// Type-safe mock data factories for SearchField types
export const createMockBaseSearchField = <
  T extends BaseSearchField = BaseSearchField,
>(
  overrides: Partial<T> = {},
): BaseSearchField => ({
  name: "firstName" as const,
  displayName: "First Name",
  compoundType: false,
  type: "String" as const,
  value: "" as SearchFieldValue,
  id: "test-id-1",
  allowMultiple: false,
  ...overrides,
});

export const createMockCompoundSearchField = <
  T extends CompoundSearchField = CompoundSearchField,
>(
  overrides: Partial<T> = {},
): CompoundSearchField => ({
  name: "name" as const,
  displayName: "Name",
  compoundType: true as const,
  fields: [
    createMockBaseSearchField({ name: "firstName", displayName: "First Name" }),
    createMockBaseSearchField({ name: "lastName", displayName: "Last Name" }),
  ],
  id: "test-compound-id-1",
  ...overrides,
});

export const createMockSearchField = <T extends SearchField = SearchField>(
  overrides: Partial<T> = {},
): SearchField => {
  if (overrides.compoundType === true) {
    return createMockCompoundSearchField(
      overrides as Partial<CompoundSearchField>,
    );
  }
  return createMockBaseSearchField(overrides as Partial<BaseSearchField>);
};

// Mock DropdownLists factory
export const createMockDropdownLists = (
  overrides: Partial<DropdownLists> = {},
): DropdownLists => ({
  id: 1,
  city: ["New York", "Albany", "Buffalo"],
  street: ["Main St", "Broadway", "Park Ave"],
  zipCode: ["10001", "10002", "10003"],
  countyLegDistrict: ["1", "2", "3"],
  stateAssmblyDistrict: ["1", "2", "3"],
  stateSenateDistrict: ["1", "2", "3"],
  congressionalDistrict: ["1", "2", "3"],
  townCode: ["001", "002", "003"],
  electionDistrict: ["1", "2", "3"],
  party: ["DEM", "REP", "IND"],
  ...overrides,
});

// Mock VoterRecordSearch props factory
export const createMockVoterRecordSearchProps = (
  overrides: {
    handleSubmit?: (searchQuery: SearchField[]) => Promise<void>;
    dropdownList?: DropdownLists;
    isAuthenticated?: boolean;
    mode?: SearchMode;
    onModeChange?: (mode: SearchMode) => void;
    initialQuickName?: QuickName | null;
    onCriteriaChange?: (criteria: string[]) => void;
  } = {},
) => ({
  handleSubmit: jest.fn().mockResolvedValue(Promise.resolve()),
  dropdownList: createMockDropdownLists(),
  isAuthenticated: true,
  // Most suites exercise the criteria builder, which only renders in advanced mode.
  mode: "advanced" as SearchMode,
  onModeChange: jest.fn(),
  ...overrides,
});

// Mock SearchRow props factory
export const createMockSearchRowProps = <T extends SearchField = SearchField>(
  overrides: {
    row?: T;
    index?: number;
    dropdownList?: DropdownLists;
    availableFields?: Array<{ label: string; value: string }>;
    onFieldChange?: (index: number, fieldName: string) => void;
    onValueChange?: (
      index: number,
      value: SearchFieldValue,
      compoundIndex?: number,
    ) => void;
    onRemoveRow?: (index: number) => void;
    canRemove?: boolean;
  } = {},
) => ({
  row: (overrides.row ?? createMockSearchField()) as T,
  index: 0,
  dropdownList: createMockDropdownLists(),
  availableFields: [
    { label: "First Name", value: "firstName" },
    { label: "Last Name", value: "lastName" },
  ],
  onFieldChange: jest.fn(),
  onValueChange: jest.fn(),
  onRemoveRow: jest.fn(),
  canRemove: true,
  ...overrides,
});

// Mock FieldRenderer props factory
export const createMockFieldRendererProps = (
  overrides: {
    field?: BaseSearchField;
    dropdownList?: DropdownLists;
    onValueChange?: (value: SearchFieldValue) => void;
    index?: number;
    subIndex?: number;
  } = {},
) => ({
  field: createMockBaseSearchField(),
  dropdownList: createMockDropdownLists(),
  onValueChange: jest.fn(),
  index: 0,
  subIndex: undefined,
  ...overrides,
});

// Test data sets using real SEARCH_FIELDS constant
export const testSearchFields: {
  stringField: BaseSearchField;
  numberField: BaseSearchField;
  dropdownField: BaseSearchField;
  dateField: BaseSearchField;
  booleanField: BaseSearchField;
  streetField: BaseSearchField;
  cityTownField: BaseSearchField;
  emptyField: BaseSearchField;
  emptyStringField: BaseSearchField;
  compoundNameField: CompoundSearchField;
  compoundAddressField: CompoundSearchField;
} = {
  // Base fields from SEARCH_FIELDS - these should match real field structures
  stringField: {
    ...findBaseSearchFieldByName("VRCNUM")!,
    allowMultiple: false, // Override to test single string input
    value: "123456789",
    id: "test-vrcnum-1",
  },
  numberField: {
    ...findBaseSearchFieldInCompound("address", "houseNum")!,
    value: 123,
    id: "test-housenum-1",
  },
  dropdownField: {
    ...findBaseSearchFieldByName("party")!,
    allowMultiple: false, // Override to test single dropdown
    value: "DEM",
    id: "test-party-1",
  },
  dateField: {
    ...findBaseSearchFieldByName("DOB")!,
    value: new Date("1990-01-01"),
    id: "test-dob-1",
  },
  booleanField: {
    ...findBaseSearchFieldInCompound("additionalCriteria", "hasEmail")!,
    value: true,
    id: "test-hasemail-1",
  },
  streetField: {
    ...findBaseSearchFieldInCompound("address", "street")!,
    allowMultiple: false, // Override to test single street search
    value: "Main St",
    id: "test-street-1",
  },
  cityTownField: {
    ...findBaseSearchFieldInCompound("cityTown", "city")!,
    value: "New York",
    id: "test-city-1",
  },
  emptyField: {
    ...findBaseSearchFieldByName("empty")!,
    value: "",
    id: "test-empty-1",
  },
  emptyStringField: {
    ...findBaseSearchFieldByName("VRCNUM")!,
    allowMultiple: false,
    value: "", // Empty for input change tests
    id: "test-empty-string-1",
  },
  // Compound fields from SEARCH_FIELDS - deep cloned to prevent mutations leaking to SEARCH_FIELDS
  compoundNameField: {
    ...(JSON.parse(
      JSON.stringify(findCompoundSearchFieldByName("name")!),
    ) as unknown as CompoundSearchField),
    id: "test-compound-name-1",
  } as CompoundSearchField,
  compoundAddressField: {
    ...(JSON.parse(
      JSON.stringify(findCompoundSearchFieldByName("address")!),
    ) as unknown as CompoundSearchField),
    id: "test-compound-address-1",
  } as CompoundSearchField,
};

// Custom render function with VoterSearchProvider
type CustomRenderOptions = Omit<RenderOptions, "wrapper">;

export const renderWithVoterSearchProvider = (
  ui: ReactElement,
  options: CustomRenderOptions = {},
) => {
  const { ...renderOptions } = options;

  const Wrapper = ({ children }: { children: React.ReactNode }) => {
    return React.createElement(VoterSearchProvider, null, children);
  };

  return render(ui, { wrapper: Wrapper, ...renderOptions });
};

// Advanced criteria builder helpers (chips plus a filter editor).

/** The open filter editor (a popover, or a bottom sheet on phones). */
export const filterEditor = () =>
  screen.getByRole("dialog", { name: "Filter" });

/** The builder's filter chips' edit buttons, in order. */
export const filterChips = () =>
  within(screen.getByRole("group", { name: "Search criteria" })).queryAllByRole(
    "button",
    { name: /^Edit filter / },
  );

/** Opens "Add filter" and picks `field` ("Name", "Party", …); returns the editor. */
export const addFilter = async (user: UserEvent, field: string) => {
  await user.click(screen.getByRole("button", { name: "Add filter" }));
  await user.click(
    within(filterEditor()).getByRole("combobox", {
      name: /Select search field/,
    }),
  );
  await user.click(screen.getByRole("option", { name: field }));
  return filterEditor();
};

// Cleanup helpers
export const cleanupMocks = () => {
  jest.clearAllMocks();
  jest.resetAllMocks();
};
