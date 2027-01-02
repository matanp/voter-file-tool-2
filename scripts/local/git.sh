# Shared by save, commit-skill, go-back and sync. Source it after lib.sh; don't run it. Call git_setup after load_settings.
# File descriptor 7 holds the git lock.

# Upstream's own agent files, from the repo's root. A downstream copy keeps them as they are.
UPSTREAM_AGENT_FILES=(CLAUDE.md AGENTS.md skills docs/agents user-stories .claude/agents .claude/settings.json
  apps/frontend/.claude)
MAX_FILE_MB=5
CHECKPOINT_NAME='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}Z-(save|update|undone)$'

git_setup() {
  need git
  need perl
  GIT_LOG=$LOGS/git.log
  GOING_BACK=$LOCAL_STATE_DIR/going-back   # there only while a go-back is between its first change and its last
  UPDATING=$LOCAL_STATE_DIR/updating       # there from `sync start` until the update is pushed or cancelled
}

# The log is emptied only with the lock held, or a second command would wipe the details of one still running.
lock_git() {
  take_lock git 600 "$1"
  : >"$GIT_LOG"
}

# git can start a daemon that would keep the locks, and must never wait for a password.
g() { g_reading "$@" </dev/null; }
# The same, for a command that reads its input.
g_reading() {
  GIT_TERMINAL_PROMPT=0 GIT_EDITOR=true git -C "$ROOT" -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30 "$@" \
    7>&- 8>&- 9>&-
}
gq() { g "$@" >>"$GIT_LOG" 2>&1; }

# check_repo [update]: refuses while anything is half done in the repo, or it isn't on main. With "update", an update may
# be open.
check_repo() {
  local state
  [[ ! -f $GOING_BACK ]] ||
    die "Going back was cut off partway. Put things back first: scripts/local/go-back --cancel"
  if [[ ${1:-} != update ]]; then
    ! merge_open || die "An update is still being merged, so nothing was done. Finish or cancel the update first."
    [[ ! -f $UPDATING ]] ||
      die "An update isn't pushed yet, so nothing was done. Once the app looks right: scripts/local/sync finish --push. To include more changes: scripts/local/sync finish. To drop the update: scripts/local/sync cancel"
  fi
  for state in CHERRY_PICK_HEAD REVERT_HEAD rebase-merge rebase-apply; do
    [[ ! -e $(g rev-parse --path-format=absolute --git-path "$state") ]] ||
      die "Another git operation is half done here ($state), so nothing was done. Finish or cancel it first."
  done
  [[ $(g symbolic-ref -q HEAD || true) == refs/heads/main ]] ||
    die "This folder isn't on the main branch, so nothing was done. Switch back to main first."
  gq remote get-url origin || die "This folder has no online copy to save to (the git remote \"origin\")."
}

merge_open() { [[ -e $(g rev-parse --path-format=absolute --git-path MERGE_HEAD) ]]; }

# --- Checkpoints ---
# Annotated tags, checkpoint/<UTC time>-<kind>, whose message is a label in plain words. Kinds: "save" marks the result of
# a save, "update" the version just before an update, "undone" the version just before a go-back. Names sort by time.
# "kept" holds files that changed while a go-back failed, or while an update that was cancelled was being settled. They may be anything, so it's never pushed or gone back to.

KEPT_FROM_UPDATE="Files from an update that was cancelled"

# make_checkpoint KIND LABEL [COMMIT]: sets CHECKPOINT to its name.
make_checkpoint() {
  while :; do
    CHECKPOINT=$(perl -MPOSIX=strftime -e 'print strftime("%Y-%m-%dT%H-%M-%SZ", gmtime)')-$1
    gq rev-parse -q --verify "refs/tags/checkpoint/$CHECKPOINT" || break
    sleep 0.2
  done
  gq tag -a --no-sign --cleanup=whitespace -m "$2" "checkpoint/$CHECKPOINT" "${3:-HEAD}"
}

checkpoint_label() { g for-each-ref --format='%(contents:subject)' "refs/tags/checkpoint/$1"; }

# --- Migrations ---

# The migrations COMMIT's code has, named as applied_migrations names them.
code_migrations() {
  g ls-tree -d --name-only "$1" apps/frontend/prisma/migrations/ packages/extensions/prisma/migrations/ |
    sed -e 's|^apps/.*/|app/|' -e 's|^packages/.*/|ext/|'
}

# only_in A B: lines of A that aren't in B.
only_in() { LC_ALL=C comm -23 <(LC_ALL=C sort -u <<<"$1") <(LC_ALL=C sort -u <<<"$2") | sed '/^$/d'; }

# --- What may be saved ---

last_merged_upstream() { g merge-base HEAD refs/remotes/upstream/main 2>>"$GIT_LOG"; }

# own_changes BASE [PATH...]: staged paths, each ending in NUL, that differ both from BASE and from the last version of
# origin's main that this copy merged. A file that came from origin isn't this copy's edit, and refusing it would block
# every later save.
own_changes() {
  local origin
  origin=$(g merge-base HEAD refs/remotes/origin/main 2>>"$GIT_LOG" || true)
  perl -e '
    my ($root, $base, $origin, @paths) = @ARGV;
    $/ = "\0";
    sub changed {
      open(my $git, "-|", "git", "-C", $root, qw(diff --cached --no-renames --no-ext-diff --name-only -z), $_[0], "--",
        @paths) or die;
      my @names = <$git>;
      close($git) or die "git diff failed\n";
      return @names;
    }
    my @names = changed($base);
    if ($origin) { my %seen = map { $_ => 1 } changed($origin); @names = grep { $seen{$_} } @names; }
    print @names;
  ' "$ROOT" "$1" "$origin" "${@:2}" 2>>"$GIT_LOG"
}

# Voter files and exports, database dumps, archives, and files of passwords. By name only.
is_data_file() {
  local result=1
  shopt -s nocasematch
  case /$1 in
    */.env.example) ;;
    */.env | */.env.* | */settings.env | */credentials.json | *.pem | *.key | *.p12 | *.pfx) result=0 ;;
    */migrations/*.sql) ;;
    *.csv | *.tsv | *.txt | *.xls | *.xls[xmb] | *.ods | *.numbers | *.pdf | *.doc | *.docx | *.rtf | *.sql | *.dump | *.bak | \
      *.db | *.sqlite | *.sqlite3 | *.mdb | *.accdb | *.dbf | *.parquet | *.jsonl | *.ndjson | *.zip | *.gz | *.tgz | \
      *.7z | *.rar | *.tar | *.xz | *.bz2 | *.zst | *.psql | *.pgdump | */id_rsa | */id_ed25519) result=0 ;;
  esac
  shopt -u nocasematch
  return "$result"
}

# unsafe_history COMMIT: prints why COMMIT can't be pushed, or nothing. Fails if it couldn't check. A file that a later
# commit removed or renamed is still in the history that a push sends, so this looks at every path each commit wrote.
# An "undone" checkpoint is made only from a commit that has just been pushed, so its history is already online.
unsafe_history() {
  local commits files type size path found= start upstream
  commits=$(g rev-list "$1" --not refs/remotes/origin/main refs/remotes/upstream/main \
    --glob='refs/tags/checkpoint/*-undone' 2>>"$GIT_LOG") || return 1
  [[ -n $commits ]] || return 0
  # For a merge, -c gives only the files that differ from all its parents, so not those that just came from one of them.
  files=$(g_reading diff-tree --stdin --root -r -c --raw -z --no-renames --no-commit-id --no-abbrev <<<"$commits" \
    2>>"$GIT_LOG" | perl -0 -ne '
      # One colon for each parent, a mode for each parent and the result, a hash for each, then the status.
      chomp;
      my ($colons, $rest) = /^(:+)(.*)$/s or die "unexpected output: $_\n";
      my @fields = split / /, $rest;
      my ($mode, $hash) = @fields[length $colons, 2 * length($colons) + 1];
      chomp(my $path = <STDIN>);
      $path =~ tr/\n/?/;
      print "$hash $path\n" if $mode =~ /^100/;
    ' 2>>"$GIT_LOG") || return 1
  [[ -n $files ]] || return 0
  files=$(g_reading cat-file --batch-check='%(objecttype) %(objectsize) %(rest)' <<<"$files" 2>>"$GIT_LOG") || return 1
  while read -r type size path; do
    [[ $type == blob ]] || return 1
    ! is_data_file "$path" && ((size <= MAX_FILE_MB * 1024 * 1024)) || found+=$'\n'"  $path"
  done <<<"$files"
  found=$(LC_ALL=C sort -u <<<"$found")
  [[ -n $found ]] || return 0
  say "Earlier commits that were never pushed hold files that mustn't be, even if they're gone now:$found"
  start=$(g merge-base "$1" refs/remotes/origin/main) && upstream=$(g merge-base "$1" refs/remotes/upstream/main) || return 1
  # Joining an update's commits into one would make git forget that the update was merged.
  if gq merge-base --is-ancestor "$upstream" "$start"; then
    say "To redo those commits as one, without losing any work: git reset --soft $start"
    say "Then move those files out of this folder and save again."
  else
    say "Those commits include an update, so ask for help with this one."
  fi
}

NESTED_REPOS="These folders are git repos of their own, so their files wouldn't be saved. Move them out of this folder:"
staged_repos() { g ls-files -s | awk -F '\t' '/^160000/ { print "  " $2 }'; }

# refusal BASE: prints why the staged changes can't be saved, or nothing. Fails if it couldn't check.
refusal() {
  local base=$1 list=$LOCAL_STATE_DIR/changes path command= added= data= big= repos
  own_changes "$base" "${UPSTREAM_AGENT_FILES[@]}" >"$list" || return 1
  while IFS= read -r -d '' path; do
    if gq cat-file -e "$base:$path"; then
      command+=" $(printf %q "$path")"
    else
      added+=$'\n'"  $path"
    fi
  done <"$list"
  if [[ -n $command ]]; then
    say "These agent files belong to upstream and have to stay as they are. To put them back, which discards every change made to them in this copy:"
    say "  git restore --source=$base --staged --worktree --$command"
  fi
  [[ -z $added ]] || say "These new files are in folders that belong to upstream's agent files. Move them, for example to another folder in .claude:$added"

  own_changes "$base" >"$list" || return 1
  while IFS= read -r -d '' path; do
    [[ -f $ROOT/$path && ! -L $ROOT/$path ]] || continue
    if is_data_file "$path"; then
      data+=$'\n'"  $path"
    elif (($(wc -c <"$ROOT/$path") > MAX_FILE_MB * 1024 * 1024)); then
      big+=$'\n'"  $path"
    fi
  done <"$list"
  rm -f "$list"
  [[ -z $data ]] || say "These look like data files or passwords, which are never saved with the code. Move them out of this folder:$data"
  [[ -z $big ]] || say "These files are over $MAX_FILE_MB MB, too big to save with the code. Move them out of this folder:$big"
  repos=$(staged_repos) || return 1
  [[ -z $repos ]] || say "$NESTED_REPOS"$'\n'"$repos"
}

# Saves made in this copy are listed by hash, so that one somebody else copied or amended counts as theirs. A save missing
# from the list is only shown as a change from elsewhere.
own_saves() { echo "$(g rev-parse --path-format=absolute --git-common-dir)/local-saves"; }
record_own() { echo "$1" >>"$(own_saves)" || say "Note: go-back will show this save as someone else's change."; }

# commit_staged LABEL BASE INDEX_COPY [PATH...]: check what's staged, then commit it, or only the PATHs. If it can't, it
# puts the staged list back and ends the command.
commit_staged() {
  local label=$1 base=$2 copy=$3 why
  shift 3
  if ! why=$(refusal "$base"); then
    why="Couldn't check the changed files. Details: $GIT_LOG"
  elif [[ -z $why ]]; then
    if gq commit -q --no-gpg-sign -m "$label" ${1:+-- "$@"}; then
      rm -f "$copy"
      record_own "$(g rev-parse HEAD)"
      return 0
    fi
    why="Git couldn't save the changes. Details: $GIT_LOG"
  fi
  mv -f "$copy" "${copy%.before-save}"
  die "Nothing was saved, and your files are as you left them."$'\n'"$why"
}

copy_index() {
  local index
  index=$(g rev-parse --path-format=absolute --git-path index)
  INDEX_COPY=$index.before-save
  cp "$index" "$INDEX_COPY" || die "Couldn't get ready to save, so nothing was saved."
}

# stage_all FAILED [GIT_OPTION...]: stages every change, with a copy of the staged list as it was in INDEX_COPY. If it can't, it puts that
# list back and ends the command, saying FAILED and why.
stage_all() {
  local path repos=
  copy_index
  ! gq "${@:2}" add -A || return 0
  mv -f "$INDEX_COPY" "${INDEX_COPY%.before-save}"
  # Git lists a repo as one path ending in a slash. It can add one that has commits, and stops at one that has none.
  while IFS= read -r -d '' path; do
    [[ $path != */ ]] || gq -C "$path" rev-parse -q --verify HEAD || repos+=$'\n'"  ${path%/}"
  done < <(g ls-files --others --exclude-standard -z)
  [[ -z $repos ]] || die "$1"$'\n'"$NESTED_REPOS$repos"
  die "$1 Git couldn't read all the changed files. Details: $GIT_LOG"
}

# on_disk PATH: the pathspec for whatever is at PATH. On a disk that ignores letter case, Foo.ts and foo.ts are the same file.
on_disk() {
  if [[ $(g config --type=bool core.ignorecase) == true ]]; then echo ":(literal,icase)$1"; else echo ":(literal)$1"; fi
}

# tracked PATH: whether git tracks this very file, and not just files in a folder of that name.
tracked() {
  local entry found=
  while IFS= read -r -d '' entry; do
    [[ ${#entry} != "${#1}" ]] || found=1
  done < <(g ls-files -z -- "$(on_disk "$1")")
  [[ -n $found ]]
}

# files_in_the_way COMMIT: files on disk that git doesn't track here, where COMMIT has a file, or a folder of files. Git
# replaces one without a word if it's ignored, such as a skill that was never committed.
# files_in_the_way COMMIT changed: also where this version has the file too, but something else has taken its place.
# Names a git repo by its folder, with a / at the end. Fails if any of the folders couldn't be read.
files_in_the_way() {
  local path dir top repo failed= compare=(--diff-filter=A HEAD "$1")
  [[ ${2:-} != changed ]] || compare=(--diff-filter=D "$1")   # with the files on disk
  g diff --no-renames --name-only -z "${compare[@]}" -- | { while IFS= read -r -d '' path; do
    # The topmost one: git would replace a link to a folder, and leave what's in that folder alone.
    dir=$path top= repo=
    while :; do
      [[ (! -e $ROOT/$dir || -d $ROOT/$dir) && ! -L $ROOT/$dir ]] || top=$dir
      [[ ! -e $ROOT/$dir/.git ]] || repo=$dir
      [[ $dir == */* ]] || break
      dir=${dir%/*}
    done
    if [[ -n $top ]]; then
      tracked "$top" || echo "$top"
    elif [[ -d $ROOT/$path ]]; then
      g ls-files --others -z -- "$(on_disk "$path")" | tr '\0' '\n' || failed=1
      # Git leaves some repos, and what's in them, out of that list.
      [[ -z $repo ]] || echo "$repo/"
      find "$ROOT/$path" -name .git -prune -print 2>>"$GIT_LOG" | while IFS= read -r dir; do
        dir=${dir#"$ROOT/"}
        echo "${dir%.git}"
      done || failed=1
    fi
  done; [[ -z $failed ]]; } | LC_ALL=C sort -u | sed 's/^/  /'
}

# --- Saving ---

# save_work LABEL: commit, bring in origin's main, push. Returns 0 once everything is pushed, with SAVED set to the commit
# that is now origin's main. Returns 3 if the work is committed here but not pushed, with NOT_PUSHED set to the reason.
# Ends the command if nothing could be committed.
save_work() {
  local label=$1 base why committed=
  NOT_PUSHED=
  base=$(last_merged_upstream) ||
    die "Can't tell which upstream version this copy has, so nothing was saved. Try: git fetch upstream"

  stage_all "Nothing was saved, and your files are as you left them."
  if gq diff --cached --quiet HEAD; then
    # Still checked: a commit made without `save` could have changed an agent file.
    rm -f "$INDEX_COPY"
    why=$(refusal "$base") || die "Couldn't check the files, so nothing was pushed. Details: $GIT_LOG"
    [[ -z $why ]] || die "Nothing was pushed."$'\n'"$why"
    say "There was nothing new to save."
  else
    commit_staged "$label" "$base" "$INDEX_COPY"
    committed=1
    say "Saved on this computer: $label"
  fi

  bring_in_online
  if [[ -n $committed ]]; then
    make_checkpoint save "$label" || say "Note: this save won't be in go-back's list. Details: $GIT_LOG"
  fi
  [[ -n $NOT_PUSHED ]] || push_main
  [[ -z $NOT_PUSHED ]] || return 3
}

# Fetches origin's main and merges it in, or sets NOT_PUSHED.
bring_in_online() {
  local theirs
  if ! gq fetch --no-tags origin +refs/heads/main:refs/remotes/origin/main; then
    NOT_PUSHED="The online copy couldn't be reached. Details: $GIT_LOG"
    return 0
  fi
  theirs=$(g rev-parse --verify refs/remotes/origin/main) ||
    die "Git can't read the online copy's version, so nothing was pushed."
  bring_in "$theirs"
}

# Pushes what's committed, with its checkpoints, and sets SAVED to that commit. Or sets NOT_PUSHED.
push_main() {
  local why
  # Never push an empty SAVED: that refspec would delete origin's main.
  SAVED=$(g rev-parse --verify HEAD) && [[ -n $SAVED ]] || die "Git can't read this folder's version, so nothing was pushed."
  if ! why=$(unsafe_history "$SAVED"); then
    NOT_PUSHED="The commits couldn't be checked. Details: $GIT_LOG"
  elif [[ -n $why ]]; then
    NOT_PUSHED=$why
  elif ! gq push origin "$SAVED:refs/heads/main"; then
    NOT_PUSHED="The online copy didn't take it. Try again; if it keeps happening, the details are in $GIT_LOG"
  # Only the checkpoints main contains: any other could hold history that was never checked.
  elif ! gq push --follow-tags origin "$SAVED:refs/heads/main"; then
    say "Note: the work is pushed, but its place in go-back's list is only on this computer so far."
  fi
}

# Merges COMMIT into main, or sets NOT_PUSHED and changes nothing. The merge is worked out before any file is touched, so
# a conflict, or being cut off, never leaves the folder mid-merge.
bring_in() {
  local tree result way status=0
  ! gq merge-base --is-ancestor "$1" HEAD || return 0
  result=$1
  if ! gq merge-base --is-ancestor HEAD "$1"; then
    tree=$(g merge-tree --write-tree --name-only --no-messages HEAD "$1" 2>>"$GIT_LOG") || status=$?
    if ((status == 1)); then
      NOT_PUSHED="The online copy has a change to the same lines, in:"$'\n'"$(sed -n '2,$s/^/  /p' <<<"$tree")"
      return 0
    fi
    { ((status == 0)) && result=$(g commit-tree "$tree" -p HEAD -p "$1" -m "Bring in changes from the online copy" \
      2>>"$GIT_LOG"); } || { NOT_PUSHED="The online copy's changes couldn't be brought in. Details: $GIT_LOG"; return 0; }
    record_own "$result"
  fi
  way=$(files_in_the_way "$result") ||
    { NOT_PUSHED="The files here couldn't be checked, so the online copy's changes weren't brought in. Details: $GIT_LOG"; return 0; }
  if [[ -n $way ]]; then
    NOT_PUSHED="The online copy has files that would replace ones here that were never saved. Move or rename these first:"$'\n'"$way"
  elif gq merge --ff-only --no-overwrite-ignore "$result"; then
    say "Brought in changes from the online copy. To use them: scripts/local/start"
  else
    NOT_PUSHED="The online copy's changes couldn't be brought in. Details: $GIT_LOG"
  fi
}
