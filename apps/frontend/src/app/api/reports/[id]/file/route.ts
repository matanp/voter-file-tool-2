/**
 * GET /api/reports/[id]/file[?disposition=inline]: a 302 to a short-lived
 * presigned URL for a report's file. The /reports list links here rather
 * than carrying signed URLs, so a link never expires while the page is open,
 * and Download stays in the app (the R2 response says `attachment`).
 *
 * Who may read it is `findReportFile`'s rule, the list's: the user's own
 * finished reports and other people's public ones. Anything else is a 404,
 * so the route doesn't reveal that someone else's private report exists.
 */
import { type NextRequest, NextResponse } from "next/server";
import {
  withPrivilege,
  type SessionWithUser,
} from "~/app/api/lib/withPrivilege";
import { findReportFile } from "~/lib/reportsHub";
import {
  getPresignedReadUrl,
  ON_DEMAND_READ_URL_TTL_SECONDS,
} from "~/lib/s3Utils";
import { reportFileQuerySchema } from "~/lib/validations/reports";

type RouteContext = { params?: Promise<{ id: string }> };

/**
 * `attachment; filename="…"` with an ASCII fallback name and the full name
 * in `filename*`, so a title with "–" or "ñ" still makes a valid header.
 */
function contentDisposition(
  disposition: "attachment" | "inline",
  fileName: string,
): string {
  const name = fileName.replace(/["\\\r\n]/g, "");
  const ascii = name.replace(/[^\x20-\x7e]/g, "_");
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

async function getReportFileHandler(
  req: NextRequest,
  session: SessionWithUser,
  ...contextArgs: unknown[]
) {
  const params = (contextArgs[0] as RouteContext | undefined)?.params;
  if (!params) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const { id: reportId } = await params;

  const { disposition } = reportFileQuerySchema.parse({
    disposition: req.nextUrl.searchParams.get("disposition") ?? undefined,
  });

  const file = await findReportFile(session.user.id, reportId);
  if (!file) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const url = await getPresignedReadUrl(
    file.key,
    ON_DEMAND_READ_URL_TTL_SECONDS,
    {
      contentDisposition: contentDisposition(disposition, file.fileName),
      ...(file.contentType ? { contentType: file.contentType } : {}),
    },
  );
  return NextResponse.redirect(url, { status: 302 });
}

export const GET = withPrivilege("Authenticated", getReportFileHandler);
