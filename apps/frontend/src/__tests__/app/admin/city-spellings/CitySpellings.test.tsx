import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CitySpellings } from "~/app/admin/city-spellings/CitySpellings";
import { mockJsonResponse } from "../../../utils/testUtils";

const toastMock = jest.fn();
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn() }),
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
    render(<CitySpellings cities={cities} initialAliases={[]} />);

    await user.click(screen.getByRole("combobox", { name: "Spelling to group" }));
    await user.click(screen.getByRole("option", { name: "W HENRIETTA (975)" }));
    await user.click(screen.getByRole("combobox", { name: "City it means" }));
    expect(
      screen.queryByRole("option", { name: "W HENRIETTA (975)" }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("option", { name: "WEST HENRIETTA (7,718)" }),
    );
    await user.click(screen.getByRole("button", { name: "Group" }));

    expect(
      await screen.findByRole("button", {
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
    render(<CitySpellings cities={cities} initialAliases={[alias]} />);

    await user.click(
      screen.getByRole("button", {
        name: "Separate W HENRIETTA from WEST HENRIETTA",
      }),
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /^Separate/ }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("cell", { name: "W HENRIETTA" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/valueAliases/7",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("doesn't offer a city that heads a group as a spelling to group", async () => {
    const user = userEvent.setup();
    render(<CitySpellings cities={cities} initialAliases={[alias]} />);

    await user.click(screen.getByRole("combobox", { name: "Spelling to group" }));

    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "WEBSTER (40,776)",
    ]);
  });
});
