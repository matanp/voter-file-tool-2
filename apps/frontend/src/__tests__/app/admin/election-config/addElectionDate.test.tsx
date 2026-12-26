import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ElectionDates } from "~/app/admin/election-config/ElectionDates";
import { mockJsonResponse } from "../../../utils/testUtils";

const mockToast = jest.fn();
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

it("adds an election date next year with the picker", async () => {
  const nextYear = new Date().getFullYear() + 1;
  const fetchMock = jest
    .fn()
    .mockResolvedValue(
      mockJsonResponse({ id: 8, date: `${nextYear}-11-02T00:00:00.000Z` }),
    );
  globalThis.fetch = fetchMock;
  const user = userEvent.setup();
  render(<ElectionDates electionDates={[]} />);

  await user.click(
    screen.getByRole("button", { name: /^Select election date: / }),
  );
  for (const [select, option] of [
    ["Year", String(nextYear)],
    ["Month", "November"],
  ] as const) {
    screen.getByRole("combobox", { name: select }).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("option", { name: option }));
  }
  await user.click(screen.getByRole("gridcell", { name: "2" }));
  await user.click(screen.getByRole("button", { name: "Add Election Date" }));

  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("/api/admin/electionDates");
  expect(JSON.parse(init.body as string)).toEqual({
    date: `${nextYear}-11-02`,
  });
});

it("adds a date typed with a two-digit year on the first press of the button", async () => {
  const fetchMock = jest
    .fn()
    .mockResolvedValue(
      mockJsonResponse({ id: 9, date: "2026-11-03T00:00:00.000Z" }),
    );
  globalThis.fetch = fetchMock;
  const user = userEvent.setup();
  render(<ElectionDates electionDates={[]} />);

  await user.type(
    screen.getByRole("textbox", { name: "Select election date" }),
    "11/3/26",
  );
  await user.click(screen.getByRole("button", { name: "Add Election Date" }));

  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(JSON.parse(init.body as string)).toEqual({ date: "2026-11-03" });
});

it("asks for a date, and sends nothing, when there is none", async () => {
  const fetchMock = jest.fn();
  globalThis.fetch = fetchMock;
  const user = userEvent.setup();
  render(<ElectionDates electionDates={[]} />);

  await user.click(screen.getByRole("button", { name: "Add Election Date" }));

  expect(fetchMock).not.toHaveBeenCalled();
  expect(mockToast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Enter an election date first" }),
  );
});

it("marks a date as a primary with its checkbox", async () => {
  const fetchMock = jest.fn().mockResolvedValue(
    mockJsonResponse({
      id: 7,
      date: "2027-06-22T00:00:00.000Z",
      isPrimary: true,
    }),
  );
  globalThis.fetch = fetchMock;
  const user = userEvent.setup();
  render(
    <ElectionDates
      electionDates={[
        { id: 7, date: new Date("2027-06-22T00:00:00Z"), isPrimary: false },
      ]}
    />,
  );

  const checkbox = screen.getByRole("checkbox", {
    name: "6/22/2027 is a primary",
  });
  expect(checkbox).not.toBeChecked();
  await user.click(checkbox);

  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("/api/admin/electionDates/7");
  expect(init.method).toBe("PATCH");
  expect(JSON.parse(init.body as string)).toEqual({ isPrimary: true });
  expect(
    await screen.findByRole("checkbox", { name: "6/22/2027 is a primary" }),
  ).toBeChecked();
});
