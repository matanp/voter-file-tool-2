"use client";
import React, { useCallback, useState } from "react";
import dynamic from "next/dynamic";

import { LoadingRegion } from "~/components/ui/page-skeleton";
import { Skeleton } from "~/components/ui/skeleton";
import type { StreetsMapProps } from "./StreetsMap";

/** What stopped the street map. */
export type StreetsProblem = "webgl" | "library" | "styles" | "outlines" | "streets";

const REASONS: Record<StreetsProblem, string> = {
  webgl: "this browser can't draw it, or stopped drawing it (WebGL)",
  library: "its code didn't load",
  // Next.js doesn't ask for a stylesheet twice, so the switch can't try this one again.
  styles: "its styles didn't load. Reload the page to try again",
  outlines: "its district outlines didn't load",
  streets: "its street files or drawing code didn't load",
};

const loadingMap = () => (
  <LoadingRegion label="Loading street map…" className="p-2">
    <Skeleton className="h-80 w-full" />
  </LoadingRegion>
);

/** `dynamic` remembers a failed download, so each mount makes its own and can try again. */
const lazyStreetsMap = () =>
  dynamic<StreetsMapProps>(
    () =>
      import("./StreetsMap")
        .then((module) => module.StreetsMap)
        .catch(() => LibraryFailed),
    { ssr: false, loading: loadingMap },
  );

function LibraryFailed({ onProblem }: StreetsMapProps) {
  React.useEffect(() => onProblem("library"), [onProblem]);
  return null;
}

function hasWebGl(): boolean {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    // Browsers allow only a few live contexts, so don't leave this one to the garbage collector.
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

/**
 * The street map, or `svg` with one line saying why the street map can't be drawn. It doesn't try
 * again until it is mounted again, as turning the switch off and on does, or the page is reloaded.
 */
export function StreetsOrSvg({
  svg,
  ...map
}: Omit<StreetsMapProps, "onProblem"> & { svg: React.ReactNode }) {
  const [StreetsMap] = useState(lazyStreetsMap);
  const [problem, setProblem] = useState<StreetsProblem | null>(() =>
    hasWebGl() ? null : "webgl",
  );
  const onProblem = useCallback(
    (next: StreetsProblem) => setProblem((first) => first ?? next),
    [],
  );
  if (problem === null) return <StreetsMap {...map} onProblem={onProblem} />;
  return (
    <>
      <p role="status" className="border-b bg-amber-50 px-3 py-2 text-sm text-amber-900">
        Showing the simple map. The street map isn&apos;t available: {REASONS[problem]}.
      </p>
      {svg}
    </>
  );
}
