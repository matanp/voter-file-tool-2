let loaded: HTMLLinkElement | null = null;

/**
 * Adds MapLibre's stylesheet from the street files, unless it is already on the page. Aborting
 * `signal` drops a download still on its way, so the next call starts a new one.
 *
 * Not an `import`: React updates nothing on the page while an imported stylesheet is on its way, so
 * one that stalled would freeze the page and keep the SVG map from taking over.
 */
export function loadMapStyles(streetsUrl: string, signal: AbortSignal): Promise<void> {
  if (loaded?.isConnected) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const link = document.createElement("link");
    const drop = () => {
      link.remove();
      reject(new Error("MapLibre's stylesheet didn't load"));
    };
    link.rel = "stylesheet";
    link.href = `${streetsUrl}/maplibre-gl.css`;
    link.onload = () => {
      signal.removeEventListener("abort", drop);
      loaded = link;
      resolve();
    };
    link.onerror = drop;
    signal.addEventListener("abort", drop, { once: true });
    document.head.append(link);
  });
}
