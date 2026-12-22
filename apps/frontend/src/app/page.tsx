import { PrivilegeLevel } from "@prisma/client";
import { redirect } from "next/navigation";
import { getServerSession } from "~/lib/serverSession";
import { findValidUnusedInvite } from "~/lib/applyPendingInvite";
import { SignedOutHero } from "~/components/home/SignedOutHero";
import { HomeToday } from "~/components/home/HomeToday";
import { loadHomeSummary } from "~/components/home/loadHomeSummary";
import { homeGreeting } from "~/components/home/greeting";

export const dynamic = "force-dynamic";

/**
 * `/`: a short hero for signed-out visitors; for everyone else, a "today" page
 * scoped by their actual privilege (a Leader's committees, an Admin's county).
 */
export default async function HomePage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = (await searchParams) ?? {};
  const skipInviteClaim = params.skipInviteClaim != null;
  const session = await getServerSession();
  const user = session?.user;
  const privilegeLevel = user?.privilegeLevel;

  if (
    !skipInviteClaim &&
    user?.email &&
    privilegeLevel === PrivilegeLevel.ReadAccess
  ) {
    const invite = await findValidUnusedInvite(user.email);
    if (invite) {
      redirect(`/auth/invite/${encodeURIComponent(invite.token)}`);
    }
  }

  if (!user?.id) {
    return <SignedOutHero />;
  }

  const summary = await loadHomeSummary(
    user.id,
    privilegeLevel ?? PrivilegeLevel.ReadAccess,
  );
  return <HomeToday greeting={homeGreeting(user.name)} summary={summary} />;
}
