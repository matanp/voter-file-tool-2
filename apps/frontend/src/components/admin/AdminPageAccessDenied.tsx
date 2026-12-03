import { ADMIN_ONLY_MESSAGE, PageAccessDenied } from "~/components/ui/PageAccessDenied";

/** Server-rendered denial UI for admin pages gated on actual session privilege. */
export default function AdminPageAccessDenied() {
  return (
    <PageAccessDenied>{ADMIN_ONLY_MESSAGE}</PageAccessDenied>
  );
}
