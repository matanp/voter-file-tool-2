/**
 * The first view's data, sent with the page so it needs no API call:
 * `loadWorkspaceSeed` (server) builds it and `CommitteeWorkspace` starts from it.
 */
import type {
  CommitteeDetailResponse,
  EdRollup,
  RosterFilters,
  RosterSummary,
} from "~/lib/validations/committee";

export type SeededGrid = {
  rollups: EdRollup[];
  summary: RosterSummary;
  filters: RosterFilters;
};

export type SeededDetail = {
  committeeListId: number;
  /**
   * Streams in after the grid, so a slow detail query doesn't hold the grid
   * up. Null when the query failed; the client then asks the endpoint.
   */
  response: Promise<CommitteeDetailResponse | null>;
};

export type CommitteeWorkspaceSeed = {
  grid: SeededGrid;
  /** The committee the first view selects; null when no committee is visible. */
  detail: SeededDetail | null;
};

/**
 * `seed`'s detail with a response that never rejects: if the connection drops
 * mid-stream the promise rejects, and that should mean "ask the endpoint" too.
 * (`new Promise` because the streamed value is React's own thenable, whose
 * `then` returns nothing.)
 */
export function settledDetail(detail: SeededDetail): SeededDetail {
  return {
    committeeListId: detail.committeeListId,
    response: new Promise((resolve) => {
      detail.response.then(resolve, () => resolve(null));
    }),
  };
}
