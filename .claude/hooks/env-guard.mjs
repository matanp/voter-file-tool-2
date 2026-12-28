#!/usr/bin/env node
/**
 * PreToolUse hook: refuses the habitual ways of sourcing or printing a whole .env file, which would put its values
 * (production URLs, dev secrets) in the shell or the transcript. It is a reminder, not a security boundary: a command
 * written another way gets past it. Keep it short, and don't chase every variation.
 */

import { readFileSync } from "node:fs";

/** A path to `.env`, `.env.local` or `.env*`, but not to a template such as `.env.example`. */
const ENV_FILE = String.raw`(?:[^\s;|&()<>]*/)?\.env(?:\*|\.(?!example|sample|template)[\w.*-]+)?(?=[\s;|&()<>\x60]|$)`;
/** Where a command can begin: a line, after an operator or `$(`, or after a keyword or an assignment. */
const START = String.raw`(?:^|[;&|({\x60\n]|\b(?:if|then|do|else)\s)\s*(?:\w+=\S*\s+)*`;

const GAP = String.raw`[ \t]+`;
const GREP_V = String.raw`grep${GAP}(?:-\S+${GAP})*-\w*v\w*${GAP}(?:-\S+${GAP})*[^\s;|&]+`;

const SOURCES = new RegExp(String.raw`${START}(?:source|\.)${GAP}${ENV_FILE}`);
const PRINTS = new RegExp(
  String.raw`${START}(?:cat|head|tail|less|${GREP_V})(?:${GAP}[^\s;|&()<>]+)*?${GAP}${ENV_FILE}` +
    // Writing it to another file prints nothing.
    String.raw`(?!\s*>\s*[^\s&])`,
);

/** Drops comments, heredoc bodies and quoted text, which often only mention a .env, and keeps quoted paths and `"$(…)"`. */
function withoutQuotedText(command) {
  return command
    .replace(/(?<!<)<<-?\s*(['"]?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)?\s*\2\b/g, " $3")
    .replace(/\\\n/g, " ")
    .replace(/(?<=^|\s)#[^\n]*|'([^']*)'|"((?:\\.|[^"\\])*)"/g, (_, single, double) => {
      const text = single ?? double;
      if (text === undefined) return "";
      if (/^\S*\.env[\w.*-]*$/.test(text)) return text;
      return double !== undefined && /\$\(|^\)/.test(text) ? ` ${text} ` : "_";
    });
}

const { tool_name: tool, tool_input: input = {} } = JSON.parse(readFileSync(0, "utf8"));
const command = withoutQuotedText(input.command ?? "");
const refused =
  tool === "Read"
    ? new RegExp(`/${ENV_FILE}$`).test(input.file_path ?? "")
    : SOURCES.test(command) || PRINTS.test(command);

if (refused) {
  console.error(`Blocked: this sources or prints a whole .env file, which can hold production URLs and secrets.
- To run something against a database, never source a .env: pass a local POSTGRES_PRISMA_URL explicitly.
- To read one key: grep '^SOME_KEY=' path/to/.env
- To list the key names: grep -oE '^[A-Z0-9_]+=' path/to/.env`);
  process.exitCode = 2; // Claude Code refuses the call and shows stderr to the agent.
}
