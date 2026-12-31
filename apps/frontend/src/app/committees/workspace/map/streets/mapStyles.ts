let loaded: HTMLStyleElement | null = null;

/**
 * Adds MapLibre's stylesheet from the street files, unless it is already on the page.
 *
 * Fetched, because the other ways fail when the download stalls. React updates nothing on the page
 * while an imported stylesheet is on its way. A `<link>` can't be cancelled, so trying again joins
 * the stalled download, and Safari's engine doesn't lay out new elements until it is done.
 */
export async function loadMapStyles(streetsUrl: string, signal: AbortSignal): Promise<void> {
  if (loaded?.isConnected) return;
  const response = await fetch(`${streetsUrl}/maplibre-gl.css`, { signal });
  const css = await response.text();
  // A host may answer with a page of its own when the file is missing.
  if (!response.ok || !css.includes(".maplibregl-map")) {
    throw new Error("MapLibre's stylesheet didn't load");
  }
  if (signal.aborted) return;
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  loaded = style;
}
