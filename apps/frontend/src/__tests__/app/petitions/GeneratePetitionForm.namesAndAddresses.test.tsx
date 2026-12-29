import { calendarDateSchema } from "@voter-file-tool/shared-validators";
import React from "react";
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ElectionDay } from "~/lib/electionDateUtils";
import type { OfficeName, VoterRecord } from "@prisma/client";
import { GeneratePetitionForm } from "~/app/petitions/GeneratePetitionForm";
import { useUnstartedReports } from "~/components/reports/unstartedReports";
import {
  resetOpenedReports,
  useOpenedReports,
} from "~/components/reports/openedReports";
import {
  fetchJsonResponse,
  installFetchMock,
} from "../../utils/mocks";
import { createMockVoterRecord } from "../../utils/testUtils";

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
type TrackerProps = {
  onComplete: (url: string) => void;
  onError: (message: string) => void;
};
let mockTracker: TrackerProps | null = null;
jest.mock("~/app/components/ReportStatusTracker", () => ({
  ReportStatusTracker: (props: TrackerProps) => {
    mockTracker = props;
    return null;
  },
}));

const voter = (overrides: Partial<VoterRecord>) =>
  createMockVoterRecord({
    firstName: "ALEX",
    middleInitial: "Q",
    lastName: "SAMPLE",
    suffixName: "JR",
    houseNum: 123,
    halfAddress: "-1",
    street: "TEST ST",
    apartment: null,
    city: "ROCHESTER",
    state: "NY",
    zipCode: "14604",
    zipSuffix: null,
    resAddrLine2: null,
    resAddrLine3: null,
    ...overrides,
  });

const OFFICES: OfficeName[] = [{ id: 1, officeName: "Sheriff" }];
const DATES: ElectionDay[] = [
  { id: 1, date: calendarDateSchema.parse("2027-06-22"), isPrimary: true },
];

const pressFirst = async (name: string) => {
  const [button] = await screen.findAllByRole("button", { name });
  await userEvent.click(button!);
};

const pick = async (label: string, option: RegExp) => {
  const box = screen
    .getAllByRole("combobox")
    .find((candidate) => candidate.textContent?.includes(label));
  await userEvent.click(box!);
  await userEvent.click(await screen.findByRole("option", { name: option }));
};

it("sends full names and half addresses, and never prints null", async () => {
  let sent: unknown;
  installFetchMock((input, init) => {
    if (String(input).includes("generateReport")) {
      sent = JSON.parse(init?.body as string) as unknown;
      return Promise.resolve(
        fetchJsonResponse({ reportId: "r", jobsAhead: 0 }),
      );
    }
    return Promise.resolve(
      fetchJsonResponse({
        data: [
          voter({ VRCNUM: "TEST000001" }),
          voter({
            VRCNUM: "TEST000002",
            firstName: null,
            houseNum: null,
            halfAddress: "0",
          }),
        ],
        totalRecords: 2,
      }),
    );
  });
  render(
    <GeneratePetitionForm
      officeNames={OFFICES}
      electionDates={DATES}
    />,
  );

  const addressHeaders = () =>
    screen.queryAllByRole("columnheader", { name: "Address" });
  await pressFirst("Find Candidates");
  await screen.findAllByRole("button", { name: "Add Candidate" });
  expect(addressHeaders()).toHaveLength(0);
  await pressFirst("Add Candidate");
  expect(screen.getByText("ALEX Q SAMPLE JR")).toBeInTheDocument();
  expect(addressHeaders()).toHaveLength(1);
  expect(
    screen.getByRole("cell", { name: "123 1/2 TEST ST" }),
  ).toBeInTheDocument();
  await pressFirst("Find Records");
  await screen.findAllByRole("button", { name: "Add Vacancy Appointment" });
  expect(addressHeaders()).toHaveLength(1);
  await pressFirst("Add Vacancy Appointment");
  expect(addressHeaders()).toHaveLength(2);
  expect(screen.getByRole("cell", { name: "TEST ST" })).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent("null");

  await pick("Select Office", /Sheriff/);
  await pick("Select Party", /Democratic/);
  await pick("Select Election Date", /^June 22nd, 2027$/);
  await pressFirst("Generate Petition");

  await waitFor(() => expect(sent).toBeDefined());
  expect(sent).toMatchObject({
    payload: {
      candidates: [
        {
          name: "ALEX Q SAMPLE JR",
          address: "123 1/2 TEST ST, ROCHESTER, NY 14604",
        },
      ],
      vacancyAppointments: [
        { name: "Q SAMPLE JR", address: "TEST ST, ROCHESTER, NY 14604" },
      ],
      electionDate: "2027-06-22",
    },
  });
});

describe("how the form says its petition ended", () => {
  beforeEach(() => {
    mockTracker = null;
    resetOpenedReports();
  });

  type Answer = ReturnType<typeof fetchJsonResponse>;
  async function generate(answer: Answer | Promise<Answer>) {
    installFetchMock((input) =>
      Promise.resolve(
        String(input).includes("generateReport")
          ? answer
          : fetchJsonResponse({
              data: [
                voter({ VRCNUM: "TEST000001" }),
                voter({ VRCNUM: "TEST000002" }),
              ],
              totalRecords: 2,
            }),
      ),
    );
    const view = render(
      <GeneratePetitionForm
        officeNames={OFFICES}
        electionDates={DATES}
      />,
    );
    await pressFirst("Find Candidates");
    await pressFirst("Add Candidate");
    await pressFirst("Find Records");
    await pressFirst("Add Vacancy Appointment");
    await pick("Select Office", /Sheriff/);
    await pick("Select Party", /Democratic/);
    await pick("Select Election Date", /2027/);
    await pressFirst("Generate Petition");
    return view;
  }

  it("leaves a request that fails after leaving the page to the top bar", async () => {
    let answer: (response: Answer) => void = () => undefined;
    const { unmount } = await generate(
      new Promise<Answer>((resolve) => (answer = resolve)),
    );
    unmount();
    await act(async () =>
      answer(fetchJsonResponse({ error: "Admins only" }, 403)),
    );
    expect(
      renderHook(() => useUnstartedReports()).result.current.at(-1),
    ).toMatchObject({ type: "DesignatedPetition", href: "/petitions" });
  });

  it("shows why the request was refused", async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    await generate(fetchJsonResponse({ error: "Admins only" }, 403));
    expect(await screen.findByRole("alert")).toHaveTextContent("Admins only");
  });

  it("shows why the job failed", async () => {
    await generate(fetchJsonResponse({ reportId: "p1" }));
    await waitFor(() => expect(mockTracker).not.toBeNull());
    act(() => mockTracker?.onError("Too many pages."));
    expect(screen.getByRole("alert")).toHaveTextContent("Too many pages.");
  });

  it("counts a finished petition as opened, since the form shows it", async () => {
    await generate(fetchJsonResponse({ reportId: "p1" }));
    await waitFor(() => expect(mockTracker).not.toBeNull());
    act(() => mockTracker?.onComplete("about:blank"));
    const { result } = renderHook(() => useOpenedReports());
    expect([...result.current]).toEqual(["p1"]);
  });
});
