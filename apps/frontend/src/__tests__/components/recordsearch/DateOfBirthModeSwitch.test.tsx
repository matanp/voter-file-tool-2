import React, { useState } from "react";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import VoterRecordSearch from "~/app/recordsearch/VoterRecordSearch";
import type { SearchMode } from "~/lib/useSearchModePreference";
import {
  createMockVoterRecordSearchProps,
  renderWithVoterSearchProvider,
} from "~/__tests__/utils/searchTestUtils";

const props = createMockVoterRecordSearchProps();

const SwitchableSearch = () => {
  const [mode, setMode] = useState<SearchMode>("advanced");
  return <VoterRecordSearch {...props} mode={mode} onModeChange={setMode} />;
};

it("shows the chosen date of birth after editing another field and switching modes", async () => {
  const user = userEvent.setup();
  renderWithVoterSearchProvider(<SwitchableSearch />);

  await user.click(
    screen.getByRole("button", { name: "Add another search criteria" }),
  );
  await user.click(
    screen
      .getAllByRole("combobox", { name: /Select search field for criteria/ })
      .at(-1)!,
  );
  await user.click(
    await screen.findByRole("option", { name: "Date of Birth" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Select date of birth" }),
  );
  await user.click(screen.getAllByRole("gridcell", { name: "15" })[0]!);
  const chosen = screen.getByRole("button", {
    name: "Select date of birth",
  }).textContent;
  expect(chosen).toMatch(/15th/);

  await user.type(screen.getByPlaceholderText("Enter Last Name(s)"), "SMITH");
  await user.tab();

  await user.click(screen.getByRole("button", { name: /Simple search/ }));
  await user.click(
    await screen.findByRole("button", { name: /Advanced search/ }),
  );

  expect(
    screen.getByRole("button", { name: "Select date of birth" }),
  ).toHaveTextContent(chosen!);
});
