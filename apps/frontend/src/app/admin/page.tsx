import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import { getAdminPageAccess } from "~/lib/getAdminPageAccess";
import { AdminHome } from "./AdminHome";
import { loadAdminHome } from "./loadAdminHome";

export const dynamic = "force-dynamic";
// When its cached count has expired, the page scans the whole voter table.
export const maxDuration = 60;

export default async function AdminPage() {
  const access = await getAdminPageAccess();
  if (!access.ok) {
    return <AdminPageAccessDenied />;
  }
  return <AdminHome home={await loadAdminHome()} renderedAt={Date.now()} />;
}
