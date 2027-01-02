import { type NextRequest } from "next/server";
import { type CommitteeList, type LtedDistrictCrosswalk, PrivilegeLevel } from "@prisma/client";
import { POST } from "~/app/api/admin/weightedTable/import/route";
import {
  parseJsonResponse,
  createMockSession,
  createInsufficientPrivilegeTestCases,
  createUnauthenticatedTestCase,
  getMockCallArgs,
  runAuthTest,
} from "../../utils/testUtils";
import {
  mockAuthSession,
  prismaMock,
  rawQueryMock,
  rawQueryValues,
} from "../../utils/mocks";
import * as xlsx from "xlsx";
import {
  SKIPPED_ROWS_LISTED,
  type WeightedTableImportResponse,
} from "~/lib/lted/weightedTableImport";

const queryRawMock = rawQueryMock("$queryRaw");
const executeRawMock = rawQueryMock("$executeRaw");
const auditCreateMock = prismaMock.auditLog.create;

/** Bound values of the nth $executeRaw tagged-template call (strings array dropped). */
function executeRawValues(callIndex: number): unknown[] {
  return rawQueryValues(executeRawMock, callIndex);
}

type UploadFile = {
  arrayBuffer: () => Promise<ArrayBuffer>;
};

function fileFromBytes(bytes: Uint8Array): UploadFile {
  return { arrayBuffer: async () => Uint8Array.from(bytes).buffer };
}

/** A real .xlsx whose first sheet holds `cells`, header row first. */
function sheetFile(cells: unknown[][], sheetName = "Weighted"): UploadFile {
  const workbook = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet(cells), sheetName);
  return fileFromBytes(
    xlsx.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer,
  );
}

function weightedFile(rows: [lted: unknown, weight: unknown][]): UploadFile {
  return sheetFile([["LTED", "Weighted Vote"], ...rows]);
}

function matrixFile(rows: [lted: string, town: string][]): UploadFile {
  return sheetFile(
    [
      ["LTED", "town", "ward", "district"],
      ...rows.map(([lted, town]) => [lted, town, "017", "001"]),
    ],
    "NEW_LTED_Matrix",
  );
}

function createFormDataRequest(
  files: Record<string, UploadFile | null>,
): NextRequest {
  return {
    formData: jest.fn().mockResolvedValue({
      get: (key: string) => files[key] ?? null,
    }),
  } as unknown as NextRequest;
}

function mockCommittees(
  committees: Pick<
    CommitteeList,
    "id" | "cityTown" | "legDistrict" | "electionDistrict"
  >[],
) {
  // The route selects only these columns.
  prismaMock.committeeList.findMany.mockResolvedValue(committees as CommitteeList[]);
}

describe("/api/admin/weightedTable/import", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthSession(createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }));
    auditCreateMock.mockResolvedValue({} as never);
    prismaMock.ltedDistrictCrosswalk.findMany.mockResolvedValue([]);
    queryRawMock.mockResolvedValue([]);
  });

  describe("authorization", () => {
    const deniedCases = [
      createUnauthenticatedTestCase(),
      ...createInsufficientPrivilegeTestCases(PrivilegeLevel.Admin),
    ];

    it.each(deniedCases)("$description and writes nothing", async (testCase) => {
      await runAuthTest(
        testCase,
        POST,
        createFormDataRequest({ weightedTable: weightedFile([["17001", 1]]) }),
        mockAuthSession,
      );

      expect(prismaMock.committeeList.findMany).not.toHaveBeenCalled();
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(executeRawMock).not.toHaveBeenCalled();
      expect(auditCreateMock).not.toHaveBeenCalled();
    });
  });

  const ROCHESTER_17_1 = { id: 1, cityTown: "ROCHESTER", legDistrict: 17, electionDistrict: 1 };
  const ROCHESTER_17_2 = { id: 2, cityTown: "ROCHESTER", legDistrict: 17, electionDistrict: 2 };
  const ROCHESTER_18_1 = { id: 3, cityTown: "ROCHESTER", legDistrict: 18, electionDistrict: 1 };
  const BRIGHTON_17_1 = { id: 20, cityTown: "BRIGHTON", legDistrict: 17, electionDistrict: 1 };

  const importFiles = (files: Record<string, UploadFile>) =>
    POST(createFormDataRequest(files));

  const importOk = async (files: Record<string, UploadFile>) => {
    const response = await importFiles(files);
    expect(response.status).toBe(200);
    return parseJsonResponse<WeightedTableImportResponse>(response);
  };

  describe("files it refuses", () => {
    it.each([
      [
        "a renamed weight column",
        sheetFile([["LTED", "Weighted Votes"], ["17001", 5]]),
        'Missing: "Weighted Vote".',
      ],
      [
        "no LTED column",
        sheetFile([["District", "Weighted Vote"], ["17001", 5]]),
        'Missing: "LTED".',
      ],
      [
        "a title row above the header",
        sheetFile([["County weights"], ["LTED", "Weighted Vote"], ["17001", 5]]),
        'Missing: "LTED" and "Weighted Vote".',
      ],
      ["an empty sheet", sheetFile([]), 'Missing: "LTED" and "Weighted Vote".'],
      [
        "a text file",
        fileFromBytes(Buffer.from("not really xlsx")),
        'Missing: "LTED" and "Weighted Vote".',
      ],
      ["a header with no rows", weightedFile([]), "no rows under its header row"],
      [
        "a damaged spreadsheet",
        fileFromBytes(Buffer.from("PK\u0003\u0004 cut short")),
        "can't be read as an Excel spreadsheet",
      ],
    ])("%s gets a 400 and writes nothing", async (_name, file, message) => {
      mockCommittees([ROCHESTER_17_1]);

      const response = await importFiles({ weightedTable: file });

      expect(response.status).toBe(400);
      const { error } = await parseJsonResponse<{ error: string }>(response);
      expect(error).toContain(message);
      if (message.startsWith("Missing")) {
        expect(error).toContain('must have the columns "LTED" and "Weighted Vote"');
      }
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(auditCreateMock).not.toHaveBeenCalled();
    });
  });

  describe("matching rows to committees", () => {
    it("skips a row that fits several committees when nothing settles which", async () => {
      mockCommittees([ROCHESTER_17_1, BRIGHTON_17_1]);

      expect(
        await importOk({ weightedTable: weightedFile([["17001", 120.5]]) }),
      ).toEqual({
        success: true,
        matched: 0,
        skipped: [{ reason: "ambiguous", count: 1, rows: [{ row: 2, lted: "17001" }] }],
      });
      expect(executeRawMock).not.toHaveBeenCalled();
    });

    it("uses the LTED matrix to pick the committee", async () => {
      mockCommittees([ROCHESTER_17_1, BRIGHTON_17_1]);

      expect(
        await importOk({
          weightedTable: weightedFile([["17001", 128.5]]),
          ltedMatrix: matrixFile([["17001", "080"]]),
        }),
      ).toEqual({ success: true, matched: 1, skipped: [] });
      expect(executeRawMock).toHaveBeenCalledTimes(2);
      expect(executeRawValues(0)).toEqual([[1], ["128.5"]]);
    });

    it.each([
      ["text", "000007"],
      ["a number, which drops the zeros", 7],
    ])("matches ward 000 as %s to the committee with no district", async (_kind, lted) => {
      const committee = {
        ...BRIGHTON_17_1,
        legDistrict: -1,
        electionDistrict: 7,
      };
      mockCommittees([committee]);
      queryRawMock.mockResolvedValue([
        { ...committee, oldWeight: null, newWeight: "12.5" },
      ]);

      expect(
        await importOk({ weightedTable: weightedFile([[lted, 12.5]]) }),
      ).toEqual({ success: true, matched: 1, skipped: [] });
      expect(executeRawValues(0)).toEqual([[BRIGHTON_17_1.id], ["12.5"]]);
      expect(auditCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            beforeValue: {
              weights: [
                expect.objectContaining({ committee: "BRIGHTON ED 7" }),
              ],
            },
          }) as unknown,
        }),
      );
    });

    it("doesn't guess the ward of short text, or read a fraction as an ED", async () => {
      mockCommittees([
        { ...BRIGHTON_17_1, legDistrict: -1, electionDistrict: 7 },
      ]);
      const body = await importOk({
        weightedTable: weightedFile([["007", 5], [7.5, 5], [-7, 5]]),
      });
      expect(body).toMatchObject({
        matched: 0,
        skipped: [{ reason: "unreadableLted", count: 3 }],
      });
    });

    it("uses the LTED matrix to pick between towns without districts", async () => {
      mockCommittees([
        { ...ROCHESTER_17_1, legDistrict: -1 },
        { ...BRIGHTON_17_1, legDistrict: -1 },
      ]);

      expect(
        await importOk({
          weightedTable: weightedFile([["000001", 9]]),
          ltedMatrix: sheetFile(
            [
              ["LTED", "town", "ward", "district"],
              ["000001", "080", "000", "001"],
            ],
            "NEW_LTED_Matrix",
          ),
        }),
      ).toEqual({ success: true, matched: 1, skipped: [] });
      expect(executeRawValues(0)).toEqual([[ROCHESTER_17_1.id], ["9"]]);
    });

    it("uses the crosswalk when it has one town for the LD/ED", async () => {
      mockCommittees([ROCHESTER_17_1, BRIGHTON_17_1]);
      prismaMock.ltedDistrictCrosswalk.findMany.mockResolvedValue([
        { cityTown: "ROCHESTER", legDistrict: 17, electionDistrict: 1 },
      ] as LtedDistrictCrosswalk[]); // only the selected columns

      expect(
        await importOk({ weightedTable: weightedFile([["17001", 99]]) }),
      ).toEqual({ success: true, matched: 1, skipped: [] });
      expect(executeRawValues(0)).toEqual([[1], ["99"]]);
    });

    it("skips an LTED the matrix maps to two towns", async () => {
      mockCommittees([ROCHESTER_17_1, BRIGHTON_17_1]);

      const body = await importOk({
        weightedTable: weightedFile([["17001", 50]]),
        ltedMatrix: matrixFile([["17001", "080"], ["17001", "025"]]),
      });
      expect(body.matched).toBe(0);
      expect(body.skipped).toMatchObject([{ reason: "ambiguous", count: 1 }]);
      expect(executeRawMock).not.toHaveBeenCalled();
    });
  });

  describe("weights and skipped rows", () => {
    it("writes committees and seats in one transaction, and the last of repeated rows wins", async () => {
      mockCommittees([ROCHESTER_17_1, ROCHESTER_17_2, ROCHESTER_18_1]);

      const body = await importOk({
        weightedTable: weightedFile([
          ["17001", 100],
          ["17002", 0],
          ["18001", 30],
          ["18001", " 12.5 "],
        ]),
      });

      expect(body).toEqual({
        success: true,
        matched: 3,
        skipped: [{ reason: "repeated", count: 1, rows: [{ row: 4, lted: "18001" }] }],
      });
      expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
      expect(executeRawMock).toHaveBeenCalledTimes(2);
      // Per seat: seats get the committee's value, not a share of it.
      expect(executeRawValues(0)).toEqual([[1, 2, 3], ["100", "0", "12.5"]]);
      expect(executeRawValues(1)).toEqual([[1, 2, 3], ["100", "0", "12.5"]]);
    });

    it.each([
      ["blank", "", "blankWeight"],
      ["only spaces", "   ", "blankWeight"],
      ["text", "n/a", "unreadableWeight"],
      ["negative", -4, "unreadableWeight"],
      ["not finite", "Infinity", "unreadableWeight"],
      ["hexadecimal", "0x10", "unreadableWeight"],
      ["with a thousands comma", "1,234", "unreadableWeight"],
      ["too long to store", "9".repeat(400), "unreadableWeight"],
      ["too large to store", 1e40, "unreadableWeight"],
    ])("skips and reports a weight that is %s", async (_name, weight, reason) => {
      mockCommittees([ROCHESTER_17_1, ROCHESTER_17_2]);

      const body = await importOk({
        weightedTable: weightedFile([["17001", weight], ["17002", 8]]),
      });

      expect(body).toEqual({
        success: true,
        matched: 1,
        skipped: [{ reason, count: 1, rows: [{ row: 2, lted: "17001" }] }],
      });
      expect(executeRawValues(0)).toEqual([[2], ["8"]]);
    });

    it("keeps an earlier row's weight when a repeat of it is blank", async () => {
      mockCommittees([ROCHESTER_17_1]);

      const body = await importOk({
        weightedTable: weightedFile([["17001", 7], ["17001", ""]]),
      });

      expect(body.skipped).toMatchObject([{ reason: "blankWeight", count: 1 }]);
      expect(executeRawValues(0)).toEqual([[1], ["7"]]);
    });

    it("doesn't take a blank Weighted Vote from another weight column", async () => {
      mockCommittees([ROCHESTER_17_1]);

      const body = await importOk({
        weightedTable: sheetFile([
          ["LTED", "Weighted Vote", "Weight"],
          ["17001", null, 999],
        ]),
      });

      expect(body.matched).toBe(0);
      expect(body.skipped).toMatchObject([{ reason: "blankWeight", count: 1 }]);
    });

    it("reports an Excel error in the weight column as unreadable, not blank", async () => {
      mockCommittees([ROCHESTER_17_1]);

      const body = await importOk({
        weightedTable: weightedFile([["17001", { t: "e", v: 0x2a, w: "#N/A" }]]),
      });

      expect(body.skipped).toEqual([
        { reason: "unreadableWeight", count: 1, rows: [{ row: 2, lted: "17001" }] },
      ]);
    });

    it("skips an LTED too long to be a district instead of failing the import", async () => {
      mockCommittees([ROCHESTER_17_1]);

      const body = await importOk({
        weightedTable: weightedFile([["5855551234567", 4], ["17001", 5]]),
      });

      expect(body.matched).toBe(1);
      expect(body.skipped).toEqual([
        { reason: "unreadableLted", count: 1, rows: [{ row: 2, lted: "5855551234567" }] },
      ]);
    });

    it("accepts headers with spaces around them", async () => {
      mockCommittees([ROCHESTER_17_1]);

      const body = await importOk({
        weightedTable: sheetFile([["LTED ", " Weighted Vote "], ["17001", 5]]),
      });

      expect(body).toEqual({ success: true, matched: 1, skipped: [] });
      expect(executeRawValues(0)).toEqual([[1], ["5"]]);
    });

    it("reads columns whose header has Excel's accounting style, which pads its text", async () => {
      mockCommittees([ROCHESTER_17_1]);
      const z = '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)';

      const body = await importOk({
        weightedTable: sheetFile([
          [{ t: "s", v: "LTED", z }, { t: "s", v: "Weighted Vote", z }],
          [{ t: "n", v: 17001, z }, { t: "n", v: 5.5, z }],
        ]),
      });

      expect(body).toEqual({ success: true, matched: 1, skipped: [] });
      expect(executeRawValues(0)).toEqual([[1], ["5.5"]]);
    });

    it("reports unreadable LTEDs, and counts a subtotal row as having no committee", async () => {
      mockCommittees([ROCHESTER_17_1]);

      const body = await importOk({
        weightedTable: weightedFile([
          ["17001", 5],
          [4199, ""],
          ["Total", 90],
          ["", 3],
        ]),
      });

      expect(body.skipped).toEqual([
        {
          reason: "unreadableLted",
          count: 2,
          rows: [{ row: 4, lted: "Total" }, { row: 5, lted: "" }],
        },
        { reason: "noCommittee", count: 1, rows: [{ row: 3, lted: "4199" }] },
      ]);
    });

    it("counts every skipped row but lists only the first ones", async () => {
      mockCommittees([]);
      const count = SKIPPED_ROWS_LISTED + 5;

      const body = await importOk({
        weightedTable: weightedFile(
          Array.from({ length: count }, (_, i) => [String(17001 + i), 1]),
        ),
      });

      expect(body.skipped[0]?.count).toBe(count);
      expect(body.skipped[0]?.rows).toHaveLength(SKIPPED_ROWS_LISTED);
    });
  });

  describe("audit row", () => {
    it("records old and new weights of changed committees, and the counts", async () => {
      mockCommittees([ROCHESTER_17_1, ROCHESTER_17_2]);
      queryRawMock.mockResolvedValue([
        { ...ROCHESTER_17_1, oldWeight: "42", newWeight: "100" },
      ]);
      // Row counts affected by the committee update, then the seat update.
      executeRawMock.mockResolvedValueOnce(2).mockResolvedValueOnce(8);

      await importOk({
        weightedTable: weightedFile([["17001", 100], ["17002", 80], ["99001", 10]]),
      });

      expect(auditCreateMock).toHaveBeenCalledTimes(1);
      const committee = { committeeListId: 1, committee: "ROCHESTER LD 17 ED 1" };
      expect(getMockCallArgs(auditCreateMock)[0]).toMatchObject({
        data: {
          userId: "test-user-id",
          userRole: PrivilegeLevel.Admin,
          action: "WEIGHTED_TABLE_IMPORTED",
          entityType: "CommitteeList",
          beforeValue: { weights: [{ ...committee, ltedWeight: "42" }] },
          afterValue: {
            rowsProcessed: 3,
            matched: 2,
            committeesUpdated: 2,
            committeesChanged: 1,
            seatsUpdated: 8,
            skipped: { noCommittee: 1, blankWeight: 0 },
            weights: [{ ...committee, ltedWeight: "100" }],
          },
          metadata: {
            importType: "weightedTable",
            termId: "term-default-2024-2026",
            usedLtedMatrix: false,
          },
        },
      });
    });

    it("isn't written when the weights can't be saved", async () => {
      mockCommittees([ROCHESTER_17_1]);
      executeRawMock.mockRejectedValueOnce(new Error("connection reset"));

      const response = await importFiles({
        weightedTable: weightedFile([["17001", 100]]),
      });

      expect(response.status).toBe(500);
      expect(auditCreateMock).not.toHaveBeenCalled();
    });

    it("fails the import when it can't be written", async () => {
      mockCommittees([ROCHESTER_17_1]);
      auditCreateMock.mockRejectedValueOnce(new Error("connection reset"));

      const response = await importFiles({
        weightedTable: weightedFile([["17001", 100]]),
      });

      expect(response.status).toBe(500);
    });
  });
});
