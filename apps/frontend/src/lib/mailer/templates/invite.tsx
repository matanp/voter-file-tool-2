import * as React from "react";
import { PRODUCT_NAME } from "../../branding";
import { formatInstantDateTime } from "../../dateUtils";
import { openInviteWhere } from "../../invites/validity";
import { defineTemplate } from "./defineTemplate";

type InviteEmailProps = {
  inviterName: string;
  inviteUrl: string;
  toAddress: string;
  customMessage: string | null;
  /** Already formatted, with its time zone. */
  expires: string;
};

const UNNAMED_INVITER = "An administrator";

const inviterOrDefault = (name: string | null | undefined) =>
  name?.trim() ? name.trim() : UNNAMED_INVITER;

const intro = ({ inviterName }: InviteEmailProps) =>
  `${inviterName} invited you to use ${PRODUCT_NAME}.`;
const signIn = ({ toAddress, expires }: InviteEmailProps) =>
  `Sign in with this email address, ${toAddress}. The link expires on ${expires}.`;
const footer = ({ inviterName }: InviteEmailProps) =>
  `You got this email because ${inviterName} invited you. If you weren't expecting it, you can ignore it.`;

const paragraph = { margin: "0 0 16px", fontSize: 16, lineHeight: "24px" };

function InviteEmail(props: InviteEmailProps) {
  const { inviteUrl, customMessage } = props;
  return (
    <html lang="en">
      {/* eslint-disable-next-line @next/next/no-head-element -- an email, not a page */}
      <head>
        <meta httpEquiv="Content-Type" content="text/html; charset=UTF-8" />
      </head>
      <body
        style={{
          margin: 0,
          padding: 24,
          backgroundColor: "#ffffff",
          color: "#0f172a",
          fontFamily: "Arial, Helvetica, sans-serif",
        }}
      >
        <div style={{ maxWidth: 560, margin: "0 auto" }}>
          <p style={paragraph}>{intro(props)}</p>
          {customMessage ? (
            <p
              style={{
                ...paragraph,
                paddingLeft: 12,
                borderLeft: "3px solid #cbd5e1",
                whiteSpace: "pre-line",
              }}
            >
              {customMessage}
            </p>
          ) : null}
          <p style={paragraph}>
            <a
              href={inviteUrl}
              style={{
                display: "inline-block",
                padding: "12px 20px",
                borderRadius: 6,
                backgroundColor: "#0f172a",
                color: "#ffffff",
                textDecoration: "none",
              }}
            >
              Accept the invite
            </a>
          </p>
          <p style={paragraph}>Or open this link in your browser:</p>
          <p style={{ ...paragraph, wordBreak: "break-all" }}>
            <a href={inviteUrl}>{inviteUrl}</a>
          </p>
          <p style={paragraph}>{signIn(props)}</p>
          <p style={{ margin: 0, fontSize: 13, color: "#64748b" }}>
            {footer(props)}
          </p>
        </div>
      </body>
    </html>
  );
}

const inviteText = (props: InviteEmailProps) =>
  [
    intro(props),
    props.customMessage,
    `Accept the invite:\n${props.inviteUrl}`,
    signIn(props),
    footer(props),
  ]
    .filter(Boolean)
    .join("\n\n");

export const inviteTemplate = defineTemplate({
  targetType: "Invite",
  subject: ({ inviterName }: { inviterName: string | null | undefined }) =>
    `${inviterOrDefault(inviterName)} invited you to ${PRODUCT_NAME}`,
  load: async ({ prisma, appUrl, timeZone }, inviteId) => {
    const invite = await prisma.invite.findFirst({
      where: { id: inviteId, ...openInviteWhere() },
      select: {
        email: true,
        token: true,
        customMessage: true,
        expiresAt: true,
        createdBy: true,
      },
    });
    if (!invite) return null;
    const inviter = await prisma.user.findUnique({
      where: { id: invite.createdBy },
      select: { name: true },
    });
    const customMessage = invite.customMessage?.trim();
    return {
      inviterName: inviterOrDefault(inviter?.name),
      inviteUrl: new URL(`/auth/invite/${invite.token}`, appUrl).toString(),
      toAddress: invite.email,
      customMessage: customMessage ? customMessage : null,
      expires: formatInstantDateTime(invite.expiresAt, timeZone),
    };
  },
  Component: InviteEmail,
  text: inviteText,
});
