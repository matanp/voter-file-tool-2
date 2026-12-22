/**
 * `LOW_MEMORY_BUILD=1` turns on four build settings together; unset, the
 * Next config passes through untouched so Vercel builds don't change.
 */
import type { NextConfig } from "next";
import { isLowMemoryBuild, withLowMemoryBuild } from "../../../lowMemoryBuild";

const baseConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
};

describe("isLowMemoryBuild", () => {
  it.each([
    ["1", true],
    ["true", true],
    [undefined, false],
    ["", false],
    ["0", false],
    ["false", false],
  ])("LOW_MEMORY_BUILD=%p -> %p", (value, expected) => {
    const env: NodeJS.ProcessEnv = { NODE_ENV: "test" };
    if (value !== undefined) env.LOW_MEMORY_BUILD = value;
    expect(isLowMemoryBuild(env)).toBe(expected);
  });
});

describe("withLowMemoryBuild", () => {
  it("returns the same config object, with no extra keys, when off", () => {
    const result = withLowMemoryBuild(baseConfig, false);
    expect(result).toBe(baseConfig);
    expect(result).toEqual({ output: "standalone", reactStrictMode: true });
    expect(result).not.toHaveProperty("experimental");
    expect(result).not.toHaveProperty("eslint");
  });

  it("turns on all four settings when on", () => {
    const result = withLowMemoryBuild(baseConfig, true);
    expect(result).toEqual({
      ...baseConfig,
      eslint: { ignoreDuringBuilds: true },
      experimental: {
        cpus: 1,
        webpackMemoryOptimizations: true,
        webpackBuildWorker: true,
      },
    });
    expect(baseConfig).not.toHaveProperty("experimental");
  });

  it("keeps existing eslint and experimental settings when on", () => {
    const result = withLowMemoryBuild(
      {
        ...baseConfig,
        eslint: { dirs: ["src"] },
        experimental: { optimizeCss: true },
      },
      true,
    );
    expect(result.eslint).toEqual({ dirs: ["src"], ignoreDuringBuilds: true });
    expect(result.experimental).toEqual({
      optimizeCss: true,
      cpus: 1,
      webpackMemoryOptimizations: true,
      webpackBuildWorker: true,
    });
  });
});
