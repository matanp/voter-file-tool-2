import {
  membershipBeforeToRestore,
  snapshotMembershipBefore,
  type MembershipBeforeSnapshot,
} from "~/app/api/lib/committeeDiscrepancyResolution";
import { createMockMembership } from "../../utils/testUtils";

const INSTANTS = {
  activatedAt: "2025-01-15T17:30:00.123Z",
  confirmedAt: "2025-01-14T02:00:00.000Z",
  resignedAt: "2026-03-31T23:45:10.000Z",
  removedAt: "2026-04-01T03:15:00.000Z",
  rejectedAt: "2024-12-01T09:00:00.000Z",
};

function snapshot(
  status: MembershipBeforeSnapshot["status"],
  petitionPrimaryDate: string | null,
  resignationDateReceived: string | null,
): MembershipBeforeSnapshot {
  return {
    ...snapshotMembershipBefore(createMockMembership({ status })),
    ...INSTANTS,
    petitionPrimaryDate,
    resignationDateReceived,
  };
}

/** Every field the restore writes, whichever way it writes them. */
function restored(before: MembershipBeforeSnapshot): Record<string, unknown> {
  const restore = membershipBeforeToRestore(before);
  if (restore.kind === "other") return restore.data;
  const { extra, at, ...exit } = restore.exit;
  return {
    ...exit,
    ...extra,
    [exit.status === "RESIGNED" ? "resignedAt" : "removedAt"]: at,
  };
}

describe("snapshotMembershipBefore", () => {
  it("saves the calendar dates as plain days and the Instants in full", () => {
    expect(
      snapshotMembershipBefore(
        createMockMembership({
          status: "RESIGNED",
          petitionPrimaryDate: new Date("2024-06-25T00:00:00.000Z"),
          resignationDateReceived: new Date("2026-03-30T00:00:00.000Z"),
          resignedAt: new Date(INSTANTS.resignedAt),
        }),
      ),
    ).toMatchObject({
      petitionPrimaryDate: "2024-06-25",
      resignationDateReceived: "2026-03-30",
      resignedAt: INSTANTS.resignedAt,
    });
  });
});

describe("membershipBeforeToRestore", () => {
  const FORMATS = [
    ["a plain day", "2024-06-25", "2026-03-30"],
    ["UTC midnight", "2024-06-25T00:00:00.000Z", "2026-03-30T00:00:00.000Z"],
    ["noon UTC", "2024-06-25T12:00:00.000Z", "2026-03-30T12:00:00.000Z"],
  ] as const;
  const STATUSES = ["RESIGNED", "REMOVED", "PETITIONED_LOST"] as const;

  it.each(
    STATUSES.flatMap((status) =>
      FORMATS.map((format) => [status, ...format] as const),
    ),
  )(
    "restores a %s row's days saved as %s, and its Instants unchanged",
    (status, _format, primary, received) => {
      expect(restored(snapshot(status, primary, received))).toMatchObject({
        petitionPrimaryDate: new Date("2024-06-25T00:00:00.000Z"),
        resignationDateReceived: new Date("2026-03-30T00:00:00.000Z"),
        ...Object.fromEntries(
          Object.entries(INSTANTS).map(([key, at]) => [key, new Date(at)]),
        ),
      });
    },
  );

  it("keeps missing days null", () => {
    expect(restored(snapshot("PETITIONED_LOST", null, null))).toMatchObject({
      petitionPrimaryDate: null,
      resignationDateReceived: null,
    });
  });
});
