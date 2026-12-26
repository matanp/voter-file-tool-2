/** @jest-environment node */
import type { PrismaClient } from "@prisma/client";
import * as React from "react";
import { defineTemplate } from "~/lib/mailer/templates/defineTemplate";

it("sends no markup that build tools or React added for themselves", async () => {
  const message = 'Hi <!-- x --> data-sentry-element="p"';
  const template = defineTemplate({
    targetType: "Test",
    subject: () => "Test",
    load: () => Promise.resolve({ message }),
    // As Sentry's plugin leaves it in a production build.
    Component: (props: { message: string }) => (
      <p data-sentry-component="Test" data-sentry-source-file="test.tsx">
        {props.message} {props.message}
      </p>
    ),
    text: (props) => props.message,
  });

  const content = await template.content(
    { prisma: {} as PrismaClient, appUrl: "", timeZone: "UTC" },
    "1",
  );

  const escaped = "Hi &lt;!-- x --&gt; data-sentry-element=&quot;p&quot;";
  expect(content?.html).toMatch(/<p>[^]*<\/p>$/);
  expect(content?.html).toContain(`<p>${escaped} ${escaped}</p>`);
});
