# The compiled report server for perf-report-server.sh. Built from `git archive HEAD`, so no .env file or
# other untracked file can get in. Same build order as infrastructure's 03-build-packages.sh.
FROM node:22-bookworm-slim
# Debian's Chromium, because Puppeteer's pinned Chrome has no arm64 Linux build and emulation ruins timings.
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation openssl ca-certificates iproute2 \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g pnpm@8.15.7
ENV PUPPETEER_SKIP_DOWNLOAD=1 PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
WORKDIR /repo
COPY . .
RUN --mount=type=cache,target=/pnpm-store \
    pnpm config set store-dir /pnpm-store \
 && pnpm install --frozen-lockfile --ignore-scripts --filter 'node-pdf-generation...'
RUN pnpm --filter @voter-file-tool/shared-prisma run build \
 && pnpm --filter @voter-file-tool/shared-validators run build \
 && pnpm --filter @voter-file-tool/voter-import-processor run build \
 && pnpm --filter node-pdf-generation run build
WORKDIR /repo/apps/report-server
