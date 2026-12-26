import type { NextRequest } from "next/server";
import { GET } from "~/app/api/cron/email/route";
import { mailer } from "~/lib/appMailer";

jest.mock("~/lib/appMailer", () => ({
  mailer: { sweep: jest.fn(() => Promise.resolve({ tried: 2 })) },
}));
const sweep = jest.mocked(mailer).sweep;

const call = (authorization?: string) =>
  GET({
    method: "GET",
    url: "http://localhost/api/cron/email",
    headers: new Headers(authorization ? { authorization } : {}),
  } as unknown as NextRequest);

describe("GET /api/cron/email", () => {
  afterAll(() => {
    delete process.env.CRON_SECRET;
  });
  beforeEach(() => {
    sweep.mockClear();
    process.env.CRON_SECRET = "s3cret";
  });

  it("sends what is due, and stops before Vercel's 300-second limit", async () => {
    const before = Date.now();

    const response = await call("Bearer s3cret");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tried: 2 });
    const deadline = sweep.mock.calls[0]![0];
    expect(deadline).toBeGreaterThan(before);
    expect(deadline).toBeLessThan(Date.now() + 300_000);
  });

  it.each([undefined, "Bearer wrong", "s3cret", "Bearer "])(
    "refuses the authorization header %p",
    async (header) => {
      expect((await call(header)).status).toBe(401);
      expect(sweep).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, "Bearer undefined", "Bearer "])(
    "refuses %p when CRON_SECRET isn't set",
    async (header) => {
      delete process.env.CRON_SECRET;

      expect((await call(header)).status).toBe(500);
      expect(sweep).not.toHaveBeenCalled();
    },
  );
});
