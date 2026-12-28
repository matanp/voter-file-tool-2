import React from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import {
  animatePopovers,
  frames,
  parkPopovers,
} from "~/__tests__/utils/parkPopovers";
import type { CalendarDate } from "@voter-file-tool/shared-validators";
import { day } from "~/__tests__/utils/searchTestUtils";
import { DatePicker, type DatePickerProps } from "~/components/ui/datePicker";

const setup = (props: Partial<DatePickerProps> = {}) => {
  const onChange = jest.fn<void, [CalendarDate | undefined]>();
  render(<DatePicker onChange={onChange} {...props} />);
  return { user: userEvent.setup(), onChange };
};

/** Opens the calendar and waits for it to take the focus, which it does once it is in place. */
const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: /open calendar$/ }));
  await waitFor(() =>
    expect(document.activeElement).toHaveAttribute("role", "gridcell"),
  );
};

const field = () => screen.getByRole("textbox");

const pick = async (
  user: ReturnType<typeof userEvent.setup>,
  select: "Month" | "Year",
  option: string,
) => {
  screen.getByRole("combobox", { name: select }).focus();
  await user.keyboard("{Enter}");
  await user.click(await screen.findByRole("option", { name: option }));
};

const lastChosen = (onChange: jest.Mock<void, [CalendarDate | undefined]>) =>
  onChange.mock.calls.at(-1)?.[0];

describe("DatePicker", () => {
  it("clamps the day when the new month is shorter", async () => {
    const { user, onChange } = setup({ initialValue: day("2025-01-31") });
    await open(user);
    await pick(user, "Month", "February");
    expect(lastChosen(onChange)).toEqual(day("2025-02-28"));
  });

  it("clamps 29 February when the new year is not a leap year", async () => {
    const { user, onChange } = setup({ initialValue: day("2024-02-29") });
    await open(user);
    await pick(user, "Year", "2023");
    expect(lastChosen(onChange)).toEqual(day("2023-02-28"));
  });

  it("chooses a month, year and day in a picker with no date", async () => {
    const { user, onChange } = setup();
    await open(user);
    await pick(user, "Month", "December");
    await pick(user, "Year", "1960");
    expect(lastChosen(onChange)).toEqual(day("1960-12-01"));
    await user.click(screen.getByRole("gridcell", { name: "31" }));
    expect(lastChosen(onChange)).toEqual(day("1960-12-31"));
  });

  it("shows only the days of the month on view", async () => {
    const { user } = setup({ initialValue: day("2025-05-15") });
    await open(user);
    const days = within(screen.getByRole("grid", { name: "May 2025" }))
      .getAllByRole("gridcell")
      .map((cell) => cell.textContent)
      .filter(Boolean);
    expect(days).toEqual(Array.from({ length: 31 }, (_, i) => String(i + 1)));
  });

  it("keeps the date when its day is clicked again", async () => {
    const { user, onChange } = setup({ initialValue: day("2025-05-15") });
    await open(user);
    await user.click(screen.getByRole("gridcell", { name: "15" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(field()).toHaveValue("05/15/2025");
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  });

  it("follows the arrow keys into the next month", async () => {
    const { user, onChange } = setup({ initialValue: day("2025-05-31") });
    await open(user);
    await waitFor(() =>
      expect(screen.getByRole("gridcell", { name: "31" })).toHaveFocus(),
    );
    await user.keyboard("{ArrowRight}");
    expect(
      await screen.findByRole("grid", { name: "June 2025" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("gridcell", { name: "1" })).toHaveFocus(),
    );
    await user.keyboard("{Enter}");
    expect(lastChosen(onChange)).toEqual(day("2025-06-01"));
  });

  it.each([
    ["the chosen day", day("2007-12-31"), "31"],
    ["today when no day is chosen", undefined, String(new Date().getDate())],
  ])(
    "focuses %s when it opens, without scrollIntoView",
    async (_, initialValue, day) => {
      const spy = jest.spyOn(Element.prototype, "scrollIntoView");
      const { user } = setup({ initialValue });
      await open(user);
      expect(document.activeElement).toHaveTextContent(day);
      // scrollIntoView would pan a pinch-zoomed page.
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    },
  );

  it.each([
    ["Month", "February"],
    ["Year", "1960"],
  ] as const)(
    "keeps focus on the %s select after changing it by keyboard",
    async (name, option) => {
      const { user } = setup({ initialValue: day("2025-01-15") });
      await open(user);
      const select = screen.getByRole("combobox", { name });
      select.focus();
      await user.keyboard("{Enter}");
      await user.keyboard(option);
      await waitFor(() =>
        expect(screen.getByRole("option", { name: option })).toHaveFocus(),
      );
      await user.keyboard("{Enter}");
      await waitFor(() => expect(select).toHaveFocus());
      expect(select).toHaveTextContent(option);
    },
  );

  it("names the field and its calendar button with its label", () => {
    setup({ ariaLabel: "Select date of birth" });
    expect(field()).toHaveAccessibleName("Select date of birth");
    expect(
      screen.getByRole("button", {
        name: "Select date of birth: open calendar",
      }),
    ).toBeInTheDocument();
  });

  it.each([
    ["11032026", "11/03/2026"],
    ["11/3/2026", "11/03/2026"],
    ["1/9/2026", "01/09/2026"],
    ["2/28/2026", "02/28/2026"],
  ])("formats %j as it is typed, into %j", async (typed, shown) => {
    const { user, onChange } = setup();
    await user.type(field(), typed);
    expect(field()).toHaveValue(shown);
    const [m, d, y] = shown.split("/");
    expect(lastChosen(onChange)).toBe(`${y}-${m}-${d}`);
  });

  it("shows the day of the week under a whole date", async () => {
    const { user } = setup();
    await user.type(field(), "11032026");
    expect(screen.getByText("Tuesday, November 3, 2026")).toBeInTheDocument();
  });

  it("reads a two-digit year at once, and writes it out when the field is left", async () => {
    const { user, onChange } = setup();
    await user.type(field(), "11/3/26");
    expect(lastChosen(onChange)).toEqual(day("2026-11-03"));
    expect(field()).toHaveValue("11/03/26");
    // It may be the start of another year, so the day isn't shown yet.
    expect(screen.queryByText(/November/)).not.toBeInTheDocument();
    await user.tab();
    expect(field()).toHaveValue("11/03/2026");
    expect(screen.getByText("Tuesday, November 3, 2026")).toBeInTheDocument();
    expect(onChange.mock.calls).toEqual([[day("2026-11-03")]]);
  });

  it.each([
    ["half typed", "11/03/202", "Enter the date as MM/DD/YYYY."],
    ["impossible", "02/30/2026", "Enter the date as MM/DD/YYYY."],
    ["out of range", "01/01/1800", /^Enter a date from \d{4} to \d{4}\.$/],
  ])(
    "leaves no date reported for a %s one, and says so when the field is left",
    async (_, typed, message) => {
      const { user, onChange } = setup();
      await user.type(field(), typed);
      await user.tab();
      // "11/03/20" on the way was a date for a moment.
      expect(lastChosen(onChange)).toBeUndefined();
      expect(field()).toHaveAttribute("aria-invalid", "true");
      expect(field()).toHaveAccessibleDescription(message);
    },
  );

  it("reports no date once a whole one is edited into a half one", async () => {
    const { user, onChange } = setup({ initialValue: day("2026-11-03") });
    await user.click(field());
    await user.keyboard("{Backspace}");
    expect(field()).toHaveValue("11/03/202");
    expect(onChange.mock.calls).toEqual([[undefined]]);
  });

  it("reports an emptied field as no date", async () => {
    const { user, onChange } = setup({ initialValue: day("2026-11-03") });
    await user.clear(field());
    expect(onChange.mock.calls).toEqual([[undefined]]);
  });

  it("takes a new date, or no date, from its caller", () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <DatePicker initialValue={day("2026-11-03")} onChange={onChange} />,
    );
    expect(field()).toHaveValue("11/03/2026");
    rerender(
      <DatePicker initialValue={day("2025-01-02")} onChange={onChange} />,
    );
    expect(field()).toHaveValue("01/02/2025");
    rerender(<DatePicker initialValue={undefined} onChange={onChange} />);
    expect(field()).toHaveValue("");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps half-typed text when its caller echoes the no-date it was sent", async () => {
    function Echo() {
      const [date, setDate] = React.useState<CalendarDate | undefined>(
        day("2026-11-03"),
      );
      return <DatePicker initialValue={date} onChange={setDate} />;
    }
    render(<Echo />);
    const user = userEvent.setup();
    await user.click(field());
    await user.keyboard("{Backspace}");
    expect(field()).toHaveValue("11/03/202");
  });

  it("formats a date pasted over the one in the field", async () => {
    const { user, onChange } = setup({ initialValue: day("2025-11-03") });
    await user.tripleClick(field());
    await user.paste("11032026");
    expect(field()).toHaveValue("11/03/2026");
    expect(lastChosen(onChange)).toEqual(day("2026-11-03"));
  });

  it("reads a two-digit year as the latest one in range", async () => {
    const { user, onChange } = setup();
    await user.type(field(), "1/1/45");
    await user.tab();
    expect(field()).toHaveValue("01/01/1945");
    expect(lastChosen(onChange)).toEqual(day("1945-01-01"));
  });

  it("waits until the calendar is beside its field to take the focus, without scrolling", async () => {
    const layout = parkPopovers();
    const { user } = setup({ initialValue: day("2025-05-15") });
    const focus = jest.spyOn(HTMLElement.prototype, "focus");
    try {
      const button = screen.getByRole("button", { name: /open calendar$/ });
      await user.click(button);
      await frames(3);
      expect(screen.getByRole("grid")).toBeInTheDocument();
      expect(button).toHaveFocus();

      layout.parked = false;
      const day = screen.getByRole("gridcell", { name: "15" });
      await waitFor(() => expect(day).toHaveFocus());
      expect(focus.mock.calls[focus.mock.contexts.indexOf(day)]).toEqual([
        { preventScroll: true },
      ]);
    } finally {
      jest.restoreAllMocks();
    }
  });

  it("opens the calendar on a date typed with a two-digit year", async () => {
    const { user } = setup();
    await user.type(field(), "1/5/80");
    await open(user);
    expect(screen.getByRole("grid", { name: "January 1980" })).toBeVisible();
    expect(document.activeElement).toHaveTextContent("5");
  });

  it("gives the focus back to its button when a day is picked after a quick reopen", async () => {
    animatePopovers();
    try {
      const { user } = setup({ initialValue: day("2025-05-15") });
      const button = screen.getByRole("button", { name: /open calendar$/ });
      await open(user);
      await user.click(button);
      await user.click(button);
      await waitFor(() =>
        expect(document.activeElement).toHaveAttribute("role", "gridcell"),
      );
      await user.click(screen.getByRole("gridcell", { name: "20" }));
      // The end of the closing animation, which jsdom doesn't run.
      const popover = document.querySelector("[data-side]")!;
      const end = new Event("animationend", { bubbles: true });
      Object.defineProperty(end, "animationName", { value: "exit" });
      act(() => void popover.dispatchEvent(end));
      await waitFor(() => expect(button).toHaveFocus());
    } finally {
      jest.restoreAllMocks();
    }
  });

  it("has the line under the field from the start, so filling it in moves nothing", async () => {
    const { user } = setup();
    const line = field().parentElement!.nextElementSibling!;
    expect(line).toBeEmptyDOMElement();
    expect(line).toHaveClass("min-h-5");
    await user.type(field(), "1/5/80");
    await user.tab();
    expect(line).toHaveTextContent("Saturday, January 5, 1980");
    expect(field().parentElement!.nextElementSibling).toBe(line);
  });

  const yearsOffered = async (user: ReturnType<typeof userEvent.setup>) => {
    await open(user);
    screen.getByRole("combobox", { name: "Year" }).focus();
    await user.keyboard("{Enter}");
    return (await screen.findAllByRole("option")).map((o) => o.textContent);
  };

  it("offers the current year and no later by default", async () => {
    const { user } = setup();
    const thisYear = new Date().getFullYear();
    const years = await yearsOffered(user);
    expect(years[0]).toBe(String(thisYear));
    expect(years.at(-1)).toBe(String(thisYear - 125));
  });

  it("offers years up to latestYear", async () => {
    const { user } = setup({ latestYear: 2040 });
    expect((await yearsOffered(user))[0]).toBe("2040");
  });
});
