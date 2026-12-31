import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PetitionOutcomesClient } from "~/app/admin/petition-outcomes/PetitionOutcomesClient";

const mutateMock = jest.fn().mockResolvedValue(undefined);

const mockCapture = jest.fn<void, unknown[]>();
jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: (...args: unknown[]) => mockCapture(...args) },
}));

jest.mock("~/hooks/useApiMutation", () => ({
  useApiMutation: () => ({
    mutate: mutateMock,
    loading: false,
  }),
}));

jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({
    toast: jest.fn(),
  }),
}));

jest.mock("~/components/ui/select", () => {
  const ReactActual = jest.requireActual<typeof React>("react");

  type SelectTriggerProps = { id?: string; children: React.ReactNode };
  type MarkedSelectTrigger = ((props: SelectTriggerProps) => React.ReactNode) & {
    __isSelectTrigger: true;
  };
  type SelectTriggerElement = React.ReactElement<SelectTriggerProps> & {
    type: MarkedSelectTrigger;
  };

  const SelectTrigger = Object.assign(
    function SelectTrigger({ children }: SelectTriggerProps) {
      return <>{children}</>;
    },
    { __isSelectTrigger: true as const },
  );

  function isSelectTriggerElement(child: React.ReactNode): child is SelectTriggerElement {
    return (
      ReactActual.isValidElement<SelectTriggerProps>(child) &&
      typeof child.type !== "string" &&
      "__isSelectTrigger" in child.type &&
      child.type.__isSelectTrigger === true
    );
  }

  function SelectValue() {
    return null;
  }

  function SelectContent({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
  }

  function SelectItem({
    value,
    disabled,
    children,
  }: {
    value: string;
    disabled?: boolean;
    children: React.ReactNode;
  }) {
    return (
      <option value={value} disabled={disabled}>
        {children}
      </option>
    );
  }

  function Select({
    value,
    onValueChange,
    disabled,
    children,
  }: {
    value?: string;
    onValueChange: (value: string) => void;
    disabled?: boolean;
    children: React.ReactNode;
  }) {
    const childArray = ReactActual.Children.toArray(children);
    const trigger = childArray.find(isSelectTriggerElement);
    const id = trigger?.props.id;
    const rest = childArray.filter((child) => !isSelectTriggerElement(child));
    return (
      <select
        id={id}
        value={value ?? ""}
        disabled={disabled}
        onChange={(e) => onValueChange(e.target.value)}
      >
        <option value="" />
        {rest}
      </select>
    );
  }

  return {
    Select,
    SelectGroup: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    SelectValue,
    SelectTrigger,
    SelectContent,
    SelectItem,
    SelectLabel: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    SelectSeparator: () => null,
  };
});

const RECORDED_AT = new Date("2026-06-30T00:00:00.000Z");

function buildCommitteeList(
  seats: Array<{
    id: string;
    seatNumber: number;
    petitionOutcomeRecordedAt: Date | null;
  }>,
) {
  return [
    {
      id: 1,
      cityTown: "Test City",
      legDistrict: 1,
      electionDistrict: 1,
      termId: "term-1",
      seats,
    },
  ];
}

describe("PetitionOutcomesClient seat picker (SRS P1 revision)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("renders seats without a recorded outcome as enabled and seats with a recorded outcome as disabled with reason", async () => {
    const committeeLists = buildCommitteeList([
      { id: "seat-1", seatNumber: 1, petitionOutcomeRecordedAt: null },
      { id: "seat-2", seatNumber: 2, petitionOutcomeRecordedAt: RECORDED_AT },
    ]);
    render(
      <PetitionOutcomesClient
        activeTermId="term-1"
        termLabel="2024–2026"
        committeeLists={committeeLists}
      />,
    );

    await userEvent.selectOptions(screen.getByLabelText("Committee"), "1");

    const seatOption1 = screen.getByRole("option", { name: "Seat 1" });
    const seatOption2 = screen.getByRole("option", {
      name: "Seat 2 — Outcome already recorded",
    });
    expect(seatOption1).not.toBeDisabled();
    expect(seatOption2).toBeDisabled();
  });

  it("shows a helper message when every seat already has a recorded outcome", async () => {
    const committeeLists = buildCommitteeList([
      { id: "seat-1", seatNumber: 1, petitionOutcomeRecordedAt: RECORDED_AT },
    ]);
    render(
      <PetitionOutcomesClient
        activeTermId="term-1"
        termLabel="2024–2026"
        committeeLists={committeeLists}
      />,
    );

    await userEvent.selectOptions(screen.getByLabelText("Committee"), "1");

    expect(
      screen.getByText(
        "Every seat in this committee already has a recorded outcome for this term.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Record outcome" })).toBeDisabled();
  });

  it("disables Record outcome once the selected seat's outcome is recorded elsewhere (stale-state guard)", async () => {
    const initialCommitteeLists = buildCommitteeList([
      { id: "seat-1", seatNumber: 1, petitionOutcomeRecordedAt: null },
    ]);
    const { rerender } = render(
      <PetitionOutcomesClient
        activeTermId="term-1"
        termLabel="2024–2026"
        committeeLists={initialCommitteeLists}
      />,
    );

    await userEvent.selectOptions(screen.getByLabelText("Committee"), "1");
    await userEvent.selectOptions(screen.getByLabelText("Seat"), "1");

    expect(screen.getByRole("button", { name: "Record outcome" })).not.toBeDisabled();

    const updatedCommitteeLists = buildCommitteeList([
      { id: "seat-1", seatNumber: 1, petitionOutcomeRecordedAt: RECORDED_AT },
    ]);
    rerender(
      <PetitionOutcomesClient
        activeTermId="term-1"
        termLabel="2024–2026"
        committeeLists={updatedCommitteeLists}
      />,
    );

    expect(screen.getByRole("button", { name: "Record outcome" })).toBeDisabled();
  });
});

describe("PetitionOutcomesClient analytics", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  /** Fills one candidate plus a blank row, and confirms. */
  async function recordOutcome() {
    render(
      <PetitionOutcomesClient
        activeTermId="term-1"
        termLabel="2024–2026"
        committeeLists={buildCommitteeList([
          { id: "seat-1", seatNumber: 1, petitionOutcomeRecordedAt: null },
        ])}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText("Committee"), "1");
    await userEvent.selectOptions(screen.getByLabelText("Seat"), "1");
    await userEvent.type(screen.getByLabelText("Primary date"), "2026-06-23");
    const addCandidate = screen.getByRole("button", { name: "Add candidate" });
    await userEvent.click(addCandidate);
    await userEvent.click(addCandidate);
    await userEvent.type(screen.getAllByPlaceholderText("VRCNUM")[0]!, "TEST000001");
    await userEvent.selectOptions(
      screen.getAllByDisplayValue("Lost primary")[0]!,
      "WON_PRIMARY",
    );
    await userEvent.click(screen.getByRole("button", { name: "Record outcome" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Primary date:").parentElement).toHaveTextContent(
      "Primary date: Jun 23, 2026",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Record outcome" }));
  }

  it("confirms the date in words and submits it as YYYY-MM-DD", async () => {
    await recordOutcome();
    expect(mutateMock).toHaveBeenCalledWith(
      expect.objectContaining({ primaryDate: "2026-06-23" }),
    );
  });

  it("records a successful outcome with the filled candidate count", async () => {
    await recordOutcome();
    await waitFor(() =>
      expect(mockCapture).toHaveBeenCalledWith("petition_outcome_recorded", {
        outcome: "success",
        candidate_count: 1,
      }),
    );
  });

  it("records a failed outcome with the same count", async () => {
    mutateMock.mockRejectedValueOnce(new Error("Seat already recorded"));
    await recordOutcome();
    await waitFor(() =>
      expect(mockCapture).toHaveBeenCalledWith("petition_outcome_recorded", {
        outcome: "error",
        candidate_count: 1,
      }),
    );
  });
});

it("offers a committee without a district by its town and ED", () => {
  const [committee] = buildCommitteeList([]);
  render(
    <PetitionOutcomesClient
      activeTermId="term-1"
      termLabel="2024–2026"
      committeeLists={[
        committee!,
        { ...committee!, id: 2, cityTown: "No Ward Town", legDistrict: -1 },
      ]}
    />,
  );
  expect(
    screen.getByRole("option", { name: "Test City · ED 1 · Leg 1" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("option", { name: "No Ward Town · ED 1" }),
  ).toBeInTheDocument();
});
