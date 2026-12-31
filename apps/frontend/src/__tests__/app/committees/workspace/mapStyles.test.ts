import type * as MapStyles from "~/app/committees/workspace/map/streets/mapStyles";

const CSS = ".maplibregl-map{position:relative}";
const originalFetch = global.fetch;
const fetchMock = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
// Only what `loadMapStyles` reads; jsdom has no `Response`.
const answer = (text: string, ok = true) =>
  ({ ok, text: () => Promise.resolve(text) }) as Response;
const added = () => [...document.head.querySelectorAll("style")].map((s) => s.textContent);

let loadMapStyles: typeof MapStyles.loadMapStyles;
beforeEach(() => {
  document.head.replaceChildren();
  fetchMock.mockReset().mockResolvedValue(answer(CSS));
  global.fetch = fetchMock;
  jest.isolateModules(() => {
    ({ loadMapStyles } = jest.requireActual<typeof MapStyles>(
      "~/app/committees/workspace/map/streets/mapStyles",
    ));
  });
});
afterAll(() => {
  global.fetch = originalFetch;
});

it("adds the stylesheet from the street files, once, in a download that can be cancelled", async () => {
  const { signal } = new AbortController();
  await loadMapStyles("https://streets.test/a", signal);
  await loadMapStyles("https://streets.test/a", signal);
  expect(fetchMock.mock.calls).toEqual([
    ["https://streets.test/a/maplibre-gl.css", { signal }],
  ]);
  expect(added()).toEqual([CSS]);
});

it.each([
  ["an error", () => Promise.resolve(answer(CSS, false))],
  ["a page in place of the file", () => Promise.resolve(answer("<!doctype html>"))],
  ["a failed download", () => Promise.reject(new TypeError("Failed to fetch"))],
])("fails on %s, and downloads again the next time", async (_, respond) => {
  fetchMock.mockImplementationOnce(respond);
  const { signal } = new AbortController();
  await expect(loadMapStyles("/streets", signal)).rejects.toThrow();
  expect(added()).toEqual([]);

  await loadMapStyles("/streets", signal);
  expect(added()).toEqual([CSS]);
});

it("adds nothing when it was cancelled as the file arrived", async () => {
  const controller = new AbortController();
  const styles = loadMapStyles("/streets", controller.signal);
  controller.abort();
  await styles;
  expect(added()).toEqual([]);
});
