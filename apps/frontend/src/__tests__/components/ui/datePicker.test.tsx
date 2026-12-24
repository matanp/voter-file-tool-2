import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import { DatePicker, type DatePickerProps } from "~/components/ui/datePicker";

const setup = (props: Partial<DatePickerProps> = {}) => {
  const onChange = jest.fn<void, [Date]>();
  render(<DatePicker onChange={onChange} {...props} />);
  return { user: userEvent.setup(), onChange };
};

const open = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: /^Select date/ }));

const pick = async (
  user: ReturnType<typeof userEvent.setup>,
  select: "Month" | "Year",
  option: string,
) => {
  screen.getByRole("combobox", { name: select }).focus();
  await user.keyboard("{Enter}");
  await user.click(await screen.findByRole("option", { name: option }));
};

const lastChosen = (onChange: jest.Mock<void, [Date]>) =>
  onChange.mock.calls.at(-1)?.[0];

describe("DatePicker", () => {
  it("clamps the day when the new month is shorter", async () => {
    const { user, onChange } = setup({ initialValue: new Date(2025, 0, 31) });
    await open(user);
    await pick(user, "Month", "February");
    expect(lastChosen(onChange)).toEqual(new Date(2025, 1, 28));
  });

  it("clamps 29 February when the new year is not a leap year", async () => {
    const { user, onChange } = setup({ initialValue: new Date(2024, 1, 29) });
    await open(user);
    await pick(user, "Year", "2023");
    expect(lastChosen(onChange)).toEqual(new Date(2023, 1, 28));
  });

  it("chooses a month, year and day in a picker with no date", async () => {
    const { user, onChange } = setup();
    await open(user);
    await pick(user, "Month", "December");
    await pick(user, "Year", "1960");
    expect(lastChosen(onChange)).toEqual(new Date(1960, 11, 1));
    await user.click(screen.getByRole("gridcell", { name: "31" }));
    expect(lastChosen(onChange)).toEqual(new Date(1960, 11, 31));
  });

  it("shows only the days of the month on view", async () => {
    const { user } = setup({ initialValue: new Date(2025, 4, 15) });
    await open(user);
    const days = within(screen.getByRole("grid", { name: "May 2025" }))
      .getAllByRole("gridcell")
      .map((cell) => cell.textContent)
      .filter(Boolean);
    expect(days).toEqual(Array.from({ length: 31 }, (_, i) => String(i + 1)));
  });

  it("keeps the date when its day is clicked again", async () => {
    const { user, onChange } = setup({ initialValue: new Date(2025, 4, 15) });
    await open(user);
    await user.click(screen.getByRole("gridcell", { name: "15" }));
    expect(lastChosen(onChange)).toEqual(new Date(2025, 4, 15));
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  });

  it("follows the arrow keys into the next month", async () => {
    const { user, onChange } = setup({ initialValue: new Date(2025, 4, 31) });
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
    expect(lastChosen(onChange)).toEqual(new Date(2025, 5, 1));
  });

  it.each([
    ["the chosen day", new Date(2007, 11, 31), "31"],
    ["today when no day is chosen", undefined, String(new Date().getDate())],
  ])("scrolls %s into view when it opens", async (_, initialValue, day) => {
    const scrolled: (string | null)[] = [];
    const spy = jest
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(function (this: Element) {
        scrolled.push(this.textContent);
      });
    const { user } = setup({ initialValue });
    await open(user);
    await waitFor(() => expect(scrolled).toContain(day));
    spy.mockRestore();
  });

  it.each([
    ["Month", "February"],
    ["Year", "1960"],
  ] as const)(
    "keeps focus on the %s select after changing it by keyboard",
    async (name, option) => {
      const { user } = setup({ initialValue: new Date(2025, 0, 15) });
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

  it("names the trigger with its label and the chosen date", async () => {
    const { user } = setup({ ariaLabel: "Select date of birth" });
    const trigger = screen.getByRole("button", {
      name: "Select date of birth: Pick a date",
    });
    await open(user);
    await pick(user, "Month", "December");
    await pick(user, "Year", "1960");
    expect(trigger).toHaveAccessibleName(
      "Select date of birth: December 1st, 1960",
    );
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
