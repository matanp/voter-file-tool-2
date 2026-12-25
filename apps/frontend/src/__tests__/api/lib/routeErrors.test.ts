import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import * as Sentry from "@sentry/nextjs";
import { z } from "zod";
import {
  DataIntegrityError,
  NoActiveTermError,
} from "@voter-file-tool/shared-prisma";
import {
  HttpError,
  readJson,
  routeLabel,
  routeErrorResponse,
} from "~/app/api/lib/routeErrors";
import { withPublic } from "~/app/api/lib/withPrivilege";

const req = new NextRequest("http://localhost/api/example", { method: "POST" });

function prismaError(code: string) {
  return new Prisma.PrismaClientKnownRequestError("boom", {
    code,
    clientVersion: "5.0.0",
  });
}

async function reply(error: unknown) {
  const response = routeErrorResponse(error, req);
  return { status: response.status, body: (await response.json()) as unknown };
}

describe("routeErrorResponse", () => {
  beforeEach(() => {
    jest.mocked(Sentry.captureException).mockClear();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("answers an HttpError with its status, message and extra fields", async () => {
    await expect(
      reply(new HttpError(403, "Not yours", { reason: "scope" })),
    ).resolves.toEqual({
      status: 403,
      body: { error: "Not yours", reason: "scope" },
    });
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it("answers a ZodError with a 422 and fieldErrors", async () => {
    const parsed = z.object({ name: z.string() }).safeParse({ name: 1 });
    if (parsed.success) throw new Error("expected a parse failure");
    const { status, body } = await reply(parsed.error);
    expect(status).toBe(422);
    expect(body).toEqual({
      error: "Invalid request data",
      fieldErrors: { name: [expect.any(String)] },
    });
  });

  it("answers a ZodError from another copy of zod with a 422 and fieldErrors", async () => {
    // In the built app, shared-validators loads its own copy of zod.
    let otherZod: typeof z | undefined;
    jest.isolateModules(() => {
      otherZod = jest.requireActual<{ z: typeof z }>("zod").z;
    });
    const parsed = otherZod!.object({ name: otherZod!.string() }).safeParse({});
    if (parsed.success) throw new Error("expected a parse failure");
    expect(otherZod!.ZodError).not.toBe(z.ZodError);

    const { status, body } = await reply(parsed.error);
    expect(status).toBe(422);
    expect(body).toEqual({
      error: "Invalid request data",
      fieldErrors: { name: ["Invalid input: expected string, received undefined"] },
    });
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it("answers an error that is only named ZodError with a 500", async () => {
    const error = new Error("boom");
    error.name = "ZodError";
    expect((await reply(error)).status).toBe(500);
  });

  it("answers NoActiveTermError with a 409", async () => {
    const { status, body } = await reply(new NoActiveTermError());
    expect(status).toBe(409);
    expect(body).toEqual({ error: expect.stringMatching(/No active committee term/) });
  });

  it("answers DataIntegrityError with a 409 and reports it", async () => {
    const { status, body } = await reply(
      new DataIntegrityError("Data integrity error: two on seat 1"),
    );
    expect(status).toBe(409);
    expect(body).toEqual({ error: "Data integrity error: two on seat 1" });
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it("maps Prisma P2002 to 409 and P2025 to 404, and logs both", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await reply(prismaError("P2002"))).status).toBe(409);
    expect((await reply(prismaError("P2025"))).status).toBe(404);
    expect(warn.mock.calls.map(([text]) => text as string)).toEqual([
      "[POST /api/example] Prisma P2002",
      "[POST /api/example] Prisma P2025",
    ]);
    warn.mockRestore();
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it("reports anything else and answers a 500 without its message", async () => {
    const { status, body } = await reply(new Error("secret detail"));
    expect(status).toBe(500);
    expect(body).toEqual({ error: "Internal server error" });
    expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error), {
      tags: { route: "POST /api/example" },
    });
  });
});

describe("readJson", () => {
  const schema = z.object({ id: z.number() });

  it("returns the parsed body", async () => {
    const request = new NextRequest("http://localhost/api/x", {
      method: "POST",
      body: JSON.stringify({ id: 3 }),
    });
    await expect(readJson(request, schema)).resolves.toEqual({ id: 3 });
  });

  it("throws a 400 HttpError for a body that isn't JSON", async () => {
    const request = {
      json: () => Promise.reject(new SyntaxError("Unexpected token")),
    } as unknown as Request;
    await expect(readJson(request, schema)).rejects.toMatchObject({
      status: 400,
    });
  });

  it("throws a ZodError for a body that fails the schema", async () => {
    const request = new NextRequest("http://localhost/api/x", {
      method: "POST",
      body: JSON.stringify({ id: "3" }),
    });
    await expect(readJson(request, schema)).rejects.toBeInstanceOf(z.ZodError);
  });

  it("parses `emptyBody` when the request has no body", async () => {
    const request = {
      json: () => Promise.reject(new SyntaxError("Unexpected end of JSON")),
    } as unknown as Request;
    await expect(
      readJson(request, schema, { emptyBody: { id: 7 } }),
    ).resolves.toEqual({ id: 7 });
  });
});

describe("routeLabel", () => {
  it("replaces ids and tokens in the path and drops the query", () => {
    expect(
      routeLabel({
        method: "POST",
        url: "http://localhost/api/auth/invite/ab12cd34/apply?x=1",
      }),
    ).toBe("POST /api/auth/invite/[id]/apply");
    expect(
      routeLabel({ method: "GET", url: "http://localhost/api/reports/42" }),
    ).toBe("GET /api/reports/[id]");
  });
});

describe("route wrappers", () => {
  it("turn a thrown error into the mapped reply", async () => {
    const handler = withPublic(async (): Promise<NextResponse> => {
      throw new HttpError(404, "Gone");
    });
    const response = await handler(req);
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "Gone" });
  });
});
