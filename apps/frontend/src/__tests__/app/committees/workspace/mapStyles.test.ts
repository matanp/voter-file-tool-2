import type * as MapStyles from "~/app/committees/workspace/map/streets/mapStyles";

const links = () => [...document.head.querySelectorAll("link")];
function onlyLink() {
  const [link, ...others] = links();
  if (!link || others.length > 0) throw new Error(`${links().length} links`);
  return link;
}

let loadMapStyles: typeof MapStyles.loadMapStyles;
beforeEach(() => {
  document.head.replaceChildren();
  jest.isolateModules(() => {
    ({ loadMapStyles } = jest.requireActual<typeof MapStyles>(
      "~/app/committees/workspace/map/streets/mapStyles",
    ));
  });
});

it("adds the stylesheet from the street files, once", async () => {
  const controller = new AbortController();
  const styles = loadMapStyles("https://streets.test/a", controller.signal);
  expect(onlyLink().rel).toBe("stylesheet");
  expect(onlyLink().href).toBe("https://streets.test/a/maplibre-gl.css");
  onlyLink().dispatchEvent(new Event("load"));
  await styles;

  controller.abort();
  await loadMapStyles("https://streets.test/a", new AbortController().signal);
  expect(links()).toHaveLength(1);
});

it.each(["fails", "is aborted"])("starts a new download after one %s", async (how) => {
  const controller = new AbortController();
  const first = loadMapStyles("/streets", controller.signal);
  const link = onlyLink();
  if (how === "fails") link.dispatchEvent(new Event("error"));
  else controller.abort();
  await expect(first).rejects.toThrow("didn't load");
  expect(links()).toHaveLength(0);

  const second = loadMapStyles("/streets", new AbortController().signal);
  expect(onlyLink()).not.toBe(link);
  onlyLink().dispatchEvent(new Event("load"));
  await expect(second).resolves.toBeUndefined();
});
