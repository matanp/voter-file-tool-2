import { CommitteeWorkspaceSkeleton } from "./workspace/CommitteeWorkspaceSkeleton";

/** Shown at once on navigation to /committees while the server resolves the term and scope. */
export default function CommitteesLoading() {
  return <CommitteeWorkspaceSkeleton />;
}
