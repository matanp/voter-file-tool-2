import React, { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DropdownLists } from "@prisma/client";

import { FieldRenderer } from "~/components/search/FieldRenderer";
import type { BaseSearchField, SearchFieldValue } from "~/types/searchFields";

const dropdownList = {
  city: ["CHILI", "EAST ROCHESTER"],
} as unknown as DropdownLists;

function CityFilter({ onChange }: { onChange: (v: SearchFieldValue) => void }) {
  const [value, setValue] = useState<SearchFieldValue>("");
  const field: BaseSearchField = {
    name: "city",
    displayName: "City",
    compoundType: false,
    type: "CityTown",
    allowMultiple: false,
    value,
  };
  return (
    <FieldRenderer
      field={field}
      dropdownList={dropdownList}
      onValueChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

it("clears the city filter and leaves the focus on its picker", async () => {
  const user = userEvent.setup();
  const onChange = jest.fn();
  render(<CityFilter onChange={onChange} />);

  await user.click(screen.getByRole("combobox"));
  await user.click(await screen.findByRole("option", { name: "CHILI" }));
  expect(onChange).toHaveBeenLastCalledWith("CHILI");
  expect(screen.getByRole("combobox")).toHaveTextContent("CHILI");

  await user.click(screen.getByRole("button", { name: "Clear city" }));
  expect(onChange).toHaveBeenLastCalledWith("");
  expect(screen.getByRole("combobox")).toHaveTextContent("Select City");
  expect(screen.getByRole("combobox")).toHaveFocus();
});
