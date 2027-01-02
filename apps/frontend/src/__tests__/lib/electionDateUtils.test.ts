import { calendarDateSchema } from "@voter-file-tool/shared-validators";
import { sortElectionDates } from "~/lib/electionDateUtils";

const election = (id: string, date: string) => ({
  id,
  date: calendarDateSchema.parse(date),
});

describe("sortElectionDates", () => {
  it("sorts oldest first, without changing the input", () => {
    const input = [
      election("c", "2026-11-03"),
      election("a", "2025-06-24"),
      election("b", "2026-06-23"),
    ];

    const sorted = sortElectionDates(input);

    expect(sorted.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(input.map(({ id }) => id)).toEqual(["c", "a", "b"]);
  });
});
