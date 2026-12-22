import type { NextConfig } from "next";

/**
 * `LOW_MEMORY_BUILD=1 next build` for machines that can't fit a default build
 * (about 5.2 GB peak on a 10-core Mac; about 3.1 GB with this switch). The four
 * settings were only measured together, so they stay one switch.
 */
export function isLowMemoryBuild(env: NodeJS.ProcessEnv): boolean {
  return env.LOW_MEMORY_BUILD === "1" || env.LOW_MEMORY_BUILD === "true";
}

/** Returns `config` itself, unchanged, when `enabled` is false. */
export function withLowMemoryBuild(
  config: NextConfig,
  enabled: boolean,
): NextConfig {
  if (!enabled) return config;
  return {
    ...config,
    // Lint runs as its own step; skipping it here holds without `--no-lint`.
    eslint: { ...config.eslint, ignoreDuringBuilds: true },
    experimental: {
      ...config.experimental,
      cpus: 1,
      webpackMemoryOptimizations: true,
      // Next turns the build worker off when the config has a custom `webpack`
      // function; force it back on so compilation runs out of the main process.
      webpackBuildWorker: true,
    },
  };
}
