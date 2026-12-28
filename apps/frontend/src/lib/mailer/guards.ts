import { EmailStatus, type PrismaClient } from "@prisma/client";
import type { TemplateId } from "./templates";

/**
 * Decides whether an address may be emailed; null means no opinion. The first guard
 * with an opinion wins, so an "allow" only overrides the guards after it.
 */
export type SendGuard = (email: {
  to: string;
  template: TemplateId;
  targetId: string;
  prisma: PrismaClient;
}) => Promise<"allow" | { reason: string } | null>;

/** Emailing such an address again hurts the whole domain's reputation. */
export const bouncedOrComplainedGuard: SendGuard = async ({ to, prisma }) => {
  const earlier = await prisma.emailLog.findFirst({
    where: {
      toAddress: to,
      status: { in: [EmailStatus.BOUNCED, EmailStatus.COMPLAINED] },
    },
    select: { id: true, status: true },
  });
  return earlier && { reason: `earlier ${earlier.status} (${earlier.id})` };
};
