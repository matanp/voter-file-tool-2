"""Tests for ust_runs.py, on synthetic transcripts and run files. Run from the repo root:
python3 -m unittest discover -s skills/simulated-user-testing/tests"""
import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import ust_runs  # noqa: E402

CLICK = ("computer", {"action": "left_click", "coordinate": [10, 20]})
OTHER = ("computer", {"action": "left_click", "coordinate": [30, 40]})
SHOT = ("computer", {"action": "screenshot"})
WAIT = ("computer", {"action": "wait"})
TYPE = ("computer", {"action": "type", "text": "x"})
FIND = ("find", {"query": "q"})


def key(text):
    return ("computer", {"action": "key", "text": text})


def user(text, second=0):
    return {"type": "user", "timestamp": f"2026-01-01T00:00:{second:02}Z", "message": {"content": text}}


def act(call, i=0, second=0):
    name, inp = call
    return {"type": "assistant", "timestamp": f"2026-01-01T00:00:{second:02}Z",
            "message": {"id": f"m{i}", "model": "claude-test", "usage": {"output_tokens": 10},
                        "content": [{"type": "tool_use", "name": ust_runs.CHROME + name, "input": inp}]}}


def metrics(rows):
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "t.jsonl"
        p.write_text("\n".join(json.dumps(r) for r in rows))
        return ust_runs.metrics(p)


def run(*calls):
    return metrics([user("brief")] + [act(c, i) for i, c in enumerate(calls)])


def run_file(**changes):
    fm = dict(run_id="us01-sonnet-d", story="US-01", model="sonnet", model_id="claude-test", view="d", goal="done",
              db_check="pass", survey=[4, 3, 2, 4, 3, 5], clicks=10, expert_clicks=10, typed_fields=1, wrong_turns=0,
              workaround=False, env_stalls=0, method={"server": "prod"}, tickets=[],
              posthog={k: 0 for k in ust_runs.POSTHOG})
    return {**fm, **changes}


class Metrics(unittest.TestCase):
    def test_focus_clicks_are_not_clicks(self):
        for between in ([], [WAIT]):
            m = run(CLICK, *between, TYPE)
            self.assertEqual((m["clicks"], m["focus_clicks"], m["typed_fields"]), (0, 1, 1), between)

    def test_click_that_opens_a_focused_form_counts(self):
        m = run(CLICK, SHOT, TYPE)
        self.assertEqual((m["clicks"], m["focus_clicks"], m["typed_fields"]), (1, 0, 1))

    def test_click_followed_by_another_action_counts(self):
        m = run(CLICK, SHOT, OTHER, TYPE)
        self.assertEqual((m["clicks"], m["focus_clicks"]), (1, 1))

    def test_typed_fields(self):
        self.assertEqual(run(CLICK, TYPE, TYPE)["typed_fields"], 1)
        self.assertEqual(run(CLICK, TYPE, OTHER, TYPE)["typed_fields"], 2)
        # Tab moves between the month, day and year of one date input, so it doesn't start a new field.
        self.assertEqual(run(CLICK, TYPE, key("Tab"), TYPE)["typed_fields"], 1)
        self.assertEqual(run(CLICK, TYPE, ("form_input", {"ref": "r1", "value": "v"}))["typed_fields"], 2)

    def test_enter_submits(self):
        self.assertEqual(run(CLICK, TYPE, key("Return"), key("Tab"))["enter_submits"], 1)

    def test_blind_text_reads(self):
        def blind(*calls):
            return len(run(*calls)["flags"]["blind_text_reads"])
        self.assertEqual(blind(SHOT, FIND), 0)
        self.assertEqual(blind(SHOT, CLICK, FIND), 1)
        self.assertEqual(blind(SHOT, ("form_input", {"ref": "r1"}), FIND), 1)
        self.assertEqual(blind(SHOT, ("file_upload", {"ref": "r1"}), FIND), 1)

    def test_forwarded_messages_repeated_before_a_followup(self):
        old = {"type": "attachment", "timestamp": "2025-12-31T23:00:00Z",
               "attachment": {"type": "queued_command", "prompt": "Run us01-sonnet-d"}}
        handback = act(CLICK, 2, 45)
        handback["message"]["content"][0]["name"] = "SubagentHandback"
        m = metrics([old, user("brief"), act(CLICK, 1, 40), old, user("survey", 42), handback])
        self.assertEqual((m["duration_run_s"], m["duration_total_s"]), (40, 45))
        self.assertEqual(m["forwarded_messages"], ["Run us01-sonnet-d"])
        self.assertEqual((m["tool_calls_after_survey"], m["outside_allowlist"]), (0, []))

    def test_repeat_coordinates(self):
        self.assertEqual(run(CLICK, CLICK, CLICK, OTHER)["flags"]["repeat_coordinates"], {"(10, 20)": 3})

    def test_split_at_first_followup(self):
        m = metrics([
            {"type": "attachment", "timestamp": "2025-01-01T00:00:00Z",
             "attachment": {"type": "queued_command", "prompt": "earlier message"}},
            user("brief", 0), act(CLICK, 1, 5),
            user("<system-reminder>notice</system-reminder>", 6), act(OTHER, 2, 10),
            user("survey", 20), act(CLICK, 3, 30)])
        self.assertEqual(m["clicks"], 2)
        self.assertEqual((m["usage_run"]["calls"], m["usage_followup"]["calls"]), (2, 1))
        self.assertEqual((m["duration_run_s"], m["duration_total_s"]), (10, 30))
        self.assertEqual(m["forwarded_messages"], ["earlier message"])

    def test_usage_counts_each_message_once(self):
        m = metrics([user("brief"), act(CLICK, 1), act(OTHER, 1)])
        self.assertEqual((m["usage_run"]["calls"], m["usage_run"]["output"]), (1, 10))


class Clarity(unittest.TestCase):
    def test_each_score(self):
        for score, changes in [
            (5, {}), (5, {"clicks": 8}),
            (4, {"wrong_turns": 1}), (4, {"clicks": 15}),
            (3, {"clicks": 16}), (3, {"wrong_turns": 2}), (3, {"goal": "partly"}),
            (2, {"workaround": True}),
            (1, {"goal": "gave-up", "workaround": True}),
            (None, {"goal": "blocked-by-tools"}), (None, {"expert_clicks": 0}), (None, {"wrong_turns": None}),
        ]:
            self.assertEqual(ust_runs.clarity(run_file(**changes))[0], score, changes)

    def test_override(self):
        good = {"score": 2, "reason": "r"}
        self.assertEqual(ust_runs.clarity(run_file(clarity_override=good)), (2, "r", True))
        for bad in ({"score": "high", "reason": "r"}, {"score": 9, "reason": "r"}, {"score": 2}):
            self.assertEqual(ust_runs.clarity(run_file(clarity_override=bad))[0], 5)
            self.assertTrue(ust_runs.validate(run_file(clarity_override=bad)))


class Validate(unittest.TestCase):
    def test_good_file(self):
        self.assertEqual(ust_runs.validate(run_file()), [])
        self.assertEqual(ust_runs.validate(run_file(posthog="n/a")), [])

    def test_bad_values(self):
        for changes in ({"story": None}, {"wrong_turns": "1"}, {"clicks": -1}, {"clicks": True}, {"expert_clicks": 0},
                        {"goal": "finished"}, {"db_check": "ok"}, {"survey": [1, 2]}, {"survey": [True] * 6},
                        {"posthog": None}, {"posthog": {**run_file()["posthog"], "clicks": None}}):
            self.assertEqual(len(ust_runs.validate(run_file(**changes))), 1, changes)


class Tables(unittest.TestCase):
    def test_bad_files_are_reported_not_fatal(self):
        with tempfile.TemporaryDirectory() as d:
            def put(name, text):
                (Path(d) / f"US-{name}.md").write_text(text)
            for name, fm in (("ok", run_file()), ("null", run_file(story=None, survey=None)),
                             ("goal", run_file(goal=["done"]))):
                put(name, "---\n" + ust_runs.yaml.safe_dump(fm) + "---\nbody\n")
            put("yaml", "---\na: [\n---\n")
            put("list", "---\n- a\n---\n")
            put("none", "no front matter\n")
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(ust_runs.cmd_tables(d), 1)
            self.assertIn("3 runs, 4 invalid, 1 without front matter", out.getvalue())
            tables = (Path(d) / "tables.md").read_text()
            self.assertIn("| US-01 | 2 | 1 |", tables)
            self.assertIn("US-yaml.md: not counted", tables)


if __name__ == "__main__":
    unittest.main()
