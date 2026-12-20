import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import { mockJsonResponse } from "../../../__tests__/utils/testUtils";
import { hasPrivilegeFor as realHasPrivilegeFor } from "~/lib/utils";

// Mock GlobalContext module to avoid next-auth/react ESM import error
let mockActingPrivilege: PrivilegeLevel = PrivilegeLevel.Admin;
jest.mock("~/components/providers/GlobalContext", () => {
  const { createContext } = jest.requireActual<{ createContext: typeof React.createContext }>("react");
  const GlobalContext = createContext({
    actingPrivilege: PrivilegeLevel.Admin,
    setActingPrivilege: jest.fn(),
  });
  // Override useContext behavior by making the context default value dynamic
  // via a proxy so each test can set mockActingPrivilege
  return {
    GlobalContext: new Proxy(GlobalContext, {
      get(target, prop) {
        if (prop === "_currentValue" || prop === "_currentValue2") {
          return {
            actingPrivilege: mockActingPrivilege,
            setActingPrivilege: jest.fn(),
          };
        }
        return Reflect.get(target, prop) as unknown;
      },
    }),
  };
});

const mockOnQueued = jest.fn();

// Import after mocks are set up
import { ScopedReportForm } from "~/components/reports/ScopedReportForm";

const MOCK_COMMITTEE_LISTS = [
  {
    id: 1,
    cityTown: "ROCHESTER",
    legDistrict: 1,
    electionDistrict: 1,
    termId: "term-1",
    ltedWeight: null,
  },
  {
    id: 2,
    cityTown: "ROCHESTER",
    legDistrict: 2,
    electionDistrict: 1,
    termId: "term-1",
    ltedWeight: null,
  },
  {
    id: 3,
    cityTown: "GREECE",
    legDistrict: 1,
    electionDistrict: 1,
    termId: "term-1",
    ltedWeight: null,
  },
];

const mockedHasPrivilegeFor = jest.mocked(
  realHasPrivilegeFor,
) as jest.MockedFunction<typeof realHasPrivilegeFor>;

describe("ScopedReportForm (signInSheet)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    mockActingPrivilege = PrivilegeLevel.Admin;
    // Use real implementation of hasPrivilegeFor
    mockedHasPrivilegeFor.mockImplementation(
      jest.requireActual<{ hasPrivilegeFor: typeof realHasPrivilegeFor }>("~/lib/utils")
        .hasPrivilegeFor,
    );
    global.fetch = jest.fn().mockResolvedValue(
      mockJsonResponse({ reportId: "report-123" }),
    ) as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it("renders with default report name containing today's date", () => {
    render(
      <ScopedReportForm
        type="signInSheet"
        committeeLists={MOCK_COMMITTEE_LISTS}
        leaderAssignments={[]}
        userPrivilegeLevel={PrivilegeLevel.Admin}
        onQueued={mockOnQueued}
        onCancel={jest.fn()}
      />,
    );

    const nameInput = screen.getByLabelText("Report Name");
    expect(nameInput).toHaveDisplayValue(/Sign-In Sheet/);
    expect(nameInput).toHaveDisplayValue(/Sign-In Sheet - .+/);
  });

  it("shows scope selector for Admin users", () => {
    render(
      <ScopedReportForm
        type="signInSheet"
        committeeLists={MOCK_COMMITTEE_LISTS}
        leaderAssignments={[]}
        userPrivilegeLevel={PrivilegeLevel.Admin}
        onQueued={mockOnQueued}
        onCancel={jest.fn()}
      />,
    );

    expect(screen.getByText("Countywide")).toBeInTheDocument();
    expect(screen.getByText("By Jurisdiction")).toBeInTheDocument();
  });

  it("hides scope selector for Leader users", () => {
    mockActingPrivilege = PrivilegeLevel.Leader;
    render(
      <ScopedReportForm
        type="signInSheet"
        committeeLists={MOCK_COMMITTEE_LISTS}
        leaderAssignments={[]}
        userPrivilegeLevel={PrivilegeLevel.Leader}
        onQueued={mockOnQueued}
        onCancel={jest.fn()}
      />,
    );

    expect(screen.queryByText("Countywide")).not.toBeInTheDocument();
    expect(screen.queryByText("By Jurisdiction")).not.toBeInTheDocument();
  });

  it("validates that cityTown is required when scope is jurisdiction", async () => {
    const user = userEvent.setup();

    render(
      <ScopedReportForm
        type="signInSheet"
        committeeLists={MOCK_COMMITTEE_LISTS}
        leaderAssignments={[]}
        userPrivilegeLevel={PrivilegeLevel.Admin}
        onQueued={mockOnQueued}
        onCancel={jest.fn()}
      />,
    );

    // Switch to jurisdiction scope
    await user.click(screen.getByText("By Jurisdiction"));

    // Submit without selecting city
    await user.click(screen.getByRole("button", { name: "Generate PDF" }));

    expect(
      screen.getByText("City/Town selection is required for jurisdiction scope"),
    ).toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("validates that report name is required", async () => {
    const user = userEvent.setup();

    render(
      <ScopedReportForm
        type="signInSheet"
        committeeLists={MOCK_COMMITTEE_LISTS}
        leaderAssignments={[]}
        userPrivilegeLevel={PrivilegeLevel.Admin}
        onQueued={mockOnQueued}
        onCancel={jest.fn()}
      />,
    );

    const nameInput = screen.getByLabelText("Report Name");
    await user.clear(nameInput);

    await user.click(screen.getByRole("button", { name: "Generate PDF" }));

    expect(screen.getByText("Report name is required")).toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("submits countywide report with correct payload", async () => {
    const user = userEvent.setup();

    render(
      <ScopedReportForm
        type="signInSheet"
        committeeLists={MOCK_COMMITTEE_LISTS}
        leaderAssignments={[]}
        userPrivilegeLevel={PrivilegeLevel.Admin}
        onQueued={mockOnQueued}
        onCancel={jest.fn()}
      />,
    );

    // Admin default scope is countywide, just submit
    await user.click(screen.getByRole("button", { name: "Generate PDF" }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    const [url, options] = (global.fetch as jest.Mock).mock.calls[0] as [
      string,
      { body?: string },
    ];
    expect(url).toBe("/api/generateReport");
    const body = JSON.parse(options.body ?? "{}") as Record<string, unknown>;
    expect(body.type).toBe("signInSheet");
    expect(body.format).toBe("pdf");
    expect(body.scope).toBe("countywide");
    expect(body.name).toContain("Sign-In Sheet");
  });

  const submitAndReadBody = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: "Generate PDF" }));
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
    const [, options] = (global.fetch as jest.Mock).mock.calls[0] as [
      string,
      { body?: string },
    ];
    return JSON.parse(options.body ?? "{}") as Record<string, unknown>;
  };

  it("should send a trimmed meeting name in the payload", async () => {
    const user = userEvent.setup();
    render(
      <ScopedReportForm
        type="signInSheet"
        committeeLists={MOCK_COMMITTEE_LISTS}
        leaderAssignments={[]}
        userPrivilegeLevel={PrivilegeLevel.Admin}
        onQueued={mockOnQueued}
        onCancel={jest.fn()}
      />,
    );

    await user.type(
      screen.getByLabelText("Meeting Name (optional)"),
      "  Reorganization Meeting  ",
    );

    const body = await submitAndReadBody(user);
    expect(body.meetingName).toBe("Reorganization Meeting");
  });

  it("should leave a blank meeting name out of the payload", async () => {
    const user = userEvent.setup();
    render(
      <ScopedReportForm
        type="signInSheet"
        committeeLists={MOCK_COMMITTEE_LISTS}
        leaderAssignments={[]}
        userPrivilegeLevel={PrivilegeLevel.Admin}
        onQueued={mockOnQueued}
        onCancel={jest.fn()}
      />,
    );

    await user.type(screen.getByLabelText("Meeting Name (optional)"), "   ");

    const body = await submitAndReadBody(user);
    expect(body).not.toHaveProperty("meetingName");
  });

  it("hands the started job to the drawer", async () => {
    const user = userEvent.setup();

    render(
      <ScopedReportForm
        type="signInSheet"
        committeeLists={MOCK_COMMITTEE_LISTS}
        leaderAssignments={[]}
        userPrivilegeLevel={PrivilegeLevel.Admin}
        onQueued={mockOnQueued}
        onCancel={jest.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Generate PDF" }));

    await waitFor(() => {
      expect(mockOnQueued).toHaveBeenCalledWith(
        expect.objectContaining({ type: "signInSheet", format: "pdf" }),
      );
    });
  });

  it("shows the Leader's own committee instead of a City/Town dropdown", () => {
    mockActingPrivilege = PrivilegeLevel.Leader;
    render(
      <ScopedReportForm
        type="signInSheet"
        committeeLists={MOCK_COMMITTEE_LISTS}
        leaderAssignments={[{ cityTown: "ROCHESTER", legDistrict: 22 }]}
        userPrivilegeLevel={PrivilegeLevel.Leader}
        onQueued={mockOnQueued}
        onCancel={jest.fn()}
      />,
    );

    expect(screen.getByText("Rochester – LD 22")).toBeInTheDocument();
    expect(screen.queryByText("City/Town")).not.toBeInTheDocument();
    expect(screen.queryByText("Select City/Town")).not.toBeInTheDocument();
  });

  it("shows meeting date field", () => {
    render(
      <ScopedReportForm
        type="signInSheet"
        committeeLists={MOCK_COMMITTEE_LISTS}
        leaderAssignments={[]}
        userPrivilegeLevel={PrivilegeLevel.Admin}
        onQueued={mockOnQueued}
        onCancel={jest.fn()}
      />,
    );

    expect(
      screen.getByLabelText("Meeting Date (optional)"),
    ).toBeInTheDocument();
  });
});
