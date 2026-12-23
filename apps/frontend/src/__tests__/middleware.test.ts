/** @jest-environment node */
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config, middleware } from "~/middleware";

// jest.setup replaces next/server with a partial mock.
jest.mock("next/server", () => jest.requireActual<object>("next/server"));

const matches = (url: string) =>
  unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });

describe("telemetry proxy middleware", () => {
  it.each(["/ingest/e/?ip=0", "/ingest/s/", "/monitoring?o=1&p=2"])(
    "runs on %s",
    (url) => expect(matches(url)).toBe(true),
  );

  it.each(["/", "/committees", "/api/auth/session", "/auth/invite/x"])(
    "doesn't run on %s",
    (url) => expect(matches(url)).toBe(false),
  );

  it("forwards the request without cookies or Referer", () => {
    const response = middleware(
      new NextRequest("https://site.test/ingest/e/", {
        headers: {
          cookie: "authjs.session-token=s3cret",
          referer: "https://site.test/auth/invite/abc",
          "content-type": "text/plain",
        },
      }),
    );
    // Next forwards only the headers named here.
    const forwarded = response.headers
      .get("x-middleware-override-headers")
      ?.split(",");
    expect(forwarded).toEqual(["content-type"]);
  });
});
