import React, { Suspense } from "react";

import { getServerSession } from "~/lib/serverSession";
import { getActiveTerm } from "~/app/api/lib/committeeValidation";
import { CommitteeWorkspace } from "./workspace/CommitteeWorkspace";
import { CommitteeWorkspaceSkeleton } from "./workspace/CommitteeWorkspaceSkeleton";
import { loadWorkspaceSeed } from "./workspace/loadWorkspaceSeed";
import { parseWorkspaceUrlState } from "./workspace/workspaceUrlState";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The committees workspace with its first view's data: waits for the grid, and
 * streams the first committee's detail after it.
 */
const SeededCommitteeWorkspace = async ({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) => {
  const [session, activeTerm, params] = await Promise.all([
    getServerSession(),
    getActiveTerm(),
    searchParams,
  ]);
  const seed = await loadWorkspaceSeed({
    user: session?.user,
    termId: activeTerm.id,
    hasMap: Boolean(activeTerm.boundaryFile),
    url: parseWorkspaceUrlState({
      get: (name) => [params[name]].flat()[0] ?? null,
    }),
  });
  return (
    <CommitteeWorkspace
      termLabel={activeTerm.label}
      boundaryFile={activeTerm.boundaryFile}
      seed={seed}
    />
  );
};

const CommitteesPage = ({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) => (
  <Suspense fallback={<CommitteeWorkspaceSkeleton />}>
    <SeededCommitteeWorkspace searchParams={searchParams} />
  </Suspense>
);

export default CommitteesPage;
