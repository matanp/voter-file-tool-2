import { inviteTemplate } from "./invite";

/** Every email the app can send. The key is stored in `EmailLog.templateId`. */
export const templates = {
  invite: inviteTemplate,
};

export type TemplateId = keyof typeof templates;

export type SubjectPropsOf<T extends TemplateId> = Parameters<
  (typeof templates)[T]["subject"]
>[0];

export const isTemplateId = (id: string): id is TemplateId =>
  Object.hasOwn(templates, id);
