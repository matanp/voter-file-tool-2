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

const midSentence = (inviterName: string) =>
  inviterName === UNNAMED_INVITER ? "an administrator" : inviterName;

const headline = (inviterName: string) =>
  `${inviterName} invited you to ${PRODUCT_NAME}`;
const messageLabel = ({ inviterName }: InviteEmailProps) =>
  `Message from ${midSentence(inviterName)}`;
const SIGN_IN = "Sign in with the Google account for";
const expiry = ({ expires }: InviteEmailProps) =>
  `The link expires on ${expires}.`;
const footer = ({ inviterName }: InviteEmailProps) =>
  `You got this email because ${midSentence(inviterName)} invited you. If you weren't expecting it, you can ignore it.`;

const INK = "#09090b";
const MUTED = "#52525b";
const PAGE = "#f4f4f5";
/** Darker than the app's green: white text on that is under the 4.5:1 contrast minimum. */
const GREEN = "#15803d";

// Set on every cell with text, because some mail clients don't pass the body's
// font and color down into tables.
const cellText = {
  color: INK,
  fontFamily:
    "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif",
};

function LayoutTable(props: React.ComponentProps<"table">) {
  return (
    <table role="presentation" cellPadding={0} cellSpacing={0} {...props} />
  );
}

/** `<br>` rather than `white-space`, which classic Outlook ignores. */
function Lines({ text }: { text: string }) {
  return text.split(/\r\n|\r|\n/).map((line, index) => (
    <React.Fragment key={index}>
      {index > 0 ? <br /> : null}
      {line}
    </React.Fragment>
  ));
}

function InviteEmail(props: InviteEmailProps) {
  const { inviterName, inviteUrl, toAddress, customMessage } = props;
  return (
    <html lang="en">
      {/* eslint-disable-next-line @next/next/no-head-element -- an email, not a page */}
      <head>
        <meta httpEquiv="Content-Type" content="text/html; charset=UTF-8" />
        <meta name="viewport" content="width=device-width" />
        <title>{headline(inviterName)}</title>
      </head>
      <body style={{ margin: 0, padding: 0, backgroundColor: PAGE }}>
        <LayoutTable width="100%" style={{ backgroundColor: PAGE }}>
          <tbody>
            <tr>
              <td align="center" style={{ padding: "32px 12px" }}>
                <LayoutTable
                  width="100%"
                  style={{ maxWidth: 520, textAlign: "left" }}
                >
                  <tbody>
                    <tr>
                      <td style={{ padding: "0 4px 16px" }}>
                        <Brand />
                      </td>
                    </tr>
                    <tr>
                      <td
                        style={{
                          ...cellText,
                          padding: "32px 28px",
                          border: "1px solid #e4e4e7",
                          borderRadius: 12,
                          backgroundColor: "#ffffff",
                          wordBreak: "break-word",
                        }}
                      >
                        <h1
                          style={{
                            margin: "0 0 24px",
                            fontSize: 24,
                            lineHeight: "31px",
                            fontWeight: 600,
                            letterSpacing: "-0.01em",
                          }}
                        >
                          {headline(inviterName)}
                        </h1>
                        {customMessage ? (
                          <Message
                            label={messageLabel(props)}
                            text={customMessage}
                          />
                        ) : null}
                        <AcceptButton href={inviteUrl} />
                        <p
                          style={{
                            margin: 0,
                            fontSize: 14,
                            lineHeight: "21px",
                            color: MUTED,
                          }}
                        >
                          {SIGN_IN}{" "}
                          <strong style={{ color: INK }}>{toAddress}</strong>.
                          <br />
                          {expiry(props)}
                        </p>
                      </td>
                    </tr>
                    <tr>
                      <td
                        style={{
                          ...cellText,
                          padding: "20px 4px 0",
                          fontSize: 13,
                          lineHeight: "20px",
                          color: MUTED,
                          wordBreak: "break-word",
                        }}
                      >
                        <p style={{ margin: "0 0 12px" }}>
                          Button not working? Open this link:
                          <br />
                          <a
                            href={inviteUrl}
                            style={{ color: GREEN, wordBreak: "break-all" }}
                          >
                            {inviteUrl}
                          </a>
                        </p>
                        <p style={{ margin: 0 }}>{footer(props)}</p>
                      </td>
                    </tr>
                  </tbody>
                </LayoutTable>
              </td>
            </tr>
          </tbody>
        </LayoutTable>
      </body>
    </html>
  );
}

function Brand() {
  return (
    <LayoutTable>
      <tbody>
        <tr>
          <td
            aria-hidden="true"
            width={32}
            height={32}
            align="center"
            style={{
              ...cellText,
              borderRadius: 8,
              backgroundColor: GREEN,
              color: "#ffffff",
              fontSize: 14,
              fontWeight: 700,
            }}
          >
            OS
          </td>
          <td
            style={{
              ...cellText,
              paddingLeft: 10,
              fontSize: 15,
              fontWeight: 600,
            }}
          >
            {PRODUCT_NAME}
          </td>
        </tr>
      </tbody>
    </LayoutTable>
  );
}

function Message({ label, text }: { label: string; text: string }) {
  return (
    <LayoutTable width="100%" style={{ margin: "0 0 24px" }}>
      <tbody>
        <tr>
          <td
            style={{
              ...cellText,
              padding: "14px 16px",
              borderRadius: 8,
              backgroundColor: "#f8fafc",
              fontSize: 16,
              lineHeight: "24px",
            }}
          >
            <div style={{ fontSize: 13, lineHeight: "20px", color: MUTED }}>
              {label}
            </div>
            <Lines text={text} />
          </td>
        </tr>
      </tbody>
    </LayoutTable>
  );
}

function AcceptButton({ href }: { href: string }) {
  return (
    <LayoutTable style={{ margin: "0 0 24px" }}>
      <tbody>
        <tr>
          {/* The color is on the cell because classic Outlook ignores the link's side padding. */}
          <td style={{ ...cellText, borderRadius: 8, backgroundColor: GREEN }}>
            <a
              href={href}
              style={{
                display: "inline-block",
                padding: "13px 24px",
                fontSize: 16,
                lineHeight: "22px",
                fontWeight: 600,
                color: "#ffffff",
                textDecoration: "none",
              }}
            >
              Accept the invite
            </a>
          </td>
        </tr>
      </tbody>
    </LayoutTable>
  );
}

const inviteText = (props: InviteEmailProps) =>
  [
    `${headline(props.inviterName)}.`,
    props.customMessage && `${messageLabel(props)}:\n${props.customMessage}`,
    `Accept the invite:\n${props.inviteUrl}`,
    `${SIGN_IN} ${props.toAddress}.\n${expiry(props)}`,
    footer(props),
  ]
    .filter(Boolean)
    .join("\n\n");

export const inviteTemplate = defineTemplate({
  targetType: "Invite",
  subject: ({ inviterName }: { inviterName: string | null | undefined }) =>
    headline(inviterOrDefault(inviterName)),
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
