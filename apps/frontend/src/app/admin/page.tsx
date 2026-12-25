import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import { getAdminPageAccess } from "~/lib/getAdminPageAccess";
import { AdminHome } from "./AdminHome";
import { loadAdminHome } from "./loadAdminHome";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const access = await getAdminPageAccess();
  if (!access.ok) {
    return <AdminPageAccessDenied />;
  }
  return <AdminHome home={await loadAdminHome()} />;
}
