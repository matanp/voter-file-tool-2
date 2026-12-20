/**
 * VoterCard: one voter's details in sections, empty fields left out. The
 * membership type badge shows whenever a committee member's type is passed;
 * callers decide whether to pass it (the legacy CommitteeSelector withholds it
 * while SHOW_MEMBERSHIP_TYPE is off).
 */
import React from "react";
import { render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";

import { VoterCard } from "~/app/recordsearch/VoterCard";
import { createMockVoterRecord } from "../utils/testUtils";

/** The value beside a label, or null when the field isn't shown. */
function field(label: string): string | null {
  const term = screen.queryByText(label, { selector: "dt" });
  return term?.nextElementSibling?.textContent ?? null;
}

describe("VoterCard", () => {
  it("shows the membership type badge for a committee member", () => {
    render(
      <VoterCard
        record={createMockVoterRecord()}
        committee
        membershipType="APPOINTED"
      />,
    );
    expect(screen.getByText("Appointed")).toBeInTheDocument();
    expect(screen.queryByText("Petitioned")).not.toBeInTheDocument();
  });

  it("hides the membership type badge when none is passed", () => {
    render(
      <VoterCard
        record={createMockVoterRecord()}
        committee
        membershipType={null}
      />,
    );
    expect(screen.queryByText("Appointed")).not.toBeInTheDocument();
    expect(screen.queryByText("Petitioned")).not.toBeInTheDocument();
  });

  it("shows every district on the record, with the committee LD apart from the county leg. district", () => {
    render(
      <VoterCard
        record={createMockVoterRecord({
          L_T: "050",
          electionDistrict: 7,
          countyLegDistrict: "19",
          stateAssmblyDistrict: "134",
          stateSenateDistrict: "62",
          congressionalDistrict: "25",
        })}
      />,
    );
    expect(field("Legislative")).toBe("50");
    expect(field("Election")).toBe("7");
    expect(field("County leg.")).toBe("19");
    expect(field("Assembly")).toBe("134");
    expect(field("Senate")).toBe("62");
    expect(field("Congress")).toBe("25");
  });

  it("leaves out empty fields, and a section with none", () => {
    render(
      <VoterCard
        record={createMockVoterRecord({
          electionDistrict: null,
          townCode: null,
          CC_WD_Village: "00",
          telephone: "",
          email: null,
        })}
      />,
    );
    expect(field("Election")).toBeNull();
    expect(field("Town")).toBeNull();
    expect(field("Village / Ward")).toBeNull();
    expect(screen.queryByText("Contact")).not.toBeInTheDocument();
    expect(screen.queryByText("-")).not.toBeInTheDocument();
  });

  it("shows the town name and code from townCode, and the village or ward", () => {
    render(
      <VoterCard
        record={createMockVoterRecord({ townCode: "095", CC_WD_Village: "WE" })}
      />,
    );
    expect(field("Town")).toBe("WEBSTER (095)");
    expect(field("Village / Ward")).toBe("WE");
  });

  it("shows an unknown town code as-is", () => {
    render(<VoterCard record={createMockVoterRecord({ townCode: "999" })} />);
    expect(field("Town")).toBe("999");
  });

  it("links the phone and email, preferring the submission's contact", () => {
    render(
      <VoterCard
        record={createMockVoterRecord({
          telephone: "(555)010-0100",
          email: "file@example.com",
        })}
        submissionMetadata={{ email: "submitted@example.com" }}
      />,
    );
    expect(screen.getByRole("link", { name: "(555)010-0100" })).toHaveAttribute(
      "href",
      "tel:5550100100",
    );
    expect(
      screen.getByRole("link", { name: "submitted@example.com" }),
    ).toHaveAttribute("href", "mailto:submitted@example.com");
    expect(screen.queryByText("file@example.com")).not.toBeInTheDocument();
  });

  it("nests section headings under the name's level, and under the container's without a name", () => {
    const record = createMockVoterRecord({ firstName: "ALEX" });
    const { rerender } = render(
      <VoterCard record={record} headingLevel="h3" />,
    );
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("ALEX");
    expect(
      screen.getByRole("heading", { level: 4, name: "Address" }),
    ).toBeInTheDocument();

    rerender(<VoterCard record={record} showName={false} />);
    expect(screen.queryByText(/ALEX/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "Address" }),
    ).toBeInTheDocument();
  });

  it("puts the status and actions slots above the sections", () => {
    const { container } = render(
      <VoterCard
        record={createMockVoterRecord()}
        status={<p>Pending for ED 6</p>}
        actions={<button type="button">Propose</button>}
      />,
    );
    const header = within(
      container.firstElementChild!.firstElementChild as HTMLElement,
    );
    expect(header.getByText("Pending for ED 6")).toBeInTheDocument();
    expect(header.getByRole("button", { name: "Propose" })).toBeInTheDocument();
  });
});
