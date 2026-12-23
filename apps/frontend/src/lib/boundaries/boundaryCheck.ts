import type { PrismaClient } from "@prisma/client";
import { type AuditActor, logAuditEventOrThrow } from "~/lib/auditLog";
import {
  addressFinder,
  type AddressPoints,
  type Position,
} from "~/lib/boundaries/addressPoints";
import type { BoundaryFile } from "~/lib/boundaries/boundaryFile";

/** Share of all voters whose address must be found, or the voter check proves little. */
export const MIN_PLACED = 0.9;
/** Share of the placed voters who must be inside the ED on their record. */
export const MIN_INSIDE = 0.99;

type Committee = {
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
};

/** EDs are LTED codes, lowest first. */
export type CommitteeComparison = {
  /** In the term, not in the file. */
  missing: number[];
  /** In the file, not in the term. */
  extra: number[];
  /** In both, under different towns. */
  wrongTown: number[];
};

/** Voters who share an address and an ED. */
export type VoterGroup = {
  houseNum: number | null;
  street: string | null;
  zipCode: string | null;
  L_T: string | null;
  electionDistrict: number | null;
  voters: number;
};

export type VoterCheck = {
  voters: number;
  /** Voters whose address was found and whose record names an ED. */
  placed: number;
  /** Placed voters inside the ED on their record. */
  inside: number;
  /** Placed voters by the LTED code on their record, lowest code first. */
  eds: Array<{ code: number; placed: number; outside: number }>;
};

export type BoundaryCheck = {
  committees: CommitteeComparison;
  voters: VoterCheck;
  /** Why the file can't be used for the term. Empty means it passed. */
  problems: string[];
};

export function compareCommittees(
  file: BoundaryFile,
  committees: Committee[],
): CommitteeComparison {
  const inTerm = new Set<number>();
  const missing = new Set<number>();
  const wrongTown = new Set<number>();
  for (const { cityTown, legDistrict, electionDistrict } of committees) {
    const code = legDistrict * 1000 + electionDistrict;
    inTerm.add(code);
    const ed = file.eds[code];
    if (!ed) missing.add(code);
    else if (ed.town !== cityTown) wrongTown.add(code);
  }
  const extra = Object.keys(file.eds)
    .map(Number)
    .filter((code) => !inTerm.has(code));
  const sorted = (codes: Iterable<number>) =>
    Array.from(codes).sort((a, b) => a - b);
  return {
    missing: sorted(missing),
    extra: sorted(extra),
    wrongTown: sorted(wrongTown),
  };
}

/** Corner points of each ring in an outline's path data, in the file's coordinates. */
function rings(path: string): Position[][] {
  return path
    .split("z")
    .filter(Boolean)
    .map((ring) => {
      let x = 0;
      let y = 0;
      return Array.from(ring.matchAll(/(-?\d+) (-?\d+)/g), ([, dx, dy]) => {
        x += Number(dx);
        y += Number(dy);
        return [x, y] as const;
      });
    });
}

/** Even-odd rule, as the map fills them, so a point in a hole is outside. */
function contains(outline: Position[][], [x, y]: Position): boolean {
  let inside = false;
  for (const ring of outline) {
    ring.forEach(([x1, y1], i) => {
      const [x2, y2] = ring[(i + 1) % ring.length]!;
      if (y1 > y !== y2 > y && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) {
        inside = !inside;
      }
    });
  }
  return inside;
}

export function checkVoters(
  file: BoundaryFile,
  addressPoints: AddressPoints,
  groups: VoterGroup[],
): VoterCheck {
  const findAddress = addressFinder(addressPoints);
  const [left, top] = file.origin;
  const outlines = new Map(
    Object.entries(file.eds).map(([code, { d }]) => [Number(code), rings(d)]),
  );
  const eds = new Map<
    number,
    { code: number; placed: number; outside: number }
  >();
  let voters = 0;
  let placed = 0;
  let inside = 0;

  for (const group of groups) {
    voters += group.voters;
    const { houseNum, street, zipCode, L_T, electionDistrict } = group;
    const code = Number(L_T) * 1000 + Number(electionDistrict);
    if (
      !houseNum ||
      !street ||
      !L_T ||
      !electionDistrict ||
      Number.isNaN(code)
    ) {
      continue;
    }
    const position = findAddress(houseNum, street, zipCode);
    if (!position) continue;

    placed += group.voters;
    const ed = eds.get(code) ?? { code, placed: 0, outside: 0 };
    eds.set(code, ed);
    ed.placed += group.voters;
    const outline = outlines.get(code);
    if (outline && contains(outline, [position[0] - left, top - position[1]])) {
      inside += group.voters;
    } else {
      ed.outside += group.voters;
    }
  }
  return {
    voters,
    placed,
    inside,
    eds: Array.from(eds.values()).sort((a, b) => a.code - b.code),
  };
}

function committeeProblems({
  missing,
  extra,
  wrongTown,
}: CommitteeComparison): string[] {
  const problems: string[] = [];
  if (missing.length > 0) {
    problems.push(
      `${missing.length} of the term's EDs aren't in the file: ${missing.join(", ")}`,
    );
  }
  if (extra.length > 0) {
    problems.push(
      `${extra.length} of the file's EDs aren't in the term: ${extra.join(", ")}`,
    );
  }
  if (wrongTown.length > 0) {
    problems.push(
      `${wrongTown.length} EDs are under another town: ${wrongTown.join(", ")}`,
    );
  }
  return problems;
}

function voterProblems({ voters, placed, inside }: VoterCheck): string[] {
  // Written so that no voters at all fails too.
  if (!(placed > 0 && placed >= voters * MIN_PLACED)) {
    return [
      `Only ${placed} of ${voters} voters could be placed; the check needs ${MIN_PLACED * 100}%`,
    ];
  }
  if (inside < placed * MIN_INSIDE) {
    return [
      `Only ${inside} of ${placed} placed voters are in the ED on their record; the check needs ${MIN_INSIDE * 100}%`,
    ];
  }
  return [];
}

const readCommittees = (
  db: Pick<PrismaClient, "committeeList">,
  termId: string,
) =>
  db.committeeList.findMany({
    where: { termId },
    select: { cityTown: true, legDistrict: true, electionDistrict: true },
  });

type CheckInput = {
  termId: string;
  file: BoundaryFile;
  addressPoints: AddressPoints;
};

/** Compares a boundary file with a term's committees and the voter file. Only reads. */
export async function checkBoundaryFile(
  db: Pick<PrismaClient, "committeeList" | "voterRecord">,
  { termId, file, addressPoints }: CheckInput,
): Promise<BoundaryCheck> {
  const committees = compareCommittees(file, await readCommittees(db, termId));
  const rows = await db.voterRecord.groupBy({
    by: ["houseNum", "street", "zipCode", "L_T", "electionDistrict"],
    _count: { _all: true },
  });
  const voters = checkVoters(
    file,
    addressPoints,
    rows.map(({ _count, ...group }) => ({ ...group, voters: _count._all })),
  );
  return {
    committees,
    voters,
    problems: [...committeeProblems(committees), ...voterProblems(voters)],
  };
}

/**
 * Runs the check and, if it passes, names the file on the term with an audit row in the same
 * transaction. `changed` is false when the check fails or the term already names the file.
 */
export async function applyBoundaryFile(
  prisma: PrismaClient,
  input: CheckInput & { fileName: string; actor: AuditActor },
): Promise<{ check: BoundaryCheck; changed: boolean }> {
  const { termId, file, fileName, actor } = input;
  const check = await checkBoundaryFile(prisma, input);
  if (check.problems.length > 0) return { check, changed: false };

  const changed = await prisma.$transaction(async (tx) => {
    // The lock also holds back new committees, which reference the term.
    await tx.$queryRaw`SELECT "id" FROM "CommitteeTerm" WHERE "id" = ${termId} FOR UPDATE`;
    const term = await tx.committeeTerm.findUniqueOrThrow({
      where: { id: termId },
      select: { label: true, boundaryFile: true },
    });
    const problems = committeeProblems(
      compareCommittees(file, await readCommittees(tx, termId)),
    );
    if (problems.length > 0) {
      throw new Error(
        `The term changed during the check. ${problems.join("; ")}`,
      );
    }
    if (term.boundaryFile === fileName) return false;

    await tx.committeeTerm.update({
      where: { id: termId },
      data: { boundaryFile: fileName },
    });
    const { voters, placed, inside } = check.voters;
    await logAuditEventOrThrow(tx, {
      actor,
      action: "TERM_UPDATED",
      entity: { type: "CommitteeTerm", id: termId },
      before: { label: term.label, boundaryFile: term.boundaryFile },
      after: { label: term.label, boundaryFile: fileName },
      metadata: { source: "boundary_check", voters, placed, inside },
    });
    return true;
  });
  return { check, changed };
}
