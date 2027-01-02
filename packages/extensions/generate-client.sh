#!/bin/bash
# Makes the client for the tables in prisma/schema.prisma, if it describes any: Prisma fails on a schema with none.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
[[ -f prisma/schema.prisma ]] || exit 0
schema=$(sed 's|//.*||' prisma/schema.prisma)
grep -Eq '^[[:space:]]*model[[:space:]]' <<<"$schema" || exit 0
count() { grep -Ec "^[[:space:]]*$1" <<<"$schema" || true; }
(($(count 'output[[:space:]]*=') >= $(count 'generator[[:space:]]'))) || {
  echo "Give every generator in packages/extensions/prisma/schema.prisma an output, like ../generated/client. Without one, its client replaces the app's." >&2
  exit 1
}
node_modules/.bin/prisma generate
