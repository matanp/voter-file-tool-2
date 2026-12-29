#!/bin/bash
# Tests for save, commit-skill and go-back, on made-up data and throwaway repos. Writes to and restores over the database
# it's given.
#
#   POSTGRES_PRISMA_URL=postgresql://postgres:postgres@localhost:5432/scripts_local_git_test \
#     LOCAL_PG_CONTAINER=<container> scripts/local/smoke-test-git.sh [save|go-back]
#
# "save" or "go-back" runs one half. The halves can run at once, each on a database of its own.
# The database's name must end in _test. It has to be new, with the app's migrations applied and nothing else.
# `start` is replaced by a stand-in that only records the version it was asked to run.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/smoke-lib.sh"

PART=${1:-all}
[[ $PART =~ ^(all|save|go-back)$ ]] || die "Give save, go-back or nothing (see --help)."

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
printf '#!/bin/bash\ngit -C "$(dirname "$0")" rev-parse HEAD >>"$STARTS"\n' >"$UPSTREAM/scripts/local/start"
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

test_save() {
begin "a save commits, pushes and can be listed"
echo "his chart" >"$LAPTOP/chart.ts"
run 0 save "Added the petition chart"
says "Everything is pushed"
clean
ONE=$(checkpoint save)
equal "$(online)" "$(here rev-parse HEAD)" "origin's main"
equal "$(git -C "$WORK/origin.git" rev-parse "checkpoint/$ONE^{commit}")" "$(online)" "the pushed checkpoint"
run 0 go-back --list
says "Added the petition chart  [the current version]"
run 0 save "Nothing changed"
says "nothing new to save"
equal "$(checkpoint save)" "$ONE" "the newest save"

begin "a save brings in a fix someone pushed"
push_fix shared.ts "first fix"
echo "more" >>"$LAPTOP/chart.ts"
run 0 save "Second save"
says "Brought in changes"
equal "$(cat "$LAPTOP/shared.ts")" "first fix" "the fix"
equal "$(online)" "$(here rev-parse HEAD)" "origin's main"
clean

begin "a conflicting change online: the work is committed here, not mid-merge, and it says it isn't pushed"
push_fix app.txt.ts "their version"
THEIRS=$(online)
echo "his version" >"$LAPTOP/app.txt.ts"
run 3 save "Changed the app"
says "It isn't pushed"
says "app.txt.ts"
clean
equal "$(cat "$LAPTOP/app.txt.ts")" "his version" "his file"
equal "$(here log -1 --format=%s)" "Changed the app" "the commit"
equal "$(online)" "$THEIRS" "origin's main"
run 0 go-back --list
says "Changed the app"

begin "going back stops when the work can't be pushed first"
HAD=$(here rev-parse HEAD) BACKUPS=$(count)
run 1 go-back "$ONE" --yes
says "Nothing was undone"
head_is "$HAD"
equal "$(count)" "$BACKUPS" "backups"
equal "$(online)" "$THEIRS" "origin's main"
here merge -q -X ours --no-edit origin/main
run 0 save "Settled it"

begin "a save with the online copy out of reach keeps the work here"
here remote set-url origin "$WORK/nowhere.git"
echo "offline" >"$LAPTOP/offline.ts"
run 3 save "Worked offline"
says "It isn't pushed"
equal "$(here log -1 --format=%s)" "Worked offline" "the commit"
here remote set-url origin "$WORK/origin.git"
run 0 save "Back online"
equal "$(online)" "$(here rev-parse HEAD)" "origin's main"

begin "a save refuses while an update is being merged"
echo "upstream's change" >"$UPSTREAM/shared.ts"
commit_all "$UPSTREAM" "Upstream changes shared.ts" && git -C "$UPSTREAM" push -q origin main
here fetch -q upstream
HAD=$(here rev-parse HEAD)
! here merge -q --no-commit upstream/main >/dev/null 2>&1 || fail "the update was meant to conflict"
run 1 save "During an update"
says "update is still being merged"
[[ -e $LAPTOP/.git/MERGE_HEAD ]] || fail "the merge is gone"
here merge --abort
head_is "$HAD"

begin "changes to upstream's agent files are refused, and the printed command restores them"
echo "work" >"$LAPTOP/work.ts"
echo "edited" >>"$LAPTOP/AGENTS.md"
echo "edited" >>"$LAPTOP/.claude/settings.json"
rm "$LAPTOP/skills/one/SKILL.md"
here add work.ts
STAGED=$(here status --porcelain)
run 1 save "Edited the agent files"
says "Nothing was saved"
head_is "$HAD"
equal "$(here status --porcelain)" "$STAGED" "the changes, as he left them"
COMMAND=$(sed -n 's/^  \(git restore .*\)/\1/p' <<<"$LAST")
[[ -n $COMMAND ]] || fail "it doesn't print a command"
(cd "$LAPTOP" && eval "$COMMAND")
echo "a new one" >"$LAPTOP/.claude/agents/his.md"
run 1 save "Added an agent file"
says ".claude/agents/his.md"
[[ $LAST != *"git restore"* ]] || fail "it offers to delete a new file"
rm "$LAPTOP/.claude/agents/his.md"
echo "his own" >"$LAPTOP/.claude/CLAUDE.md"
mkdir -p "$LAPTOP/.claude/rules" && echo "his own" >"$LAPTOP/.claude/rules/tone.md"
run 0 save "His own agent files"
equal "$(here show HEAD:.claude/CLAUDE.md)" "his own" "his CLAUDE.md"
equal "$(here diff --name-only "$FIRST" HEAD -- AGENTS.md skills .claude/settings.json)" "" "changed agent files"

begin "upstream moving ahead with a changed agent file doesn't stop an ordinary save"
echo "upstream's new rule" >>"$UPSTREAM/AGENTS.md"
commit_all "$UPSTREAM" "Upstream changes AGENTS.md" && git -C "$UPSTREAM" push -q origin main
here fetch -q upstream
echo "ordinary" >"$LAPTOP/ordinary.ts"
run 0 save "An ordinary save"
RULES=$(cat "$LAPTOP/AGENTS.md")
echo "edited" >>"$LAPTOP/AGENTS.md"
run 1 save "Edited while upstream is ahead"
(cd "$LAPTOP" && eval "$(sed -n 's/^  \(git restore .*\)/\1/p' <<<"$LAST")")
equal "$(cat "$LAPTOP/AGENTS.md")" "$RULES" "the restored file, which mustn't be the version he hasn't taken yet"

begin "an agent file someone else changed online doesn't stop later saves"
push_fix skills/one/SKILL.md "a fix to the skill"
run 0 save "Take the fix"
echo "after" >"$LAPTOP/after.ts"
run 0 save "After the fix"

begin "data files, passwords, big files and nested repos are refused"
HAD=$(here rev-parse HEAD)
mkdir "$LAPTOP/lists"
for file in "lists/Voter File.TXT" lists/roster.xlsx dump.sql .env.backup; do
  echo x >"$LAPTOP/$file"
  run 1 save "Data"
  says "$file"
  equal "$(here diff --cached --name-only)" "" "staged files"
  rm "$LAPTOP/$file"
done
head -c 6000000 /dev/zero >"$LAPTOP/big.json"
run 1 save "Big"
says "big.json"
rm "$LAPTOP/big.json"
git init -q "$LAPTOP/nested" && echo x >"$LAPTOP/nested/a.ts" && commit_all "$LAPTOP/nested" "x"
run 1 save "Nested"
says "nested"
rm -rf "$LAPTOP/nested"
head_is "$HAD"

begin "commit-skill saves ignored skill files, and nothing outside their folder"
mkdir -p "$LAPTOP/.claude/skills/his skill"
echo "a skill" >"$LAPTOP/.claude/skills/his skill/SKILL.md"
echo "not yet" >"$LAPTOP/unrelated.ts"
run 0 save "Unrelated"
says "his skill/SKILL.md"
echo "not yet either" >"$LAPTOP/unrelated.ts"
HAD=$(here rev-parse HEAD)
for path in unrelated.ts .claude/CLAUDE.md .claude/skills/../CLAUDE.md .claude/skills .claude/skills/ /etc/hosts; do
  (cd "$LAPTOP" && run 1 commit-skill "Outside" "$path")
done
head_is "$HAD"
echo x >"$LAPTOP/.claude/skills/his skill/voters.csv"
(cd "$LAPTOP" && run 1 commit-skill "With data" ".claude/skills/his skill")
rm "$LAPTOP/.claude/skills/his skill/voters.csv"
(cd "$LAPTOP" && run 0 commit-skill "Taught it a skill" ".claude/skills/his skill")
equal "$(here show --name-only --format= HEAD)" ".claude/skills/his skill/SKILL.md" "the files in the commit"
equal "$(here status --porcelain)" " M unrelated.ts" "the other change"
run 0 save "Unrelated again"

begin "a change online that would replace a skill that was never saved is left out"
mkdir -p "$LAPTOP/.claude/skills/clash" && echo "his" >"$LAPTOP/.claude/skills/clash/SKILL.md"
git -C "$OTHER" pull -q origin main
mkdir -p "$OTHER/.claude/skills/clash" && echo "theirs" >"$OTHER/.claude/skills/clash/SKILL.md"
git -C "$OTHER" add -f .claude/skills && git -C "$OTHER" commit -q -m "Their skill" && git -C "$OTHER" push -q origin main
run 3 save "Clash"
says "would replace"
says ".claude/skills/clash/SKILL.md"
equal "$(cat "$LAPTOP/.claude/skills/clash/SKILL.md")" "his" "his skill"
rm -r "$LAPTOP/.claude/skills/clash"
run 0 save "No clash"

begin "help and mistakes"
for command in save commit-skill; do run 0 "$command" --help; says "scripts/local/$command"; done
run 1 save
run 1 save " "
run 1 save $'two\nlines'
here checkout -q -b elsewhere
run 1 save "On another branch"
says "isn't on the main branch"
}

test_go_back() {
echo "his chart" >"$LAPTOP/chart.ts"
run 0 save "Starting point"
START=$(checkpoint save)
push_fix fix-0.ts "earlier"

begin "going back to a save changes the code and leaves the database alone"
query "create table public.notes (body text); insert into public.notes values ('entered before')"
BEFORE=$(here rev-parse HEAD)
echo "unsaved" >"$LAPTOP/unsaved.ts"
run 2 go-back "$START"
says "aren't saved yet"
says "Fix: earlier"
says "Only the code goes back"
says "Nothing has changed yet"
head_is "$BEFORE"
run 0 go-back "$START" --yes
TARGET=$(here rev-parse "checkpoint/$START^{commit}")
head_is "$TARGET"
clean
equal "$(online)" "$TARGET" "origin's main"
equal "$(tail -n 1 "$STARTS")" "$TARGET" "the version that was started"
[[ ! -e $LAPTOP/unsaved.ts ]] || fail "the unsaved file is still there"
UNDONE=$(checkpoint undone)
equal "$(git -C "$WORK/origin.git" show "checkpoint/$UNDONE:unsaved.ts")" "unsaved" "the undone work, online"
equal "$(query "select body from public.notes")" "entered before" "the database"
equal "$(backup_info "$(newest routine)" label)" "Before going back to: Starting point" "the backup"
run 0 go-back --list
says "[undone since]"

begin "an undone version can be brought back"
run 0 go-back "$UNDONE" --yes
equal "$(cat "$LAPTOP/unsaved.ts")" "unsaved" "the file"
clean

begin "going back stops if it would replace a file that was never saved"
SKILL=.claude/skills/clash/SKILL.md
mkdir -p "$LAPTOP/.claude/skills/clash" && echo "old" >"$LAPTOP/$SKILL"
(cd "$LAPTOP" && run 0 commit-skill "Taught it a skill" "$SKILL")
WITH_SKILL=$(checkpoint save)
here rm -q --cached "$SKILL"
here commit -q -m "Stop tracking the skill"
echo "never saved" >"$LAPTOP/$SKILL"
HAD=$(here rev-parse HEAD)
run 1 go-back "$WITH_SKILL" --yes
says "would replace"
equal "$(cat "$LAPTOP/$SKILL")" "never saved" "the skill"
head_is "$HAD"
equal "$(online)" "$HAD" "origin's main"

# take_update: what an update does. A checkpoint, a merge, a backup, the migration, a push.
MIGRATION=29990101000000_smoke_update
take_update() {
  local tag
  here fetch -q upstream
  sleep 1
  tag=checkpoint/$(date -u +%Y-%m-%dT%H-%M-%SZ)-update
  here tag -a -m "Before the update" "$tag"
  here merge -q -X ours --no-edit upstream/main
  run 0 backup --undo "Before the update's migrations"
  query "create table public.from_update (id int);
    insert into public._prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count)
      values ('smoke', 'x', '$MIGRATION', now(), 1)"
  here push -q origin main
}
mkdir "$UPSTREAM/apps/frontend/prisma/migrations/$MIGRATION"
echo "create table public.from_update (id int);" >"$UPSTREAM/apps/frontend/prisma/migrations/$MIGRATION/migration.sql"
echo "new feature" >"$UPSTREAM/feature.ts"
commit_all "$UPSTREAM" "Upstream adds a feature" && git -C "$UPSTREAM" push -q origin main
tables() { query "select to_regclass('public.from_update') is not null"; }

begin "going back past a pushed update restores code and database, and the next update offers it again"
PRE=$(here rev-parse HEAD)
take_update
UPDATE=$(checkpoint update)
query "insert into public.notes values ('entered after')"
echo "later" >"$LAPTOP/later.ts"
run 0 save "Built on the update"
run 2 go-back "$UPDATE"
says "Built on the update"
says "An update from upstream"
says "Before the update's migrations"
says "would be lost"
equal "$(tables)" t "the update's table after a preview"
run 0 go-back "$UPDATE" --yes
head_is "$PRE"
clean
equal "$(online)" "$PRE" "origin's main"
equal "$(tables)" f "the update's table"
equal "$(query "select string_agg(body, ',') from public.notes")" "entered before" "the database"
[[ ! -e $LAPTOP/feature.ts ]] || fail "the update's file is still there"
take_update
equal "$(cat "$LAPTOP/feature.ts")" "new feature" "the undone feature after the next update"
UPDATED=$(here rev-parse HEAD)
UPDATE=$(checkpoint update)

begin "a fix pushed after the preview stops it, and the next preview shows it"
push_fix fix.ts "urgent"
run 2 go-back "$UPDATE" --yes
says "hadn't seen"
equal "$(tables)" t "the update's table"
equal "$(cat "$LAPTOP/fix.ts")" "urgent" "the fix"
run 2 go-back "$UPDATE"
says "Fix: urgent"
HAD=$(here rev-parse HEAD)

# A git that does something just before the push that moves origin back.
mkdir -p "$WORK/bin"
REAL_GIT=$(command -v git)
printf '#!/bin/bash\n[[ "$*" != *--force-with-lease* ]] || { %s; }\nexec "%s" "$@"\n' 'eval "$BEFORE_PUSH"' "$REAL_GIT" \
  >"$WORK/bin/git"
chmod +x "$WORK/bin/git"
export -f push_fix commit_all
export OTHER LAPTOP

begin "a fix pushed just before go-back's push survives, and everything is put back"
query "insert into public.notes values ('entered late')"
# It's fetched too: a lease that doesn't name its commit would then let the push through.
BEFORE_PUSH='PATH=${PATH#*:}; push_fix race.ts racing; git -C "$LAPTOP" fetch -q origin' PATH=$WORK/bin:$PATH \
  run 1 go-back "$UPDATE" --yes
says "Nothing was undone"
equal "$(git -C "$WORK/origin.git" show main:race.ts)" "racing" "the fix"
equal "$(git -C "$WORK/origin.git" show main:fix.ts)" "urgent" "the earlier fix"
head_is "$HAD"
clean
equal "$(tables)" t "the update's table"
equal "$(query "select count(*) from public.notes where body = 'entered late'")" 1 "what was entered"
run 0 save "Take the racing fix"
HAD=$(here rev-parse HEAD)

begin "a go-back that's killed partway blocks saves until it's cancelled"
BEFORE_PUSH='kill -KILL $PPID; sleep 1; exit 1' PATH=$WORK/bin:$PATH run 137 go-back "$UPDATE" --yes
head_is "$PRE"
equal "$(tables)" f "the update's table"
run 1 save "In between"
says "go-back --cancel"
run 1 go-back "$UPDATE"
echo "half done" >>"$LAPTOP/chart.ts"
run 2 go-back --cancel
run 0 go-back --cancel --yes
head_is "$HAD"
clean
equal "$(tables)" t "the update's table"
equal "$(online)" "$HAD" "origin's main"
[[ $(here show "checkpoint/$(checkpoint undone):chart.ts") == *"half done"* ]] || fail "the edit made in between is gone"
run 1 go-back --cancel

begin "a failed backup stops it before anything changes"
printf '#!/bin/bash\n[[ "$*" != *pg_dump* ]] || exit 1\nexec "%s" "$@"\n' "$(command -v docker)" >"$WORK/bin/docker"
chmod +x "$WORK/bin/docker"
PATH=$WORK/bin:$PATH run 1 go-back "$UPDATE" --yes
says "Nothing was undone"
head_is "$HAD"
equal "$(online)" "$HAD" "origin's main"
rm "$WORK/bin/docker"

begin "a failed restore puts the code back"
BACKUP=$(newest undo)
mv "$LOCAL_BACKUP_DIR/$BACKUP/database.dump" "$WORK/good.dump"
head -c 2000 "$WORK/good.dump" >"$LOCAL_BACKUP_DIR/$BACKUP/database.dump"
run 1 go-back "$UPDATE" --yes
says "Nothing was undone"
head_is "$HAD"
equal "$(tables)" t "the update's table"
equal "$(online)" "$HAD" "origin's main"
mv "$WORK/good.dump" "$LOCAL_BACKUP_DIR/$BACKUP/database.dump"

begin "it won't cross a migration once the backup from before it is gone"
mkdir "$WORK/expired"
for name in $(list_backups); do
  [[ " $(backup_info "$name" migrations) " == *" app/$MIGRATION "* ]] || mv "$LOCAL_BACKUP_DIR/$name" "$WORK/expired/"
done
for yes in "" --yes; do
  # shellcheck disable=SC2086
  run 1 go-back "$UPDATE" $yes
  says "Can't go back that far"
done
head_is "$HAD"
equal "$(online)" "$HAD" "origin's main"
mv "$WORK/expired"/* "$LOCAL_BACKUP_DIR/"

begin "a backup keeps the one it's told to"
OLDEST=$(list_backups routine | tail -n 1)
for i in 1 2 3 4; do run 0 backup --routine "Routine $i" --keep "$OLDEST"; done
[[ -d $LOCAL_BACKUP_DIR/$OLDEST ]] || fail "it was deleted"

begin "help and mistakes"
run 0 go-back --help
says "scripts/local/go-back"
run 1 go-back nope
run 1 go-back 2020-01-01T00-00-00Z-save
}

[[ $PART == go-back ]] || test_save
[[ $PART == save ]] || test_go_back

for repo in "$LAPTOP" "$OTHER" "$UPSTREAM"; do
  [[ -z $(git -C "$repo" remote -v | grep -vF "$WORK/" || true) ]] || fail "$repo has a remote outside the test"
done
echo "All passed in $SECONDS s."
