/**
 * Tests for withBackendCheck, the wrapper that runs a verifier (e.g. webhook HMAC)
 * before a route handler.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  BackendAuthError,
  withBackendCheck,
} from "~/app/api/lib/withPrivilege";

function request(): NextRequest {
  return new NextRequest("http://localhost/api/test", { method: "POST" });
}

describe("withBackendCheck", () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it("passes the verifier's result and the route context to the handler", async () => {
    const handler = jest.fn(async () => NextResponse.json({ ok: true }));
    const route = withBackendCheck(async () => "raw-body", handler);
    const req = request();

    const res = await route(req, { params: { id: "1" } });

    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledWith(req, "raw-body", { params: { id: "1" } });
  });

  it("returns 401 and skips the handler when the verifier throws BackendAuthError", async () => {
    const handler = jest.fn(async () => NextResponse.json({ ok: true }));
    const route = withBackendCheck(() => {
      throw new BackendAuthError("bad signature");
    }, handler);

    const res = await route(request());

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("returns 500 and skips the handler when the verifier fails unexpectedly", async () => {
    const handler = jest.fn(async () => NextResponse.json({ ok: true }));
    const route = withBackendCheck(async () => {
      throw new Error("db down");
    }, handler);

    const res = await route(request());

    expect(res.status).toBe(500);
    expect(handler).not.toHaveBeenCalled();
  });

  it("returns 500 when the handler throws", async () => {
    const route = withBackendCheck(
      async () => undefined,
      async () => {
        throw new Error("boom");
      },
    );

    const res = await route(request());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal server error" });
  });
});
