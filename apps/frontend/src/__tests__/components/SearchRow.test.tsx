import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import { SearchRow } from "~/components/search/SearchRow";
import {
  createMockSearchRowProps,
  createMockDropdownLists,
  cleanupMocks,
} from "~/__tests__/utils/searchTestUtils";
import {
  mockSearchFields,
  mockCompoundFields,
} from "~/__tests__/utils/mockData";
import type { SearchField } from "~/types/searchFields";

describe("SearchRow", () => {
  beforeEach(() => {
    cleanupMocks();
  });

  describe("Basic Rendering", () => {
    it("renders without crashing", () => {
      const props = createMockSearchRowProps();
      render(<SearchRow {...props} />);

      expect(
        screen.getByRole("group", { name: "Search criteria 1" }),
      ).toBeInTheDocument();
    });
  });

  describe("Field Rendering", () => {
    it("renders appropriate input based on field type", () => {
      const props = createMockSearchRowProps({
        row: mockSearchFields.firstName,
      });
      render(<SearchRow {...props} />);

      // Real FieldRenderer renders based on field type - firstName is a string field
      expect(
        screen.getByRole("textbox", { name: /Enter First Name/ }),
      ).toBeInTheDocument();
    });

    it("renders compound field sub-fields", () => {
      const props = createMockSearchRowProps({
        row: mockCompoundFields.name,
      });
      render(<SearchRow {...props} />);

      // Real CompoundFieldRenderer renders sub-fields based on compound field structure
      expect(
        screen.getByPlaceholderText("Enter First Name"),
      ).toBeInTheDocument();
      expect(
        screen.getByPlaceholderText("Enter Last Name"),
      ).toBeInTheDocument();
    });
  });

  describe("User Interactions", () => {
    it("calls onValueChange when field value changes", async () => {
      const user = userEvent.setup();
      const mockOnValueChange = jest.fn();
      const fieldWithEmptyValue = {
        ...mockSearchFields.firstName,
        value: "",
      };
      const props = createMockSearchRowProps({
        onValueChange: mockOnValueChange,
        row: fieldWithEmptyValue,
      });
      render(<SearchRow {...props} />);

      const fieldInput = screen.getByRole("textbox", {
        name: /Enter First Name/,
      });
      await user.type(fieldInput, "John");

      expect(mockOnValueChange).toHaveBeenCalledTimes(4); // J, o, h, n
      expect(mockOnValueChange).toHaveBeenNthCalledWith(1, 0, "J", undefined);
      expect(mockOnValueChange).toHaveBeenNthCalledWith(2, 0, "o", undefined);
      expect(mockOnValueChange).toHaveBeenNthCalledWith(3, 0, "h", undefined);
      expect(mockOnValueChange).toHaveBeenNthCalledWith(4, 0, "n", undefined);
    });

    it("calls onValueChange with compound index for compound fields", async () => {
      const user = userEvent.setup();
      const mockOnValueChange = jest.fn();
      const compoundFieldWithEmptyValues = {
        ...mockCompoundFields.name,
        fields: [
          { ...mockCompoundFields.name.fields[0], value: "" },
          { ...mockCompoundFields.name.fields[1], value: "" },
        ],
      } as typeof mockCompoundFields.name;
      const props = createMockSearchRowProps({
        onValueChange: mockOnValueChange,
        row: compoundFieldWithEmptyValues,
      });
      render(<SearchRow {...props} />);

      const firstNameInput = screen.getByPlaceholderText("Enter First Name");
      await user.type(firstNameInput, "John");

      expect(mockOnValueChange).toHaveBeenCalledTimes(4); // J, o, h, n
      expect(mockOnValueChange).toHaveBeenNthCalledWith(1, 0, "J", 0);
      expect(mockOnValueChange).toHaveBeenNthCalledWith(2, 0, "o", 0);
      expect(mockOnValueChange).toHaveBeenNthCalledWith(3, 0, "h", 0);
      expect(mockOnValueChange).toHaveBeenNthCalledWith(4, 0, "n", 0);
    });
  });

  describe("Props Handling", () => {
    it("passes correct props to field renderer", () => {
      const fieldWithoutValue = {
        ...mockSearchFields.firstName,
        value: undefined,
      };
      const props = createMockSearchRowProps({
        row: fieldWithoutValue,
        dropdownList: createMockDropdownLists(),
      });
      render(<SearchRow {...props} />);

      const fieldInput = screen.getByRole("textbox", {
        name: /Enter First Name/,
      });
      expect(fieldInput).toBeInTheDocument();
      expect(fieldInput).toHaveValue("");
    });

    it("handles different row indices correctly", () => {
      const props = createMockSearchRowProps({
        index: 2,
      });
      render(<SearchRow {...props} />);

      expect(
        screen.getByRole("group", { name: "Search criteria 3" }),
      ).toBeInTheDocument();
    });
  });

  describe("Edge Cases", () => {
    it("handles missing row by throwing error", () => {
      const props = createMockSearchRowProps({
        row: undefined as unknown as SearchField,
      });

      // Should throw an error when row is undefined
      expect(() => render(<SearchRow {...props} />)).toThrow();
    });
  });

  describe("Accessibility", () => {
    it("has correct ARIA labels", () => {
      const props = createMockSearchRowProps({
        index: 1,
      });
      render(<SearchRow {...props} />);

      expect(
        screen.getByRole("group", { name: "Search criteria 2" }),
      ).toBeInTheDocument();
    });

    it("has correct input labels", () => {
      const props = createMockSearchRowProps({
        row: mockSearchFields.firstName,
      });
      render(<SearchRow {...props} />);

      const fieldInput = screen.getByRole("textbox", {
        name: /Enter First Name/,
      });
      expect(fieldInput).toHaveAttribute("placeholder", "Enter First Name");
    });
  });
});
