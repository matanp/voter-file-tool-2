import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getPresignedUploadUrl } from "~/lib/s3Utils";
import { withPrivilege } from "../lib/withPrivilege";
import { PrivilegeLevel } from "@prisma/client";
import type { Session } from "next-auth";
import {
  VOTER_FILE_UPLOAD_PREFIX,
  sanitizeForS3Key,
} from "@voter-file-tool/shared-validators";
import { z } from "zod";
import { readJson } from "~/app/api/lib/routeErrors";

const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500MB limit for voter files

// Valid voter file content types
const VALID_VOTER_FILE_CONTENT_TYPES = [
  "text/plain",
  "text/csv",
  "application/vnd.ms-excel", // What Windows calls a .csv file once Excel is installed
] as const;

// Each field is checked below, so a missing one gets its own 400 message.
const uploadRequestSchema = z.object({
  fileName: z.string().optional(),
  fileSize: z.number().optional(),
  contentType: z.string().optional(),
});

/**
 * Validates that the provided content type is valid for voter files
 */
function isValidVoterFileContentType(
  contentType: string,
): contentType is (typeof VALID_VOTER_FILE_CONTENT_TYPES)[number] {
  return VALID_VOTER_FILE_CONTENT_TYPES.includes(
    contentType as (typeof VALID_VOTER_FILE_CONTENT_TYPES)[number],
  );
}

async function getVoterFileUploadUrlHandler(
  req: NextRequest,
  _session: Session,
) {
  const { fileName, fileSize, contentType } = await readJson(
    req,
    uploadRequestSchema,
  );

  // Validate required fields
  if (!fileName || !contentType || fileSize === undefined) {
    return NextResponse.json(
      {
        error:
          "Missing required fields: fileName, contentType, and fileSize are required",
      },
      { status: 400 },
    );
  }

  // Validate file extension
  if (!/\.(txt|csv)$/i.test(fileName)) {
    return NextResponse.json(
      { error: "Only .txt and .csv files are allowed for voter file uploads" },
      { status: 400 },
    );
  }

  // Validate content type
  if (!isValidVoterFileContentType(contentType)) {
    return NextResponse.json(
      {
        error: "Invalid content type. Only text and CSV files are allowed",
        allowedTypes: VALID_VOTER_FILE_CONTENT_TYPES,
        providedType: contentType,
      },
      { status: 400 },
    );
  }

  // Validate file size
  if (fileSize > MAX_FILE_SIZE) {
    return NextResponse.json(
      { error: "File too large (max 500MB)" },
      { status: 400 },
    );
  }

  // Generate unique key to avoid conflicts
  const timestamp = Date.now();
  const sanitizedFileName = sanitizeForS3Key(fileName);
  const fileKey = `${VOTER_FILE_UPLOAD_PREFIX}${timestamp}-${sanitizedFileName}`;

  // Get presigned URL with validated content type
  const uploadUrl = await getPresignedUploadUrl(fileKey, contentType);

  return NextResponse.json({ uploadUrl, fileKey });
}

// Export the authenticated handler - only admins can upload voter files
export const POST = withPrivilege(
  PrivilegeLevel.Admin,
  getVoterFileUploadUrlHandler,
);
