import type { EmailLog, PrismaClient } from "@prisma/client";
import { templates, type TemplateId } from "./templates";

export type EmailState = Pick<EmailLog, "status" | "errorMessage">;

/** Where each target's email stands, by target id. Targets with no email are left out. */
export async function getEmailStates(
  prisma: PrismaClient,
  template: TemplateId,
  targetIds: string[],
): Promise<Map<string, EmailState>> {
  const logs = await prisma.emailLog.findMany({
    where: {
      templateId: template,
      targetType: templates[template].targetType,
      targetId: { in: targetIds },
    },
    select: { targetId: true, status: true, errorMessage: true },
  });
  return new Map(
    logs.flatMap(({ targetId, ...state }) =>
      targetId === null ? [] : [[targetId, state]],
    ),
  );
}
