import { PageAccessDenied } from "~/components/ui/PageAccessDenied";

/** Server-rendered denial UI for admin pages gated on actual session privilege. */
export default function AdminPageAccessDenied() {
  return (
    <PageAccessDenied>
      This page is for Admins. If you think you should have access, ask an
      Admin.
    </PageAccessDenied>
  );
}
