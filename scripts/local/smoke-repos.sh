# Shared by the smoke tests that need git: makes throwaway repos to stand in for upstream, the online copy, the laptop's
# folder and a colleague's. Source it after smoke-lib.sh, with STAND_IN_START set to the text of a script that replaces
# `start`; don't run it.

# git may use nothing but repos on this disk, whatever a remote says, and ignores this machine's own settings.
unset $(git rev-parse --local-env-vars)
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=$WORK/gitconfig
cat >"$GIT_CONFIG_GLOBAL" <<'CONFIG'
[user]
  name = Smoke Test
  email = smoke@example.com
[init]
  defaultBranch = main
[protocol]
  allow = never
[protocol "file"]
  allow = always
CONFIG

VOTER=Voter$RANDOM$RANDOM   # made up here, because this file is in the test repos too
LAPTOP="$WORK/his copy" OTHER=$WORK/other UPSTREAM=$WORK/upstream-work
export STARTS=$WORK/starts
: >"$STARTS"
here() { git -C "$LAPTOP" "$@"; }
online() { git -C "$WORK/origin.git" rev-parse main; }
head_is() { equal "$(here rev-parse HEAD)" "$1" "the code's version"; }
clean() {
  equal "$(here status --porcelain)" "" "changed files"
  [[ ! -e $LAPTOP/.git/MERGE_HEAD ]] || fail "the folder is mid-merge"
}
checkpoint() { git -C "$LAPTOP" for-each-ref --sort=-refname --format='%(refname:strip=3)' "refs/tags/checkpoint/*-$1" | head -n 1; }
commit_all() { git -C "$1" add -A && git -C "$1" commit -q -m "$2"; }
# push_fix FILE TEXT: someone else pushes a change to origin.
push_fix() {
  git -C "$OTHER" fetch -q origin && git -C "$OTHER" reset -q --hard origin/main
  echo "$2" >"$OTHER/$1"
  commit_all "$OTHER" "Fix: $2" && git -C "$OTHER" push -q origin main
}

# Upstream: the real commands and migrations, and enough other files to change.
git init -q "$UPSTREAM"
mkdir -p "$UPSTREAM/scripts/local" "$UPSTREAM/apps/frontend/prisma" "$UPSTREAM/skills/one" "$UPSTREAM/.claude/agents"
for file in "$HERE"/*; do [[ $file == */settings.env ]] || cp "$file" "$UPSTREAM/scripts/local/"; done
cp -R "$FRONTEND/prisma/migrations" "$UPSTREAM/apps/frontend/prisma/"
cp "$ROOT/.gitignore" "$UPSTREAM/"
printf '%s\n' "$STAND_IN_START" >"$UPSTREAM/scripts/local/start"
for file in AGENTS.md skills/one/SKILL.md .claude/agents/helper.md .claude/settings.json app.txt.ts shared.ts; do
  printf 'line 1\nline 2\nline 3\n' >"$UPSTREAM/$file"
done
commit_all "$UPSTREAM" "Upstream's first version"
git clone -q --bare "$UPSTREAM" "$WORK/upstream.git"
git clone -q --bare "$UPSTREAM" "$WORK/origin.git"
git -C "$UPSTREAM" remote add origin "$WORK/upstream.git"
git clone -q "$WORK/origin.git" "$LAPTOP"
here remote add upstream "$WORK/upstream.git"
here fetch -q upstream
git clone -q "$WORK/origin.git" "$OTHER"
HERE=$LAPTOP/scripts/local
FIRST=$(here rev-parse HEAD)

no_outside_remotes() {
  local repo
  for repo in "$LAPTOP" "$OTHER" "$UPSTREAM"; do
    [[ -z $(git -C "$repo" remote -v | grep -vF "$WORK/" || true) ]] || fail "$repo has a remote outside the test"
  done
}
