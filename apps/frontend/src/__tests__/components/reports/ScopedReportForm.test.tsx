import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import {
  SCOPE_REPORT_REGISTRY,
  SCOPE_REPORT_TYPES,
  type ScopedReportData,
  type ScopeReportType,
} from "@voter-file-tool/shared-validators";
import {
  ScopedReportForm,
  type ReportScopeDefault,
} from "~/components/reports/ScopedReportForm";
import {
  SCOPE_REPORT_FORM_MESSAGES,
  defaultScopedReportName,
  last30DaysIsoRange,
} from "~/components/reports/scopeReportFormSpecs";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { hasPrivilegeFor } from "~/lib/utils";
import { firstCallArg } from "../../utils/testUtils";
import { mockRealPrivilegeHierarchy } from "../../utils/mocks";

jest.mock("~/components/providers/GlobalContext", () => ({
  GlobalContext: React.createContext({
    actingPrivilege: "ReadAccess",
    setActingPrivilege: () => undefined,
  }),
}));

const mutateMock = jest.fn().mockResolvedValue(undefined);

jest.mock("~/hooks/useApiMutation", () => ({
  useApiMutation: () => ({
    mutate: mutateMock,
    loading: false,
  }),
}));

jest.mock("~/components/ui/ComboBox", () => ({
  ComboboxDropdown: ({
    items,
    initialValue,
    onSelect,
  }: {
    items: Array<{ label: string; value: string }>;
    initialValue: string;
    onSelect: (value: string) => void;
  }) => (
    <select
      data-testid="combobox-dropdown"
      defaultValue={initialValue}
      onChange={(event) => onSelect(event.target.value)}
    >
      <option value="">Select</option>
      {items.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  ),
}));

const committeeLists = [
  {
    id: 3,
    cityTown: "ROCHESTER",
    legDistrict: 17,
    electionDistrict: 1,
    termId: "term-1",
    ltedWeight: null,
  },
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
    cityTown: "BRIGHTON",
    legDistrict: 0,
    electionDistrict: 2,
    termId: "term-1",
    ltedWeight: null,
  },
];

function getDefaultFormat(type: ScopeReportType): "pdf" | "xlsx" {
  const formatDef = SCOPE_REPORT_REGISTRY[type].format;
  return formatDef.kind === "fixed" ? formatDef.value : formatDef.default;
}

type Assignment = { cityTown: string; legDistrict: number | null };

const ROCHESTER_LD_22: Assignment = { cityTown: "ROCHESTER", legDistrict: 22 };
const ROCHESTER_LD_23: Assignment = { cityTown: "ROCHESTER", legDistrict: 23 };
const BRIGHTON_TOWN_WIDE: Assignment = {
  cityTown: "BRIGHTON",
  legDistrict: null,
};

const ROSTER_XLSX_DEFAULT = {
  includeCompoundFields: { name: true, address: true, mailingAddress: false },
};

function leaderPayload(
  type: ScopeReportType,
  jurisdiction: { cityTown: string; legDistrict?: number },
): Record<string, unknown> {
  const base = {
    type,
    scope: "jurisdiction",
    ...jurisdiction,
    format: getDefaultFormat(type),
  };

  switch (type) {
    case "committeeRoster":
      return { ...base, includeFields: [], xlsxConfig: ROSTER_XLSX_DEFAULT };
    case "vacancyReport":
      return { ...base, vacancyFilter: "vacantOnly" };
    case "changesReport": {
      const { from, to } = last30DaysIsoRange();
      return { ...base, dateFrom: from, dateTo: to };
    }
    default:
      return base;
  }
}

function adminCountywidePayload(
  type: ScopeReportType,
): Record<string, unknown> {
  const base = {
    type,
    scope: "countywide",
    format: getDefaultFormat(type),
  };

  switch (type) {
    case "committeeRoster":
      return { ...base, includeFields: [], xlsxConfig: ROSTER_XLSX_DEFAULT };
    case "vacancyReport":
      return { ...base, vacancyFilter: "vacantOnly" };
    case "changesReport": {
      const { from, to } = last30DaysIsoRange();
      return { ...base, dateFrom: from, dateTo: to };
    }
    default:
      return base;
  }
}

function renderWithActingPrivilege(
  actingPrivilege: PrivilegeLevel,
  type: ScopeReportType,
  {
    leaderAssignments = [],
    userPrivilegeLevel = actingPrivilege,
    initialScope = null,
    initialOptions = null,
  }: {
    initialOptions?: ScopedReportData | null;
    initialScope?: ReportScopeDefault | null;
    leaderAssignments?: Assignment[];
    userPrivilegeLevel?: PrivilegeLevel;
  } = {},
) {
  return render(
    <GlobalContext.Provider
      value={{
        actingPrivilege,
        setActingPrivilege: jest.fn(),
      }}
    >
      <ScopedReportForm
        type={type}
        committeeLists={committeeLists}
        leaderAssignments={leaderAssignments}
        userPrivilegeLevel={userPrivilegeLevel}
        initialScope={initialScope}
        initialOptions={initialOptions}
        onQueued={jest.fn()}
        onCancel={jest.fn()}
      />
    </GlobalContext.Provider>,
  );
}

describe.each(SCOPE_REPORT_TYPES)("ScopedReportForm (%s)", (type) => {
  const submitLabel = SCOPE_REPORT_FORM_MESSAGES[type].submitLabel;

  beforeEach(() => {
    mutateMock.mockClear();
    jest.mocked(hasPrivilegeFor).mockImplementation((user, required) => {
      const order = [
        PrivilegeLevel.Developer,
        PrivilegeLevel.Admin,
        PrivilegeLevel.Leader,
        PrivilegeLevel.RequestAccess,
        PrivilegeLevel.ReadAccess,
      ];
      return order.indexOf(user) <= order.indexOf(required);
    });
  });

  it("leader with one LD assignment submits it without choosing anything", async () => {
    renderWithActingPrivilege(PrivilegeLevel.Leader, type, {
      leaderAssignments: [ROCHESTER_LD_22],
    });

    expect(screen.queryByText("Countywide")).not.toBeInTheDocument();
    expect(screen.queryByText("City/Town")).not.toBeInTheDocument();
    expect(screen.queryByTestId("combobox-dropdown")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Committee")).not.toBeInTheDocument();
    expect(screen.getByText("Rochester – LD 22")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: submitLabel }));

    await waitFor(() => {
      expect(mutateMock).toHaveBeenCalledWith(
        expect.objectContaining(
          leaderPayload(type, { cityTown: "ROCHESTER", legDistrict: 22 }),
        ),
      );
    });
  });

  it("leader with several assignments picks one from a dropdown of exactly those", async () => {
    const user = userEvent.setup();
    renderWithActingPrivilege(PrivilegeLevel.Leader, type, {
      leaderAssignments: [ROCHESTER_LD_22, ROCHESTER_LD_23],
    });

    const picker = screen.getByLabelText("Committee");
    expect(
      Array.from((picker as HTMLSelectElement).options).map((o) => o.text),
    ).toEqual(["Rochester – LD 22", "Rochester – LD 23"]);
    expect(picker).toHaveDisplayValue("Rochester – LD 22");

    await user.click(screen.getByRole("button", { name: submitLabel }));
    await waitFor(() => {
      expect(mutateMock).toHaveBeenLastCalledWith(
        expect.objectContaining(
          leaderPayload(type, { cityTown: "ROCHESTER", legDistrict: 22 }),
        ),
      );
    });

    await user.selectOptions(picker, "Rochester – LD 23");
    await user.click(screen.getByRole("button", { name: submitLabel }));
    await waitFor(() => {
      expect(mutateMock).toHaveBeenLastCalledWith(
        expect.objectContaining(
          leaderPayload(type, { cityTown: "ROCHESTER", legDistrict: 23 }),
        ),
      );
    });
  });

  it("town-wide leader sends cityTown and no legDistrict", async () => {
    renderWithActingPrivilege(PrivilegeLevel.Leader, type, {
      leaderAssignments: [BRIGHTON_TOWN_WIDE],
    });

    expect(screen.getByText("Brighton")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: submitLabel }));

    await waitFor(() => {
      expect(mutateMock).toHaveBeenCalledWith(
        expect.objectContaining(leaderPayload(type, { cityTown: "BRIGHTON" })),
      );
    });
    expect(mutateMock).toHaveBeenCalledWith(
      expect.not.objectContaining({ legDistrict: expect.anything() }),
    );
  });

  it("leader with no assignments sees a message and cannot submit", () => {
    renderWithActingPrivilege(PrivilegeLevel.Leader, type, {
      leaderAssignments: [],
    });

    expect(
      screen.getByText(/no assigned committee for the current term/),
    ).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: submitLabel });
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(mutateMock).not.toHaveBeenCalled();
  });

  it("developer acting as leader gets the leader form, not admin controls", async () => {
    renderWithActingPrivilege(PrivilegeLevel.Leader, type, {
      userPrivilegeLevel: PrivilegeLevel.Developer,
      leaderAssignments: [ROCHESTER_LD_22],
    });

    expect(screen.queryByText("Countywide")).not.toBeInTheDocument();
    expect(screen.queryByText("City/Town")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: submitLabel }));

    await waitFor(() => {
      expect(mutateMock).toHaveBeenCalledWith(
        expect.objectContaining(
          leaderPayload(type, { cityTown: "ROCHESTER", legDistrict: 22 }),
        ),
      );
    });
  });

  it("admin can submit countywide report", async () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, type);

    expect(screen.getByText("Countywide")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: submitLabel }));

    await waitFor(() => {
      expect(mutateMock).toHaveBeenCalledWith(
        expect.objectContaining(adminCountywidePayload(type)),
      );
    });
  });

  it("requires cityTown when admin selects jurisdiction scope", async () => {
    const user = userEvent.setup();
    renderWithActingPrivilege(PrivilegeLevel.Admin, type);

    await user.click(screen.getByText("By Jurisdiction"));
    await user.click(screen.getByRole("button", { name: submitLabel }));

    expect(
      screen.getByText(
        "City/Town selection is required for jurisdiction scope",
      ),
    ).toBeInTheDocument();
    expect(mutateMock).not.toHaveBeenCalled();
  });
});

describe("ScopedReportForm type-specific fields", () => {
  beforeEach(() => {
    mutateMock.mockClear();
    jest.mocked(hasPrivilegeFor).mockImplementation((user, required) => {
      const order = [
        PrivilegeLevel.Developer,
        PrivilegeLevel.Admin,
        PrivilegeLevel.Leader,
        PrivilegeLevel.RequestAccess,
        PrivilegeLevel.ReadAccess,
      ];
      return order.indexOf(user) <= order.indexOf(required);
    });
  });

  it("vacancyReport sends vacancyFilter=all when selected", async () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, "vacancyReport");

    fireEvent.click(screen.getByText("Show all"));
    fireEvent.click(screen.getByRole("button", { name: "Generate Report" }));

    await waitFor(() => {
      expect(mutateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "vacancyReport",
          scope: "countywide",
          vacancyFilter: "all",
        }),
      );
    });
  });

  it("changesReport requires date range before submit", async () => {
    const user = userEvent.setup();
    renderWithActingPrivilege(PrivilegeLevel.Admin, "changesReport");

    await user.clear(screen.getByLabelText("Start Date"));
    await user.clear(screen.getByLabelText("End Date"));
    await user.click(screen.getByRole("button", { name: "Generate Report" }));

    expect(screen.getByText("Start date is required")).toBeInTheDocument();
    expect(screen.getByText("End date is required")).toBeInTheDocument();
    expect(mutateMock).not.toHaveBeenCalled();
  });

  it("signInSheet shows optional meeting name and date fields", () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, "signInSheet");

    expect(
      screen.getByLabelText("Meeting Name (optional)"),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Meeting Date (optional)"),
    ).toBeInTheDocument();
  });

  it("designationWeightSummary shows format selector defaulting to xlsx", () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, "designationWeightSummary");

    expect(screen.getByLabelText("Format")).toHaveValue("xlsx");
    expect(screen.getByLabelText("Report Name")).toHaveDisplayValue(
      /Weight Summary/,
    );
  });

  it("petitionOutcomesReport shows format selector defaulting to xlsx", () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, "petitionOutcomesReport");

    expect(screen.getByLabelText("Format")).toHaveValue("xlsx");
    expect(screen.getByLabelText("Report Name")).toHaveDisplayValue(
      /Petition Outcomes/,
    );
  });
});

describe("ScopedReportForm committeeRoster field picker", () => {
  const PDF_NOTE =
    "Long values may be cut off in the PDF. Choose Excel (XLSX) for complete data.";

  beforeEach(() => {
    mutateMock.mockClear();
    jest.mocked(hasPrivilegeFor).mockImplementation((user, required) => {
      const order = [
        PrivilegeLevel.Developer,
        PrivilegeLevel.Admin,
        PrivilegeLevel.Leader,
        PrivilegeLevel.RequestAccess,
        PrivilegeLevel.ReadAccess,
      ];
      return order.indexOf(user) <= order.indexOf(required);
    });
  });

  /** Clicks Generate Report and returns the payload sent to the mutation. */
  async function submitAndGetPayload(): Promise<Record<string, unknown>> {
    fireEvent.click(screen.getByRole("button", { name: "Generate Report" }));
    await waitFor(() => expect(mutateMock).toHaveBeenCalledTimes(1));
    return firstCallArg<Record<string, unknown>>(mutateMock);
  }

  it("shows Name checked and disabled with the XLSX defaults", () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, "committeeRoster");

    expect(screen.getByLabelText("Format")).toHaveValue("xlsx");
    const nameBox = screen.getByLabelText("Name");
    expect(nameBox).toBeChecked();
    expect(nameBox).toBeDisabled();
    expect(screen.getByLabelText("Address")).toBeChecked();
    expect(screen.getByLabelText("Mailing Address")).not.toBeChecked();
    expect(screen.getByLabelText("Phone")).not.toBeChecked();
    expect(screen.getByLabelText("Email")).not.toBeChecked();
  });

  it("sends the XLSX default selection", async () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, "committeeRoster");

    const payload = await submitAndGetPayload();
    expect(payload).toMatchObject({
      format: "xlsx",
      includeFields: [],
      xlsxConfig: ROSTER_XLSX_DEFAULT,
    });
    expect(payload.xlsxConfig).not.toHaveProperty("columnOrder");
    expect(payload.xlsxConfig).not.toHaveProperty("columnHeaders");
  });

  it("sends the PDF default selection with Phone checked", async () => {
    const user = userEvent.setup();
    renderWithActingPrivilege(PrivilegeLevel.Admin, "committeeRoster");

    await user.selectOptions(screen.getByLabelText("Format"), "pdf");
    expect(screen.getByLabelText("Phone")).toBeChecked();

    const payload = await submitAndGetPayload();
    expect(payload).toMatchObject({
      format: "pdf",
      includeFields: ["telephone"],
      xlsxConfig: ROSTER_XLSX_DEFAULT,
    });
  });

  it("sends every field in order when all are checked", async () => {
    const user = userEvent.setup();
    renderWithActingPrivilege(PrivilegeLevel.Leader, "committeeRoster", {
      leaderAssignments: [ROCHESTER_LD_22],
    });

    await user.click(screen.getByLabelText("Email"));
    await user.click(screen.getByLabelText("Mailing Address"));
    await user.click(screen.getByLabelText("Phone"));

    const payload = await submitAndGetPayload();
    expect(payload).toMatchObject({
      format: "xlsx",
      includeFields: ["telephone", "email"],
      xlsxConfig: {
        includeCompoundFields: {
          name: true,
          address: true,
          mailingAddress: true,
        },
      },
    });
  });

  it("sends address: false when Address is unchecked", async () => {
    const user = userEvent.setup();
    renderWithActingPrivilege(PrivilegeLevel.Admin, "committeeRoster");

    await user.click(screen.getByLabelText("Address"));

    const payload = await submitAndGetPayload();
    expect(payload).toMatchObject({
      xlsxConfig: {
        includeCompoundFields: {
          name: true,
          address: false,
          mailingAddress: false,
        },
      },
    });
  });

  it("resets Phone to the format's default when the format changes", async () => {
    const user = userEvent.setup();
    renderWithActingPrivilege(PrivilegeLevel.Admin, "committeeRoster");
    const format = screen.getByLabelText("Format");
    const phone = screen.getByLabelText("Phone");

    await user.click(phone);
    expect(phone).toBeChecked();

    await user.selectOptions(format, "pdf");
    expect(phone).toBeChecked();

    await user.click(phone);
    expect(phone).not.toBeChecked();

    await user.selectOptions(format, "xlsx");
    expect(phone).not.toBeChecked();

    await user.selectOptions(format, "pdf");
    expect(phone).toBeChecked();
  });

  it("shows the PDF cut-off note only for PDF with Mailing Address or Email", async () => {
    const user = userEvent.setup();
    renderWithActingPrivilege(PrivilegeLevel.Admin, "committeeRoster");
    const format = screen.getByLabelText("Format");

    await user.click(screen.getByLabelText("Email"));
    expect(screen.queryByText(PDF_NOTE)).not.toBeInTheDocument();

    await user.selectOptions(format, "pdf");
    expect(screen.getByText(PDF_NOTE)).toBeInTheDocument();

    await user.click(screen.getByLabelText("Email"));
    expect(screen.queryByText(PDF_NOTE)).not.toBeInTheDocument();

    await user.click(screen.getByLabelText("Mailing Address"));
    expect(screen.getByText(PDF_NOTE)).toBeInTheDocument();

    await user.click(screen.getByLabelText("Phone"));
    await user.click(screen.getByLabelText("Address"));
    expect(screen.getByText(PDF_NOTE)).toBeInTheDocument();
  });

  it("does not show the picker on other report types", () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, "vacancyReport");

    expect(screen.queryByText("Include")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Mailing Address")).not.toBeInTheDocument();
  });
});

describe("ScopedReportForm date-dependent defaults", () => {
  beforeEach(() => {
    jest.mocked(hasPrivilegeFor).mockReturnValue(true);
  });

  function formElement() {
    return (
      <GlobalContext.Provider
        value={{
          actingPrivilege: PrivilegeLevel.Admin,
          setActingPrivilege: jest.fn(),
        }}
      >
        <ScopedReportForm
          type="changesReport"
          committeeLists={committeeLists}
          leaderAssignments={[]}
          userPrivilegeLevel={PrivilegeLevel.Admin}
          onQueued={jest.fn()}
          onCancel={jest.fn()}
        />
      </GlobalContext.Provider>
    );
  }

  it("fills the name and 30-day range with the local date after mount", () => {
    render(formElement());
    const { from, to } = last30DaysIsoRange();

    expect(screen.getByLabelText("Report Name")).toHaveValue(
      defaultScopedReportName("Changes Report"),
    );
    expect(screen.getByLabelText("Start Date")).toHaveValue(from);
    expect(screen.getByLabelText("End Date")).toHaveValue(to);
  });
});

describe("ScopedReportForm initial scope", () => {
  beforeEach(() => {
    mutateMock.mockReset().mockResolvedValue(undefined);
    mockRealPrivilegeHierarchy();
  });

  const submit = () =>
    userEvent.click(screen.getByRole("button", { name: "Generate Report" }));

  it("starts an Admin on the town and LD it was opened from", async () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, "committeeRoster", {
      initialScope: { cityTown: "ROCHESTER", legDistrict: 17 },
    });

    expect(screen.getByLabelText("By Jurisdiction")).toBeChecked();
    await submit();
    expect(mutateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: "jurisdiction",
        cityTown: "ROCHESTER",
        legDistrict: 17,
      }),
    );
  });

  it("leaves out an LD the form doesn't show", async () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, "committeeRoster", {
      initialScope: { cityTown: "BRIGHTON", legDistrict: 0 },
    });

    await submit();
    const payload = firstCallArg<Record<string, unknown>>(mutateMock);
    expect(payload).toMatchObject({
      scope: "jurisdiction",
      cityTown: "BRIGHTON",
    });
    expect(payload).not.toHaveProperty("legDistrict");
  });

  it("is only a default: the Admin can go countywide", async () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, "committeeRoster", {
      initialScope: { cityTown: "ROCHESTER", legDistrict: 17 },
    });

    await userEvent.click(screen.getByLabelText("Countywide"));
    await submit();
    const payload = firstCallArg<Record<string, unknown>>(mutateMock);
    expect(payload).toMatchObject({ scope: "countywide" });
    expect(payload).not.toHaveProperty("cityTown");
    expect(payload).not.toHaveProperty("legDistrict");
  });

  it("starts countywide when the scope isn't one of the choices", () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, "committeeRoster", {
      initialScope: { cityTown: "ELSEWHERE", legDistrict: 1 },
    });
    expect(screen.getByLabelText("Countywide")).toBeChecked();
  });

  it.each([
    [
      "the matching LD",
      ROCHESTER_LD_23,
      { cityTown: "ROCHESTER", legDistrict: 23 },
    ],
    [
      "the town-wide assignment that covers it",
      { cityTown: "BRIGHTON", legDistrict: 45 },
      { cityTown: "BRIGHTON" },
    ],
    [
      "their first in that town when only a town is given",
      { cityTown: "ROCHESTER", legDistrict: null },
      { cityTown: "ROCHESTER", legDistrict: 22 },
    ],
    [
      "their first assignment when none covers it",
      { cityTown: "GREECE", legDistrict: 50 },
      { cityTown: "BRIGHTON" },
    ],
  ])("starts a Leader on %s", async (_case, initialScope, expected) => {
    renderWithActingPrivilege(PrivilegeLevel.Leader, "committeeRoster", {
      leaderAssignments: [BRIGHTON_TOWN_WIDE, ROCHESTER_LD_22, ROCHESTER_LD_23],
      initialScope,
    });

    await submit();
    expect(mutateMock).toHaveBeenCalledWith(
      expect.objectContaining({ scope: "jurisdiction", ...expected }),
    );
  });
});

describe("ScopedReportForm errors", () => {
  beforeEach(() => {
    mutateMock.mockReset().mockResolvedValue(undefined);
    mockRealPrivilegeHierarchy();
  });

  it("ties each error to its field, focuses the first, and clears it on edit", async () => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, "changesReport");
    const name = screen.getByLabelText("Report Name");
    await userEvent.clear(name);
    await userEvent.clear(screen.getByLabelText("End Date"));
    await userEvent.click(
      screen.getByRole("button", { name: "Generate Report" }),
    );

    expect(mutateMock).not.toHaveBeenCalled();
    expect(name).toHaveFocus();
    expect(name).toBeInvalid();
    expect(name).toHaveAccessibleDescription("Report name is required");
    expect(screen.getByLabelText("End Date")).toHaveAccessibleDescription(
      "End date is required",
    );

    await userEvent.type(name, "Mine");
    expect(name).not.toBeInvalid();
    expect(
      screen.getByRole("button", { name: "Generate Report" }),
    ).toBeEnabled();
  });
});

describe("ScopedReportForm with an earlier report's options", () => {
  const place = {
    name: "Again",
    scope: "jurisdiction",
    cityTown: "ROCHESTER",
    legDistrict: 17,
  } as const;
  // Each differs from the form's defaults wherever it can.
  const SAVED: ScopedReportData[] = [
    {
      ...place,
      type: "committeeRoster",
      format: "pdf",
      includeFields: ["email"],
      xlsxConfig: {
        includeCompoundFields: {
          name: true,
          address: false,
          mailingAddress: true,
        },
      },
    },
    {
      ...place,
      type: "signInSheet",
      format: "pdf",
      meetingDate: "2026-03-04",
      meetingName: "Spring meeting",
    },
    { ...place, type: "designationWeightSummary", format: "pdf" },
    { ...place, type: "vacancyReport", format: "pdf", vacancyFilter: "all" },
    {
      ...place,
      type: "changesReport",
      format: "pdf",
      dateFrom: "2026-01-02",
      dateTo: "2026-02-03",
    },
    { ...place, type: "petitionOutcomesReport", format: "pdf" },
  ];

  beforeEach(() => {
    mutateMock.mockClear();
    mockRealPrivilegeHierarchy();
  });

  it("covers every type", () => {
    expect(SAVED.map((s) => s.type).sort()).toEqual(
      [...SCOPE_REPORT_TYPES].sort(),
    );
  });

  const submit = (type: ScopeReportType) =>
    userEvent.click(
      screen.getByRole("button", {
        name: SCOPE_REPORT_FORM_MESSAGES[type].submitLabel,
      }),
    );

  it.each(SAVED)("submits $type unchanged for an Admin", async (saved) => {
    renderWithActingPrivilege(PrivilegeLevel.Admin, saved.type, {
      initialOptions: saved,
    });
    await submit(saved.type);
    expect(firstCallArg(mutateMock)).toEqual(saved);
  });

  it("starts a Leader on the saved committee", async () => {
    const saved = SAVED[3]!;
    renderWithActingPrivilege(PrivilegeLevel.Leader, saved.type, {
      initialOptions: { ...saved, legDistrict: 23 },
      leaderAssignments: [ROCHESTER_LD_22, ROCHESTER_LD_23],
    });
    await submit(saved.type);
    expect(firstCallArg(mutateMock)).toEqual({ ...saved, legDistrict: 23 });
  });

  it.each([
    [
      "an Admin whose LD is gone",
      PrivilegeLevel.Admin,
      { cityTown: "ROCHESTER", legDistrict: 23 },
      true,
    ],
    [
      "an Admin whose LD is there",
      PrivilegeLevel.Admin,
      { cityTown: "ROCHESTER", legDistrict: 17 },
      false,
    ],
    [
      "a Leader whose committee is gone",
      PrivilegeLevel.Leader,
      { cityTown: "ROCHESTER", legDistrict: 23 },
      true,
    ],
    [
      "a Leader whose committee is there",
      PrivilegeLevel.Leader,
      { cityTown: "ROCHESTER", legDistrict: 22 },
      false,
    ],
  ])("says when the scope changed for %s", (_name, role, scope, warned) => {
    renderWithActingPrivilege(role, "vacancyReport", {
      initialOptions: { ...SAVED[3]!, ...scope } as ScopedReportData,
      leaderAssignments: [ROCHESTER_LD_22, BRIGHTON_TOWN_WIDE],
    });
    expect(screen.queryAllByText(/isn't one of your choices/)).toHaveLength(
      warned ? 1 : 0,
    );
  });

  it("asks for the town when the saved one is gone, not going countywide", async () => {
    const saved = SAVED[3]!;
    renderWithActingPrivilege(PrivilegeLevel.Admin, saved.type, {
      initialOptions: { ...saved, cityTown: "GONE" },
    });
    await submit(saved.type);
    expect(mutateMock).not.toHaveBeenCalled();
    expect(screen.getByText(/City\/Town selection is required/)).toBeVisible();
  });
});
