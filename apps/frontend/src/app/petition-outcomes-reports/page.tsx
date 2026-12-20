import { PrivilegeLevel } from "@prisma/client";
import { reportDeepLinkPage } from "~/components/reports/reportDeepLinkPage";

// Petition results are Admin-only (leader-petition-visibility/01).
export default reportDeepLinkPage(
  "petitionOutcomesReport",
  PrivilegeLevel.Admin,
);
