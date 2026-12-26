import type { PrismaClient } from "@prisma/client";
import { render } from "@react-email/render";
import type { ReactElement } from "react";

export type TemplateContext = {
  prisma: PrismaClient;
  appUrl: string;
  /** IANA zone for dates in the email. */
  timeZone: string;
};

export type EmailContent = { html: string; text: string };

export type EmailTemplate<SubjectProps> = {
  /** Stored in `EmailLog.targetType`. */
  targetType: string;
  subject: (props: SubjectProps) => string;
  /** Null when the target no longer wants this email. */
  content: (
    context: TemplateContext,
    targetId: string,
  ) => Promise<EmailContent | null>;
};

/**
 * Comments React adds for its own use, which differ between versions 18 (the report
 * server's) and 19. Text from props can't match: React escapes its `<`.
 */
const REACT_MARKER = /<!--.*?-->/g;

/**
 * `load` reads the props again for every attempt, because they are never stored.
 * An automatic retry must render the same bytes, or the provider refuses it: no
 * current time, and nothing that changes between attempts.
 */
export function defineTemplate<SubjectProps, Props extends object>({
  targetType,
  subject,
  load,
  Component,
  text,
}: {
  targetType: string;
  subject: (props: SubjectProps) => string;
  load: (context: TemplateContext, targetId: string) => Promise<Props | null>;
  Component: (props: Props) => ReactElement;
  text: (props: Props) => string;
}): EmailTemplate<SubjectProps> {
  return {
    targetType,
    subject,
    content: async (context, targetId) => {
      const props = await load(context, targetId);
      if (!props) return null;
      return {
        html: (await render(<Component {...props} />)).replace(
          REACT_MARKER,
          "",
        ),
        text: text(props),
      };
    },
  };
}
