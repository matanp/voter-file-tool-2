import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CitySpellings } from "~/app/admin/city-spellings/CitySpellings";
import { mockJsonResponse } from "../../../utils/testUtils";

const toastMock = jest.fn();
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));
const refreshMock = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

const cities = [
  { name: "W HENRIETTA", voters: 975 },
  { name: "WEBSTER", voters: 40776 },
  { name: "WEST HENRIETTA", voters: 7718 },
];
const alias = { id: 7, variant: "W HENRIETTA", preferred: "WEST HENRIETTA" };

describe("CitySpellings", () => {
  const originalFetch = global.fetch;
  const fetchMock = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = fetchMock;
  });
  afterAll(() => {
    global.fetch = originalFetch;
  });

  it("groups one spelling under another", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(mockJsonResponse(alias));
    const { rerender } = render(<CitySpellings cities={cities} aliases={[]} />);

    await user.click(
      screen.getByRole("combobox", { name: "Spelling to group" }),
    );
    await user.click(
      await screen.findByRole("option", { name: "W HENRIETTA (975)" }),
    );
    await user.click(screen.getByRole("combobox", { name: "City it means" }));
    await screen.findAllByRole("option");
    expect(
      screen.queryByRole("option", { name: "W HENRIETTA (975)" }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("option", { name: "WEST HENRIETTA (7,718)" }),
    );
    await user.click(screen.getByRole("button", { name: "Group" }));

    // The refresh brings the new group in as a prop.
    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    rerender(<CitySpellings cities={cities} aliases={[alias]} />);
    expect(
      screen.getByRole("button", {
        name: "Separate W HENRIETTA from WEST HENRIETTA",
      }),
    ).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/admin/valueAliases");
    expect(JSON.parse(init.body as string)).toEqual({
      field: "city",
      variant: "W HENRIETTA",
      preferred: "WEST HENRIETTA",
    });
  });

  it("separates a grouped spelling", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(mockJsonResponse({ id: 7 }));
    const { rerender } = render(
      <CitySpellings cities={cities} aliases={[alias]} />,
    );

    await user.click(
      screen.getByRole("button", {
        name: "Separate W HENRIETTA from WEST HENRIETTA",
      }),
    );

    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    rerender(<CitySpellings cities={cities} aliases={[]} />);
    expect(
      screen.queryByRole("button", { name: /^Separate/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("cell", { name: "W HENRIETTA" }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/valueAliases/7",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("reloads the groups when another Admin already separated the spelling", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      mockJsonResponse(
        { error: "That record no longer exists." },
        { status: 404 },
      ),
    );
    render(<CitySpellings cities={cities} aliases={[alias]} />);

    await user.click(screen.getByRole("button", { name: /^Separate/ }));

    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Couldn't separate the spelling" }),
    );
  });

  it("stays put when the server can't be reached", async () => {
    const user = userEvent.setup();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<CitySpellings cities={cities} aliases={[alias]} />);

    await user.click(screen.getByRole("button", { name: /^Separate/ }));

    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("disables Group when another Admin has already grouped the picked spelling", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      mockJsonResponse({ error: "Already grouped." }, { status: 409 }),
    );
    const { rerender } = render(<CitySpellings cities={cities} aliases={[]} />);
    await user.click(
      screen.getByRole("combobox", { name: "Spelling to group" }),
    );
    await user.click(
      await screen.findByRole("option", { name: "W HENRIETTA (975)" }),
    );
    await user.click(screen.getByRole("combobox", { name: "City it means" }));
    await user.click(
      await screen.findByRole("option", { name: "WEBSTER (40,776)" }),
    );
    const groupButton = screen.getByRole("button", { name: "Group" });
    expect(groupButton).toBeEnabled();
    await user.click(groupButton);

    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    rerender(<CitySpellings cities={cities} aliases={[alias]} />);
    expect(groupButton).toBeDisabled();
  });

  it("finds a spelling with a double space when one is typed", async () => {
    const user = userEvent.setup();
    render(
      <CitySpellings
        cities={[...cities, { name: "NY  ROCHESTER", voters: 1 }]}
        aliases={[]}
      />,
    );

    await user.click(
      screen.getByRole("combobox", { name: "Spelling to group" }),
    );
    // The search box takes the focus once the list is in place.
    await waitFor(() =>
      expect(screen.getByPlaceholderText(/^Search/)).toHaveFocus(),
    );
    await user.keyboard("ny r");

    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "NY  ROCHESTER (1)",
    ]);
  });

  it("doesn't offer a city that heads a group as a spelling to group", async () => {
    const user = userEvent.setup();
    render(<CitySpellings cities={cities} aliases={[alias]} />);

    await user.click(
      screen.getByRole("combobox", { name: "Spelling to group" }),
    );

    expect(
      (await screen.findAllByRole("option")).map((o) => o.textContent),
    ).toEqual(["WEBSTER (40,776)"]);
  });
});
