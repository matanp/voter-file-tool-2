import { readFileSync } from "node:fs";
import path from "node:path";
import {
  loadBoundaryFile,
  parseBoundaryFile,
  type BoundaryFile,
} from "~/lib/boundaries/boundaryFile";
import { NetworkError } from "~/lib/apiError";
import { TOWN_CODE_TO_CITY } from "~/lib/lted/monroeTownCodes";
import small from "~/__tests__/fixtures/boundaries/small.json";

const FILE_NAME = "monroe-2024-01-31.json";

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

/** The small fixture after `change`, which may break it. */
function changed(change: (file: BoundaryFile) => void): unknown {
  const file = JSON.parse(JSON.stringify(small)) as BoundaryFile;
  change(file);
  return file;
}

const reply = (status: number, contentType: string, body: unknown) =>
  ({
    ok: status < 400,
    status,
    statusText: "",
    headers: new Headers({ "content-type": contentType }),
    body: {},
    json: () =>
      typeof body === "string"
        ? Promise.reject(new SyntaxError("Unexpected token"))
        : Promise.resolve(body),
  }) as unknown as Response;

describe("parseBoundaryFile", () => {
  it("accepts the test fixture", () => {
    expect(parseBoundaryFile(small)).toEqual(small);
  });

  it.each<[string, (file: BoundaryFile) => void, RegExp]>([
    ["no neighbors", (f) => Reflect.deleteProperty(f, "neighbors"), /neighbors/],
    ["another coordinate system", (f) => Object.assign(f, { crs: "EPSG:4326" }), /crs/],
    ["a broken outline", (f) => (f.eds["1001"]!.d = "M0 0l1000"), /eds\.1001\.d/],
    ["no EDs", (f) => Object.assign(f, { eds: {}, towns: {}, areas: {}, neighbors: [] }), /no EDs/],
    ["a missing town outline", (f) => delete f.towns.GREECE, /Town outlines/],
    ["a missing area outline", (f) => delete f.areas["ROCHESTER|2"], /Area outlines/],
    ["an ED that is its own neighbor", (f) => f.neighbors.push([1001, 1001]), /out of order/],
    ["a pair in both directions", (f) => f.neighbors.push([1002, 1001]), /out of order/],
    ["a repeated pair", (f) => f.neighbors.push([1001, 1002]), /listed twice/],
    ["an unknown neighbor", (f) => f.neighbors.push([1001, 9999]), /aren't both EDs/],
  ])("rejects a file with %s", (_name, change, message) => {
    expect(() => parseBoundaryFile(changed(change))).toThrow(message);
  });

  it.each([null, "text", []])("rejects %j", (raw) => {
    expect(() => parseBoundaryFile(raw)).toThrow("Not a valid boundary file");
  });
});

describe("loadBoundaryFile", () => {
  const originalFetch = global.fetch;
  const fetchMock = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });
  afterAll(() => {
    global.fetch = originalFetch;
  });

  it("loads the named file", async () => {
    fetchMock.mockResolvedValue(reply(200, "application/json", small));
    await expect(loadBoundaryFile(FILE_NAME)).resolves.toEqual(small);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/boundaries/${FILE_NAME}`);
  });

  it("rejects when the file is missing", async () => {
    fetchMock.mockResolvedValue(reply(404, "text/html", "<html>"));
    await expect(loadBoundaryFile(FILE_NAME)).rejects.toMatchObject({
      name: "ApiError",
      status: 404,
    });
  });

  it("rejects when the reply isn't JSON", async () => {
    fetchMock.mockResolvedValue(reply(200, "application/json", "{"));
    await expect(loadBoundaryFile(FILE_NAME)).rejects.toThrow();
    fetchMock.mockResolvedValue(reply(200, "text/html", "<html>"));
    await expect(loadBoundaryFile(FILE_NAME)).rejects.toThrow();
  });

  it("rejects when the file is malformed", async () => {
    fetchMock.mockResolvedValue(reply(200, "application/json", { eds: {} }));
    await expect(loadBoundaryFile(FILE_NAME)).rejects.toThrow(
      "Not a valid boundary file",
    );
  });

  it("rejects when the server can't be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(loadBoundaryFile(FILE_NAME)).rejects.toBeInstanceOf(NetworkError);
  });
});

describe(FILE_NAME, () => {
  const file = parseBoundaryFile(
    readJson(path.join(process.cwd(), "public/boundaries", FILE_NAME)),
  );

  it("has the county's 659 EDs and 32 areas", () => {
    expect(Object.keys(file.eds)).toHaveLength(659);
    expect(Object.keys(file.areas)).toHaveLength(32);
  });

  it("spells towns the way committees do", () => {
    expect(Object.keys(file.towns).sort()).toEqual(
      Object.values(TOWN_CODE_TO_CITY).sort(),
    );
  });
});
