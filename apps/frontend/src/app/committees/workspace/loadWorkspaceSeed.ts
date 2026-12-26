/**
 * Server side of the committees workspace's first view: the grid, and the
 * detail of the committee the workspace will select. Uses the same loaders as
 * the API routes, so the same Leader scope and Admin-only PII rules apply.
 *
 * The grid is awaited. The detail is a promise the page streams, so it never
 * delays the grid. A failed query is reported and left out of the seed; the
 * client then loads from the API, which shows the error and Retry.
 */
import * as Sentry from "@sentry/nextjs";
import { PrivilegeLevel } from "@prisma/client";

import { loadCommitteeDetail } from "~/app/api/lib/committeeDetail";
import { loadCommitteeGrid } from "~/app/api/lib/committeeGrid";
import { hasPrivilegeFor } from "~/lib/utils";
import type { CommitteeDetailResponse } from "~/lib/validations/committee";
import {
  committeeToOpen,
  EMPTY_GRID_FILTERS,
  filterRollups,
  scopedUrlFilters,
} from "./gridModel";
import type { CommitteeWorkspaceSeed } from "./workspaceSeed";
import type { WorkspaceUrlState } from "./workspaceUrlState";

function report(error: unknown, part: "grid" | "detail") {
  Sentry.captureException(error, { tags: { route: "committees/seed", part } });
  console.error(`[committees/seed] ${part}`, error);
}

export async function loadWorkspaceSeed({
  user,
  termId,
  hasMap,
  url,
}: {
  /** The session's user: actual privilege, never the acting one. */
  user: { id?: string; privilegeLevel?: PrivilegeLevel | null } | undefined;
  termId: string;
  /** Whether the term has a boundary file, without which there is no map view. */
  hasMap: boolean;
  url: WorkspaceUrlState;
}): Promise<CommitteeWorkspaceSeed | null> {
  const userId = user?.id;
  const privilegeLevel = user?.privilegeLevel;
  // The API routes' gate (`withPrivilege(Leader)`); the client shows their refusal.
  if (!userId || !privilegeLevel) return null;
  if (!hasPrivilegeFor(privilegeLevel, PrivilegeLevel.Leader)) return null;

  const loadDetail = (
    committeeListId: number,
  ): Promise<CommitteeDetailResponse | null> =>
    loadCommitteeDetail({ committeeListId, userId, privilegeLevel, termId }).then(
      (result) => (result.status === "ok" ? result.detail : null),
      (error: unknown) => {
        report(error, "detail");
        return null;
      },
    );

  // A committee in the URL is almost always the one selected, so its detail
  // doesn't wait for the grid.
  const urlDetail =
    url.committeeId !== null ? loadDetail(url.committeeId) : null;

  let grid;
  try {
    grid = await loadCommitteeGrid({ userId, privilegeLevel, termId });
  } catch (error) {
    report(error, "grid");
    return null;
  }
  const { rollups, summary, filters } = grid;

  // The workspace's own first selection on desktop. A Developer acting as a
  // Leader gets the List instead of the map, and its first detail from the API.
  const visible = filterRollups(
    rollups,
    {
      ...EMPTY_GRID_FILTERS,
      ...scopedUrlFilters(url, filters),
      onlyPending: url.onlyPending,
    },
    url.committeeId,
  );
  const { chosen, byDefault } = committeeToOpen({
    committeeId: url.committeeId,
    committeeUnreadable: url.committeeUnreadable,
    onMap:
      hasMap &&
      url.view === "map" &&
      hasPrivilegeFor(privilegeLevel, PrivilegeLevel.Admin),
    rollups,
    visible,
  });
  const selected = chosen ?? byDefault;

  return {
    grid: { rollups, summary, filters },
    detail: selected
      ? {
          committeeListId: selected.committeeListId,
          response:
            urlDetail !== null && selected.committeeListId === url.committeeId
              ? urlDetail
              : loadDetail(selected.committeeListId),
        }
      : null,
  };
}
