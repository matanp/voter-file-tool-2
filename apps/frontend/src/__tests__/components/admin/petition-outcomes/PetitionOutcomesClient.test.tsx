import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CalendarDate } from "@voter-file-tool/shared-validators";
import { calendarDateSchema } from "@voter-file-tool/shared-validators";
import { PetitionOutcomesClient } from "~/app/admin/petition-outcomes/PetitionOutcomesClient";
import type {
  PetitionResultDetail,
  PetitionResultPreview,
  RecordedPetitionResult,
} from "~/lib/validations/committee";

const mockCapture = jest.fn<void, unknown[]>();
jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: (...args: unknown[]) => mockCapture(...args) },
}));

const mockToast = jest.fn<void, [{ title: string; description?: string }]>();
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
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

const PRIMARY: CalendarDate = calendarDateSchema.parse("2026-06-23");

type Candidate = PetitionResultPreview["candidates"][number];
const winner: Candidate = {
  voterRecordId: "TEST000001",
  name: "Ana Sample",
  party: "DEM",
  electionDistrict: 7,
  voteCount: null,
  outcome: "UNOPPOSED",
  current: null,
  seatNumber: 1,
  overridable: [],
  blocked: [],
};
const previewOf = (
  candidates: Candidate[],
  rest: Partial<PetitionResultPreview> = {},
): PetitionResultPreview => ({
  previewToken: "token-1",
  candidates,
  tiedSeats: [],
  staying: [],
  ...rest,
});

const recorded: RecordedPetitionResult = {
  primaryDate: PRIMARY,
  candidates: [
    {
      voterRecordId: "TEST000001",
      name: "Ana Sample",
      voteCount: 400,
      outcome: "WON",
      seatNumber: 1,
      beforeResult: { status: "ACTIVE", seatNumber: 1 },
    },
    {
      voterRecordId: "TEST000002",
      name: "Lou Sample",
      voteCount: 5,
      outcome: "LOST",
      seatNumber: null,
      beforeResult: null,
    },
  ],
  tiedSeats: [4],
  reopenBlocked: null,
};

type Reply = { status?: number; body: unknown };
const API = "/api/admin/petition-outcomes";
/** What the server would answer now. Each test changes what it needs. */
let detail: PetitionResultDetail;
let replies: Record<string, Reply>;
const sent: Array<{ route: string; body: unknown }> = [];

const reply = ({ status = 200, body }: Reply) =>
  ({
    ok: status < 400,
    status,
    statusText: "",
    headers: new Headers({ "content-type": "application/json" }),
    json: () => Promise.resolve(body),
  }) as Response;

const originalFetch = global.fetch;
beforeEach(() => {
  jest.clearAllMocks();
  sent.length = 0;
  detail = {
    members: [{ voterRecordId: "TEST000009", name: "Sid Sitting", seatNumber: 2 }],
    result: null,
  };
  replies = {
    preview: { body: previewOf([winner]) },
    record: { body: {} },
    correct: { body: {} },
    reopen: { body: {} },
  };
  global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = input as string;
    if (init?.method === "GET") return Promise.resolve(reply({ body: detail }));
    const route = url.slice(API.length + 1);
    sent.push({ route, body: JSON.parse(init?.body as string) as unknown });
    return Promise.resolve(reply(replies[route]!));
  });
});
afterAll(() => {
  global.fetch = originalFetch;
});

const TEST_CITY = { id: 1, cityTown: "Test City", legDistrict: 1, electionDistrict: 1 };

async function openCommittee(others: (typeof TEST_CITY)[] = [], id = TEST_CITY.id) {
  render(
    <PetitionOutcomesClient
      termLabel="2024–2026"
      maxSeats={4}
      committeeLists={[TEST_CITY, ...others]}
    />,
  );
  await userEvent.selectOptions(screen.getByLabelText("Committee"), String(id));
  await screen.findByRole("list", { name: "On the committee now" });
}

/** Fills one candidate plus a blank row, and checks the result. */
async function checkOneCandidate(...committee: Parameters<typeof openCommittee>) {
  await openCommittee(...committee);
  await userEvent.type(screen.getByLabelText("Primary date"), "2026-06-23");
  const addCandidate = screen.getByRole("button", { name: "Add candidate" });
  await userEvent.click(addCandidate);
  await userEvent.click(addCandidate);
  await userEvent.type(screen.getByLabelText("Voter ID, candidate 1"), "TEST000001");
  await userEvent.click(screen.getByRole("button", { name: "Check result" }));
  return screen.findByRole("dialog");
}
const confirm = (dialog: HTMLElement) =>
  userEvent.click(within(dialog).getByRole("button", { name: "Record result" }));

describe("entering a petition result", () => {
  it("shows who is on the committee, by name and seat", async () => {
    await openCommittee();
    expect(screen.getByText(/Seat 2: Sid Sitting/)).toBeInTheDocument();
  });

  it("names each candidate and what happens to them before saving", async () => {
    replies.preview = {
      body: previewOf(
        [
          winner,
          {
            ...winner,
            voterRecordId: "TEST000002",
            name: "Lou Sample",
            outcome: "LOST",
            current: { status: "ACTIVE", seatNumber: 3 },
            seatNumber: null,
          },
        ],
        { tiedSeats: [4], staying: [{ name: "Sid Sitting", seatNumber: 2 }] },
      ),
    };
    const dialog = await checkOneCandidate();
    expect(dialog).toHaveTextContent("Test City LD 1 ED 1, primary of Jun 23, 2026");
    expect(dialog).toHaveTextContent("Ana Sample: Unopposed");
    expect(dialog).toHaveTextContent("TEST000001, party DEM, home ED 7");
    expect(dialog).toHaveTextContent("Joins the committee in seat 1.");
    expect(dialog).toHaveTextContent("Leaves the committee. Now in seat 3.");
    expect(dialog).toHaveTextContent("Seat 4 stays vacant because of a tie");
    expect(dialog).toHaveTextContent("staying on the committee: Sid Sitting (seat 2)");
    expect(sent.map((s) => s.route)).toEqual(["preview"]);
  });

  it("records what was checked, then shows the recorded result", async () => {
    const dialog = await checkOneCandidate();
    detail = { ...detail, result: recorded };
    await confirm(dialog);

    expect(
      await screen.findByRole("heading", { name: "Recorded result" }),
    ).toBeInTheDocument();
    expect(sent[1]).toEqual({
      route: "record",
      body: {
        committeeListId: 1,
        primaryDate: "2026-06-23",
        candidates: [{ voterRecordId: "TEST000001" }],
        previewToken: "token-1",
      },
    });
    expect(screen.queryByRole("button", { name: "Check result" })).toBeNull();
    expect(mockCapture).toHaveBeenCalledWith("petition_outcome_recorded", {
      outcome: "success",
      candidate_count: 1,
    });
  });

  it("says why recording failed, and keeps what was typed", async () => {
    const dialog = await checkOneCandidate();
    replies.record = { status: 409, body: { error: "This committee changed." } };
    await confirm(dialog);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ description: "This committee changed." }),
    );
    expect(screen.getByLabelText("Voter ID, candidate 1")).toHaveValue("TEST000001");
    expect(mockCapture).toHaveBeenCalledWith("petition_outcome_recorded", {
      outcome: "error",
      candidate_count: 1,
    });
  });

  it("doesn't bring the dialog back after reopening a result whose answer was lost", async () => {
    const dialog = await checkOneCandidate();
    replies.record = { status: 500, body: {} };
    detail = { ...detail, result: recorded };
    await confirm(dialog);
    await userEvent.click(await screen.findByRole("button", { name: "Reopen result" }));
    await userEvent.type(await screen.findByLabelText("Reason"), "Wrong winner");
    detail = { ...detail, result: null };
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Reopen result" }),
    );
    await screen.findByRole("button", { name: "Check result" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("refuses a row with votes but no Voter ID", async () => {
    await openCommittee();
    await userEvent.click(screen.getByRole("button", { name: "Add candidate" }));
    await userEvent.type(screen.getByLabelText("Votes, candidate 1"), "20");
    await userEvent.click(screen.getByRole("button", { name: "Check result" }));
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "A candidate has no Voter ID" }),
    );
    expect(sent).toEqual([]);
  });

  it("asks for a reason before seating an ineligible winner", async () => {
    replies.preview = {
      body: previewOf([{ ...winner, party: "REP", overridable: ["PARTY_MISMATCH"] }]),
    };
    const dialog = await checkOneCandidate();
    const save = within(dialog).getByRole("button", { name: "Record result" });
    expect(save).toBeDisabled();
    await userEvent.type(
      within(dialog).getByLabelText("Reason to seat Ana Sample"),
      "BOE certified",
    );
    await userEvent.click(save);
    expect(sent[1]?.body).toMatchObject({
      candidates: [{ voterRecordId: "TEST000001", overrideReason: "BOE certified" }],
    });
  });

  it("can't record a winner nothing overrides", async () => {
    replies.preview = {
      body: previewOf([{ ...winner, blocked: ["ALREADY_IN_ANOTHER_COMMITTEE"] }]),
    };
    const dialog = await checkOneCandidate();
    expect(within(dialog).getByRole("button", { name: "Record result" })).toBeDisabled();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
  });
});

describe("a recorded petition result", () => {
  beforeEach(() => {
    detail = { ...detail, result: recorded };
  });

  it("fixes votes without letting the candidates change", async () => {
    await openCommittee();
    await userEvent.click(screen.getByRole("button", { name: "Fix votes or date" }));
    expect(screen.queryByRole("button", { name: "Add candidate" })).toBeNull();
    const votes = screen.getByLabelText("Votes, Ana Sample");
    await userEvent.clear(votes);
    await userEvent.type(votes, "40");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("button", { name: "Fix votes or date" });
    expect(sent).toEqual([
      {
        route: "correct",
        body: {
          committeeListId: 1,
          primaryDate: "2026-06-23",
          candidates: [
            { voterRecordId: "TEST000001", voteCount: 40 },
            { voterRecordId: "TEST000002", voteCount: 5 },
          ],
        },
      },
    ]);
  });

  it("shows where everyone goes back to, asks why, and refills the form", async () => {
    await openCommittee();
    await userEvent.click(screen.getByRole("button", { name: "Reopen result" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Ana Sample: a member in seat 1");
    expect(dialog).toHaveTextContent("Lou Sample: not on this committee's records");
    const save = within(dialog).getByRole("button", { name: "Reopen result" });
    expect(save).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Reason"), "Wrong winner");
    detail = { ...detail, result: null };
    await userEvent.click(save);

    expect(await screen.findByLabelText("Voter ID, candidate 2")).toHaveValue("TEST000002");
    expect(screen.getByLabelText("Primary date")).toHaveValue("2026-06-23");
    expect(sent).toEqual([
      { route: "reopen", body: { committeeListId: 1, reason: "Wrong winner" } },
    ]);
  });

  it("says why it can't be reopened", async () => {
    detail = {
      ...detail,
      result: { ...recorded, reopenBlocked: "Ana Sample has changed since." },
    };
    await openCommittee();
    expect(screen.getByRole("button", { name: "Reopen result" })).toBeDisabled();
    expect(screen.getByText("Ana Sample has changed since.")).toBeInTheDocument();
  });
});

it("names a committee without a district by its town and ED, in the list and before saving", async () => {
  const dialog = await checkOneCandidate(
    [{ ...TEST_CITY, id: 2, cityTown: "No Ward Town", legDistrict: -1 }],
    2,
  );
  expect(
    screen.getByRole("option", { name: "Test City · ED 1 · Leg 1", hidden: true }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("option", { name: "No Ward Town · ED 1", hidden: true }),
  ).toBeInTheDocument();
  expect(dialog).toHaveTextContent("No Ward Town ED 1, primary of Jun 23, 2026");
});
