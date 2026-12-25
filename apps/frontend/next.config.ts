/**
 * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially useful
 * for Docker builds.
 */
import path from "node:path";
import "./src/env.js";
import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";
import { isLowMemoryBuild, withLowMemoryBuild } from "./lowMemoryBuild";

const POSTHOG_HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST;
const POSTHOG_ASSETS_HOST = process.env.NEXT_PUBLIC_POSTHOG_ASSETS_HOST;
const isCi = process.env.CI === "true";

const nextConfig: NextConfig = {
  // NEXT_DIST_DIR lets a production build (serve.sh --prod) sit beside a running
  // `next dev` in the same checkout without overwriting its .next.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // Its own tsconfig includes only its own generated route types: stale ones
  // from the other folder name routes that may be gone, and fail the type check.
  typescript: {
    tsconfigPath: process.env.NEXT_DIST_DIR
      ? "tsconfig.next-ust.json"
      : "tsconfig.json",
  },
  // :OHNO: look into this
  output: "standalone" /* for docker hosting */,
  reactStrictMode: true,
  // posthog-js posts to trailing-slash paths (`/ingest/e/`). Without this,
  // Next 308-redirects them, and beacon / keepalive sends don't survive the
  // redirect, so batches sent late in a page's life were lost.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    // PostHog is off without a key (see providers/PostHog.tsx), and then the
    // hosts may be unset too. Skip the proxy rather than build `undefined/...`.
    if (!POSTHOG_HOST || !POSTHOG_ASSETS_HOST) return [];
    return [
      {
        source: "/ingest/static/:path*",
        destination: `${POSTHOG_ASSETS_HOST}/static/:path*`,
      },
      {
        // Remote config (`/array/<token>/config`) is served from the assets host.
        source: "/ingest/array/:path*",
        destination: `${POSTHOG_ASSETS_HOST}/array/:path*`,
      },
      {
        source: "/ingest/:path*",
        destination: `${POSTHOG_HOST}/:path*`,
      },
    ];
  },
  // Next.js types the webpack config param as `any`; no way to narrow it without
  // installing webpack's type declarations as a dev dependency.
  /* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
  webpack: (config, { isServer, webpack }) => {
    if (!isServer && Array.isArray(config.externals)) {
      config.externals.push("keyv", "got", "cacheable-request");
    }
    if (!isServer) {
      // `shared-validators` is CommonJS, so by default the browser gets zod's CJS
      // build beside the ESM one, with error messages in every language. One copy
      // with only English saves about 75 kB (gzipped) on most pages.
      config.resolve.alias.zod$ = path.join(__dirname, "node_modules/zod/index.js");
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(
          /[\\/]zod[\\/]v4[\\/]locales[\\/]index\.js$/,
          "./en.js",
        ),
      );
    }
    return config;
  },
  /* eslint-enable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
};

const sentryConfig = {
  // For all available options, see:
  // https://github.com/getsentry/sentry-webpack-plugin#options

  org: "matan-co",
  project: "voter-file-tool",

  // Only print logs for uploading source maps in CI
  silent: !isCi,

  // For all available options, see:
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

  // Upload a larger set of source maps for prettier stack traces (increases build time)
  widenClientFileUpload: true,

  // Keep local builds offline; CI is responsible for creating Sentry releases
  // and uploading source maps.
  sourcemaps: {
    disable: !isCi,
    deleteSourcemapsAfterUpload: isCi,
  },

  release: {
    create: isCi,
    finalize: isCi,
  },

  // Automatically annotate React components to show their full name in breadcrumbs and session replay
  reactComponentAnnotation: {
    enabled: true,
  },

  // Route browser requests through Sentry rewrite to circumvent ad-blockers
  tunnelRoute: "/monitoring",

  // Hides source maps from generated client bundles
  hideSourceMaps: true,

  // Automatically tree-shake Sentry logger statements to reduce bundle size
  disableLogger: true,

  automaticVercelMonitors: true,
};

const config = withSentryConfig(
  withLowMemoryBuild(nextConfig, isLowMemoryBuild(process.env)),
  sentryConfig,
);

export default config;
