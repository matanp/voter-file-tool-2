#!/usr/bin/env node
/**
 * PreToolUse hook: refuses a tool call that sources a .env file or prints more of one than named keys, because its
 * values (production URLs, dev secrets) would land in the shell or the transcript.
 *
 * It reads the command's text, so these get past it: a script, another interpreter (`node -e`, `perl -pe`), a path in a
 * variable (except a `for` loop's), braces or `$'…'`, a file found by another command (`cat $(find …)`,
 * `find … | sort | xargs cat`), `git diff --no-index`, and a recursive search that doesn't name the file. It guards
 * against habits and isn't a security boundary.
 */

import { readFileSync } from "node:fs";

const TEMPLATE = /\.(example|sample|template|tpl)$/;

/** Also true for a glob that could match one, such as `.env*`. */
function isEnvFile(path) {
  const base = path.split(/[/:]/).pop();
  return /^\.env($|[._\-*?{[,}])/.test(base) && !TEMPLATE.test(base);
}

/** For a tool's own globs, where a leading `*` matches a dot too, as in `*.env` or `{.env,.env.local}`. */
function isEnvGlob(glob) {
  return (
    !glob.startsWith("!") &&
    isEnvFile(
      glob
        .split("/")
        .pop()
        .replace(/^[*{]+/, ""),
    )
  );
}

const newCommand = () => ({ words: [], inputs: [], stdin: "", toFile: false, toStderr: false });

/**
 * Splits shell text into pipelines of commands. The commands inside `$(…)`, backquotes, `<(…)` and `(…)` become
 * pipelines of their own, wherever they appear. `scope` tells apart the ones whose output goes to a substitution. A heredoc body becomes its command's `stdin`, unparsed.
 */
function parseShell(src) {
  const pipelines = [];
  let i = 0;
  let scope = 0;
  let scopes = 0;

  function parseUntil(end) {
    let pipeline = [];
    let command = newCommand();
    let heredocs = [];

    const endCommand = () => {
      if (command.words.length || command.inputs.length) pipeline.push(command);
      command = newCommand();
    };
    const endPipeline = () => {
      endCommand();
      if (pipeline.length) pipelines.push({ commands: pipeline, scope });
      pipeline = [];
    };
    const skipBlanks = () => {
      while (src[i] === " " || src[i] === "\t") i++;
    };
    const nested = (close) => {
      i++;
      const outer = scope;
      scope = ++scopes;
      parseUntil(close);
      scope = outer;
    };

    function readDoubleQuoted() {
      let text = "";
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === "\\") {
          text += src[i + 1] ?? "";
          i += 2;
        } else if (src[i] === "$" && src[i + 1] === "(") {
          i++;
          nested(")");
        } else if (src[i] === "`") {
          nested("`");
        } else {
          text += src[i++];
        }
      }
      i++;
      return text;
    }

    function readWord() {
      let text = "";
      while (i < src.length && !/[\s;&|<>()]/.test(src[i])) {
        const c = src[i];
        if (c === "`" && end === "`") break;
        if (c === "\\") {
          if (src[i + 1] !== "\n") text += src[i + 1] ?? "";
          i += 2;
        } else if (c === "'") {
          const close = src.indexOf("'", i + 1);
          const stop = close === -1 ? src.length : close;
          text += src.slice(i + 1, stop);
          i = stop + 1;
        } else if (c === '"') {
          text += readDoubleQuoted();
        } else if (c === "$" && src[i + 1] === "(") {
          i++;
          nested(")");
        } else if (c === "`") {
          nested("`");
        } else {
          text += c;
          i++;
        }
      }
      return text;
    }

    function skipHeredocs() {
      for (const { delimiter, indented, reader } of heredocs) {
        while (i < src.length) {
          const newline = src.indexOf("\n", i);
          const stop = newline === -1 ? src.length : newline;
          const line = src.slice(i, stop);
          i = stop + 1;
          if ((indented ? line.replace(/^\t+/, "") : line) === delimiter) break;
          reader.stdin += `${line}\n`;
        }
      }
      heredocs = [];
    }

    function readInput() {
      i++;
      if (src.startsWith("<<", i)) {
        i += 2;
        skipBlanks();
        command.stdin = readWord();
      } else if (src[i] === "<") {
        i++;
        const indented = src[i] === "-";
        if (indented) i++;
        skipBlanks();
        heredocs.push({ delimiter: readWord(), indented, reader: command });
      } else if (src[i] === "(") {
        nested(")");
        command.words.push("<()");
      } else {
        if (src[i] === "&" || src[i] === ">") i++;
        skipBlanks();
        command.inputs.push(readWord());
      }
    }

    /** `fd` is the digits written before `>`, or "" for stdout. */
    function readOutput(fd) {
      i++;
      if (src[i] === "(") return nested(")");
      if (src[i] === ">" || src[i] === "|") i++;
      const duplicates = src[i] === "&";
      if (duplicates) i++;
      skipBlanks();
      const target = readWord();
      const isStdout = fd === "" || fd === "1";
      if (isStdout && (duplicates ? target === "2" : /^\/dev\/(stderr|tty)$/.test(target))) command.toStderr = true;
      if (duplicates && /^(\d+|-)$/.test(target)) return;
      if (isStdout && !/^\/dev\/(stdout|stderr|tty|fd\/)/.test(target)) command.toFile = true;
    }

    while (i < src.length) {
      const c = src[i];
      if (c === end) {
        i++;
        break;
      }
      if (c === "\\" && src[i + 1] === "\n") {
        i += 2;
      } else if (c === "\n") {
        i++;
        const continuesPipe = pipeline.length > 0 && !command.words.length && !command.inputs.length;
        if (!continuesPipe) endPipeline();
        skipHeredocs();
      } else if (/\s/.test(c)) {
        i++;
      } else if (c === "#") {
        while (i < src.length && src[i] !== "\n") i++;
      } else if (c === "&" && src[i + 1] === ">") {
        i++;
        readOutput("");
      } else if (c === "|" && src[i + 1] !== "|") {
        i += src[i + 1] === "&" ? 2 : 1;
        endCommand();
      } else if (c === ";" || c === "&" || c === "|" || c === ")") {
        i++;
        endPipeline();
      } else if (c === "(") {
        endPipeline();
        i++;
        parseUntil(")");
      } else if (c === "<") {
        readInput();
      } else if (c === ">") {
        readOutput("");
      } else {
        const start = i;
        const word = readWord();
        const isFd = /^\d+$/.test(src.slice(start, i));
        if (isFd && src[i] === ">") readOutput(word);
        else if (isFd && src[i] === "<") readInput();
        else command.words.push(word);
      }
    }
    endPipeline();
  }

  // An unmatched `)`, as in a `case` branch, ends nothing at the top level.
  parseUntil(undefined);
  return pipelines;
}

/** `valued` holds the short options that take a value, `longValued` the long ones. */
function readOptions(args, valued, longValued = []) {
  const options = [];
  const operands = [];
  for (let n = 0; n < args.length; n++) {
    const arg = args[n];
    if (arg === "--") {
      operands.push(...args.slice(n + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const [name, ...rest] = arg.slice(2).split("=");
      if (rest.length) options.push([name, rest.join("=")]);
      else options.push([name, longValued.includes(name) ? (args[++n] ?? "") : ""]);
    } else if (/^-./.test(arg)) {
      for (let k = 1; k < arg.length; k++) {
        if (valued.includes(arg[k])) {
          options.push([arg[k], arg.slice(k + 1) || (args[++n] ?? "")]);
          break;
        }
        options.push([arg[k], ""]);
      }
    } else {
      operands.push(arg);
    }
  }
  return { options, operands, has: (...names) => options.some(([name]) => names.includes(name)) };
}

/** A key spelled out, or a shell variable standing in for one, as in `^$name=`. */
const KEY = /[A-Z][A-Z0-9_]+|\$\{?[A-Za-z_]/;

/** True when every alternative of the pattern names a key, as in `^(PORT|AUTH_SECRET)=` or `^POSTGRES_(DB|USER)=`. */
function namesKeys(pattern) {
  if (/\(\?<?!/.test(pattern)) return false;
  const everyBranch = (text) => text.split(/\||\n/).every((branch) => KEY.test(branch));
  let text = pattern.replace(/\[\^?\]?[^\]]*\]/g, "").replace(/\\([()|])/g, "$1");
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(/\(([^()]*)\)([?*]?)/g, (_, group, optional) =>
      !optional && everyBranch(group) ? "KEY" : ".",
    );
  }
  return everyBranch(text);
}

/** True when the pattern can match only the name at the start of a line, as in `^[A-Z_]+=` or `^#? ?[A-Z_]*(R2|S3)_`. */
function matchesOnlyNames(pattern) {
  const anchored = !pattern.replace(/\([^()]*\)/g, "").includes("|");
  return anchored && /^\^(\[[\w-]+\]|[\w# ?*+(|)]|\\[s+])+=?$/.test(pattern);
}

const GREP_LONG_VALUED = [
  "regexp",
  "file",
  "after-context",
  "before-context",
  "context",
  "max-count",
  "include",
  "exclude",
  "exclude-dir",
];
const RG_LONG_VALUED = [
  ...GREP_LONG_VALUED,
  "glob",
  "iglob",
  "type",
  "type-not",
  "max-depth",
  "replace",
  "color",
  "colors",
  "sort",
];

/** Drops what a sed `s` command writes, leaving its address and the pattern it looks for. */
const withoutReplacement = (command) => command.replace(/\bs([^\w\s])((?:\\.|(?!\1)[^\\])*)\1.*$/, " $2");

/** True when every awk rule that could print a line has a condition that names a key. */
function awkNamesKeys(program, options) {
  if (program.includes("!") || /\/\s*,/.test(program.replace(/\{[^{}]*\}/g, ""))) return false;
  let text = program
    .replace(/\[[^\]]*\]/g, ".")
    .replace(/\b(NR|NF|FS|RS|FNR|OFS|ORS|ENVIRON|FILENAME|SUBSEP|RSTART|RLENGTH)\b/g, "0")
    .replace(/\|\|/g, "|");
  for (const [name, value] of options) {
    const [variable, key = ""] = name === "v" ? value.split("=") : [""];
    if (/^\w+$/.test(variable) && KEY.test(key)) text = text.replace(new RegExp(`\\b${variable}\\b`, "g"), "KEY");
  }
  const copiesField = (statement) => /^\w+\s*=\s*\$[1-9]\d*$/.test(statement);
  const split = (code, separator, skipsCopies = true) =>
    code
      .replace(/\)\s*\n/g, ") ")
      .split(separator)
      .map((part) => part.trim())
      .filter((part) => part && !(skipsCopies && copiesField(part)));
  // Text before a `{` is a rule's condition, or statements when the brace is nested. A rule without braces prints.
  const rules = [...text.matchAll(/([^{]*)\{([^{}]*)\}|([^{]+)$/g)].map(([, before, body, bare]) => ({
    conditions: split(before ?? bare, /[;\n}]/, before !== undefined),
    body: body ?? "print",
    isBare: bare !== undefined,
  }));
  return (
    rules.length > 0 &&
    rules.every(({ conditions, body, isBare }) => {
      if (conditions.some((condition) => /^print/.test(condition))) return false;
      if (conditions.length > 0) {
        if (conditions.every((condition) => /^(BEGIN|END)$/.test(condition) || namesKeys(condition))) return true;
      } else if (isBare) {
        return true; // Only closing braces were left.
      }
      // Without such a condition, each statement that reads or prints a field needs an `if` of its own.
      return split(body, /[;\n]/)
        .filter((statement) => /\$|print/.test(statement))
        .every((statement) => /^(else\s+)?if\b/.test(statement) && namesKeys(statement.split(/\bprint/)[0]));
    })
  );
}

/** Each filter returns the files it reads and whether what it prints from them is limited to named keys. */
const FILTERS = {
  grep(args, valued = "efABCmdD", longValued = GREP_LONG_VALUED) {
    const { options, operands, has } = readOptions(args, valued, longValued);
    const patterns = options.filter(([name]) => name === "e" || name === "regexp").map(([, value]) => value);
    if (!patterns.length && !has("f", "file")) patterns.push(operands.shift() ?? "");
    const printsNoLines = has(
      "c",
      "q",
      "l",
      "L",
      "count",
      "quiet",
      "silent",
      "files-with-matches",
      "files-without-match",
      "files",
    );
    const printsOtherLines =
      has(
        "v",
        "invert-match",
        "f",
        "file",
        "A",
        "B",
        "C",
        "after-context",
        "before-context",
        "context",
        "passthru",
        "passthrough",
      ) || options.some(([name]) => /^\d$/.test(name));
    // Case is ignored only for an anchored name: `-i http` would match the values.
    const ignoresCase = has("i", "ignore-case");
    const namesKey = (pattern) =>
      namesKeys(ignoresCase && /^\^[\w()|? ]+=/.test(pattern) ? pattern.toUpperCase() : pattern);
    const searched = options
      .filter(([name, value]) => ["g", "glob", "iglob", "include"].includes(name) && isEnvGlob(value))
      .map(() => ".env");
    const onlyNames = has("o", "only-matching") && patterns.every(matchesOnlyNames);
    return {
      files: [...operands, ...searched],
      narrow: printsNoLines || (!printsOtherLines && (onlyNames || patterns.every(namesKey))),
    };
  },
  rg: (args) => FILTERS.grep(args, "efABCmgtTjMrE", RG_LONG_VALUED),
  sed(args) {
    const { options, operands, has } = readOptions(args, "ef", ["expression", "file"]);
    const scripts = options.filter(([name]) => name === "e" || name === "expression").map(([, value]) => value);
    if (!scripts.length && !has("f", "file")) scripts.push(operands.shift() ?? "");
    // A line number, `$`, or a shell variable that could hold one; or a range of lines.
    const isLineAddress = (part) => /^\s*([\d$]|\/(\\.|[^/\\])*\/\s*,)/.test(part);
    const namesEachAddress = scripts.every(
      (script) =>
        !script.includes("!") &&
        script
          .replace(/(?<![$\\])\{[^{}]*\}/g, "{}")
          .split(/[;\n]/)
          .every((part) => !part.trim() || (!isLineAddress(part) && namesKeys(withoutReplacement(part)))),
    );
    return {
      files: operands,
      narrow:
        has("i", "in-place") ||
        (has("n", "quiet", "silent") && !has("f", "file") && scripts.length > 0 && namesEachAddress),
    };
  },
  awk(args) {
    const { options, operands, has } = readOptions(args, "Fvf");
    const program = has("f") ? "" : (operands.shift() ?? "");
    return { files: operands, narrow: awkNamesKeys(program, options) };
  },
};
for (const alias of ["egrep", "fgrep", "ggrep", "zgrep"]) FILTERS[alias] = FILTERS.grep;
for (const alias of ["gawk", "mawk", "nawk"]) FILTERS[alias] = FILTERS.awk;
FILTERS.gsed = FILTERS.sed;

const PRINTERS = new Set(
  (
    "cat bat batcat tac nl head tail less more most view strings xxd od hexdump hd base64 sort uniq cut tr rev fold fmt " +
    "column paste pr expand diff colordiff comm sdiff xargs read done mapfile readarray"
  ).split(" "),
);
/** Reads everything it is piped, and prints no values. */
const SUMMARIES = new Set("wc md5 md5sum shasum sha1sum sha256sum cksum".split(" "));
const SHELLS = new Set("sh bash zsh dash ksh".split(" "));
/** Runs the command given in its own arguments. */
const WRAPPERS = new Set(
  "sudo doas env command builtin exec time nohup nice timeout gtimeout stdbuf xargs docker podman".split(" "),
);
const PREFIX = /^([A-Za-z_]\w*\+?=.*|if|then|elif|else|while|until|do|!|\{|\})$/s;

const commandName = (words) => (words[0] ?? "").split("/").pop();

function withoutPrefix(words) {
  const start = words.findIndex((word) => !PREFIX.test(word));
  return start === -1 ? [] : words.slice(start);
}

/** True for `find … -name .env`, `ls …/.env*` and the like, whose output names a .env file for xargs. */
function listsEnvFiles(allWords) {
  const words = withoutPrefix(allWords);
  const name = commandName(words);
  if (name === "find") {
    return words.some(
      (word, n) => /^-i?(name|path)$/.test(words[n - 1]) && !/^(!|-not)$/.test(words[n - 2]) && isEnvGlob(word),
    );
  }
  return ["ls", "echo", "printf"].includes(name) && words.some(isEnvFile);
}

const withFoundFile = (words) => words.map((word) => word.replaceAll("{}", ".env"));

function firstFound(items, inspect) {
  for (const item of items) {
    const found = inspect(item);
    if (found) return found;
  }
  return null;
}

/** "load" when the command sources a .env file, "print" when it writes one out, else null. */
function inspectCommand(allWords, { inputs, stdin }) {
  const words = withoutPrefix(allWords);
  const name = commandName(words);
  const args = words.slice(1);
  const readsEnvInput = inputs.some(isEnvFile);

  if (words.length === 0) return readsEnvInput ? "print" : null; // `$(< .env)`
  if (words[0] === "." || name === "source") {
    const file = args[0] === "--" ? args[1] : args[0];
    return isEnvFile(file ?? "") ? "load" : null;
  }
  if (name === "eval") return inspectShell(args.join(" "));
  if (SHELLS.has(name)) {
    const flag = args.findIndex((arg) => /^-[a-z]*c$/.test(arg));
    if (flag !== -1) return inspectShell(args[flag + 1] ?? "");
    const readsScript = args.includes("-s") || args.every((arg) => arg.startsWith("-"));
    return readsScript ? inspectShell(stdin) : null;
  }
  if (Object.hasOwn(FILTERS, name)) {
    const { files, narrow } = FILTERS[name](args);
    return !narrow && (readsEnvInput || files.some(isEnvFile)) ? "print" : null;
  }
  if (PRINTERS.has(name) && (readsEnvInput || (name !== "xargs" && args.some(isEnvFile)))) {
    const comparesQuietly = name === "diff" && args.some((arg) => arg === "-q" || arg === "--brief");
    return comparesQuietly ? null : "print";
  }
  if (name === "tee" && readsEnvInput) return "print";
  if (name === "find" && listsEnvFiles(words)) {
    const exec = args.findIndex((arg) => /^-(exec|execdir|ok|okdir)$/.test(arg));
    return exec === -1 ? null : inspectCommand(withFoundFile(args.slice(exec + 1)), { inputs: [], stdin: "" });
  }
  // Which arguments belong to ssh or the wrapper varies, so try the command at each position. A `.` is nearly always an
  // argument, as in `xargs -I{} cp {} .`, so it counts as `source` only where a command must be.
  const startsAt = (isCommand) =>
    args.flatMap((arg, n) => (/^(\.|source)$/.test(arg) && !isCommand(arg, n) ? [] : [n]));
  if (name === "ssh") {
    const { operands } = readOptions(args, "BbcDEeFIiJLlmOoPpQRSWw");
    if (operands.length <= 1) return inspectShell(stdin);
    const starts = startsAt((arg, n) => arg === operands[1] && args.indexOf(arg) === n);
    // ssh joins its arguments and has the remote shell parse them again.
    return firstFound(starts, (n) => inspectShell(args.slice(n).join(" "), stdin));
  }
  if (WRAPPERS.has(name)) {
    const runsBuiltins = ["time", "command", "builtin"].includes(name);
    const starts = startsAt((_, n) => runsBuiltins && args.slice(0, n).every((arg) => arg.startsWith("-")));
    return firstFound(starts, (n) => inspectCommand(args.slice(n), { inputs, stdin }));
  }
  return null;
}

/** True when the command, reading a piped .env, lets through only named keys or a summary. */
function narrowsPipe({ words: allWords }) {
  const words = withoutPrefix(allWords);
  const name = commandName(words);
  if (SUMMARIES.has(name)) return true;
  return Object.hasOwn(FILTERS, name) && FILTERS[name](words.slice(1)).narrow;
}

/** Puts `.env` in place of the variables of the loops around a word, when they run over .env files. */
function expandLoopVariables(word, loops) {
  return word.replace(/\$(?:(\w+)|\{(\w+)\})/g, (text, bare, braced) =>
    loops.findLast(({ variable }) => variable === (bare ?? braced))?.overEnvFiles ? ".env" : text,
  );
}

/** `stdin` is what the shell running the text is fed, if known. */
function inspectShell(text, stdin = "") {
  // The loops open at this point. `prints` waits for `done`, whose pipe or redirect takes the loop's stdout.
  const loops = [];
  for (const { commands: pipeline, scope } of parseShell(text)) {
    for (const [n, command] of pipeline.entries()) {
      const [keyword, variable, , ...items] = withoutPrefix(command.words);
      const takesFoundFiles = keyword === "xargs" && n > 0 && listsEnvFiles(pipeline[n - 1].words);
      const words = takesFoundFiles
        ? [...withFoundFile(command.words), ".env"]
        : command.words.map((word) => expandLoopVariables(word, loops));
      const inputs = command.inputs.map((word) => expandLoopVariables(word, loops));
      const found = inspectCommand(words, { inputs, stdin: command.stdin || stdin });
      if (found === "load") return found;

      const loop = keyword === "done" ? loops.pop() : null;
      const later = pipeline.slice(n + 1);
      const copiesOut = later.some(
        ({ words }) => commandName(words) === "tee" && words.some((word) => /^\/dev\/(std|tty)/.test(word)),
      );
      const escapes = copiesOut || (found === "print" && command.toStderr) || later.some((next) => next.toStderr);
      const contained = !escapes && (command.toFile || later.some((next) => next.toFile || narrowsPipe(next)));
      if ((found === "print" || loop?.prints) && !contained) {
        if (escapes || loops.at(-1)?.scope !== scope) return "print";
        loops.at(-1).prints = true;
      }

      for (const word of command.words.slice(0, command.words.length - withoutPrefix(command.words).length)) {
        if (word === "while" || word === "until") loops.push({ scope, prints: false });
      }
      if (keyword === "for") loops.push({ variable, overEnvFiles: items.some(isEnvFile), scope, prints: false });
    }
  }
  return loops.some(({ prints }) => prints) ? "print" : null;
}

function inspectToolCall({ tool_name: tool, tool_input: input = {} }) {
  if (tool === "Read") return isEnvFile(input.file_path ?? "") ? "print" : null;
  if (tool === "Grep") {
    const searchesEnv = isEnvFile(input.path ?? "") || isEnvGlob(input.glob ?? "");
    const args = ["-A", "-B", "-C"].filter((flag) => input[flag]).map((flag) => `${flag}${input[flag]}`);
    if (input["-i"]) args.push("-i");
    if (input.context) args.push(`-C${input.context}`);
    const { narrow } = FILTERS.grep([...args, "-e", input.pattern ?? ""]);
    return searchesEnv && input.output_mode === "content" && !narrow ? "print" : null;
  }
  return typeof input.command === "string" ? inspectShell(input.command) : null;
}

const found = inspectToolCall(JSON.parse(readFileSync(0, "utf8")));
if (found) {
  const what = found === "load" ? "sources a .env file" : "prints a .env file, or more of it than named keys";
  console.error(`Blocked: this ${what}. A .env can hold production URLs and secrets.
- To run something against a database, never source a .env: pass a local POSTGRES_PRISMA_URL explicitly.
- To read one key: grep '^SOME_KEY=' path/to/.env
- To list the key names: grep -oE '^[A-Z0-9_]+=' path/to/.env
- .env.example files can be read as usual.`);
  process.exitCode = 2; // Claude Code refuses the call and shows stderr to the agent.
}
