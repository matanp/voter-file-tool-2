import { type NextRequest, NextResponse } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { loadScopedReportFormData } from "~/lib/loadScopedReportFormData";

/**
 * GET /api/reports/formOptions: the places the signed-in user can pick in the
 * Generate report drawer (`ScopedReportFormData`). Scoped by their actual
 * privilege; POST /api/generateReport checks the submitted scope again.
 */
export const GET = withPrivilege(
  PrivilegeLevel.Leader,
  async (_req: NextRequest, session) => {
    try {
      return NextResponse.json(
        await loadScopedReportFormData({
          id: session.user.id,
          privilegeLevel:
            session.user.privilegeLevel ?? PrivilegeLevel.ReadAccess,
        }),
      );
    } catch (error) {
      console.error("Error loading report form options:", error);
      return NextResponse.json(
        { error: "Internal Server Error" },
        { status: 500 },
      );
    }
  },
);
