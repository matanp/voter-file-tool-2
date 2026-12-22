import { Readable } from "node:stream";
import type { Client } from "pg";
import { UnsupportedPostgresError, loadStatewideVoters } from "../loadStatewideVoters";

describe("loadStatewideVoters", () => {
  it("refuses Postgres 15 before running anything else", async () => {
    const query = jest.fn().mockResolvedValue({ rows: [{ version: 150013 }] });
    await expect(
      loadStatewideVoters({ query } as unknown as Client, {
        source: Readable.from([]),
        snapshotDate: "2025-06-30",
        sourceFile: "synthetic.zip",
      }),
    ).rejects.toBeInstanceOf(UnsupportedPostgresError);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
