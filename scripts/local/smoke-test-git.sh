#!/bin/bash
# Tests for save, commit-skill and go-back, on made-up data and throwaway repos. Writes to and restores over the database
# it's given.
#
#   POSTGRES_PRISMA_URL=postgresql://postgres:postgres@localhost:5432/scripts_local_git_test \
#     LOCAL_PG_CONTAINER=<container> scripts/local/smoke-test-git.sh save|go-back|choices|mishaps|cut-off|leftovers|swaps|repos
#
# Runs that part of the tests. The parts can run at once, each on a database of its own.
# The database's name must end in _test. It has to be new, with the app's migrations applied and nothing else.
# `start` is replaced by a stand-in that only records the version it was asked to run.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/smoke-lib.sh"

PART=${1:-}
[[ $PART =~ ^(save|go-back|choices|mishaps|cut-off|leftovers|swaps|repos)$ ]] || die "Say which part: save, go-back, choices, mishaps, cut-off, leftovers, swaps or repos (see --help)."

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

begin "one that someone changes twice, the second time with a conflict, doesn't either"
push_fix shared.ts "theirs again"
push_fix skills/one/SKILL.md "a second fix to the skill"
here fetch -q origin
echo "fetched" >"$LAPTOP/fetched.ts"
echo "his again" >"$LAPTOP/shared.ts"
run 3 save "Conflicts with the second fix"
echo "more" >>"$LAPTOP/fetched.ts"
run 3 save "Saved here all the same"
here merge -q -X ours --no-edit origin/main
run 0 save "Settled that too"

begin "data files, passwords, big files and nested repos are refused"
HAD=$(here rev-parse HEAD)
mkdir "$LAPTOP/lists"
for file in "lists/Voter File.TXT" lists/roster.xlsx dump.sql .env.backup server.pem; do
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

begin "a voter file in a commit made without save never goes online, also after it's moved out"
online_files() { git -C "$WORK/origin.git" log --all --format= --name-only | sort -u; }
HAD=$(online)
mkdir -p "$LAPTOP/lists" && echo "$VOTER" >"$LAPTOP/lists/voters.csv" && echo "by hand" >"$LAPTOP/by-hand.ts"
commit_all "$LAPTOP" "By hand"
run 1 save "With a hand-made commit"
here mv lists/voters.csv lists/voters-old && here commit -q -m "Renamed by hand"
rm -r "$LAPTOP/lists"
run 3 save "Moved it out"
says "lists/voters.csv"
equal "$(online)" "$HAD" "origin's main"
DIRTY=$(checkpoint save)
eval "$(sed -n "s/.*: git reset/here reset -q/p" <<<"$LAST")"
run 0 save "Redone"
equal "$(cat "$LAPTOP/by-hand.ts")" "by hand" "the rest of the commit"
[[ $(online_files) != *voters.csv* ]] || fail "the voter file is online"
run 1 go-back "$DIRTY" --yes
says "lists/voters.csv"
[[ $(online_files) != *voters.csv* ]] || fail "going back put the voter file online"

begin "a link with a data file's name saves like any other file"
ln -s chart.ts "$LAPTOP/link.txt"
run 0 save "A link"

begin "another checkpoint of the same name online doesn't stop a save"
CLASH=2020-01-01T00-00-00Z-save
git -C "$OTHER" fetch -q origin
git -C "$OTHER" tag -a -m "Theirs" "checkpoint/$CLASH" origin/main && git -C "$OTHER" push -q origin "checkpoint/$CLASH"
here tag -a -m "His" "checkpoint/$CLASH" HEAD
echo "x" >"$LAPTOP/clash.ts"
run 0 save "Despite the clash"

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
(cd "$LAPTOP" && run 0 commit-skill "Taught it a skill" "./.claude/skills/his skill")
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

# Everything from here on needs a save, an update with a migration and some data.
MIGRATION=29990101000000_smoke_update
start_with_a_save() {
echo "his chart" >"$LAPTOP/chart.ts"
run 0 save "Starting point"
START=$(checkpoint save)
}

# take_update: what an update does. A checkpoint, a merge, a backup, the migration, a push.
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
publish_update() {
mkdir "$UPSTREAM/apps/frontend/prisma/migrations/$MIGRATION"
echo "create table public.from_update (id int);" >"$UPSTREAM/apps/frontend/prisma/migrations/$MIGRATION/migration.sql"
echo "new feature" >"$UPSTREAM/feature.ts"
commit_all "$UPSTREAM" "Upstream adds a feature" && git -C "$UPSTREAM" push -q origin main
}
tables() { query "select to_regclass('public.from_update') is not null"; }

start_with_an_update() {
start_with_a_save
query "create table public.notes (body text); insert into public.notes values ('entered before')"
publish_update
PRE=$(here rev-parse HEAD)
take_update
UPDATE=$(checkpoint update)
echo "later" >"$LAPTOP/later.ts"
run 0 save "Built on the update"
HAD=$(here rev-parse HEAD)
}

# A git that does something just before the push that moves origin back, or just before the reset.
mkdir -p "$WORK/bin"
REAL_GIT=$(command -v git)
printf '#!/bin/bash\n[[ "$*" != *--force-with-lease* ]] || { %s; }\n[[ "$*" != *"reset --keep"* ]] || { %s; }\nexec "%s" "$@"\n' \
  'eval "$BEFORE_PUSH"' 'eval "$BEFORE_RESET"' "$REAL_GIT" \
  >"$WORK/bin/git"
chmod +x "$WORK/bin/git"
export -f push_fix commit_all
export OTHER LAPTOP

# cut_off NAME: a go-back to NAME that's killed once the code is back.
cut_off() {
  run 2 go-back "$1"
  BEFORE_PUSH='kill -KILL $PPID; sleep 1; exit 1' PATH=$WORK/bin:$PATH run 137 go-back "$1" --yes
}

test_go_back() {
start_with_a_save
# A .txt, which `save` would refuse here. It has to be possible to bring back a version that has it.
push_fix robots.txt "earlier"

begin "going back to a save changes the code and leaves the database alone"
query "create table public.notes (body text); insert into public.notes values ('entered before')"
BEFORE=$(here rev-parse HEAD)
run 0 save "Bring in the fix"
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
run 2 go-back "$WITH_SKILL"
run 1 go-back "$WITH_SKILL" --yes
says "would replace"
equal "$(cat "$LAPTOP/$SKILL")" "never saved" "the skill"
head_is "$HAD"
equal "$(online)" "$HAD" "origin's main"

publish_update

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
AFTER_UPDATE=$(checkpoint undone)
head_is "$PRE"
clean
equal "$(online)" "$PRE" "origin's main"
equal "$(tables)" f "the update's table"
equal "$(query "select string_agg(body, ',') from public.notes")" "entered before" "the database"
[[ ! -e $LAPTOP/feature.ts ]] || fail "the update's file is still there"
run 2 go-back "$AFTER_UPDATE"
run 0 go-back "$AFTER_UPDATE" --yes
equal "$(tables)" t "the update's table, brought back"
equal "$(query "select string_agg(body, ',' order by body) from public.notes")" "entered after,entered before" "the data, brought back"
run 2 go-back "$UPDATE"
run 0 go-back "$UPDATE" --yes
equal "$(tables)" f "the update's table, undone again"
take_update
equal "$(cat "$LAPTOP/feature.ts")" "new feature" "the undone feature after the next update"
UPDATE=$(checkpoint update)

}

test_choices() {
start_with_an_update

begin "a fix pushed after the preview stops it, and the next preview shows it"
push_fix fix.ts "urgent"
run 2 go-back "$UPDATE" --yes
says "hasn't been shown yet"
equal "$(tables)" t "the update's table"
equal "$(cat "$LAPTOP/fix.ts")" "urgent" "the fix"
run 2 go-back "$UPDATE"
says "Fix: urgent"
HAD=$(here rev-parse HEAD)


begin "a fix that a save brings in after the preview stops it too, even if it was pushed with this same command"
git -C "$OTHER" pull -q origin main
git -C "$OTHER" remote add upstream "$WORK/upstream.git"
git -C "$OTHER" fetch -q upstream
echo "from another copy" >"$OTHER/colleague.ts"
HERE=$OTHER/scripts/local LOCAL_STATE_DIR=$WORK/state-other run 0 save "A colleague's fix"
run 0 save "Bring it in"
run 2 go-back "$UPDATE" --yes
says "hasn't been shown yet"
run 2 go-back "$UPDATE"
says "Smoke Test: A colleague's fix"

begin "so does his own save, changed by someone else, and a merge someone else made"
echo "his" >"$LAPTOP/copied.ts"
run 0 save "To be amended"
run 2 go-back "$UPDATE"
[[ $LAST != *": To be amended"* ]] || fail "it calls his own save someone else's"
git -C "$OTHER" pull -q origin main
echo "corrected" >"$OTHER/copied.ts"
git -C "$OTHER" commit -q -a --amend --no-edit
git -C "$OTHER" push -q -f origin main
git -C "$OTHER" checkout -q -b side HEAD~1 && echo x >"$OTHER/side.ts" && commit_all "$OTHER" "Side"
git -C "$OTHER" checkout -q main && git -C "$OTHER" merge -q --no-edit side && git -C "$OTHER" push -q origin main
here merge -q -X theirs --no-edit "$(online)" 2>/dev/null || here fetch -q origin
here fetch -q origin && here reset -q --hard origin/main
run 2 go-back "$UPDATE" --yes
says "hasn't been shown yet"
run 2 go-back "$UPDATE"
says "Smoke Test: To be amended"
says "Smoke Test: Merge branch 'side'"

begin "another database's backup in the same folder isn't used"
name=$(newest undo)
NEWER=$(date -u +%Y-%m-%dT%H-%M-%SZ)-undo
[[ $name != "$NEWER" ]] || fail "the clock hasn't moved"
cp -R "$LOCAL_BACKUP_DIR/$name" "$LOCAL_BACKUP_DIR/$NEWER"
sed -e 's/^database: .*/database: other_test, port 5432/' -e 's/^label: .*/label: Not this database/' \
  "$LOCAL_BACKUP_DIR/$name/info" >"$LOCAL_BACKUP_DIR/$NEWER/info"
run 2 go-back "$UPDATE"
says "Before the update's migrations"
rm -r "${LOCAL_BACKUP_DIR:?}/$NEWER"
HAD=$(here rev-parse HEAD)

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
run 0 backup --routine "The one to keep"
OLDEST=$(list_backups routine | tail -n 1)
for i in 1 2 3 4; do run 0 backup --routine "Routine $i" --keep "$OLDEST"; done
[[ -d $LOCAL_BACKUP_DIR/$OLDEST ]] || fail "it was deleted"

begin "a version with a migration that was never applied gets the backup without it, and says so"
LACKING=29990103000000_never_applied
mkdir "$LAPTOP/apps/frontend/prisma/migrations/$LACKING"
echo "select 1;" >"$LAPTOP/apps/frontend/prisma/migrations/$LACKING/migration.sql"
run 0 save "Has a migration that wasn't applied"
UNAPPLIED_SAVE=$(checkpoint save)
run 0 backup --undo "Before the one after it"
LATER=29990104000000_later
mkdir "$LAPTOP/apps/frontend/prisma/migrations/$LATER"
echo "select 1;" >"$LAPTOP/apps/frontend/prisma/migrations/$LATER/migration.sql"
query "insert into public._prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count)
  values ('smoke4', 'x', '$LATER', now(), 1)"
run 0 save "And a later one"
run 2 go-back "$UNAPPLIED_SAVE"
says "Before the one after it"
says "would lack 1 of that version's migrations"
query "delete from public._prisma_migrations where id = 'smoke4'"
rm -r "$LAPTOP/apps/frontend/prisma/migrations/$LACKING" "$LAPTOP/apps/frontend/prisma/migrations/$LATER"

begin "it won't cross a migration by using a backup from before an earlier update"
# The version to go back to has the first update. The database has a second, whose own backup is gone.
SECOND=29990102000000_smoke_second
run 0 save "On the first update"
echo "x" >"$LAPTOP/on-first.ts"
run 0 save "On the first update"
ON_FIRST=$(checkpoint save)
mkdir "$LAPTOP/apps/frontend/prisma/migrations/$SECOND"
echo "select 1;" >"$LAPTOP/apps/frontend/prisma/migrations/$SECOND/migration.sql"
query "insert into public._prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count)
  values ('smoke2', 'x', '$SECOND', now(), 1)"
run 0 save "On the second update"
for name in $(list_backups); do
  [[ " $(backup_info "$name" migrations) " != *" app/$MIGRATION "* ]] || rm -r "${LOCAL_BACKUP_DIR:?}/$name"
done
[[ -n $(list_backups) ]] || fail "there's no older backup to be tempted by"
run 1 go-back "$ON_FIRST"
says "Can't go back that far"

begin "help and mistakes"
run 0 go-back --help
says "scripts/local/go-back"
run 1 go-back nope
run 1 go-back 2020-01-01T00-00-00Z-save
}

test_mishaps() {
start_with_an_update

run 2 go-back "$UPDATE"
begin "a fix pushed just before go-back's push survives, and everything is put back"
query "insert into public.notes values ('entered late')"
# It's fetched too: a lease that doesn't name its commit would then let the push through.
BEFORE_PUSH='PATH=${PATH#*:}; push_fix race.ts racing; git -C "$LAPTOP" fetch -q origin' PATH=$WORK/bin:$PATH \
  run 1 go-back "$UPDATE" --yes
says "Nothing was undone"
equal "$(git -C "$WORK/origin.git" show main:race.ts)" "racing" "the fix"
head_is "$HAD"
clean
equal "$(tables)" t "the update's table"
equal "$(query "select count(*) from public.notes where body = 'entered late'")" 1 "what was entered"
run 0 save "Take the racing fix"
HAD=$(here rev-parse HEAD)
run 2 go-back "$UPDATE"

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
[[ $(here show "checkpoint/$(checkpoint kept):chart.ts") == *"half done"* ]] || fail "the edit made in between is gone"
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

begin "an edit made while a go-back fails is kept"
BEFORE_PUSH='PATH=${PATH#*:}; echo "typed meanwhile" >"$LAPTOP/shared.ts"; echo "new meanwhile" >"$LAPTOP/later.ts"
  push_fix race.ts "racing again"' PATH=$WORK/bin:$PATH run 1 go-back "$UPDATE" --yes
says "Those versions are kept"
head_is "$HAD"
clean
KEPT=checkpoint/$(checkpoint kept)
equal "$(here show "$KEPT:shared.ts")" "typed meanwhile" "the edited file"
equal "$(here show "$KEPT:later.ts")" "new meanwhile" "the file that was written again"
run 0 save "Take the second racing fix"
HAD=$(here rev-parse HEAD)
run 2 go-back "$UPDATE"

}

test_cut_off() {
start_with_an_update
run 2 go-back "$UPDATE"

begin "a cut-off go-back's backup outlives newer ones, and an ignored file written in between is kept"
mkdir -p "$LAPTOP/.claude/skills/late" && echo "saved" >"$LAPTOP/.claude/skills/late/SKILL.md"
(cd "$LAPTOP" && run 0 commit-skill "A late skill" .claude/skills/late)
run 0 save "With the late skill"
HAD=$(here rev-parse HEAD)
BEFORE_PUSH='kill -KILL $PPID; sleep 1; exit 1' PATH=$WORK/bin:$PATH run 137 go-back "$UPDATE" --yes
for i in 1 2 3 4; do run 0 backup --routine "Routine $i"; done
mkdir -p "$LAPTOP/lists" && echo "$VOTER" >"$LAPTOP/lists/voters.csv"
mkdir -p "$LAPTOP/.claude/skills/late" && echo "rewritten" >"$LAPTOP/.claude/skills/late/SKILL.md"
run 0 go-back --cancel --yes
head_is "$HAD"
equal "$(tables)" t "the update's table"
equal "$(here show "checkpoint/$(checkpoint kept):.claude/skills/late/SKILL.md")" "rewritten" "the ignored file"
[[ -z $(find "$LOCAL_BACKUP_DIR" -name needed) ]] || fail "a backup is still marked as needed"
equal "$(cat "$LAPTOP/lists/voters.csv")" "$VOTER" "the voter file, still where it was"
rm -r "$LAPTOP/lists"
run 0 go-back --list
says "Files kept from a go-back that failed"

begin "a voter file that only the older version doesn't ignore stays off the online copy"
echo "/exports/" >>"$LAPTOP/.gitignore"
mkdir "$LAPTOP/exports" && echo "$VOTER" >"$LAPTOP/exports/voters.csv"
run 0 save "Ignore exports"
run 2 go-back "$UPDATE"
BEFORE_PUSH='PATH=${PATH#*:}; echo "typed" >"$LAPTOP/shared.ts"; push_fix race.ts "racing once more"' \
  PATH=$WORK/bin:$PATH run 1 go-back "$UPDATE" --yes
equal "$(cat "$LAPTOP/exports/voters.csv")" "$VOTER" "the voter file, still where it was"
run 0 save "Take that fix"
! git -C "$WORK/origin.git" grep -q "$VOTER" $(git -C "$WORK/origin.git" rev-list --all) || fail "voter data is online"
[[ -z $(git -C "$WORK/origin.git" tag -l 'checkpoint/*-kept') ]] || fail "the kept files are online"
HAD=$(here rev-parse HEAD)

}

test_leftovers() {
start_with_an_update

begin "a never-saved file written during the backup stops it"
SKILL=.claude/skills/slow/SKILL.md
mkdir -p "$LAPTOP/.claude/skills/slow" && echo "old" >"$LAPTOP/$SKILL"
(cd "$LAPTOP" && run 0 commit-skill "Slow skill" "$SKILL")
run 0 save "With the slow skill"
WITH_SLOW=$(checkpoint save)
here rm -q "$SKILL"
run 0 save "Without the slow skill"
HAD=$(here rev-parse HEAD)
printf '#!/bin/bash\n[[ "$*" != *pg_dump* ]] || { mkdir -p "%s"; echo new >"%s"; }\nexec "%s" "$@"\n' \
  "$LAPTOP/${SKILL%/*}" "$LAPTOP/$SKILL" "$(command -v docker)" >"$WORK/bin/docker"
chmod +x "$WORK/bin/docker"
run 2 go-back "$WITH_SLOW"
PATH=$WORK/bin:$PATH run 1 go-back "$WITH_SLOW" --yes
says "would replace"
equal "$(cat "$LAPTOP/$SKILL")" "new" "the skill written meanwhile"
head_is "$HAD"
rm "$WORK/bin/docker"
rm -r "$LAPTOP/.claude/skills/slow"

begin "files that were staged after a cut-off are kept"
run 2 go-back "$UPDATE"
BEFORE_PUSH='kill -KILL $PPID; sleep 1; exit 1' PATH=$WORK/bin:$PATH run 137 go-back "$UPDATE" --yes
echo "brand new" >"$LAPTOP/brand-new.ts"
echo "rewritten" >"$LAPTOP/later.ts"
here add brand-new.ts later.ts
run 0 go-back --cancel --yes
head_is "$HAD"
equal "$(cat "$LAPTOP/brand-new.ts")" "brand new" "the new file"
equal "$(here show "checkpoint/$(checkpoint kept):later.ts")" "rewritten" "the rewritten file"
rm "$LAPTOP/brand-new.ts"
clean

begin "a reset that's killed while it writes files leaves nothing of the older version"
mkdir -p "$LAPTOP/old/folder" "$LAPTOP/old/empty/one" && echo "old" >"$LAPTOP/old/empty/one/unwritten.ts"
echo "old" >"$LAPTOP/old/folder/dropped.ts" && echo "old" >"$LAPTOP/half-written.ts"
run 0 save "With two old files"
WITH_OLD=$(checkpoint save)
rm -r "$LAPTOP/old" "$LAPTOP/half-written.ts"
run 0 save "Without them"
HAD=$(here rev-parse HEAD)
run 2 go-back "$WITH_OLD"
BEFORE_RESET='mkdir -p "$LAPTOP/old/folder" "$LAPTOP/old/empty"; echo old >"$LAPTOP/old/folder/dropped.ts"; echo o >"$LAPTOP/half-written.ts"; touch "$LAPTOP/.git/index.lock"
  kill -KILL $PPID; sleep 1; exit 1' PATH=$WORK/bin:$PATH run 137 go-back "$WITH_OLD" --yes
run 1 go-back --cancel --yes
says "index.lock"
rm "$LAPTOP/.git/index.lock"
run 0 go-back --cancel --yes
says "half-written.ts may be left over"
head_is "$HAD"
[[ ! -e $LAPTOP/old ]] || fail "a file or folder of the older version is still there"
rm "$LAPTOP/half-written.ts"
clean
run 2 go-back "$UPDATE"

begin "cancelling after the push landed moves the online copy back, or waits until it can"
BEFORE_PUSH="\"$REAL_GIT\" \"\$@\"; kill -KILL \$PPID; sleep 1; exit 1" PATH=$WORK/bin:$PATH run 137 go-back "$UPDATE" --yes
equal "$(online)" "$PRE" "origin's main"
here remote set-url origin "$WORK/nowhere.git"
run 1 go-back --cancel --yes
says "saving has to wait"
head_is "$HAD"
run 1 save "Too early"
here remote set-url origin "$WORK/origin.git"
run 0 go-back --cancel --yes
equal "$(online)" "$HAD" "origin's main"
echo "on we go" >"$LAPTOP/on.ts"
run 0 save "After all that"

begin "going back stops for a never-saved file where the older version has a folder"
mkdir -p "$LAPTOP/.claude/skills/petition" && echo "old" >"$LAPTOP/.claude/skills/petition/SKILL.md"
(cd "$LAPTOP" && run 0 commit-skill "Petition skill" .claude/skills/petition)
WITH_FOLDER=$(checkpoint save)
here rm -q -r .claude/skills/petition
here commit -q -m "Drop the skill"
mkdir -p "$LAPTOP/.claude/skills"
echo "never saved" >"$LAPTOP/.claude/skills/petition"
run 2 go-back "$WITH_FOLDER"
run 1 go-back "$WITH_FOLDER" --yes
says "would replace"
equal "$(cat "$LAPTOP/.claude/skills/petition")" "never saved" "the file"
}

test_swaps() {
start_with_an_update

begin "a file that took a folder's place, or a folder that took a file's, is kept"
for staged in "" yes; do
  cut_off "$UPDATE"
  rm "$LAPTOP/shared.ts" && mkdir "$LAPTOP/shared.ts" && echo "in a folder" >"$LAPTOP/shared.ts/index.ts"
  rm -r "$LAPTOP/skills/one" && echo "now a file" >"$LAPTOP/skills/one"
  [[ -z $staged ]] || here add -A
  run 0 go-back --cancel --yes
  head_is "$HAD"
  clean
  KEPT=checkpoint/$(checkpoint kept)
  equal "$(here show "$KEPT:shared.ts/index.ts")" "in a folder" "the file in the new folder"
  equal "$(here show "$KEPT:skills/one")" "now a file" "the new file"
done

begin "a name with an accent is kept too, and a link is kept without what it points to"
mkdir -p "$LAPTOP/skills-of-mine/linked" && echo "mine" >"$LAPTOP/skills-of-mine/linked/note.ts"
run 0 save "With a folder"
HAD=$(here rev-parse HEAD)
cut_off "$UPDATE"
rm "$LAPTOP/shared.ts" && mkdir "$LAPTOP/shared.ts" && echo "accented" >"$LAPTOP/shared.ts/Résumé.ts"
mkdir -p "$WORK/elsewhere/linked" "$LAPTOP/skills-of-mine" && echo "elsewhere" >"$WORK/elsewhere/linked/note.ts"
ln -s "$WORK/elsewhere/linked" "$LAPTOP/skills-of-mine/linked"
run 0 go-back --cancel --yes
head_is "$HAD"
clean
KEPT=checkpoint/$(checkpoint kept)
equal "$(here show "$KEPT:shared.ts/Résumé.ts")" "accented" "the accented file"
equal "$(here show "$KEPT:skills-of-mine/linked")" "$WORK/elsewhere/linked" "the link"
equal "$(cat "$WORK/elsewhere/linked/note.ts")" "elsewhere" "the file behind the link"

begin "putting things back leaves what's behind a link alone, and a folder that replaced a file"
mkdir -p "$LAPTOP/real" "$LAPTOP/alias" && echo "same" >"$LAPTOP/real/same.ts" && echo "same" >"$LAPTOP/alias/same.ts"
echo "a file" >"$LAPTOP/was-a-file"
run 0 save "Two folders and a file"
TWO=$(checkpoint save)
rm -r "$LAPTOP/alias" "$LAPTOP/was-a-file"
ln -s real "$LAPTOP/alias"
mkdir "$LAPTOP/was-a-file" && echo "in it" >"$LAPTOP/was-a-file/now.ts"
run 0 save "A link and a folder"
HAD=$(here rev-parse HEAD)
cut_off "$TWO"
run 0 go-back --cancel --yes
[[ $LAST != *"left over"* ]] || fail "it calls something current a leftover"
head_is "$HAD"
clean

begin "a rename that only changes letter case doesn't look like a new file, and survives a cancel"
echo "same" >"$LAPTOP/Cased.ts"
run 0 save "Upper case"
UPPER=$(checkpoint save)
git -C "$OTHER" fetch -q origin && git -C "$OTHER" reset -q --hard origin/main
git -C "$OTHER" mv Cased.ts cased.ts && commit_all "$OTHER" "Lower case" && git -C "$OTHER" push -q origin main
run 0 save "After the rename"
HAD=$(here rev-parse HEAD)
equal "$(here ls-files | grep -i '^cased')" "cased.ts" "the renamed file"
clean
cut_off "$UPPER"
run 0 go-back --cancel --yes
[[ $LAST != *"left over"* ]] || fail "it calls the renamed file a leftover"
head_is "$HAD"
equal "$(cat "$LAPTOP/cased.ts")" "same" "the renamed file"
clean

if [[ $(here config --type=bool core.ignorecase) == true ]]; then
  begin "never-saved files in a folder named like a file, except for letter case, aren't lost"
  echo "old" >"$LAPTOP/notes"
  run 0 save "With notes"
  NOTES=$(checkpoint save)
  rm "$LAPTOP/notes" && echo "/Notes/" >>"$LAPTOP/.gitignore"
  run 0 save "Without notes"
  mkdir "$LAPTOP/Notes" && echo "never saved" >"$LAPTOP/Notes/mine.ts"
  run 2 go-back "$NOTES"
  run 1 go-back "$NOTES" --yes
  says "Notes/mine.ts"
  equal "$(cat "$LAPTOP/Notes/mine.ts")" "never saved" "the file in the folder"
  chmod 000 "$LAPTOP/Notes"
  run 1 go-back "$NOTES" --yes
  chmod 755 "$LAPTOP/Notes"
  says "nothing was undone"
  rm -r "$LAPTOP/Notes"

  echo "a file" >"$LAPTOP/plans"
  run 0 save "With plans"
  HAD=$(here rev-parse HEAD)
  cut_off "$NOTES"
  mkdir "$LAPTOP/Plans" && echo "never saved" >"$LAPTOP/Plans/mine.ts"
  run 0 go-back --cancel --yes
  head_is "$HAD"
  equal "$(here show "checkpoint/$(checkpoint kept):Plans/mine.ts")" "never saved" "the file in the folder"
  clean
fi
}

test_repos() {
start_with_an_update

begin "cancelling stops for a git repo that putting things back would delete or write into"
mkdir -p "$LAPTOP/skills-of-mine/linked" && echo "mine" >"$LAPTOP/skills-of-mine/linked/note.ts"
run 0 save "With a folder"
HAD=$(here rev-parse HEAD)
REPOS=(shared.ts app.txt.ts/sub skills-of-mine/linked)
for commits in "" yes; do
  cut_off "$UPDATE"
  rm "$LAPTOP/shared.ts" "$LAPTOP/app.txt.ts"
  for place in "${REPOS[@]}"; do
    git init -q "$LAPTOP/$place"
    echo "in a repo" >"$LAPTOP/$place/note.ts"
    [[ -z $commits ]] || git -C "$LAPTOP/$place" commit -q --allow-empty -m "Inner"
  done
  run 1 go-back --cancel --yes
  says "Move them out"
  for place in "${REPOS[@]}"; do
    says "  $place"
    equal "$(cat "$LAPTOP/$place/note.ts")" "in a repo" "the file in the repo"
    rm -rf "$LAPTOP/$place"
  done
  run 0 go-back --cancel --yes
  head_is "$HAD"
  clean
done

begin "it stops for repos inside or around a folder that took a file's place too"
mkdir -p "$LAPTOP/one/sub" "$LAPTOP/two" && echo "old" >"$LAPTOP/one/sub/a.ts" && echo "old" >"$LAPTOP/two/a.ts"
run 0 save "With folders"
FOLDERS=$(checkpoint save)
rm -r "$LAPTOP/one" "$LAPTOP/two" && echo "now a file" >"$LAPTOP/one" && echo "now a file" >"$LAPTOP/two"
mkdir "$LAPTOP/tool" "$LAPTOP/linked" && echo "docs" >"$LAPTOP/tool/docs" && echo "in" >"$LAPTOP/linked/in"
run 0 save "With files"
HAD=$(here rev-parse HEAD)
cut_off "$FOLDERS"
git init -q "$LAPTOP/one/sub" && git -C "$LAPTOP/one/sub" commit -q --allow-empty -m "Inner"
rm "$LAPTOP/two/a.ts" && git init -q "$LAPTOP/two/a.ts" && echo "in a repo" >"$LAPTOP/two/a.ts/p.ts"
git init -q "$LAPTOP/tool" && mkdir "$LAPTOP/tool/docs" && echo "in a repo" >"$LAPTOP/tool/docs/new.md"
mkdir -p "$WORK/behind/in" && ln -s "$WORK/behind" "$LAPTOP/linked"
printf 'tabbed\n' >"$LAPTOP/one/"$'a\tb'
run 1 go-back --cancel --yes
for place in one/sub two/a.ts tool; do
  says "  $place"$'\n'
  [[ -e $LAPTOP/$place/.git ]] || fail "the repo in $place is gone"
  rm -rf "$LAPTOP/$place"
done
[[ $LAST != *"tabbed"* && $LAST != *$'a\tb'* ]] || fail "it stops for a file it can keep"
run 0 go-back --cancel --yes
head_is "$HAD"
clean
KEPT=checkpoint/$(checkpoint kept)
equal "$(here show "$KEPT:linked")" "$WORK/behind" "the link"
equal "$(here show "$KEPT:one/"$'a\tb')" "tabbed" "the file with a tab in its name"
}

"test_${PART//-/_}"

for repo in "$LAPTOP" "$OTHER" "$UPSTREAM"; do
  [[ -z $(git -C "$repo" remote -v | grep -vF "$WORK/" || true) ]] || fail "$repo has a remote outside the test"
done
echo "All passed in $SECONDS s."
