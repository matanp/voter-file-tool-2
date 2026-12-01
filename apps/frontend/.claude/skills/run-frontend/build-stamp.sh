#!/bin/bash
# Print the fingerprint of the code a production build of this checkout would contain: HEAD plus a hash of
# uncommitted changes (tracked and untracked) under apps/frontend and packages/. serve.sh --prod writes it to
# <distDir>/ust-build.txt after a build; preflight.sh compares the two to catch a stale build.
# Usage: build-stamp.sh [checkout-root]   (default: the checkout this script is in)
set -euo pipefail
ROOT=${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../../.." && pwd)}
cd "$ROOT"
head=$(git rev-parse --short=12 HEAD)
dirty=$({ git diff HEAD -- apps/frontend packages; git ls-files --others --exclude-standard -- apps/frontend packages |
  while IFS= read -r f; do echo "$f"; shasum <"$f"; done; } | shasum | cut -c1-12)
clean=$({ :; } | shasum | cut -c1-12)
if [[ $dirty == "$clean" ]]; then echo "$head"; else echo "$head+dirty.$dirty"; fi
