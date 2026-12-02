#!/bin/bash
# Usage: tmetrics.sh <output-file>: summarise a subagent JSONL transcript (Chrome actions in order, usage, timestamps)
f="$1"
echo "== tool_use names"
jq -r 'select(.type=="assistant") | .message.content[]? | select(.type=="tool_use") | .name' "$f" | sort | uniq -c
echo "== computer actions (in order)"
jq -r 'select(.type=="assistant") | .message.content[]? | select(.type=="tool_use" and (.name|test("computer|navigate|form_input|find"))) | "\(.name|sub("mcp__claude-in-chrome__";"")) \(.input.action // "") \(.input.coordinate // .input.ref // .input.url // .input.query // "" | tostring) \(.input.text // .input.value // "" | tostring | .[0:40])"' "$f"
echo "== usage (dedupe by message id)"
jq -s '[.[] | select(.type=="assistant" and .message.usage) | {id: .message.id, u: .message.usage}] | group_by(.id) | map({i: (map(.u.input_tokens)|max), r: (map(.u.cache_read_input_tokens//0)|max), w: (map(.u.cache_creation_input_tokens//0)|max), o: (map(.u.output_tokens)|max)}) | {calls: length, input: (map(.i)|add), cache_read: (map(.r)|add), cache_write: (map(.w)|add), output: (map(.o)|add)}' "$f"
echo "== timestamps"
jq -r 'select(.timestamp) | .timestamp' "$f" | sed -n '1p;$p'
