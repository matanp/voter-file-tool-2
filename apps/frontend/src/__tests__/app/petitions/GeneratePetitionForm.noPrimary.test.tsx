import { calendarDateSchema } from "@voter-file-tool/shared-validators";
import React from "react";
import { render, screen } from "@testing-library/react";
import { GeneratePetitionForm } from "~/app/petitions/GeneratePetitionForm";

jest.mock("~/components/providers/GlobalContext", () => {
  const { createContext } = jest.requireActual<typeof React>("react");
  return {
    GlobalContext: createContext({
      actingPrivilege: "ReadAccess",
      setActingPrivilege: () => undefined,
    }),
  };
});
jest.mock("next/navigation", () => {
  const params = new URLSearchParams();
  return { useSearchParams: () => params };
});
jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: jest.fn() },
}));
jest.mock("~/app/components/ReportStatusTracker", () => ({
  ReportStatusTracker: () => null,
}));

const renderForm = (
  electionDates: React.ComponentProps<
    typeof GeneratePetitionForm
  >["electionDates"],
) =>
  render(
    <GeneratePetitionForm
      parties={[]}
      officeNames={[]}
      electionDates={electionDates}
    />,
  );

it("says no upcoming primary is set up, and links to Election Config", () => {
  renderForm([]);

  expect(screen.getByText(/No upcoming primary is set up/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Election Config" })).toHaveAttribute(
    "href",
    "/admin/election-config",
  );
});

it("says nothing about Election Config when a primary is on offer", () => {
  renderForm([
    { id: 1, date: calendarDateSchema.parse("2027-06-22"), isPrimary: true },
  ]);

  expect(screen.queryByText(/No upcoming primary/)).not.toBeInTheDocument();
});
