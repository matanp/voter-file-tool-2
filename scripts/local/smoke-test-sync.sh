#!/bin/bash
# Tests for sync, on made-up data and throwaway repos. Writes to and restores over the database it's given.
#
#   POSTGRES_PRISMA_URL=postgresql://postgres:postgres@localhost:5432/scripts_local_sync_test \
#     LOCAL_PG_CONTAINER=<container> scripts/local/smoke-test-sync.sh updates|conflicts|ignored|failures|killed|pushes|extensions|report
#
# Runs that part of the tests. The parts can run at once, each on a database of its own.
# The database's name must end in _test. It has to be new, with the app's migrations applied and nothing else.
# `start` is replaced by a stand-in, which "builds" any version that has no broken.ts, and serves a few small pages.
# The migrations are applied for real.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/smoke-lib.sh"

PART=${1:-}
case $PART in
  updates) LOCAL_APP_PORT=39311 ;;
  conflicts) LOCAL_APP_PORT=39312 ;;
  failures) LOCAL_APP_PORT=39313 ;;
  killed) LOCAL_APP_PORT=39314 ;;
  pushes) LOCAL_APP_PORT=39315 ;;
  report) LOCAL_APP_PORT=39316 ;;
  extensions) LOCAL_APP_PORT=39317 ;;
  ignored) LOCAL_APP_PORT=39318 ;;
  *) die "Say which part: updates, conflicts, ignored, failures, killed, pushes, extensions or report (see --help)." ;;
esac
export LOCAL_APP_PORT LOCAL_OWN_PAGES=mine

# The app answers with the version it was started on, and records the cookie it gets for a page.
STAND_IN_START='#!/bin/bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
load_settings
HEAD=$(git -C "$ROOT" rev-parse HEAD)
echo "$HEAD ${1:-}" >>"$STARTS"
take_lock run 60 "another start"
if [[ ${1:-} == --build-only ]]; then
  stop_service web "the app"
  [[ ! -e $ROOT/broken.ts ]] || die "This step failed, so there is no app to open until it is fixed."
  # A build leaves folders that hold nothing, or nothing but ignored files.
  mkdir -p "$ROOT/apps/built/empty" "$ROOT/apps/report/public" && echo x >"$ROOT/apps/report/public/.DS_Store"
  exit 0
fi
[[ ! -e $ROOT/broken.ts ]] || die "This step failed, so there is no app to open until it is fixed."
stop_service web "the app"
start_service web setup node -e '\''
  const { existsSync, appendFileSync } = require("fs");
  const [root, head, port, cookies] = process.argv.slice(1);
  require("http").createServer((req, res) => {
    appendFileSync(cookies, `${req.url} ${req.headers.cookie}\n`);
    if (req.url === "/mine/fails" && existsSync(`${root}/fails.ts`)) res.statusCode = 500;
    if (req.url === "/mine/late" && existsSync(`${root}/late.ts`))
      return res.end(`<script>self.__next_f.push([1,"5:E{\\"digest\\":\\"2338\\"}\\n"])</script>`);
    if (req.url === "/mine/swapped" && existsSync(`${root}/late.ts`)) return res.end(`<script>$RX("B:0","2338")</script>`);
    if (req.url === "/mine/placeholder" && existsSync(`${root}/late.ts`)) return res.end(`<template data-dgst="2338"></template>`);
    res.end(`<script>$RX("B:0","NEXT_REDIRECT;replace;/x")</script>`.repeat(req.url === "/" ? 0 : 1) + `${head} ${process.env.VOTER} <script>self.__next_f.push([1,"5:E{\\"digest\\":\\"NEXT_REDIRECT;replace;/x\\"}\\n"])</script>`);
  }).listen(Number(port), "localhost");
'\'' "$ROOT" "$HEAD" "$LOCAL_APP_PORT" "$COOKIES"
for ((i = 0; i < 50; i++)); do port_in_use "$LOCAL_APP_PORT" && exit 0; sleep 0.1; done
die "The stand-in app did not start."'
export COOKIES=$WORK/cookies
source "$HERE/smoke-repos.sh"
export VOTER
stop_app() { "$HERE/stop" >/dev/null 2>&1 || true; cleanup; }
trap stop_app EXIT
serving() { equal "$(curl -s "http://localhost:$LOCAL_APP_PORT/" | cut -d' ' -f1)" "$1" "the version the app serves"; }

# What a real update needs to run Prisma, and this copy's own pages.
mkdir -p "$UPSTREAM/apps/frontend/src/app" "$UPSTREAM/docs"
cp "$FRONTEND/prisma/schema.prisma" "$UPSTREAM/apps/frontend/prisma/"
echo '{ "name": "app", "private": true }' >"$UPSTREAM/apps/frontend/package.json"
printf 'top\n\nmiddle\n\nbottom\n' >"$UPSTREAM/page.ts"
printf 'another\npage\n\nmiddle\n\nbottom\n' >"$UPSTREAM/other-page.ts"
commit_all "$UPSTREAM" "Ready for updates" && git -C "$UPSTREAM" push -q origin main
here pull -q --no-rebase upstream main && here push -q origin main
ln -s "$FRONTEND/node_modules" "$LAPTOP/apps/frontend/node_modules"
OWN=$LAPTOP/apps/frontend/src/app/mine
mkdir -p "$OWN/(group)/fails" "$OWN/late" "$OWN/placeholder" "$OWN/swapped" "$OWN/[id]" "$OWN/_private"
for folder in "$OWN" "$OWN/(group)/fails" "$OWN/late" "$OWN/placeholder" "$OWN/swapped" "$OWN/[id]" "$OWN/_private"; do echo x >"$folder/page.tsx"; done
echo "his chart" >"$LAPTOP/chart.ts"
run 0 save "Starting point"
START=$(here rev-parse HEAD)
query "create table public.notes (body text); insert into public.notes values ('entered before')"
query "insert into \"User\" (id, email, name, \"privilegeLevel\", \"updatedAt\")
  values ('local-admin', 'local-admin@example.invalid', 'Local Admin', 'Admin', now())"

MIGRATION=29990101000000_smoke_update
tables() { query "select to_regclass('public.from_update') is not null"; }
entered() { query "select string_agg(body, ',' order by body) from public.notes"; }
PR=100
# merge_pr TITLE BODY: merges what's in upstream's folder into its main and pushes it, with only the title in the merge
# commit, as GitHub does for upstream. Sets PR to its number.
merge_pr() {
  PR=$((PR + 1))
  git -C "$UPSTREAM" checkout -q -b "pr-$PR"
  commit_all "$UPSTREAM" "Work on $1"$'\n\n'"$2"$'\n\nCo-Authored-By: Someone <someone@example.com>'
  git -C "$UPSTREAM" checkout -q main
  git -C "$UPSTREAM" merge -q --no-ff -m "Merge pull request #$PR from someone/pr-$PR" -m "$1" "pr-$PR"
  git -C "$UPSTREAM" push -q origin main
}
add_migration() {
  mkdir -p "$UPSTREAM/apps/frontend/prisma/migrations/$1"
  echo "$2" >"$UPSTREAM/apps/frontend/prisma/migrations/$1/migration.sql"
}
not_updating() {
  clean
  [[ ! -e $LOCAL_STATE_DIR/updating ]] || fail "an update is still recorded"
  [[ -z $(find "$LOCAL_BACKUP_DIR" -name needed 2>/dev/null) ]] || fail "a backup is still marked as needed"
}
# part_of TITLE: that section of the last report.
part_of() { awk -v title="## $1" 'index($0, title) == 1 { on = 1; next } /^## / { on = 0 } on' <<<"$LAST"; }
part_says() { [[ $(part_of "$1") == *"$2"* ]] || fail "'$1' doesn't say '$2', but: $(part_of "$1")"; }

test_updates() {
begin "with nothing new, it says so"
run 0 sync start
says "There's no update"
not_updating

begin "it refuses while work isn't saved, or isn't pushed"
echo "new feature" >"$UPSTREAM/feature.ts"
merge_pr "feat: a new feature" "It does a thing."
echo "unsaved" >"$LAPTOP/unsaved.ts"
run 1 sync start
says "aren't saved yet"
commit_all "$LAPTOP" "Not pushed"
run 1 sync start
says "don't have the same version"
run 0 save "Push it"
START=$(here rev-parse HEAD)
run 1 sync finish
says "no update under way"
run 1 sync cancel
run 1 sync finish --push

begin "a clean update, from start to push"
run 0 sync start
says "# Update from upstream: 1 change"
part_says "Conflicts" "None."
part_says "What's in the update" "- #$PR feat: a new feature"
part_says "What's in the update" "    Work on feat: a new feature

    It does a thing."
[[ $LAST != *"Co-Authored-By"* ]] || fail "it prints who wrote each commit"
head_is "$START"
run 1 save "Meanwhile"
says "still being merged"
run 1 sync start
says "already under way"
run 1 sync finish --push
says "Nothing was pushed"
run 0 sync finish
MERGE=$(here rev-parse HEAD)
equal "$(here rev-parse HEAD^1 HEAD^2)" "$START"$'\n'"$(git -C "$UPSTREAM" rev-parse main)" "the merge's parents"
equal "$(online)" "$START" "origin's main before the push"
equal "$(cut -d' ' -f2 "$STARTS" | tail -n 2 | tr '\n' ,)" "--build-only,," "how start was called"
serving "$MERGE"
says "Opened 6 pages, and none shows an error"
says "/mine/[id]"
equal "$(count)" 0 "backups, with no migration"
equal "$(grep -c "^/mine/fails authjs.session-token=sync-check-" "$COOKIES")" 1 "signed-in visits to the page in a group"
equal "$(query 'select count(*) from "Session"')" 0 "sessions left behind"
echo "a fix he asked for" >"$LAPTOP/fix.ts"
run 1 save "Before the push"
says "isn't pushed yet"
run 1 go-back "$(checkpoint save)"
run 1 sync finish --push
says "Run scripts/local/sync finish first"
run 0 sync finish
equal "$(here show HEAD:fix.ts)" "a fix he asked for" "the fix"
run 0 sync finish --push
equal "$(online)" "$(here rev-parse HEAD)" "origin's main"
equal "$(git -C "$WORK/origin.git" rev-parse "checkpoint/$(checkpoint update)^{commit}")" "$START" "the pushed checkpoint"
not_updating
run 2 go-back "$(checkpoint update)"
[[ $LAST != *"weren't made by a save here"* ]] || fail "go-back calls the update someone else's change"

begin "an update with a migration: backed up, applied, and what was entered is kept"
START=$(here rev-parse HEAD)
add_migration "$MIGRATION" "create table public.from_update (id int);"
echo "version 2" >"$UPSTREAM/feature.ts"
merge_pr "feat: a table" ""
run 0 sync start
part_says "New database migrations" "$MIGRATION"
equal "$(tables)" f "the update's table before finish"
run 0 sync finish
equal "$(tables)" t "the update's table"
equal "$(entered)" "entered before" "what was entered"
equal "$(backup_info "$(newest undo)" label)" "Before the database changes of an update" "the backup"
[[ " $(backup_info "$(newest undo)" migrations) " != *"$MIGRATION"* ]] || fail "the backup is from after the migration"
run 0 sync finish --push
not_updating
UPDATE=$(checkpoint update)

begin "going back past the pushed update, and the next sync start offers it again"
query "insert into public.notes values ('entered after')"
run 2 go-back "$UPDATE"
run 0 go-back "$UPDATE" --yes
head_is "$START"
equal "$(tables)" f "the update's table"
equal "$(cat "$LAPTOP/feature.ts")" "new feature" "the file from the update before"
run 0 sync start
part_says "What's in the update" "- #$PR feat: a table"
part_says "New database migrations" "$MIGRATION"
equal "$(cat "$LAPTOP/feature.ts")" "version 2" "the undone change, back again"
run 0 sync finish
equal "$(tables)" t "the update's table, applied again"
run 0 sync finish --push
equal "$(online)" "$(here rev-parse HEAD)" "origin's main"

begin "a fix pushed online meanwhile comes along with the push"
echo "version 3" >"$UPSTREAM/feature.ts"
merge_pr "feat: more" ""
run 0 sync start
run 0 sync finish
push_fix shared.ts "urgent"
run 0 sync finish --push
equal "$(cat "$LAPTOP/shared.ts")" "urgent" "the fix"
equal "$(online)" "$(here rev-parse HEAD)" "origin's main"
not_updating
}

test_conflicts() {
begin "a conflicted update names the change it conflicts with, and is finished once it's settled"
echo "his version" >"$LAPTOP/shared.ts"
sed -i.bak 's/^top$/his top/' "$LAPTOP/page.ts" && rm "$LAPTOP/page.ts.bak"
rm "$LAPTOP/app.txt.ts"
run 0 save "His changes"
START=$(here rev-parse HEAD)
echo "unrelated" >"$UPSTREAM/other.ts"
merge_pr "feat: unrelated" ""
echo "upstream's version" >"$UPSTREAM/shared.ts"
echo "upstream's too" >"$UPSTREAM/app.txt.ts"
merge_pr "feat: sort the page" ""
run 0 sync start
part_says "Conflicts" "- shared.ts
    both changed it
    upstream: #$PR feat: sort the page"
part_says "Conflicts" "- app.txt.ts
    deleted here, changed by upstream"
[[ $(part_of "Conflicts") != *unrelated* ]] || fail "it names a change that isn't in conflict"
run 1 sync finish
says "  shared.ts"
says "git add -- FILE"
here add shared.ts && here rm -q app.txt.ts
run 1 sync finish
says "still have both versions in them"
head_is "$START"
echo "both, somehow" >"$LAPTOP/shared.ts"
echo "his behaviour, moved" >"$LAPTOP/moved.ts"
run 0 sync finish
equal "$(here show HEAD:shared.ts)" "both, somehow" "the settled file"
equal "$(here show HEAD:moved.ts)" "his behaviour, moved" "the file made while settling"
[[ ! -e $LAPTOP/app.txt.ts ]] || fail "the file he deleted is back"
run 0 sync finish --push
not_updating

begin "keeping his version of everything still counts as taking the update"
START=$(here rev-parse HEAD)
echo "upstream again" >"$UPSTREAM/shared.ts"
merge_pr "feat: sort it again" ""
run 0 sync start
here checkout -q --ours shared.ts && here add shared.ts
run 0 sync finish
equal "$(here diff --name-only "$START" HEAD)" "" "changed files"
run 0 sync finish --push
run 0 sync start
says "There's no update"

begin "changes to agent files and data files are refused while settling"
START=$(here rev-parse HEAD)
echo "more" >"$UPSTREAM/other.ts"
echo "upstream's rule" >>"$UPSTREAM/AGENTS.md"
merge_pr "feat: other" ""
run 0 sync start
echo "his rule" >>"$LAPTOP/AGENTS.md"
echo "$VOTER" >"$LAPTOP/voters.csv"
run 1 sync finish
says "voters.csv"
says "git restore"
here rev-parse -q --verify MERGE_HEAD >/dev/null || fail "the merge isn't open any more"
(cd "$LAPTOP" && eval "$(sed -n 's/^  \(git restore .*\)/\1/p' <<<"$LAST")")
rm "$LAPTOP/voters.csv"
run 0 sync finish
equal "$(cat "$LAPTOP/AGENTS.md")" "$(cat "$UPSTREAM/AGENTS.md")" "upstream's agent file"
run 0 sync finish --push

begin "a change to an agent file in a merge that was committed by hand is refused too"
echo "even more" >"$UPSTREAM/other.ts"
merge_pr "feat: other again" ""
run 0 sync start
echo "his rule" >>"$LAPTOP/AGENTS.md"
commit_all "$LAPTOP" "Merged by hand"
run 1 sync finish
says "git restore"
(cd "$LAPTOP" && eval "$(sed -n 's/^  \(git restore .*\)/\1/p' <<<"$LAST")")
run 0 sync finish
run 0 sync finish --push

begin "cancelling halfway puts everything back, and keeps what was settled on this computer only"
START=$(here rev-parse HEAD) UPDATES=$(here tag -l 'checkpoint/*-update' | wc -l)
echo "a third time" >"$UPSTREAM/shared.ts"
echo "new" >"$UPSTREAM/new.ts"
merge_pr "feat: sort it a third time" ""
run 0 sync start
echo "half settled" >"$LAPTOP/shared.ts"
echo "new here" >"$LAPTOP/new-here.ts"
run 2 sync cancel
says "Nothing has changed yet"
here rev-parse -q --verify MERGE_HEAD >/dev/null || fail "the preview changed something"
echo "$VOTER" >"$LAPTOP/voters.csv"
run 1 sync cancel --yes
says "Move them out"
says "voters.csv"
equal "$(cat "$LAPTOP/voters.csv")" "$VOTER" "the data file, still where it was"
rm "$LAPTOP/voters.csv"
run 0 sync cancel --yes
head_is "$START"
not_updating
serving "$START"
! here grep -q "$VOTER" $(here rev-list --all) || fail "the voter file is in git"
for file in new.ts new-here.ts; do [[ ! -e $LAPTOP/$file ]] || fail "$file is still there"; done
KEPT=checkpoint/$(checkpoint kept)
equal "$(here show "$KEPT:shared.ts")" "half settled" "the kept file"
equal "$(here show "$KEPT:new-here.ts")" "new here" "the kept new file"
equal "$(here tag -l 'checkpoint/*-update' | wc -l)" "$UPDATES" "updates in go-back's list"
run 0 go-back --list
says "Files from an update that was cancelled: $KEPT"
echo "on we go" >"$LAPTOP/on.ts"
run 0 save "After cancelling"
[[ -z $(git -C "$WORK/origin.git" tag -l 'checkpoint/*-kept') ]] || fail "the kept files are online"
run 0 sync start
part_says "What's in the update" "feat: sort it a third time"
KEPTS=$(here tag -l 'checkpoint/*-kept' | wc -l)
run 0 sync cancel --yes
equal "$(here tag -l 'checkpoint/*-kept' | wc -l)" "$KEPTS" "kept copies, with nothing settled"

begin "cancelling stops for a never-saved file where the old version has one"
echo "tracked" >"$UPSTREAM/made.ts"
merge_pr "feat: made" ""
run 0 sync start
echo "settled" >"$LAPTOP/shared.ts" && here add shared.ts
run 0 sync finish
run 0 sync finish --push
git -C "$UPSTREAM" rm -q made.ts && echo "/made.ts" >>"$UPSTREAM/.gitignore"
merge_pr "chore: ignore made.ts" ""
run 0 sync start
echo "never saved" >"$LAPTOP/made.ts"
run 1 sync cancel --yes
says "made.ts"
run 1 sync finish
says "cut off while it was being cancelled"
equal "$(cat "$LAPTOP/made.ts")" "never saved" "the file"
rm "$LAPTOP/made.ts"
run 0 sync cancel --yes
equal "$(cat "$LAPTOP/made.ts")" "tracked" "the old version's file"
not_updating

begin "an update that would replace a never-saved file doesn't start"
mkdir -p "$LAPTOP/.claude/skills/clash" && echo "his" >"$LAPTOP/.claude/skills/clash/SKILL.md"
mkdir -p "$UPSTREAM/.claude/skills/clash" && echo "theirs" >"$UPSTREAM/.claude/skills/clash/SKILL.md"
git -C "$UPSTREAM" add -f .claude/skills
merge_pr "feat: a skill" ""
run 1 sync start
says ".claude/skills/clash/SKILL.md"
equal "$(cat "$LAPTOP/.claude/skills/clash/SKILL.md")" "his" "his skill"
not_updating
}

test_ignored() {
begin "an update that stops ignoring a file doesn't start, whichever .gitignore had the rule"
START=$(here rev-parse HEAD)
UPDATES=$(here tag -l 'checkpoint/*-update' | wc -l)
mkdir -p "$UPSTREAM/tools" && echo "/runs/" >"$UPSTREAM/tools/.gitignore" && echo "x" >"$UPSTREAM/tools/a.ts"
merge_pr "chore: a tool" ""
run 0 sync start
echo "settled" >"$LAPTOP/shared.ts" && here add shared.ts
run 0 sync finish
run 0 sync finish --push
START=$(here rev-parse HEAD)
UPDATES=$(here tag -l 'checkpoint/*-update' | wc -l)
mkdir -p "$LAPTOP/tools/runs" "$LAPTOP/.agents"
echo "$VOTER" >"$LAPTOP/tools/runs/out.json" && echo "$VOTER" >"$LAPTOP/.agents/list.json"
git -C "$UPSTREAM" rm -q -r tools
sed -i.bak '/^\.agents\/$/d' "$UPSTREAM/.gitignore" && rm "$UPSTREAM/.gitignore.bak"
merge_pr "chore: stop ignoring two folders" ""
run 1 sync start
says "No update was started"
says "  .agents/"
says "  tools/"
head_is "$START"
not_updating
equal "$(here tag -l 'checkpoint/*-update' | wc -l)" "$UPDATES" "updates in go-back's list"
equal "$(cat "$LAPTOP/tools/runs/out.json")" "$VOTER" "the ignored file"

begin "one that stops being ignored while the update is settled is refused, and left alone by cancel"
mv "$LAPTOP/.agents" "$LAPTOP/tools/runs" "$WORK/"
echo "his last line" >>"$LAPTOP/.gitignore"
run 0 save "His ignore rule"
START=$(here rev-parse HEAD)
echo "upstream's last line" >>"$UPSTREAM/.gitignore"
merge_pr "chore: ignore more" ""
mkdir -p "$LAPTOP/exports" && echo "$VOTER" >"$LAPTOP/exports/list.json" && echo "/exports/" >>"$LAPTOP/.git/info/exclude"
run 0 sync start
part_says "Conflicts" "- .gitignore"
git -C "$UPSTREAM" show main:.gitignore >"$LAPTOP/.gitignore" && here add .gitignore
: >"$LAPTOP/.git/info/exclude"
for staged in "" yes; do
  [[ -z $staged ]] || here add -A
  run 1 sync finish
  says "Git ignored these files before the update"
  says "  exports/list.json"
done
mkdir "$WORK/moved-out"
commit_all "$LAPTOP" "Merged by hand"
run 1 sync finish
says "A commit made by hand"
says "  exports/list.json"
mv "$LAPTOP/exports/list.json" "$WORK/moved-out/" && here add -A
run 1 sync finish
says "also once the files are gone"
mkdir -p "$LAPTOP/exports" && mv "$WORK/moved-out/list.json" "$LAPTOP/exports/"
run 0 sync cancel --yes
says "the next save would include them"
says "  exports/"
[[ $LAST != *"apps/"* ]] || fail "it names folders that hold nothing to save"
equal "$(cat "$LAPTOP/exports/list.json")" "$VOTER" "the file, still where it was"
KEPT=checkpoint/$(checkpoint kept)
[[ -z $(here log --format=%h "$KEPT" -- exports) ]] || fail "the file is in the kept copy, or in its history"
rm -r "$LAPTOP/exports"
head_is "$START"
not_updating

begin "a file made after the start, where the old version ignores it, is refused too, and the advice works once it's staged"
mkdir -p "$LAPTOP/his area" && echo "/private/" >"$LAPTOP/his area/.gitignore"
echo "/lists/" >>"$LAPTOP/.gitignore"
run 0 save "His lists"
START=$(here rev-parse HEAD)
run 0 sync start
mkdir "$LAPTOP/lists" && echo "$VOTER" >"$LAPTOP/lists/list.json" && echo "his" >"$LAPTOP/apps/report/public/new.ts"
mkdir "$LAPTOP/his area/private" && echo "$VOTER" >"$LAPTOP/his area/private/list.json" && rm "$LAPTOP/his area/.gitignore"
echo "odd" >"$LAPTOP/:!odd.ts"
git -C "$UPSTREAM" show main:.gitignore >"$LAPTOP/.gitignore" && here add -A
run 1 sync finish
says "  lists/list.json"
says "  his area/private/list.json"
[[ $LAST != *new.ts* ]] || fail "it refuses a file that was never ignored"
run 0 sync cancel --yes
equal "$(cat "$LAPTOP/lists/list.json")" "$VOTER" "the file, still where it was"
equal "$(cat "$LAPTOP/his area/private/list.json")" "$VOTER" "the file that a nested .gitignore covers"
rm -r "$LAPTOP/his area/private"
equal "$(here show "checkpoint/$(checkpoint kept):apps/report/public/new.ts")" "his" "his new file, in the kept copy"
for advice in move exclude; do
  run 0 sync start
  git -C "$UPSTREAM" show main:.gitignore >"$LAPTOP/.gitignore" && here add -A
  run 1 sync finish
  if [[ $advice == move ]]; then mv "$LAPTOP/lists" "$WORK/moved-lists"; else echo "/lists/" >>"$LAPTOP/.git/info/exclude"; fi
  run 0 sync finish
  [[ -z $(here ls-tree -r --name-only HEAD -- lists) ]] || fail "the file is in the commit"
  [[ $advice == exclude ]] || { run 0 sync cancel --yes; mv "$WORK/moved-lists" "$LAPTOP/lists"; }
done
equal "$(cat "$LAPTOP/lists/list.json")" "$VOTER" "the file that stays here"
run 0 sync finish --push
rm -r "$LAPTOP/lists"

begin "a saved skill that's moved while settling stays in the code, and a new one is named as left out"
mkdir -p "$LAPTOP/.claude/skills/old-name" && printf 'a skill\nwith\nsome\nlines\n' >"$LAPTOP/.claude/skills/old-name/SKILL.md"
(cd "$LAPTOP" && run 0 commit-skill "A skill" .claude/skills/old-name)
run 0 save "A skill"
echo "x" >"$UPSTREAM/skills.ts"
merge_pr "feat: skills" ""
run 0 sync start
here mv .claude/skills/old-name .claude/skills/new-name
mkdir "$LAPTOP/.claude/skills/second" && echo "another" >"$LAPTOP/.claude/skills/second/SKILL.md"
here add -f .claude/skills/second
run 0 sync finish
says "Left out of the code"
says "  .claude/skills/second/SKILL.md"
equal "$(here ls-tree -r --name-only HEAD -- .claude/skills)" ".claude/skills/new-name/SKILL.md" "the skills in the code"
equal "$(cat "$LAPTOP/.claude/skills/second/SKILL.md")" "another" "the new skill, still in the folder"
run 0 sync finish --push
(cd "$LAPTOP" && run 0 commit-skill "Another" .claude/skills/second)
run 0 save "Another"

begin "a cancel that's killed while it tidies up can be followed by a new update"
echo "y" >"$UPSTREAM/skills.ts"
merge_pr "feat: more skills" ""
START=$(here rev-parse HEAD)
run 0 sync start
mkdir "$WORK/bin"
printf '#!/bin/bash\n"%s" "$@"\n[[ "$*" != *update-old-rules* ]] || kill -KILL $PPID\n' "$(command -v rm)" >"$WORK/bin/rm"
chmod +x "$WORK/bin/rm"
PATH=$WORK/bin:$PATH run 137 sync cancel --yes
head_is "$START"
run 0 sync start
run 0 sync cancel --yes
not_updating

begin "a data file in the code that was overwritten isn't kept in git either"
echo "made up" >"$UPSTREAM/sample.csv"
merge_pr "feat: a sample" ""
run 0 sync start
run 0 sync finish
run 0 sync finish --push
echo "x" >"$UPSTREAM/after-sample.ts"
merge_pr "feat: after the sample" ""
run 0 sync start
echo "$VOTER" >"$LAPTOP/sample.csv"
run 1 sync cancel --yes
says "  sample.csv"
here checkout -q HEAD -- sample.csv
run 0 sync cancel --yes
! git -C "$WORK/origin.git" grep -q "$VOTER" $(git -C "$WORK/origin.git" rev-list --all) || fail "voter data is online"
clean
}

test_failures() {
run 0 start
serving "$START"

begin "a build that fails leaves the database alone, and cancelling brings the old version back"
add_migration "$MIGRATION" "create table public.from_update (id int);"
echo x >"$UPSTREAM/broken.ts"
merge_pr "feat: doesn't build here" ""
run 0 sync start
run 1 sync finish
says "doesn't build yet"
says "The database hasn't been changed"
equal "$(tables)" f "the update's table"
equal "$(count)" 0 "backups"
equal "$(online)" "$START" "origin's main"
run 1 sync finish --push
run 2 sync cancel
[[ $LAST != *"The database goes back"* ]] || fail "it says the database changes"
run 0 sync cancel --yes
head_is "$START"
serving "$START"
not_updating

begin "a build that fails can be fixed and finished"
run 0 sync start
run 1 sync finish
rm "$LAPTOP/broken.ts"
run 0 sync finish
equal "$(tables)" t "the update's table"
serving "$(here rev-parse HEAD)"

begin "cancelling after finish restores the database too"
query "insert into public.notes values ('entered after')"
run 2 sync cancel
says "Anything entered or loaded in the app since then is lost"
equal "$(tables)" t "the update's table after a preview"
run 0 sync cancel --yes
head_is "$START"
equal "$(online)" "$START" "origin's main"
equal "$(tables)" f "the update's table"
equal "$(entered)" "entered before" "what was entered"
serving "$START"
not_updating

begin "a second finish with another migration still cancels to before the first"
run 0 sync start
rm "$LAPTOP/broken.ts"
run 0 sync finish
SECOND=$LAPTOP/apps/frontend/prisma/migrations/29990101000001_second
mkdir "$SECOND" && echo "create table public.from_second (id int);" >"$SECOND/migration.sql"
run 0 sync finish
equal "$(query "select to_regclass('public.from_second') is not null")" t "the second table"
run 0 sync cancel --yes
equal "$(tables)" f "the first table"
equal "$(query "select to_regclass('public.from_second') is not null")" f "the second table"
equal "$(entered)" "entered before" "what was entered"
not_updating

begin "a migration that fails puts the database back, says nothing about the rows, and can be cancelled"
git -C "$UPSTREAM" rm -q broken.ts
add_migration 29990102000000_fails "insert into public.notes values ('$VOTER'); select * from public.missing_$VOTER;"
merge_pr "feat: a migration that fails" ""
run 0 sync start
[[ ! -e $LAPTOP/broken.ts ]] || here rm -q broken.ts
run 1 sync finish
says "the database was put back as it was"
equal "$(tables)" f "the first migration's table"
equal "$(entered)" "entered before" "what was entered"
run 1 sync finish
says "the database was put back as it was"
run 0 sync cancel --yes
head_is "$START"
serving "$START"
not_updating
[[ $(cat "$OUTPUT") != *"$VOTER"* ]] || fail "the output quotes a row"
}

test_killed() {
begin "one that's killed during the migration can only be cancelled, and that restores the database"
add_migration "$MIGRATION" "create table public.from_update (id int);"
merge_pr "feat: a table" ""
run 0 sync start
mkdir -p "$WORK/bin"
REAL_PNPM=$(command -v pnpm)
# Applies the migrations, then kills the sync that asked for it.
printf '#!/bin/bash\n"%s" "$@"\nkill -KILL "$(cat "%s")"\nsleep 1\n' "$REAL_PNPM" "$WORK/sync-pid" >"$WORK/bin/pnpm"
chmod +x "$WORK/bin/pnpm"
got=0
PATH=$WORK/bin:$PATH "$HERE/sync" finish >>"$OUTPUT" 2>&1 & one=$!
echo "$one" >"$WORK/sync-pid"
wait "$one" || got=$?
equal "$got" 137 "exit code"
rm "$WORK/bin/pnpm"
equal "$(tables)" t "the update's table"
run 1 sync finish
says "cut off while it was changing the database"
for i in 1 2 3 4 5 6 7 8 9 10 11; do run 0 backup --undo "Newer $i"; done
run 0 sync cancel --yes
equal "$(tables)" f "the update's table"
head_is "$START"
not_updating
}

test_pushes() {
mkdir "$WORK/bin"
begin "a sign-in left by a check that was killed is deleted, and no page's text is printed or left behind"
query "insert into \"Session\" (\"sessionToken\", \"userId\", expires, \"updatedAt\")
  values ('sync-check-old', 'local-admin', now() + interval '7 days', now()), ('his-own', 'local-admin', now() + interval '7 days', now())"
echo "x" >"$UPSTREAM/plain.ts"
merge_pr "feat: plain" ""
run 0 sync start
LOCAL_OWN_PAGES=mien run 0 sync finish
says "apps/frontend/src/app/mien doesn't exist"
equal "$(query 'select "sessionToken" from "Session"')" "his-own" "the sessions left"
query 'delete from "Session"'
run 0 sync finish
[[ $(curl -s "http://localhost:$LOCAL_APP_PORT/") == *"$VOTER"* ]] || fail "the test's pages hold no voter"
! grep -q "$VOTER" "$OUTPUT" || fail "a page's text was printed"
[[ -z $(grep -rl "$VOTER" "$LOCAL_STATE_DIR" || true) ]] || fail "a page's text was left behind"
run 0 sync finish --push

begin "a page that shows an error is named, and the update can still be pushed"
echo x >"$UPSTREAM/fails.ts" && echo x >"$UPSTREAM/late.ts"
merge_pr "feat: breaks two of his pages" ""
run 0 sync start
run 3 sync finish
says "These pages show an error:
  /mine/fails
  /mine/late
  /mine/placeholder
  /mine/swapped"
equal "$(query 'select count(*) from "Session"')" 0 "sessions left behind"

begin "a push that can't get through leaves the update here, and it can be tried again"
here remote set-url origin "$WORK/nowhere.git"
run 3 sync finish --push
says "isn't pushed"
here remote set-url origin "$WORK/origin.git"
REAL_GIT=$(command -v git)
# The push lands, but sync is killed before it hears so.
printf '#!/bin/bash\n"%s" "$@"; got=$?\n[[ "$*" != *" push "* ]] || { kill -KILL $PPID; }\nexit $got\n' "$REAL_GIT" >"$WORK/bin/git"
chmod +x "$WORK/bin/git"
PATH=$WORK/bin:$PATH run 137 sync finish --push
equal "$(online)" "$(here rev-parse HEAD)" "origin's main"
echo "later work" >"$LAPTOP/later.ts"
run 1 save "Later work"
here remote set-url origin "$WORK/nowhere.git"
run 1 sync finish
says "can't be reached"
here remote set-url origin "$WORK/origin.git"
run 0 sync finish
says "was pushed before that was cut off"
[[ -f $LAPTOP/later.ts ]] || fail "the later work is gone"
run 0 save "Later work"
not_updating

begin "a push that was cut off before it landed can be tried again"
echo "x" >"$UPSTREAM/again.ts"
merge_pr "feat: again" ""
run 0 sync start
run 3 sync finish
printf '#!/bin/bash\n[[ "$*" != *" push "* ]] || { kill -KILL $PPID; exit 1; }\nexec "%s" "$@"\n' "$REAL_GIT" >"$WORK/bin/git"
PATH=$WORK/bin:$PATH run 137 sync finish --push
run 0 sync finish --push
equal "$(online)" "$(here rev-parse HEAD)" "origin's main"
not_updating
run 0 go-back --list
says "Before an update from upstream"
}

test_extensions() {
EXT=$LAPTOP/packages/extensions/prisma/migrations/29990101000000_his
mkdir -p "$EXT" && echo "-- his table" >"$EXT/migration.sql"
here add -A && here commit -q -m "His table" && here push -q origin main
START=$(here rev-parse HEAD)
add_migration "$MIGRATION" "create table public.from_update (id int);"
merge_pr "feat: a table" ""

begin "without the extensions' script it stops before the backup"
run 0 sync start
rm -f "$LAPTOP/scripts/local/extensions-migrate"
run 1 sync finish
says "no scripts/local/extensions-migrate"
equal "$(count)" 0 "backups"
run 0 sync cancel --yes

begin "the extensions' migrations are applied, with the name of the backup"
cat >"$UPSTREAM/scripts/local/extensions-migrate" <<'STAND_IN'
#!/bin/bash
echo "$*" >>"$EXTENSION_CALLS"
echo "$EXTENSION_SAYS"
[[ $EXTENSION_EXIT != 1 ]] || docker exec "$LOCAL_PG_CONTAINER" psql -q -U postgres -d "${POSTGRES_PRISMA_URL##*/}" -c "delete from public.notes"
exit "$EXTENSION_EXIT"
STAND_IN
chmod +x "$UPSTREAM/scripts/local/extensions-migrate"
merge_pr "feat: the script" ""
export EXTENSION_CALLS=$WORK/extension-calls EXTENSION_EXIT=2 EXTENSION_SAYS="It deletes a table."
run 0 sync start
run 1 sync finish
says "The database wasn't changed"
says "It deletes a table."
equal "$(cat "$EXTENSION_CALLS")" "--after-backup $(newest undo)" "how the script was called"
equal "$(tables)" f "the update's table"
EXTENSION_EXIT=1 EXTENSION_SAYS="A row: $VOTER"
run 1 sync finish
[[ $LAST != *"$VOTER"* ]] || fail "the output quotes a row"
grep -q "$VOTER" "$LOGS/migrate.log" || fail "the log doesn't have the details"
says "the database was put back as it was"
equal "$(entered)" "entered before" "what was entered"
EXTENSION_EXIT=0
run 0 sync finish
equal "$(tables)" t "the update's table"
run 0 sync cancel --yes
equal "$(tables)" f "the update's table"
head_is "$START"
not_updating
}

test_report() {
LEDGER=.claude/customisations.md
begin "without a ledger, it says that it couldn't check"
echo "x" >"$UPSTREAM/one.ts"
merge_pr "feat: one" ""
run 0 sync start
part_says "Customisations it touches" "Couldn't check: there's no $LEDGER"
run 0 sync cancel --yes

begin "the ledger's entries, clean merges, agent files, settings and scripts are reported"
mkdir -p "$LAPTOP/src/[id]" "$LAPTOP/.claude" && echo "his" >"$LAPTOP/src/[id]/view.ts"
sed -i.bak 's/^top$/his top/' "$LAPTOP/page.ts" && rm "$LAPTOP/page.ts.bak"
cat >"$LAPTOP/$LEDGER" <<'LEDGER'
# What this copy changes

```
## An example, not an entry
Files: page.ts
```

## Sorts by last name
Files: `page.ts`, src/[id]/*.ts
Keep mine.

## Nobody wrote down where this is
Keep mine.

## Something upstream leaves alone
Files: chart.ts

## A folder upstream changes
- **Files:** docs/

## Its file has a typo
Files: pgae.ts

## Its files carry on
Files: chart.ts,
  .claude/settings.json

## Its files carry on without a comma
Files: chart.ts
- `scripts/local/stop`
Keep mine.

## Its files have no ending
Files: chart.ts
- .gitignore
Dockerfile

## He moved it
Files: his/moved.ts
LEDGER
mkdir "$LAPTOP/his" && here mv other-page.ts his/moved.ts
run 0 save "His changes, and the list of them"
sed -i.bak 's/^bottom$/new bottom/' "$UPSTREAM/page.ts" && rm "$UPSTREAM/page.ts.bak"
sed -i.bak 's/^bottom$/new bottom/' "$UPSTREAM/other-page.ts" && rm "$UPSTREAM/other-page.ts.bak"
merge_pr "feat: a new bottom" "## Why
Because."
CLEAN_PR=$PR
echo "/more/" >>"$UPSTREAM/.gitignore" && echo "x" >"$UPSTREAM/Dockerfile"
merge_pr "chore: root files" ""
echo "a guide" >"$UPSTREAM/docs/guide.md"
merge_pr "docs: a guide" ""
echo "line 4" >>"$UPSTREAM/.claude/settings.json"
echo "# changed" >>"$UPSTREAM/scripts/local/stop"
mkdir -p "$UPSTREAM/apps/frontend/.claude/skills/run" "$UPSTREAM/skills/two"
echo "rules" >"$UPSTREAM/apps/AGENTS.md"
echo "a skill" >"$UPSTREAM/skills/two/SKILL.md"
echo "a skill" >"$UPSTREAM/apps/frontend/.claude/skills/run/SKILL.md"
git -C "$UPSTREAM" add -f apps/frontend/.claude
merge_pr "chore: agent files and scripts" ""
run 0 sync start
part_says "Conflicts" "None."
part_says "Changed here and by upstream, merged cleanly" "- page.ts
    upstream: #$CLEAN_PR feat: a new bottom"
HITS=$(part_of "Customisations it touches")
part_says "Customisations it touches" "- Sorts by last name
    page.ts: merged cleanly"
part_says "Customisations it touches" "- Nobody wrote down where this is
    (it has no Files: line"
part_says "Customisations it touches" "- A folder upstream changes
    docs/guide.md: merged cleanly"
part_says "Customisations it touches" "- Its file has a typo
    (its Files: line has \"pgae.ts\""
part_says "Customisations it touches" "- Its files carry on
    .claude/settings.json: merged cleanly"
part_says "Customisations it touches" "- Its files carry on without a comma
    scripts/local/stop: merged cleanly"
part_says "Customisations it touches" "- Its files have no ending
    .gitignore: merged cleanly
    Dockerfile: merged cleanly"
part_says "Customisations it touches" "- He moved it
    other-page.ts (here his/moved.ts): merged cleanly"
[[ $HITS != *"leaves alone"* && $HITS != *"An example"* ]] || fail "it lists an entry the update doesn't touch"
part_says "New database migrations" "None."
part_says "Changes to scripts/local" "Work on chore: agent files and scripts"
part_says "New agent files that load by themselves" "- apps/AGENTS.md"
part_says "New agent files that load by themselves" "- apps/frontend/.claude/skills/run/SKILL.md"
[[ $(part_of "New agent files") != *skills/two* ]] || fail "it lists a skill that doesn't load by itself"
part_says "Changes to .claude/settings.json" "+line 4"
part_says "What's in the update" "- #$((CLEAN_PR + 2)) docs: a guide [dev-only]"
part_says "What's in the update" "- #$CLEAN_PR feat: a new bottom
    Work on feat: a new bottom

    ## Why
    Because."
equal "$(cat "$LOCAL_STATE_DIR/update-report")" "${LAST%%$'\n\n'Nothing is committed yet*}" "the report on disk"
run 0 sync finish
run 0 sync finish --push

begin "an entry with no Files: line isn't a hit when upstream changes nothing this copy did"
echo "x" >"$UPSTREAM/two.ts"
merge_pr "feat: two" ""
run 0 sync start
part_says "Customisations it touches" "None."
run 0 sync cancel --yes

begin "a file that upstream renamed is found under both names"
git -C "$UPSTREAM" mv page.ts renamed.ts
merge_pr "refactor: rename the page" ""
run 0 sync start
part_says "Changed here and by upstream, merged cleanly" "- page.ts (now renamed.ts)
    upstream: #$PR refactor: rename the page"
part_says "Customisations it touches" "- Sorts by last name"
equal "$(head -n 1 "$LAPTOP/renamed.ts")" "his top" "his change, in the renamed file"
run 0 sync cancel --yes

begin "help and mistakes"
run 0 sync --help
says "scripts/local/sync start"
run 1 sync
run 1 sync begin
run 1 sync cancel --push
LOCAL_LEDGER_FILE=../x run 1 sync start
says "LOCAL_LEDGER_FILE must be a path inside the repo"
}

"test_$PART"

no_outside_remotes
echo "All passed in $SECONDS s."
