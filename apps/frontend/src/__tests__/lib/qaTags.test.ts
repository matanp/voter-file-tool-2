import type { CaptureResult } from "posthog-js";
import { QA_TAGS_STORAGE_KEY, addQaTags, resolveQaTags } from "~/lib/qaTags";

const storage = () => window.sessionStorage;

function event(properties: Record<string, unknown> = {}): CaptureResult {
  return { uuid: "e1", event: "$pageview", properties } as CaptureResult;
}

describe("resolveQaTags", () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    window.sessionStorage.clear();
    warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it("tags a ?qa_agent tab and saves the tag for the tab", () => {
    expect(resolveQaTags("?qa_agent=1", storage())).toEqual({ qa_agent: true });
    expect(storage().getItem(QA_TAGS_STORAGE_KEY)).toBe(
      JSON.stringify({ qa_agent: true }),
    );
  });

  it("does not tag ordinary visits", () => {
    expect(resolveQaTags("?q=smith", storage())).toEqual({});
    expect(storage().getItem(QA_TAGS_STORAGE_KEY)).toBeNull();
  });

  it("tags a tab with a ?qa_run id", () => {
    expect(
      resolveQaTags("?qa_agent=1&qa_run=pilot-us01-sonnet-d", storage()),
    ).toEqual({ qa_agent: true, qa_run: "pilot-us01-sonnet-d" });
  });

  it("treats a valid qa_run alone as agent traffic", () => {
    const id = "a".repeat(64);
    expect(resolveQaTags(`?qa_run=${id}`, storage())).toEqual({
      qa_agent: true,
      qa_run: id,
    });
  });

  it.each([
    ["empty", ""],
    ["too long", "a".repeat(65)],
    ["spaced", "run 1"],
    ["dotted", "sonnet-4.5"],
    ["markup", "<script>"],
  ])("drops a qa_run id that is %s, still tags, and warns", (_label, value) => {
    expect(
      resolveQaTags(`?qa_run=${encodeURIComponent(value)}`, storage()),
    ).toEqual({ qa_agent: true });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("keeps the tab's tags on later loads without params", () => {
    resolveQaTags("?qa_agent=1&qa_run=run-a", storage());
    expect(resolveQaTags("?town=X", storage())).toEqual({
      qa_agent: true,
      qa_run: "run-a",
    });
  });

  it("replaces the tab's tags when it is opened for a new run", () => {
    resolveQaTags("?qa_run=run-a", storage());
    expect(resolveQaTags("?qa_run=run-b", storage())).toEqual({
      qa_agent: true,
      qa_run: "run-b",
    });
  });

  it("doesn't keep an older run's id when the new id is invalid", () => {
    resolveQaTags("?qa_run=run-a", storage());
    expect(resolveQaTags("?qa_run=pilot.us02", storage())).toEqual({
      qa_agent: true,
    });
    expect(resolveQaTags("", storage())).toEqual({ qa_agent: true });
  });

  it("tags from the URL alone when storage is unavailable", () => {
    expect(resolveQaTags("?qa_run=run-a", null)).toEqual({
      qa_agent: true,
      qa_run: "run-a",
    });
  });

  it.each([
    ["corrupt", "{not json"],
    ["null", "null"],
    ["a string", '"x"'],
    ["untagged", '{"qa_run":"run-a"}'],
  ])("ignores a saved value that is %s", (_label, saved) => {
    storage().setItem(QA_TAGS_STORAGE_KEY, saved);
    expect(resolveQaTags("", storage())).toEqual({});
  });

  it("keeps only known, valid fields from the saved value", () => {
    storage().setItem(
      QA_TAGS_STORAGE_KEY,
      JSON.stringify({ qa_agent: true, qa_run: "bad id", distinct_id: "x" }),
    );
    expect(resolveQaTags("", storage())).toEqual({ qa_agent: true });
  });
});

describe("addQaTags", () => {
  it("stamps the tags onto events, keeping their own properties", () => {
    const tagged = addQaTags({ qa_agent: true, qa_run: "run-a" })(
      event({ $pathname: "/committees" }),
    );
    expect(tagged?.properties).toEqual({
      $pathname: "/committees",
      qa_agent: true,
      qa_run: "run-a",
    });
  });

  it("leaves events from untagged tabs alone, and passes null through", () => {
    expect(addQaTags({})(event({ a: 1 }))?.properties).toEqual({ a: 1 });
    expect(addQaTags({ qa_agent: true })(null)).toBeNull();
  });
});
