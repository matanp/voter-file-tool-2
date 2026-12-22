import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EligibilityFlagsWorkspace } from "~/app/admin/eligibility-flags/EligibilityFlagsWorkspace";
import type { EligibilityFlagsResponse } from "~/app/admin/eligibility-flags/eligibilityFlagModel";
import { mockJsonResponse } from "../../../utils/testUtils";
import { buildFlag, buildFlagFor, buildResponse } from "../../../utils/eligibilityFlagFixtures";

const mockToast = jest.fn();
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

type MockResponse = ReturnType<typeof mockJsonResponse>;
type ListHandler = (
  params: URLSearchParams,
) => EligibilityFlagsResponse | Promise<MockResponse>;

describe("EligibilityFlagsWorkspace", () => {
  const originalFetch = global.fetch;
  const originalMatchMedia = window.matchMedia;
  let onList: ListHandler;
  let onReview: () => Promise<MockResponse>;
  let onRun: () => Promise<MockResponse>;
  let listRequests: URLSearchParams[];

  beforeEach(() => {
    jest.clearAllMocks();
    listRequests = [];
    onReview = () => Promise.resolve(mockJsonResponse({ status: "CONFIRMED" }));
    onRun = () =>
      Promise.resolve(
        mockJsonResponse({ scanned: 9, newFlags: 1, autoResolved: 0 }),
      );
    global.fetch = jest.fn((input: RequestInfo | URL) => {
      const url = new URL(input as string, "http://test.local");
      if (url.pathname.endsWith("/review")) return onReview();
      if (url.pathname.endsWith("/run")) {
        return onRun();
      }
      listRequests.push(url.searchParams);
      const answer = onList(url.searchParams);
      return answer instanceof Promise
        ? answer
        : Promise.resolve(mockJsonResponse(answer));
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    window.matchMedia = originalMatchMedia;
  });

  const renderWorkspace = () => {
    const user = userEvent.setup();
    render(
      <EligibilityFlagsWorkspace
        activeTermId="term-1"
        activeTermLabel="2026-2028"
      />,
    );
    return user;
  };
  const list = () =>
    within(screen.getByRole("complementary", { name: "Eligibility flags" }));
  const pane = () => within(screen.getByRole("region", { name: "Flag review" }));
  const lastRequest = () => listRequests[listRequests.length - 1]!;

  const jane = buildFlag();
  const amy = buildFlagFor("amy", "Amy");
  const bob = buildFlagFor("bob", "Bob");

  it("says it is loading, not that there are no flags, until the server answers", async () => {
    let answer: (response: MockResponse) => void = () => undefined;
    onList = () => new Promise((resolve) => (answer = resolve));
    renderWorkspace();

    expect(screen.getByText("Loading eligibility flags")).toBeInTheDocument();
    expect(screen.queryByText(/0 pending/)).not.toBeInTheDocument();
    expect(
      screen.queryByText("No eligibility flags found"),
    ).not.toBeInTheDocument();

    act(() => answer(mockJsonResponse(buildResponse([]))));
    expect(
      await screen.findByText("No eligibility flags found"),
    ).toBeInTheDocument();
  });

  it("shows the server's pending total and groups flags by town and ED", async () => {
    onList = () =>
      buildResponse([jane, amy], {
        total: 733,
        statusCounts: {
          PENDING: 733,
          CONFIRMED: 4,
          DISMISSED: 2,
          RESOLVED_BY_RESCAN: 1,
        },
        committees: [
          {
            committeeListId: 1,
            cityTown: "ROCHESTER",
            legDistrict: 1,
            electionDistrict: 4,
            count: 733,
          },
        ],
      });
    renderWorkspace();

    expect(await screen.findByText(/733 pending/)).toBeInTheDocument();
    expect(lastRequest().get("status")).toBe("PENDING");
    expect(lastRequest().get("termId")).toBe("term-1");
    const town = within(screen.getByRole("region", { name: "Rochester" }));
    expect(
      town.getByRole("heading", { name: "LD 1 · ED 4 733 flags" }),
    ).toBeInTheDocument();
    expect(town.getByRole("button", { name: /Amy Roe/ })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Dismissed 2" }),
    ).toBeInTheDocument();
  });

  it("filters by status, town, LD, reason and search on the server", async () => {
    onList = () => buildResponse([jane]);
    const user = renderWorkspace();
    await list().findByRole("button", { name: /Jane Doe/ });

    await user.click(screen.getByRole("button", { name: /^Dismissed/ }));
    await user.selectOptions(screen.getByLabelText("Town"), "Rochester");
    await user.selectOptions(
      screen.getByLabelText("Legislative district"),
      "LD 1",
    );
    await user.selectOptions(
      screen.getByLabelText("Reason"),
      "Voter not found",
    );
    await user.type(
      screen.getByLabelText("Search by member name or voter ID"),
      "doe",
    );

    await waitFor(() => expect(lastRequest().get("q")).toBe("doe"));
    expect(Object.fromEntries(lastRequest())).toMatchObject({
      status: "DISMISSED",
      town: "ROCHESTER",
      legDistrict: "1",
      reason: "VOTER_NOT_FOUND",
    });
  });

  it("states a shared cause once and lists its flags on request", async () => {
    const gap = buildFlagFor("gap", "Gail", {
      reason: "ASSEMBLY_DISTRICT_MISMATCH",
      details: { expectedAssemblyDistrict: null, voterAssemblyDistrict: "135" },
    });
    onList = (params) =>
      buildResponse(
        params.get("missingCommitteeDistrict") === "only" ? [gap] : [jane],
        { missingCommitteeDistrictCount: 728 },
      );
    const user = renderWorkspace();

    expect(
      await screen.findByText(
        "728 flags: committee has no assembly district.",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "List these flags" }));

    const row = await list().findByRole("button", { name: /Gail Roe/ });
    expect(row).toHaveTextContent("Voter's AD: 135");
    expect(row).not.toHaveTextContent(/crosswalk/);
    expect(
      screen.getByRole("button", { name: "Back to other flags" }),
    ).toBeInTheDocument();
  });

  it("after a review moves to the next flag and refreshes the count", async () => {
    let flags = [jane, amy, bob];
    onList = () => buildResponse(flags);
    const user = renderWorkspace();
    await screen.findByText(/3 pending/);

    await user.click(list().getByRole("button", { name: /Amy Roe/ }));
    flags = [jane, bob];
    await user.click(pane().getByRole("button", { name: "Confirm removal" }));

    expect(await screen.findByText(/2 pending/)).toBeInTheDocument();
    expect(
      pane().getByRole("heading", { name: "Bob Roe" }),
    ).toBeInTheDocument();
    expect(pane().getByRole("group", { name: "Flag for Bob Roe" })).toHaveFocus();
    expect(
      list().queryByRole("button", { name: /Amy Roe/ }),
    ).not.toBeInTheDocument();
  });

  it("keeps the flag the user moved to while a review was being saved", async () => {
    let save: (response: MockResponse) => void = () => undefined;
    onReview = () => new Promise((resolve) => (save = resolve));
    let flags = [jane, amy, bob];
    onList = () => buildResponse(flags);
    const user = renderWorkspace();
    await screen.findByText(/3 pending/);

    await user.click(pane().getByRole("button", { name: "Dismiss flag" }));
    await user.click(list().getByRole("button", { name: /Bob Roe/ }));
    flags = [amy, bob];
    act(() => save(mockJsonResponse({ status: "DISMISSED" })));

    expect(await screen.findByText(/2 pending/)).toBeInTheDocument();
    expect(
      pane().getByRole("heading", { name: "Bob Roe" }),
    ).toBeInTheDocument();
  });

  it("doesn't put another member under the buttons when a review is refused", async () => {
    onReview = () =>
      Promise.resolve(
        mockJsonResponse({ error: "Already reviewed" }, { status: 409 }),
      );
    let flags = [jane, amy];
    onList = () => buildResponse(flags);
    const user = renderWorkspace();
    await screen.findByText(/2 pending/);

    flags = [amy];
    await user.click(pane().getByRole("button", { name: "Confirm removal" }));

    expect(await screen.findByText(/1 pending/)).toBeInTheDocument();
    expect(
      pane().getByRole("heading", { name: "Jane Doe" }),
    ).toBeInTheDocument();
    // Jane's flag was decided elsewhere, so it can't be decided here.
    expect(
      pane().getByText(/no longer in the list shown/),
    ).toBeInTheDocument();
    expect(pane().queryByText("Pending")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(pane().getByRole("group", { name: "Flag for Jane Doe" })).toHaveFocus(),
    );
    expect(pane().queryByRole("button")).not.toBeInTheDocument();
  });

  it("stops offering a decision on a flag the eligibility check resolved", async () => {
    let flags = [jane];
    onList = () => buildResponse(flags);
    const user = renderWorkspace();
    await screen.findByText(/1 pending/);

    flags = [];
    await user.click(
      screen.getByRole("button", { name: "Run eligibility check" }),
    );

    expect(
      await pane().findByText(/no longer in the list shown/),
    ).toBeInTheDocument();
    expect(pane().queryByRole("button")).not.toBeInTheDocument();
  });

  it("says where a shared-cause flag goes when the check finds a real mismatch", async () => {
    let gapFlags = [amy];
    onList = (params) =>
      buildResponse(
        params.get("missingCommitteeDistrict") === "only" ? gapFlags : [],
        { missingCommitteeDistrictCount: gapFlags.length },
      );
    const user = renderWorkspace();
    await user.click(
      await screen.findByRole("button", { name: "List these flags" }),
    );
    await user.click(await list().findByRole("button", { name: /Amy Roe/ }));

    gapFlags = [];
    await user.click(
      screen.getByRole("button", { name: "Run eligibility check" }),
    );

    expect(
      await pane().findByText(/look under “Back to other flags”/),
    ).toBeInTheDocument();
  });

  /** Jane first, a town filter still loading, then the action's answer lands. */
  const whileTownFilterLoads = async (
    start: (user: ReturnType<typeof userEvent.setup>) => Promise<void>,
    finish: () => void,
  ) => {
    let answerList: (response: MockResponse) => void = () => undefined;
    onList = (params) =>
      params.get("town")
        ? new Promise((resolve) => (answerList = resolve))
        : buildResponse([jane, amy]);
    const user = renderWorkspace();
    await screen.findByText(/2 pending/);

    await start(user);
    await user.selectOptions(screen.getByLabelText("Town"), "Rochester");
    act(finish);
    await waitFor(() => expect(mockToast).toHaveBeenCalled());
    act(() => answerList(mockJsonResponse(buildResponse([bob]))));

    expect(
      await pane().findByRole("heading", { name: "Bob Roe" }),
    ).toBeInTheDocument();
    expect(
      pane().queryByText(/no longer in the list shown/),
    ).not.toBeInTheDocument();
  };

  it.each([
    ["saved", 200],
    ["refused", 409],
  ])(
    "pins nobody from the old list when a review is %s while a filter loads",
    async (_label, status) => {
      let answer: (response: MockResponse) => void = () => undefined;
      onReview = () => new Promise((resolve) => (answer = resolve));
      await whileTownFilterLoads(
        (user) =>
          user.click(pane().getByRole("button", { name: "Dismiss flag" })),
        () => answer(mockJsonResponse({ error: "No" }, { status })),
      );
    },
  );

  it("pins nobody from the old list when a check finishes while a filter loads", async () => {
    let answer: (response: MockResponse) => void = () => undefined;
    onRun = () => new Promise((resolve) => (answer = resolve));
    await whileTownFilterLoads(
      (user) =>
        user.click(
          screen.getByRole("button", { name: "Run eligibility check" }),
        ),
      () =>
        answer(mockJsonResponse({ scanned: 9, newFlags: 1, autoResolved: 0 })),
    );
  });

  it("offers no decision on a leftover flag when the new filter fails to load", async () => {
    onList = (params) =>
      params.get("town")
        ? Promise.resolve(mockJsonResponse({}, { status: 500 }))
        : buildResponse([jane]);
    const user = renderWorkspace();
    await screen.findByText(/1 pending/);

    await user.selectOptions(screen.getByLabelText("Town"), "Rochester");
    await screen.findByText("The flags didn't load.");

    expect(
      pane().getByRole("button", { name: "Confirm removal" }),
    ).toBeDisabled();
  });

  it("says in plain words why the flags or the check failed", async () => {
    let offline = true;
    onList = () =>
      offline
        ? Promise.reject(new TypeError("Failed to fetch"))
        : buildResponse([jane]);
    onRun = () =>
      Promise.resolve(
        mockJsonResponse({ error: "Internal server error" }, { status: 500 }),
      );
    const user = renderWorkspace();
    await screen.findByText("The flags didn't load.");
    expect(mockToast).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: "Couldn't load eligibility flags",
        description:
          "Couldn't reach the server. Check your connection and try again.",
      }),
    );

    offline = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/1 pending/);
    await user.click(
      screen.getByRole("button", { name: "Run eligibility check" }),
    );
    await waitFor(() =>
      expect(mockToast).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: "Couldn't run the eligibility check",
          description: "Please try again.",
        }),
      ),
    );
  });

  it("keeps a town collapsed when a refresh fails", async () => {
    let fail = false;
    onList = () =>
      fail
        ? Promise.resolve(mockJsonResponse({}, { status: 500 }))
        : buildResponse([jane]);
    const user = renderWorkspace();
    const town = await screen.findByRole("button", { name: /^Rochester/ });
    await user.click(town);

    fail = true;
    await user.click(
      screen.getByRole("button", { name: "Run eligibility check" }),
    );
    await screen.findByText("These flags may be out of date.");

    expect(
      screen.getByRole("button", { name: /^Rochester/ }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("doesn't bring back a member the user left when their review fails late", async () => {
    let answer: (response: MockResponse) => void = () => undefined;
    onReview = () => new Promise((resolve) => (answer = resolve));
    onList = (params) =>
      buildResponse(params.get("status") === "DISMISSED" ? [bob] : [jane]);
    const user = renderWorkspace();
    await screen.findByText(/1 pending/);

    await user.click(pane().getByRole("button", { name: "Confirm removal" }));
    await user.click(screen.getByRole("button", { name: /^Dismissed/ }));
    await pane().findByRole("heading", { name: "Bob Roe" });
    await act(async () => {
      answer(mockJsonResponse({ error: "No" }, { status: 409 }));
      await Promise.resolve();
    });

    await waitFor(() => expect(mockToast).toHaveBeenCalled());
    expect(
      pane().getByRole("heading", { name: "Bob Roe" }),
    ).toBeInTheDocument();
  });

  it("keeps the flag under review when a finished check adds one before it", async () => {
    let flags = [jane];
    onList = () => buildResponse(flags);
    const user = renderWorkspace();
    await screen.findByText(/1 pending/);
    await user.type(pane().getByLabelText("Notes (optional)"), "Called");

    flags = [amy, jane];
    await user.click(
      screen.getByRole("button", { name: "Run eligibility check" }),
    );

    expect(await screen.findByText(/2 pending/)).toBeInTheDocument();
    expect(pane().getByLabelText("Notes (optional)")).toHaveValue("Called");
  });

  it("ignores an answer to an older filter", async () => {
    const answers = new Map<string, (response: MockResponse) => void>();
    onList = (params) =>
      new Promise((resolve) => answers.set(params.get("status") ?? "", resolve));
    const user = renderWorkspace();
    await user.click(screen.getByRole("button", { name: "Dismissed" }));

    act(() => answers.get("DISMISSED")!(mockJsonResponse(buildResponse([amy]))));
    await list().findByRole("button", { name: /Amy Roe/ });
    await act(async () => {
      answers.get("PENDING")!(mockJsonResponse(buildResponse([jane])));
      await Promise.resolve();
    });

    expect(
      list().queryByRole("button", { name: /Jane Doe/ }),
    ).not.toBeInTheDocument();
  });

  it("never reads a failed load as an empty list", async () => {
    onList = () =>
      Promise.resolve(mockJsonResponse({}, { status: 500 }));
    renderWorkspace();

    expect(
      await screen.findByText("The flags didn't load."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No eligibility flags found"),
    ).not.toBeInTheDocument();
  });

  it("retries a failed load", async () => {
    let fail = true;
    onList = () =>
      fail
        ? Promise.resolve(mockJsonResponse({}, { status: 500 }))
        : buildResponse([jane]);
    const user = renderWorkspace();
    const retry = await screen.findByRole("button", { name: "Try again" });

    fail = false;
    await user.click(retry);

    expect(
      await list().findByRole("button", { name: /Jane Doe/ }),
    ).toBeInTheDocument();
  });

  it("keeps the rows when loading more fails, and can try again", async () => {
    let fail = true;
    onList = (params) => {
      if (params.get("limit") === "100") return buildResponse([jane], { total: 2 });
      return fail
        ? Promise.resolve(mockJsonResponse({}, { status: 500 }))
        : buildResponse([jane, amy]);
    };
    const user = renderWorkspace();
    await user.click(await screen.findByRole("button", { name: "Load 1 more" }));
    await waitFor(() => expect(mockToast).toHaveBeenCalled());

    expect(list().getByRole("button", { name: /Jane Doe/ })).toBeInTheDocument();
    expect(
      screen.getByText("These flags may be out of date."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load 1 more" })).toHaveFocus();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await list().findByRole("button", { name: /Amy Roe/ }),
    ).toBeInTheDocument();
  });

  it("loads more rows and moves focus to the first new one", async () => {
    onList = (params) =>
      buildResponse(params.get("limit") === "100" ? [jane] : [jane, amy], {
        total: 2,
      });
    const user = renderWorkspace();

    await user.click(await screen.findByRole("button", { name: "Load 1 more" }));

    const row = await list().findByRole("button", { name: /Amy Roe/ });
    await waitFor(() => expect(row).toHaveFocus());
    expect(
      screen.queryByRole("button", { name: /^Load/ }),
    ).not.toBeInTheDocument();
  });

  it("opens the review in a sheet below lg, and returns to the next row", async () => {
    window.matchMedia = jest.fn().mockReturnValue({
      matches: false,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    });
    let flags = [jane, amy];
    onList = () => buildResponse(flags);
    const user = renderWorkspace();
    await user.click(await list().findByRole("button", { name: /Jane Doe/ }));

    const sheet = await screen.findByRole("dialog", { name: "Jane Doe" });
    expect(within(sheet).getByLabelText("Notes (optional)")).not.toHaveFocus();
    flags = [amy];
    await user.click(
      within(sheet).getByRole("button", { name: "Confirm removal" }),
    );

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(list().getByRole("button", { name: /Amy Roe/ })).toHaveFocus(),
    );
  });
});
