#!/bin/bash
# Print the fingerprint of what a production build of this checkout would contain: HEAD, a hash of uncommitted
# changes (tracked and untracked) under apps/frontend and packages/, and a hash of the NEXT_PUBLIC_* values, which
# the build inlines (from the process env and the .env files, as next build reads them). serve.sh --prod writes it to
# <distDir>/ust-build.txt after a build; preflight.sh compares the two to catch a stale build.
# Usage: build-stamp.sh [checkout-root]   (default: the checkout this script is in)
set -euo pipefail
ROOT=${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../../.." && pwd)}
cd "$ROOT"
head=$(git rev-parse --short=12 HEAD)
dirty=$({ git diff HEAD -- apps/frontend packages; git ls-files -z --others --exclude-standard -- apps/frontend packages |
  while IFS= read -r -d '' f; do echo "$f"; shasum <"$f"; done; } | shasum | cut -c1-12)
clean=$({ :; } | shasum | cut -c1-12)
# NODE_ENV is set because Next's loader skips .env.local under NODE_ENV=test.
env=$(cd apps/frontend && NODE_ENV=production node -e '
  const { createRequire } = require("module");
  const { loadEnvConfig } = createRequire(require.resolve("next/package.json", { paths: [process.cwd()] }))("@next/env");
  const quiet = { info() {}, error: console.error };
  const { combinedEnv } = loadEnvConfig(process.cwd(), false, quiet);
  const vars = Object.entries(combinedEnv).filter(([k]) => k.startsWith("NEXT_PUBLIC_")).sort(([a], [b]) => (a < b ? -1 : 1));
  process.stdout.write(require("crypto").createHash("sha1").update(JSON.stringify(vars)).digest("hex").slice(0, 8));')
[[ $dirty == "$clean" ]] || head="$head+dirty.$dirty"
echo "$head+env.$env"
