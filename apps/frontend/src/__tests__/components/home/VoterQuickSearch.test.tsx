/**
 * Home "Find a voter" (ui-makeover/10): submits into the Voters deep link,
 * leaving blank names out of the URL.
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { VoterQuickSearch } from "~/components/home/VoterQuickSearch";

const push = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

function submitWith(firstName: string, lastName: string) {
  render(<VoterQuickSearch />);
  fireEvent.change(screen.getByLabelText("First name"), {
    target: { value: firstName },
  });
  fireEvent.change(screen.getByLabelText("Last name"), {
    target: { value: lastName },
  });
  fireEvent.submit(screen.getByRole("search", { name: "Find a voter" }));
}

describe("VoterQuickSearch", () => {
  beforeEach(() => push.mockClear());

  it("opens Voters with the trimmed names", () => {
    submitWith("  Jane ", "Doe");
    expect(push).toHaveBeenCalledWith(
      "/recordsearch?firstName=Jane&lastName=Doe",
    );
  });

  it("leaves a blank name out of the URL", () => {
    submitWith("", "Doe");
    expect(push).toHaveBeenCalledWith("/recordsearch?lastName=Doe");
  });

  it("opens plain Voters when both names are blank", () => {
    submitWith(" ", "");
    expect(push).toHaveBeenCalledWith("/recordsearch");
  });
});
