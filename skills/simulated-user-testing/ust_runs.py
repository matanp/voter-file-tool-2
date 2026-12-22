#!/usr/bin/env python3
"""Simulated-user-testing numbers: transcript metrics, computed clarity and the generated tables.

  ust_runs.py metrics <persona-output.jsonl> [--json]   counts, usage split, flags (run-finish.sh calls this)
  ust_runs.py check <run-file.md>...                    validate front matter, print computed clarity
  ust_runs.py tables <set-dir>                          write <set-dir>/tables.md from every run file's front matter

The run-file front matter is the record: tables.md is generated from it and never edited by hand.
Field reference: findings-template.md.
"""
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("ust_runs.py needs PyYAML (python3 -m pip install --user pyyaml)")

CHROME = "mcp__claude-in-chrome__"
CLICKS = {"left_click", "double_click", "triple_click", "right_click"}
STATE_CHANGING = CLICKS | {"type", "key", "scroll", "scroll_to", "left_click_drag", "form_input", "file_upload"}
TEXT_READS = {"get_page_text", "read_page", "find"}
HARNESS = {"SubagentHandback"}  # the harness's own hand-back tool, on every subagent
GOALS = ("done", "opened", "generated", "partly", "gave-up", "blocked-by-tools")
SKILL_DIR = Path(__file__).resolve().parent
AGENT_FILE = SKILL_DIR.parent.parent / ".claude" / "agents" / "ux-persona.md"


# ---------------------------------------------------------------- transcript metrics

def load_jsonl(path):
    rows = []
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    rows.append(json.loads(line))
                except json.JSONDecodeError:
                    pass
    return rows


def allowlist():
    m = re.search(r"^tools:\s*(.+)$", AGENT_FILE.read_text(), re.M) if AGENT_FILE.exists() else None
    return {t.strip() for t in m.group(1).split(",")} if m else None


def is_followup(row):
    """The brief, the survey or an interview question. Harness notices ("<system-reminder>", "[handback-...]") aren't."""
    c = row.get("message", {}).get("content")
    return row.get("type") == "user" and isinstance(c, str) and not c.lstrip().startswith(("<system-reminder>", "["))


def metrics(path):
    rows = load_jsonl(path)
    # Split at the first follow-up after the brief: everything before it is the run.
    user_texts = [i for i, r in enumerate(rows) if is_followup(r)]
    split = user_texts[1] if len(user_texts) > 1 else len(rows)
    brief = user_texts[0] if user_texts else 0
    # The harness copies the user's messages to the orchestrator in ahead of the brief: the persona saw them, and their
    # timestamps are older than the run.
    forwarded = [str(a.get("prompt", "")) for r in rows[:brief]
                 for a in [r.get("attachment") or {}] if a.get("type") == "queued_command"]

    calls = []  # (row_index, name, input) in order
    models = Counter()
    usage = {}  # message id -> (row_index, usage), each message once
    stamps = []
    for i, r in enumerate(rows):
        # The harness repeats the forwarded messages before each follow-up, again with their old timestamps.
        if r.get("timestamp") and i >= brief and (r.get("attachment") or {}).get("type") != "queued_command":
            stamps.append((i, r["timestamp"]))
        if r.get("type") != "assistant":
            continue
        msg = r.get("message", {})
        if msg.get("model") and not msg["model"].startswith("<"):
            models[msg["model"]] += 1
        if msg.get("usage") and msg.get("id"):
            prev = usage.get(msg["id"])
            u = msg["usage"]
            if prev is None or u.get("output_tokens", 0) >= prev[1].get("output_tokens", 0):
                usage[msg["id"]] = (prev[0] if prev else i, u)
        for c in msg.get("content") or []:
            if isinstance(c, dict) and c.get("type") == "tool_use":
                calls.append((i, c.get("name", ""), c.get("input") or {}))

    run_calls = [c for c in calls if c[0] < split]
    after_calls = [c for c in calls if c[0] >= split and c[1] not in HARNESS]

    def short(name):
        return name[len(CHROME):] if name.startswith(CHROME) else name

    seq = []  # flattened Chrome actions in the run: (kind, input)
    for _, name, inp in run_calls:
        n = short(name)
        if n == "computer":
            seq.append((inp.get("action", "?"), inp))
        elif name.startswith(CHROME):
            seq.append((n, inp))

    clicks_raw = focus = enter = screenshots = form_inputs = 0
    typed_targets = set()
    coord_counts = Counter()
    blind_reads = []
    fresh = False  # a screenshot since the last state-changing action
    last_click = None
    for k, (kind, inp) in enumerate(seq):
        if kind == "screenshot":
            screenshots += 1
            fresh = True
            continue
        if kind in CLICKS:
            clicks_raw += 1
            coord = tuple(inp.get("coordinate") or []) or inp.get("ref")
            coord_counts[str(coord)] += 1
            last_click = coord
            # A click whose next action (ignoring waits) is `type` only focuses the field. With a screenshot between, it
            # counts: the persona looked at what the click opened, usually a form whose first field is already focused.
            nxt = next((s for s in seq[k + 1:] if s[0] != "wait"), None)
            if nxt and nxt[0] == "type":
                focus += 1
        if kind == "type":
            typed_targets.add(("type", str(last_click)))
        if kind == "form_input":
            form_inputs += 1
            typed_targets.add(("form_input", str(inp.get("ref"))))
        if kind == "key" and str(inp.get("text", "")).lower() in {"return", "enter", "kp_enter"}:
            enter += 1
        if kind in TEXT_READS and not fresh:
            blind_reads.append(f"{kind} {json.dumps(inp.get('query') or inp.get('filter') or '')}")
        if kind in STATE_CHANGING or kind == "navigate":
            fresh = False

    clicks = clicks_raw - focus
    allowed = allowlist()
    outside = sorted({n for _, n, _ in calls if allowed is not None and n not in allowed and n not in HARNESS})

    def sum_usage(pred):
        sel = [u for i, u in usage.values() if pred(i)]
        return {
            "calls": len(sel),
            "input": sum(u.get("input_tokens", 0) for u in sel),
            "cache_read": sum(u.get("cache_read_input_tokens", 0) or 0 for u in sel),
            "cache_write": sum(u.get("cache_creation_input_tokens", 0) or 0 for u in sel),
            "output": sum(u.get("output_tokens", 0) for u in sel),
        }

    def seconds(a, b):
        from datetime import datetime
        f = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00"))
        return round((f(b) - f(a)).total_seconds())

    run_stamps = [s for i, s in stamps if i < split]
    return {
        "model_id": "+".join(sorted(models)) or None,
        "clicks": clicks,
        "focus_clicks": focus,
        "typed_fields": len(typed_targets),
        "form_inputs": form_inputs,
        "enter_submits": enter,
        "screenshots": screenshots,
        "screenshots_per_click": round(screenshots / clicks_raw, 2) if clicks_raw else None,
        "navigates": sum(1 for kind, _ in seq if kind == "navigate"),
        "usage_run": sum_usage(lambda i: i < split),
        "usage_followup": sum_usage(lambda i: i >= split),
        "duration_run_s": seconds(run_stamps[0], run_stamps[-1]) if len(run_stamps) > 1 else None,
        "duration_total_s": seconds(stamps[0][1], stamps[-1][1]) if len(stamps) > 1 else None,
        "tool_calls_after_survey": len(after_calls),
        "outside_allowlist": outside,
        "forwarded_messages": forwarded,
        "flags": {
            "blind_text_reads": blind_reads,
            "repeat_coordinates": {c: n for c, n in coord_counts.items() if n >= 3},
        },
        "actions": [f"{kind} {json.dumps(inp.get('coordinate') or inp.get('ref') or inp.get('url') or inp.get('query') or '')}"
                    f" {str(inp.get('text') or inp.get('value') or '')[:40]}".rstrip()
                    for kind, inp in seq if kind not in {"screenshot", "wait"}],
    }


def print_metrics(m):
    print("== Chrome actions (screenshots and waits left out)")
    for n, a in enumerate(m["actions"], 1):
        print(f"{n:3} {a}")
    print("== counts")
    for k in ("model_id", "clicks", "focus_clicks", "typed_fields", "form_inputs", "enter_submits", "screenshots",
              "screenshots_per_click", "navigates", "duration_run_s", "duration_total_s", "tool_calls_after_survey"):
        print(f"{k}: {m[k]}")
    for k in ("usage_run", "usage_followup"):
        print(f"{k}: {m[k]}")
    print(f"outside_allowlist: {m['outside_allowlist'] or 'none'}")
    f = m["flags"]
    print("== flags")
    print(f"text reads with no fresh screenshot: {len(f['blind_text_reads'])}")
    for r in f["blind_text_reads"]:
        print(f"  - {r}")
    print(f"your user's messages the persona could read: {len(m['forwarded_messages'])}")
    for t in m["forwarded_messages"]:
        print(f"  - {t[:200]!r}")
    print(f"coordinates clicked 3+ times: {f['repeat_coordinates'] or 'none'}")


# ---------------------------------------------------------------- front matter and clarity

def front_matter(path):
    """The front matter, or None if the file has none. Raises ValueError if it isn't a YAML mapping."""
    text = Path(path).read_text()
    m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    if not m:
        return None
    try:
        fm = yaml.safe_load(m.group(1))
    except yaml.YAMLError as e:
        raise ValueError("front matter isn't valid YAML: " + " ".join(str(e).split())) from e
    if fm is not None and not isinstance(fm, dict):
        raise ValueError("front matter isn't a mapping")
    return fm or {}


def is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def is_score(v):
    return is_int(v) and 1 <= v <= 5


def valid_override(ov):
    return isinstance(ov, dict) and is_score(ov.get("score")) and bool(ov.get("reason"))


def clarity(fm):
    """SKILL.md §5 anchors. Returns (score, reason, overridden). An invalid override is ignored; validate reports it."""
    ov = fm.get("clarity_override")
    if valid_override(ov):
        return ov["score"], str(ov["reason"]), True
    goal = fm.get("goal")
    if goal == "blocked-by-tools":
        return None, "blocked by tools: not scored", False
    if goal == "gave-up":
        return 1, "gave up", False
    if fm.get("workaround"):
        return 2, "needed a workaround", False
    wt, clicks, expert = fm.get("wrong_turns"), fm.get("clicks"), fm.get("expert_clicks")
    if not all(is_int(x) for x in (wt, clicks, expert)) or expert < 1:
        return None, "missing or invalid wrong_turns, clicks or expert_clicks", False
    if wt >= 2 or clicks > 1.5 * expert:
        return 3, f"{wt} wrong turns, {clicks}/{expert} clicks", False
    if goal == "partly":
        return 3, "partly done, so few clicks don't count for it", False
    if wt == 0 and clicks <= expert:
        return 5, "expert clicks, no wrong turn", False
    return 4, f"{wt} wrong turn(s), {clicks}/{expert} clicks", False


REQUIRED = {
    "run_id": str, "story": str, "model": str, "model_id": str, "view": str, "goal": str, "db_check": str,
    "survey": list, "clicks": int, "expert_clicks": int, "typed_fields": int, "wrong_turns": int,
    "workaround": bool, "env_stalls": int, "method": dict, "tickets": list,
}


POSTHOG = ("clicks", "typed_fields", "route_changes", "distinct_surfaces", "rageclicks", "exceptions")


def validate(fm):
    errs = []
    for k, t in REQUIRED.items():
        v = fm.get(k)
        if v is None:
            errs.append(f"{k} is empty")
        elif not isinstance(v, t) or (t is int and isinstance(v, bool)):
            errs.append(f"{k} should be {t.__name__}, is {type(v).__name__}")
        elif t is int and v < (1 if k == "expert_clicks" else 0):
            errs.append(f"{k} can't be {v}")
    if fm.get("goal") is not None and fm.get("goal") not in GOALS:
        errs.append(f"goal '{fm.get('goal')}' not one of {', '.join(GOALS)}")
    if fm.get("db_check") not in (None, "pass", "fail", "n/a"):
        errs.append("db_check should be pass, fail or n/a")
    s = fm.get("survey")
    if isinstance(s, list) and (len(s) != 6 or not all(is_score(x) for x in s)):
        errs.append("survey should be six scores 1-5")
    ph = fm.get("posthog")
    empty = [] if ph == "n/a" else [k for k in POSTHOG if not isinstance(ph, dict) or ph.get(k) is None]
    if empty:
        errs.append(f"posthog is missing {', '.join(empty)}")
    ov = fm.get("clarity_override")
    if ov is not None and not valid_override(ov):
        errs.append("clarity_override needs a score 1-5 and a reason")
    return errs


def cmd_check(paths):
    bad = 0
    for p in paths:
        try:
            fm = front_matter(p)
        except ValueError as e:
            print(f"{p}: {e}")
            bad += 1
            continue
        if fm is None:
            print(f"{p}: no front matter")
            bad += 1
            continue
        errs = validate(fm)
        score, reason, ov = clarity(fm)
        print(f"{p}: clarity {score if score is not None else '-'}{' (override)' if ov else ''}: {reason}")
        for e in errs:
            print(f"  - {e}")
        bad += bool(errs)
    return 1 if bad else 0


# ---------------------------------------------------------------- tables

def cmd_tables(set_dir):
    set_dir = Path(set_dir)
    runs, skipped, invalid = [], [], []
    for p in sorted(set_dir.glob("US-*.md")):
        try:
            fm = front_matter(p)
        except ValueError as e:
            invalid.append((p.name, [f"not counted: {e}"]))
            continue
        if fm is None:
            skipped.append(p.name)
            continue
        errs = validate(fm)
        if errs:
            invalid.append((p.name, errs))
        for k, t in (("survey", list), ("tickets", list), ("method", dict)):
            if not isinstance(fm.get(k), t):
                fm[k] = t()  # reported above; the rest of the run still counts
        for k in ("run_id", "story", "model", "view", "goal"):
            fm[k] = str(fm.get(k) or "?")  # sorted and grouped below, so always text
        fm["_file"] = p.name
        runs.append(fm)

    def cell(v):
        return "" if v is None else str(v)

    out = [f"# Tables: {set_dir.name}", "",
           "Generated by `skills/simulated-user-testing/ust_runs.py tables` from the run files' front matter. "
           "Don't edit this file; fix the run file and regenerate.", ""]
    if skipped:
        out += [f"Run files without front matter (not counted): {', '.join(skipped)}", ""]
    if invalid:
        out += ["**Invalid front matter** (counted where readable):", ""]
        out += [f"- {n}: {'; '.join(e)}" for n, e in invalid] + [""]

    out += ["## Runs", "",
            "| Run | Goal | DB | Clicks / expert | Gap | Typed | Wrong turns | Clarity | Survey | Env stalls | Method | Tickets |",
            "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for r in sorted(runs, key=lambda r: (r["story"], r["view"], r["model"], r["_file"])):
        score, reason, ov = clarity(r)
        gap = r["clicks"] - r["expert_clicks"] if is_int(r.get("clicks")) and is_int(r.get("expert_clicks")) else None
        m = r.get("method") or {}
        out.append("| " + " | ".join([
            f"[{cell(r.get('run_id'))}]({r['_file']})", cell(r.get("goal")), cell(r.get("db_check")),
            f"{cell(r.get('clicks'))} / {cell(r.get('expert_clicks'))}", cell(gap), cell(r.get("typed_fields")),
            cell(r.get("wrong_turns")), (f"{score}*" if ov else cell(score)),
            " ".join(map(str, r.get("survey") or [])), cell(r.get("env_stalls")),
            f"{cell(m.get('server'))} {cell(m.get('skill'))}".strip(),
            ", ".join(map(str, r.get("tickets") or [])),
        ]) + " |")
    out += ["", "\\* clarity overridden; the run file gives the reason.", ""]

    def agg(group_key, title):
        g = defaultdict(list)
        for r in runs:
            g[group_key(r)].append(r)
        rows = [f"## By {title}", "",
                f"| {title.capitalize()} | Runs | Done* | Partly | Gave up | Blocked by tools | Mean gap | Mean wrong turns | Mean clarity |",
                "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"]

        def mean(xs):
            xs = [x for x in xs if is_int(x)]
            return f"{sum(xs) / len(xs):.1f}" if xs else ""
        for k in sorted(g):
            rs = g[k]
            goals = Counter(r.get("goal") for r in rs)
            rows.append("| " + " | ".join([
                str(k), str(len(rs)), str(goals["done"] + goals["opened"] + goals["generated"]), str(goals["partly"]),
                str(goals["gave-up"]), str(goals["blocked-by-tools"]),
                mean([r["clicks"] - r["expert_clicks"] for r in rs
                      if is_int(r.get("clicks")) and is_int(r.get("expert_clicks"))]),
                mean([r.get("wrong_turns") for r in rs]), mean([clarity(r)[0] for r in rs]),
            ]) + " |")
        return rows + ["", "\\* done, opened or generated.", ""]

    out += agg(lambda r: r["story"], "story")
    out += agg(lambda r: f"{r.get('model_id') or r['model']} {r['view'].upper()}", "model")
    tickets = defaultdict(set)
    for r in runs:
        for t in r.get("tickets") or []:
            tickets[str(t)].add(str(r.get("run_id")))
    if tickets:
        out += ["## Tickets", "", "| Ticket | Runs |", "| --- | --- |"]
        out += [f"| {t} | {', '.join(sorted(rs))} |" for t, rs in sorted(tickets.items())] + [""]
    (set_dir / "tables.md").write_text("\n".join(out))
    print(f"wrote {set_dir / 'tables.md'}: {len(runs)} runs, {len(invalid)} invalid, {len(skipped)} without front matter")
    return 1 if invalid else 0


def main(argv):
    if len(argv) >= 2 and argv[0] == "metrics":
        m = metrics(argv[1])
        if "--json" in argv:
            print(json.dumps(m))
        else:
            print_metrics(m)
        return 0
    if len(argv) >= 2 and argv[0] == "check":
        return cmd_check(argv[1:])
    if len(argv) == 2 and argv[0] == "tables":
        return cmd_tables(argv[1])
    print(__doc__.strip(), file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
