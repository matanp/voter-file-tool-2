import prisma from "~/lib/prisma";
import { prismaMock } from "../utils/mocks";
import { takeEscapedWrites } from "../utils/transactionGuard";

const where = { isActive: true };
const data = { isActive: false };

describe("the ~/lib/prisma mock's transaction guard", () => {
  it.each<[string, () => unknown]>([
    [
      "committeeTerm.updateMany",
      () => prisma.committeeTerm.updateMany({ where, data }),
    ],
    ["report.deleteMany", () => prisma.report.deleteMany()],
    ["$executeRaw", () => prisma.$executeRaw`SELECT 1`],
    ["$queryRaw", () => prisma.$queryRaw`SELECT 1`],
    ["$transaction", () => prisma.$transaction(async () => undefined)],
  ])("refuses prisma.%s inside a transaction", async (call, write) => {
    await expect(
      prisma.$transaction(async () => {
        await Promise.resolve();
        await write();
      }),
    ).rejects.toThrow(`prisma.${call} was called inside a $transaction`);
    expect(takeEscapedWrites()).toEqual([call]);
  });

  it("records a write whose error the caller swallows", async () => {
    await prisma.$transaction(async () => {
      try {
        await prisma.committeeTerm.updateMany({ where, data });
      } catch {
        // As best-effort code does.
      }
    });
    expect(takeEscapedWrites()).toEqual(["committeeTerm.updateMany"]);
  });

  it("allows writes through tx, and reads through prisma", async () => {
    await prisma.$transaction(async (tx) => {
      await prisma.committeeTerm.findFirst({ where });
      await tx.committeeTerm.updateMany({ where, data });
    });
    expect(prismaMock.committeeTerm.updateMany).toHaveBeenCalledTimes(1);
  });

  it("allows writes before, after and alongside a transaction", async () => {
    let finish: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (finish = resolve));

    await prisma.committeeTerm.updateMany({ where, data });
    const running = prisma.$transaction(() => held);
    await prisma.committeeTerm.updateMany({ where, data });
    finish();
    await running;
    await prisma.committeeTerm.updateMany({ where, data });

    expect(prismaMock.committeeTerm.updateMany).toHaveBeenCalledTimes(3);
  });
});
