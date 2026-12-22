import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import { findActiveTerm } from "~/app/api/lib/committeeValidation";
import { getAdminPageAccess } from "~/lib/getAdminPageAccess";
import { EligibilityFlagsWorkspace } from "./EligibilityFlagsWorkspace";

export default async function EligibilityFlagsPage() {
  const access = await getAdminPageAccess();
  if (!access.ok) {
    return <AdminPageAccessDenied />;
  }

  const activeTerm = await findActiveTerm();

  return (
    <EligibilityFlagsWorkspace
      activeTermId={activeTerm?.id}
      activeTermLabel={activeTerm?.label}
    />
  );
}
