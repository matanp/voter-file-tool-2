import {
  ApiError,
  fetchApi,
  isNoAnswer,
  NetworkError,
  parseApiResponse,
  readableErrorMessage,
  RequestTimeoutError,
} from "~/lib/apiError";

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: "",
    headers: new Headers({ "content-type": "application/json" }),
    body: {},
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe("parseApiResponse", () => {
  it("returns the JSON of a 2xx reply", async () => {
    await expect(
      parseApiResponse(jsonResponse(200, { a: 1 })),
    ).resolves.toEqual({
      a: 1,
    });
  });

  it("throws an ApiError with the reply's status and body", async () => {
    const error: unknown = await parseApiResponse(
      jsonResponse(409, { error: "Already exists", reason: "dup" }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 409,
      message: "Already exists",
      body: { error: "Already exists", reason: "dup" },
    });
  });

  it.each([
    { error: { code: "413", message: "Request Entity Too Large" } }, // Vercel's shape
    { message: 5 },
  ])("drops an error that isn't text: %j", async (body) => {
    const error: unknown = await parseApiResponse(
      jsonResponse(413, body),
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({
      status: 413,
      message: "Request failed with status 413",
      body: {},
    });
    expect(readableErrorMessage(error, "X")).toBe("X");
  });
});

describe("isNoAnswer", () => {
  const failure = (request: Promise<unknown>) =>
    request.then(
      () => undefined,
      (e: unknown) => e,
    );
  const vercel = { error: { code: "X", message: "Y" } };

  it.each([
    ["a timeout", new RequestTimeoutError(), true],
    ["a dropped connection", new NetworkError(new TypeError("x")), true],
    ["a bug in our code", new TypeError("x"), false],
  ])("for %s", (_, error, expected) => {
    expect(isNoAnswer(error)).toBe(expected);
  });

  it.each([
    [504, vercel, true],
    [502, vercel, true],
    [500, vercel, true],
    [500, { error: "Internal server error" }, false],
    [403, { error: "Not yours" }, false],
    [413, vercel, false],
  ])("for a %i reply with %j", async (status, body, expected) => {
    const error = await failure(parseApiResponse(jsonResponse(status, body)));
    expect(isNoAnswer(error)).toBe(expected);
  });

  it("for a reply that breaks off partway", async () => {
    const reply = {
      ...jsonResponse(200, null),
      headers: new Headers({ "content-type": "application/json" }),
      json: () => Promise.reject(new TypeError("network error")),
    } as unknown as Response;
    expect(isNoAnswer(await failure(parseApiResponse(reply)))).toBe(true);
  });
});

describe("fetchApi", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("rejects with a NetworkError when the server can't be reached", async () => {
    globalThis.fetch = jest
      .fn()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(fetchApi("/api/x")).rejects.toBeInstanceOf(NetworkError);
  });

  it("passes an abort through unchanged", async () => {
    const abort = new DOMException("Aborted", "AbortError");
    globalThis.fetch = jest.fn().mockRejectedValue(abort);
    await expect(fetchApi("/api/x")).rejects.toBe(abort);
  });
});

describe("readableErrorMessage", () => {
  const api = (status: number, body?: Record<string, unknown>) =>
    new ApiError(status, String(body?.error ?? ""), body);

  it("shows a 4xx reply's own error", () => {
    expect(
      readableErrorMessage(api(409, { error: "That term already exists." })),
    ).toBe("That term already exists.");
  });

  it("prefers the first field message on a 422", () => {
    expect(
      readableErrorMessage(
        api(422, {
          error: "Invalid request data",
          fieldErrors: { label: ["Label is required"] },
        }),
      ),
    ).toBe("Label is required");
  });

  it("uses the fallback for a 500, a server code or a bare 422", () => {
    expect(
      readableErrorMessage(api(500, { error: "Internal server error" }), "X"),
    ).toBe("X");
    expect(readableErrorMessage(api(422, { error: "INELIGIBLE" }), "X")).toBe(
      "X",
    );
    expect(
      readableErrorMessage(api(422, { error: "Invalid request data" }), "X"),
    ).toBe("X");
    expect(readableErrorMessage(api(404), "X")).toBe("X");
  });

  it("explains sign-in and permission failures", () => {
    expect(readableErrorMessage(api(401, { error: "Please log in" }))).toMatch(
      /Sign in again/,
    );
    expect(
      readableErrorMessage(api(403, { error: "Not your committee" })),
    ).toBe("Not your committee");
    expect(readableErrorMessage(api(403))).toBe(
      "You don't have permission to do that.",
    );
  });

  it("explains timeouts and dropped connections", () => {
    expect(readableErrorMessage(new RequestTimeoutError())).toMatch(/too long/);
    expect(
      readableErrorMessage(new NetworkError(new TypeError("Failed to fetch"))),
    ).toMatch(/connection/);
  });

  it("doesn't blame the connection for a TypeError in our own code", () => {
    expect(readableErrorMessage(new TypeError("x is undefined"), "X")).toBe(
      "X",
    );
  });

  it("never shows the text of an unexpected error", () => {
    expect(readableErrorMessage(new Error("Unexpected token < in JSON"))).toBe(
      "Please try again.",
    );
  });
});
