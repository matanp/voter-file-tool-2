import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import { SearchRow } from "~/components/search/SearchRow";
import {
  createMockSearchRowProps,
  createMockDropdownLists,
  cleanupMocks,
  testSearchFields,
} from "~/__tests__/utils/searchTestUtils";

import type { ComboboxDropdownProps } from "~/components/ui/ComboBox";
import type { SearchField } from "~/types/searchFields";

jest.mock("~/components/ui/ComboBox", () => ({
  ComboboxDropdown: ({
    items,
    initialValue,
    onSelect,
    ariaLabel,
  }: ComboboxDropdownProps) => (
    <select
      data-testid="combobox-dropdown"
      value={initialValue}
      onChange={(e) => onSelect(e.target.value)}
      aria-label={ariaLabel}
    >
      {items.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  ),
}));

// Integration tests for SearchRow using real FieldRenderer and CompoundFieldRenderer components
// These tests validate actual field type switching and validation logic

describe("SearchRow Real Component Integration", () => {
  beforeEach(() => {
    cleanupMocks();
  });

  describe("FieldRenderer Integration", () => {
    it("renders real FieldRenderer component for string fields", () => {
      const props = createMockSearchRowProps({
        row: testSearchFields.stringField,
      });
      render(<SearchRow {...props} />);

      const input = screen.getByRole("textbox", { name: /Enter Voter ID/ });
      expect(input).toBeInTheDocument();
      expect(input).toHaveValue("123456789");
      expect(input).toHaveAttribute("id", "VRCNUM-0-0");
    });

    it("renders real FieldRenderer component for number fields", () => {
      const props = createMockSearchRowProps({
        row: testSearchFields.numberField,
      });
      render(<SearchRow {...props} />);

      const input = screen.getByRole("spinbutton", {
        name: /Enter House Number/,
      });
      expect(input).toBeInTheDocument();
      expect(input).toHaveValue(123);
      expect(input).toHaveAttribute("id", "houseNum-0-0");
    });

    it("renders real FieldRenderer component for boolean fields", () => {
      const props = createMockSearchRowProps({
        row: testSearchFields.booleanField,
      });
      render(<SearchRow {...props} />);

      const checkbox = screen.getByRole("checkbox");
      expect(checkbox).toBeInTheDocument();
      expect(checkbox).toBeChecked();
      expect(checkbox).toHaveAttribute("id", "hasEmail-0-0");
    });

    it("renders real FieldRenderer component for dropdown fields", () => {
      const props = createMockSearchRowProps({
        row: testSearchFields.dropdownField,
        dropdownList: createMockDropdownLists(),
      });
      render(<SearchRow {...props} />);

      const dropdown = screen.getByRole("combobox", { name: /Select Party/ });
      expect(dropdown).toBeInTheDocument();
    });

    it("renders real FieldRenderer component for date fields", () => {
      const props = createMockSearchRowProps({
        row: testSearchFields.dateField,
      });
      render(<SearchRow {...props} />);

      const dateButton = screen.getByRole("button", {
        name: /Select date of birth/,
      });
      expect(dateButton).toBeInTheDocument();
      expect(dateButton).toHaveAccessibleName(/^Select date of birth: /);
    });
  });

  describe("CompoundFieldRenderer Integration", () => {
    it("renders real CompoundFieldRenderer with sub-fields for name compound field", () => {
      const props = createMockSearchRowProps({
        row: testSearchFields.compoundNameField,
        dropdownList: createMockDropdownLists(),
      });
      render(<SearchRow {...props} />);

      const firstNameInput = screen.getByPlaceholderText("Enter First Name(s)");
      const lastNameInput = screen.getByPlaceholderText("Enter Last Name(s)");

      expect(firstNameInput).toBeInTheDocument();
      expect(lastNameInput).toBeInTheDocument();
    });

    it("renders real CompoundFieldRenderer with sub-fields for address compound field", () => {
      const props = createMockSearchRowProps({
        row: testSearchFields.compoundAddressField,
        dropdownList: createMockDropdownLists(),
      });
      render(<SearchRow {...props} />);

      const houseNumberInput = screen.getByRole("spinbutton", {
        name: /Enter House Number/,
      });
      const streetInput = screen.getByPlaceholderText("Enter Street(s)");

      expect(houseNumberInput).toBeInTheDocument();
      expect(streetInput).toBeInTheDocument();
    });
  });

  describe("Value Changes", () => {
    it("calls onValueChange with each character typed in string input", async () => {
      const user = userEvent.setup();
      const mockOnValueChange = jest.fn();
      const props = createMockSearchRowProps({
        onValueChange: mockOnValueChange,
        row: testSearchFields.emptyStringField,
      });
      render(<SearchRow {...props} />);

      const input = screen.getByRole("textbox", { name: /Enter Voter ID/ });
      await user.type(input, "123456");

      expect(mockOnValueChange).toHaveBeenCalledTimes(6); // Each character typed
      expect(mockOnValueChange).toHaveBeenLastCalledWith(0, "6", undefined);
    });

    it("calls onValueChange with parsed number after typing", async () => {
      const user = userEvent.setup();
      const mockOnValueChange = jest.fn();
      const props = createMockSearchRowProps({
        onValueChange: mockOnValueChange,
        row: { ...testSearchFields.numberField, value: undefined }, // Start with empty field
      });
      render(<SearchRow {...props} />);

      const input = screen.getByRole("spinbutton", {
        name: /Enter House Number/,
      });
      await user.type(input, "456");

      // userEvent.type() simulates individual keystrokes, so each character triggers onChange
      expect(mockOnValueChange).toHaveBeenCalledTimes(3);
      expect(mockOnValueChange).toHaveBeenNthCalledWith(1, 0, 4, undefined);
      expect(mockOnValueChange).toHaveBeenNthCalledWith(2, 0, 5, undefined);
      expect(mockOnValueChange).toHaveBeenNthCalledWith(3, 0, 6, undefined);
    });

    it("calls onValueChange with undefined when number input is cleared", async () => {
      const user = userEvent.setup();
      const mockOnValueChange = jest.fn();
      const props = createMockSearchRowProps({
        onValueChange: mockOnValueChange,
        row: { ...testSearchFields.numberField, value: 123 }, // Start with existing value
      });
      render(<SearchRow {...props} />);

      const input = screen.getByRole("spinbutton", {
        name: /Enter House Number/,
      });
      await user.clear(input);

      expect(mockOnValueChange).toHaveBeenCalledTimes(1);
      expect(mockOnValueChange).toHaveBeenCalledWith(0, undefined, undefined);
    });

    it("calls onValueChange when checkbox is toggled", async () => {
      const user = userEvent.setup();
      const mockOnValueChange = jest.fn();
      const props = createMockSearchRowProps({
        onValueChange: mockOnValueChange,
        row: testSearchFields.booleanField,
      });
      render(<SearchRow {...props} />);

      const checkbox = screen.getByRole("checkbox");
      await user.click(checkbox);

      expect(mockOnValueChange).toHaveBeenCalledTimes(1);
      expect(mockOnValueChange).toHaveBeenCalledWith(0, false, undefined);
    });

    it("calls onValueChange when dropdown option is selected", async () => {
      const user = userEvent.setup();
      const mockOnValueChange = jest.fn();
      const props = createMockSearchRowProps({
        onValueChange: mockOnValueChange,
        row: testSearchFields.dropdownField,
        dropdownList: createMockDropdownLists(),
      });
      render(<SearchRow {...props} />);

      const dropdown = screen.getByRole("combobox", { name: /Select Party/ });
      await user.selectOptions(dropdown, "REP");

      expect(mockOnValueChange).toHaveBeenCalledTimes(1);
      expect(mockOnValueChange).toHaveBeenCalledWith(0, "REP", undefined);
    });
  });

  describe("Compound Field Value Changes", () => {
    it("handles value changes in firstName sub-field of compound field", async () => {
      const user = userEvent.setup();
      const mockOnValueChange = jest.fn();
      const props = createMockSearchRowProps({
        onValueChange: mockOnValueChange,
        row: testSearchFields.compoundNameField,
        dropdownList: createMockDropdownLists(),
      });
      render(<SearchRow {...props} />);

      const firstNameInput = screen.getByPlaceholderText("Enter First Name(s)");
      await user.type(firstNameInput, "John");

      expect(firstNameInput).toHaveValue("John");
    });

    it("handles value changes in lastName sub-field of compound field", async () => {
      const user = userEvent.setup();
      const mockOnValueChange = jest.fn();
      const props = createMockSearchRowProps({
        onValueChange: mockOnValueChange,
        row: testSearchFields.compoundNameField,
        dropdownList: createMockDropdownLists(),
      });
      render(<SearchRow {...props} />);

      const lastNameInput = screen.getByPlaceholderText("Enter Last Name(s)");
      await user.type(lastNameInput, "Doe");

      expect(lastNameInput).toHaveValue("Doe");
    });
  });

  describe("Component Validation", () => {
    it("shows an empty input for a field without a value", () => {
      const props = createMockSearchRowProps({
        row: { ...testSearchFields.stringField, value: undefined },
      });
      render(<SearchRow {...props} />);

      expect(
        screen.getByRole("textbox", { name: /Enter Voter ID/ }),
      ).toHaveValue("");
    });

    it("throws when the row is missing", () => {
      const props = createMockSearchRowProps({
        row: undefined as unknown as SearchField,
      });

      expect(() => render(<SearchRow {...props} />)).toThrow();
    });

    it("validates checkbox accessibility attributes and label association", () => {
      const props = createMockSearchRowProps({
        row: testSearchFields.booleanField,
      });
      render(<SearchRow {...props} />);

      const checkbox = screen.getByRole("checkbox");
      expect(checkbox).toBeInTheDocument();
      expect(checkbox).toHaveAttribute("id");

      // Check that label is properly associated
      const labels = screen.getAllByText("Only records with an email");
      expect(labels.length).toBeGreaterThan(0); // At least one label should exist
      const label = labels.find((el) => el.tagName === "LABEL");
      expect(label).toBeInTheDocument();
    });
  });

  describe("Accessibility", () => {
    it("maintains accessibility with real field renderers", () => {
      const props = createMockSearchRowProps({
        row: testSearchFields.stringField,
        index: 1,
      });
      render(<SearchRow {...props} />);

      const group = screen.getByRole("group", { name: "Search criteria 2" });
      expect(group).toBeInTheDocument();

      const input = screen.getByRole("textbox", { name: /Enter Voter ID/ });
      expect(input).toBeInTheDocument();
    });

    it("maintains accessibility with real compound field renderers", () => {
      const props = createMockSearchRowProps({
        row: testSearchFields.compoundNameField,
        dropdownList: createMockDropdownLists(),
        index: 2,
      });
      render(<SearchRow {...props} />);

      const group = screen.getByRole("group", { name: "Search criteria 3" });
      expect(group).toBeInTheDocument();

      const firstNameInput = screen.getByPlaceholderText("Enter First Name(s)");
      const lastNameInput = screen.getByPlaceholderText("Enter Last Name(s)");

      expect(firstNameInput).toBeInTheDocument();
      expect(lastNameInput).toBeInTheDocument();
    });
  });
});
