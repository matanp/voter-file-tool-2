import { readFileSync } from "node:fs";
import path from "node:path";
import {
  findAreaOutlines,
  layOutInviteMap,
  type Area,
} from "~/app/auth/invite/[token]/inviteAreaMapModel";
import { parseBoundaryFile } from "~/lib/boundaries/boundaryFile";

const file = parseBoundaryFile(
  JSON.parse(
    readFileSync(
      path.join(process.cwd(), "public/boundaries/monroe-2024-01-31.json"),
      "utf8",
    ),
  ),
);
const SIZES = [
  ["desktop", { width: 510, height: 260 }],
  ["phone", { width: 356, height: 200 }],
] as const;

const wholeTown = (cityTown: string): Area => ({
  id: cityTown,
  cityTown,
  legDistrict: null,
});
const layOut = (areas: Area[], size: { width: number; height: number }) =>
  layOutInviteMap(file, findAreaOutlines(file, areas)!, size);

const towns = Object.keys(file.towns).map(wholeTown);
const single: Area[][] = [
  ...towns.map((t) => [t]),
  ...Object.keys(file.areas).map((key) => {
    const [cityTown, ld] = key.split("|") as [string, string];
    return [{ id: key, cityTown, legDistrict: Number(ld) }];
  }),
];
const THIN: Area = { id: "thin", cityTown: "ROCHESTER", legDistrict: 4 };
const withThin = towns.map((t) => [t, THIN]);
const pairs = towns.flatMap((a, i) => towns.slice(i + 1).map((b) => [a, b]));

describe.each(SIZES)("layOutInviteMap at %s size", (_, size) => {
  it("names the person's own towns, in view and clear of rings and other names", () => {
    const problems: string[] = [];
    for (const areas of [...single, ...pairs, ...withThin]) {
      const map = layOut(areas, size);
      const say = (what: string) =>
        problems.push(`${areas.map((a) => a.id).join(" + ")}: ${what}`);
      for (const { cityTown } of areas) {
        if (!map.names.some((n) => n.town === cityTown)) say(`no ${cityTown}`);
      }
      map.names.forEach((n, i) => {
        if (
          n.x - n.halfWidth < map.left ||
          n.x + n.halfWidth > map.left + map.width ||
          n.y < map.top ||
          n.y > map.top + map.height
        ) {
          say(`${n.town} is cut off`);
        }
        for (const ring of map.rings) {
          if (
            Math.abs(n.x - ring.x) < n.halfWidth &&
            Math.abs(n.y - ring.y) < ring.r
          ) {
            say(`${n.town} is on a ring`);
          }
        }
        for (const other of map.names.slice(i + 1)) {
          if (
            Math.abs(n.x - other.x) < n.halfWidth + other.halfWidth &&
            Math.abs(n.y - other.y) < 13.9 * map.unit
          ) {
            say(`${n.town} overlaps ${other.town}`);
          }
        }
      });
    }
    expect(problems).toEqual([]);
  });

  it("fits the areas with room around them, and at least 15 km", () => {
    for (const areas of [...single, ...pairs, ...withThin]) {
      const { left, top, width, height } = layOut(areas, size);
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(15_000 - 1);
      for (const { outline } of findAreaOutlines(file, areas)!) {
        const [l, t, r, b] = outline.b;
        expect(l).toBeGreaterThan(left);
        expect(t).toBeGreaterThan(top);
        expect(r).toBeLessThan(left + width);
        expect(b).toBeLessThan(top + height);
      }
    }
  });

  it("rings only Rochester LD 4 when an area is shown alone", () => {
    const ringed = single.flatMap((areas) =>
      layOut(areas, size).rings.map((r) => r.id),
    );
    expect(ringed).toEqual(["ROCHESTER|4"]);
  });
});
