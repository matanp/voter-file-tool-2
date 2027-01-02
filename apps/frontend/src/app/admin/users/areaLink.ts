/**
 * Links that open the Users page for one area:
 *
 *   /admin/users?town=ROCHESTER&ld=17                 assign or invite a Leader there
 *   /admin/users?town=ROCHESTER&ld=17&invites=open    the open Leader invites for it
 *   /admin/users?tab=invites                          every invite
 */

import { hasLegDistrict } from "@voter-file-tool/shared-validators";
import { buildWorkspaceHref } from "~/app/committees/workspace/workspaceUrlState";
import { jurisdictionLabel } from "~/lib/invites/display";
import { parseDistrictChoice } from "./districtChoice";
import type { JurisdictionMeta } from "./page";

export type AreaLink = {
  cityTown: string;
  /** `null` when the link gave no usable district: never the whole town. */
  legDistrict: number | null;
};

export type AreaLinkRequest = {
  /** `null` when the link's town was missing or unknown. */
  area: AreaLink | null;
  /** What was wrong with the link, for the Admin to read. */
  problem: string | null;
  showOpenInvites: boolean;
};

type ReadableParams = Pick<URLSearchParams, "get">;

/** `null` when the URL names no area, which is the ordinary Users page. */
export function parseAreaLink(
  params: ReadableParams,
  { cityTowns, legDistrictsByCity }: JurisdictionMeta,
): AreaLinkRequest | null {
  const town = params.get("town")?.trim() ?? "";
  const ld = params.get("ld")?.trim() ?? "";
  if (town === "" && ld === "") return null;

  const showOpenInvites = params.get("invites") === "open";
  if (!cityTowns.includes(town)) {
    return {
      area: null,
      problem:
        town === ""
          ? "The link doesn't name a city or town, so nothing is filled in."
          : `“${town}” has no committees in the active term, so nothing is filled in.`,
      showOpenInvites,
    };
  }

  // `null` is "All districts", which only a person may pick.
  const legDistrict = parseDistrictChoice(ld) ?? null;
  const townDistricts = legDistrictsByCity[town] ?? [];
  if (legDistrict === null || !townDistricts.includes(legDistrict)) {
    return {
      area: { cityTown: town, legDistrict: null },
      problem:
        townDistricts.length === 0
          ? `${town} has no legislative districts. Pick “All districts” in the form to give the whole town.`
          : ld === ""
            ? "The link doesn't name a legislative district. Pick one in the form, or “All districts” for the whole town."
            : `“${ld}” isn't a legislative district in ${town}. Pick one in the form.`,
      showOpenInvites,
    };
  }

  return {
    area: { cityTown: town, legDistrict },
    problem: null,
    showOpenInvites,
  };
}

/** Whether any of these gives a Leader the link's area; with no district in the link, any part of the town counts. */
export function coversArea(
  jurisdictions: Array<{ cityTown: string; legDistrict: number | null }>,
  area: AreaLink,
): boolean {
  return jurisdictions.some(
    (j) =>
      j.cityTown === area.cityTown &&
      (area.legDistrict === null ||
        j.legDistrict === null ||
        j.legDistrict === area.legDistrict),
  );
}

/** The district picker's value for a link's area; "" asks for a district. */
export function areaDistrictChoice(area: AreaLink | null): string {
  return area?.legDistrict == null ? "" : String(area.legDistrict);
}

/** Opens the Users page on the list of invites. */
export const INVITES_HREF = "/admin/users?tab=invites";

/** Opens the Users page for one area; `openInvites` starts it on the area's open Leader invites. */
export function usersPageHref(
  area: { cityTown: string; legDistrict: number },
  { openInvites = false }: { openInvites?: boolean } = {},
): string {
  const params = new URLSearchParams({ town: area.cityTown });
  if (hasLegDistrict(area)) params.set("ld", String(area.legDistrict));
  if (openInvites) params.set("invites", "open");
  return `/admin/users?${params.toString()}`;
}

/** Opens Committees on one area; a `null` district opens the whole town. */
export function committeesHref(
  { cityTown, legDistrict }: { cityTown: string; legDistrict: number | null },
  { map = false }: { map?: boolean } = {},
): string {
  return buildWorkspaceHref("/committees", new URLSearchParams(), {
    town: cityTown,
    ld: legDistrict,
    view: map ? "map" : null,
  });
}

/** Names an area whose missing district means "not known", so it never says "all districts". */
export function areaName({ cityTown, legDistrict }: AreaLink): string {
  return legDistrict === null
    ? cityTown
    : jurisdictionLabel(cityTown, legDistrict);
}
