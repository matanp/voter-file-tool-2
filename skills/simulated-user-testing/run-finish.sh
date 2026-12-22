#!/bin/bash
# Finish one persona run, after the survey and interview: metrics, the story's DB check, reports made during the run,
# the PostHog query, a run-file skeleton with the front matter filled in, then session cleanup and the lock release.
# Usage: skills/simulated-user-testing/run-finish.sh <run-id> <persona-output-file> [--force]
#   <persona-output-file>  the output file path from the persona's task notification (its JSONL transcript)
#   --force                overwrite an existing run file (default: refuse)
# Reads data/.runs/<run-id>.env (run-start.sh) and, from .scratch/user-story-testing/prep/<US-NN>/:
#   expert.md  front matter expert_clicks: {d: N, m: N} goes into the run file
#   check.sh   optional DB check, run with RUN_START (UTC) and RUN_ID set; prints evidence, exits 0 for pass, 1 for
#              fail. It can also check reports: their files are already saved (below) and listed in $RUN_REPORTS.
# Report files generated during the run are downloaded to data/<set>/<run-id>/ (voter data stays out of runs/).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

RUN= OUT= FORCE=
for a in "$@"; do
  case $a in
    --force) FORCE=1 ;;
    -h|--help) ust_help; exit 0 ;;
    *) if [[ -z $RUN ]]; then RUN=$a; elif [[ -z $OUT ]]; then OUT=$a; else ust_die "too many arguments"; fi ;;
  esac
done
[[ -n $RUN && -n $OUT ]] || ust_die "usage: run-finish.sh <run-id> <persona-output-file> [--force]"
parse_run_id "$RUN"
[[ -f $UST_STATE/$RUN.env ]] || ust_die "no run state for $RUN; was it started with run-start.sh?"
# shellcheck disable=SC1090
source "$UST_STATE/$RUN.env"
# The DB, the sessions and the lock belong to the run in progress, so only that run may be finished here.
holder=$(awk '{print $1; exit}' "$UST_LOCK" 2>/dev/null || true)
[[ $holder == "$RUN" ]] || ust_die "$RUN doesn't hold the run lock (held by: ${holder:-no run}), so vft_ust isn't its state any more.
  For its transcript numbers alone: python3 skills/simulated-user-testing/ust_runs.py metrics <persona-output-file>"
[[ -r $OUT ]] || ust_die "can't read $OUT"
FILE="$UST_TRACKER/runs/$SET/$STORY-$MODEL-$VIEW${TAG:+-$TAG}.md"
[[ ! -e $FILE || -n $FORCE ]] || ust_die "$FILE exists (pass --force to overwrite)"
DATA="$UST_TRACKER/data/$SET/$RUN"
mkdir -p "$DATA"

echo "== $RUN ($STORY $PERSONA $MODEL $VIEW), started $START"
M=$(python3 "$UST_SKILL/ust_runs.py" metrics "$OUT" --json)
python3 "$UST_SKILL/ust_runs.py" metrics "$OUT"

# Expert clicks for this view, from the frozen prep.
EXPERT=$(python3 - "$UST_PREP/$STORY/expert.md" "$VIEW" <<'EOF' 2>/dev/null || true
import sys, re, yaml
t = open(sys.argv[1]).read()
m = re.match(r"^---\n(.*?)\n---\n", t, re.S)
ec = (yaml.safe_load(m.group(1)) or {}).get("expert_clicks") if m else None
v = ec.get(sys.argv[2]) if isinstance(ec, dict) else None
print(v if isinstance(v, int) else "")
EOF
)
[[ -n $EXPERT ]] || echo "run-finish.sh: no expert_clicks.$VIEW in prep/$STORY/expert.md; fill expert_clicks by hand" >&2

# Reports requested during the run: list them and fetch each finished file through the app, as the user who made it
# (the file route serves only your own reports and public ones). The route redirects to a signed storage URL.
echo "== reports requested since $START"
REPORTS=$(q <<SQL
select r.id, r."ReportType", r.status, coalesce(r."fileType", '-'), coalesce(r."fileKey", '-'), u.id, u."privilegeLevel"
  from "Report" r join "User" u on u.id = r."generatedById"
  where r."requestedAt" >= '$START' order by r."requestedAt";
SQL
)
RUN_REPORTS=
if [[ -z $REPORTS ]]; then
  echo "none"
else
  while read -r id type status ftype key owner privilege; do
    line="$id $type $status $ftype"
    if [[ $status == COMPLETED && $key != - ]]; then
      dest="$DATA/$type-$id.${key##*.}"
      tok=$("$UST_RF/session.sh" --db vft_ust --user "$owner" "$privilege" </dev/null)
      url=$(curl -s -o /dev/null -w '%{redirect_url}' -H "cookie: authjs.session-token=$tok" "$UST_API/api/reports/$id/file" || true)
      if [[ -n $url ]] && curl -sf -o "$dest" "$url"; then
        line="$line saved $(wc -c <"$dest" | tr -d ' ') bytes: $dest"
        RUN_REPORTS="$RUN_REPORTS $dest"
      else
        line="$line (not fetched: open it from My Reports and check it by hand)"
      fi
    fi
    echo "$line"
  done <<<"$REPORTS"
fi
export RUN_REPORTS

# DB check.
DBC=n/a
if [[ -x $UST_PREP/$STORY/check.sh ]]; then
  echo "== DB check (prep/$STORY/check.sh)"
  if RUN_START=$START RUN_ID=$RUN UST_LIB="$UST_SKILL/lib.sh" "$UST_PREP/$STORY/check.sh"; then DBC=pass; else DBC=fail; fi
  echo "db_check: $DBC"
elif [[ -e $UST_PREP/$STORY/check.sh ]]; then
  ust_die "$UST_PREP/$STORY/check.sh isn't executable: chmod +x it and run this again"
else
  echo "== no prep/$STORY/check.sh: db_check n/a (write stories need one; story file gives the check)"
fi

cat <<EOF
== PostHog (execute-sql; events take minutes to arrive: raise try_no and repeat until all_events stops rising)
SELECT
  countIf(event = '\$autocapture' AND properties.\$event_type = 'click')  AS clicks,
  countIf(event = '\$autocapture' AND properties.\$event_type = 'change') AS typed_fields,
  countIf(event = '\$pageview')                                          AS route_changes,
  uniqExactIf(replaceRegexpAll(properties.\$pathname, '/[0-9a-z]{20,}|/[0-9]+', '/:id'), event = '\$pageview')
                                                                         AS distinct_surfaces,
  countIf(event = '\$rageclick')                                         AS rageclicks,
  countIf(event = '\$exception')                                         AS exceptions,
  count()                                                               AS all_events,
  1                                                                     AS try_no
FROM events
WHERE properties.qa_run = '$RUN' AND timestamp > toDateTime('${START/T/ }') - INTERVAL 5 MINUTE
EOF

# Run-file skeleton: measured fields filled, judged fields null (ust_runs.py check lists what's left).
python3 - "$FILE" "$M" "$EXPERT" "$DBC" <<EOF
import json, sys, yaml
path, m, expert, dbc = sys.argv[1], json.loads(sys.argv[2]), sys.argv[3], sys.argv[4]
fm = {
    "run_id": "$RUN", "story": "$STORY", "model": "$MODEL", "model_id": m["model_id"], "view": "$VIEW",
    "goal": None, "db_check": dbc, "survey": [],
    "clicks": m["clicks"], "expert_clicks": int(expert) if expert else None,
    "typed_fields": m["typed_fields"], "wrong_turns": None, "workaround": False, "env_stalls": 0,
    "focus_clicks": m["focus_clicks"], "form_inputs": m["form_inputs"], "enter_submits": m["enter_submits"],
    "screenshots_per_click": m["screenshots_per_click"], "blind_text_reads": len(m["flags"]["blind_text_reads"]),
    "model_calls": m["usage_run"]["calls"] + m["usage_followup"]["calls"],
    "tokens_run": m["usage_run"], "tokens_followup": m["usage_followup"],
    "duration_run_s": m["duration_run_s"], "duration_total_s": m["duration_total_s"],
    "outside_allowlist": m["outside_allowlist"], "forwarded_messages": len(m["forwarded_messages"]),
    "posthog": {"clicks": None, "typed_fields": None, "route_changes": None, "distinct_surfaces": None,
                "rageclicks": None, "exceptions": None},
    "started": "$START", "method": {"skill": "$SKILL_COMMIT", "server": "$SERVER", "build": "$BUILD"},
    "tickets": [],
}
head = yaml.safe_dump(fm, sort_keys=False, default_flow_style=None, width=120, allow_unicode=True)
body = open("$UST_SKILL/findings-template.md").read().split("<!-- body -->", 1)[1].split("<!-- end body -->", 1)[0]
body = body.replace("<run-title>", "$STORY $MODEL $(tr dm DM <<<"$VIEW") ($RUN)")
open(path, "w").write("---\n" + head + "---\n" + body.lstrip("\n"))
print(f"== wrote {path}")
EOF

ust_cleanup_sessions
rm -f "$UST_LOCK"
echo "== sessions cleaned, run lock released"
echo "Next: fill the judged fields (goal, survey, wrong_turns, workaround, env_stalls, posthog, tickets) and the body,"
echo "then: python3 skills/simulated-user-testing/ust_runs.py check $FILE"
