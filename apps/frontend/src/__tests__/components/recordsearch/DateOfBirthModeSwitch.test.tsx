import React, { useState } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import VoterRecordSearch from "~/app/recordsearch/VoterRecordSearch";
import type { SearchMode } from "~/lib/useSearchModePreference";
import {
  addFilter,
  createMockVoterRecordSearchProps,
  filterEditor,
  renderWithVoterSearchProvider,
} from "~/__tests__/utils/searchTestUtils";

jest.mock("~/hooks/useIsDesktop", () => ({
  useIsDesktop: () => true,
}));

const props = createMockVoterRecordSearchProps();

const SwitchableSearch = () => {
  const [mode, setMode] = useState<SearchMode>("advanced");
  return <VoterRecordSearch {...props} mode={mode} onModeChange={setMode} />;
};

const noEditor = () =>
  expect(
    screen.queryByRole("dialog", { name: "Filter" }),
  ).not.toBeInTheDocument();

it("shows the chosen date of birth after editing another field and switching modes", async () => {
  const user = userEvent.setup();
  renderWithVoterSearchProvider(<SwitchableSearch />);

  const dobEditor = await addFilter(user, "Date of Birth");
  await user.click(
    within(dobEditor).getByRole("button", { name: "Select date of birth" }),
  );
  await user.click(screen.getAllByRole("gridcell", { name: "15" })[0]!);
  const chosen = within(filterEditor()).getByRole("button", {
    name: "Select date of birth",
  }).textContent;
  expect(chosen).toMatch(/15th/);
  await user.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(noEditor);

  const nameEditor = await addFilter(user, "Name");
  await user.type(
    within(nameEditor).getByPlaceholderText("Enter Last Name(s)"),
    "SMITH{Enter}",
  );
  await user.click(within(nameEditor).getByRole("button", { name: "Done" }));
  await waitFor(noEditor);

  await user.click(screen.getByRole("button", { name: /Simple search/ }));
  await user.click(
    await screen.findByRole("button", { name: /Advanced search/ }),
  );

  await user.click(
    screen.getByRole("button", { name: /^Edit filter Date of birth/ }),
  );
  expect(
    within(filterEditor()).getByRole("button", {
      name: "Select date of birth",
    }),
  ).toHaveTextContent(chosen);
});
