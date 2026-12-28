#!/usr/bin/env node
/**
 * PreToolUse hook: refuses a tool call that sources a .env file or prints more of one than named keys, because its
 * values (production URLs, dev secrets) would land in the shell or the transcript.
 *
 * It reads the command's text, so a script, a variable holding the path or `node -e` gets past it. It guards against
 * habits and isn't a security boundary.
 */

import { readFileSync } from "node:fs";

const TEMPLATE = /\.(example|sample|template|tpl)$/;

/** Also true for a glob that could match one, such as `.env*`. */
function isEnvFile(path) {
  const base = path.split(/[/:]/).pop();
  return /^\.env($|[._\-*?{[])/.test(base) && !TEMPLATE.test(base);
}

/**
 * Splits shell text into pipelines of commands. The commands inside `$(…)`, backquotes, `<(…)` and `(…)` become
 * pipelines of their own, wherever they appear. Heredoc bodies are skipped: they are nearly always file contents.
 */
function parseShell(src) {
  const pipelines = [];
  let i = 0;

  function parseUntil(end) {
    let pipeline = [];
    let command = { words: [], inputs: [], toFile: false };
    let heredocs = [];

    const endCommand = () => {
      if (command.words.length || command.inputs.length) pipeline.push(command);
      command = { words: [], inputs: [], toFile: false };
    };
    const endPipeline = () => {
      endCommand();
      if (pipeline.length) pipelines.push(pipeline);
      pipeline = [];
    };
    const skipBlanks = () => {
      while (src[i] === " " || src[i] === "\t") i++;
    };
    const nested = (close) => {
      i++;
      parseUntil(close);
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
      for (const { delimiter, indented } of heredocs) {
        while (i < src.length) {
          const newline = src.indexOf("\n", i);
          const stop = newline === -1 ? src.length : newline;
          const line = src.slice(i, stop);
          i = stop + 1;
          if ((indented ? line.replace(/^\t+/, "") : line) === delimiter) break;
        }
      }
      heredocs = [];
    }

    function readInput() {
      i++;
      if (src.startsWith("<<", i)) {
        i += 2;
        skipBlanks();
        readWord();
      } else if (src[i] === "<") {
        i++;
        const indented = src[i] === "-";
        if (indented) i++;
        skipBlanks();
        heredocs.push({ delimiter: readWord(), indented });
      } else if (src[i] === "(") {
        nested(")");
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
      if (duplicates && /^(\d+|-)$/.test(target)) return;
      if ((fd === "" || fd === "1") && !/^\/dev\/(stdout|stderr|tty|fd\/)/.test(target)) command.toFile = true;
    }

    while (i < src.length) {
      const c = src[i];
      if (c === end) {
        i++;
        break;
      }
      if (c === "\n") {
        i++;
        endPipeline();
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
        nested(")");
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
  const everyBranch = (text) => text.split(/\||\n/).every((branch) => KEY.test(branch));
  let text = pattern.replace(/\[\^?\]?[^\]]*\]/g, "").replace(/\\([()|])/g, "$1");
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(/\(([^()]*)\)([?*]?)/g, (_, group, optional) => (!optional && everyBranch(group) ? "KEY" : "."));
  }
  return everyBranch(text);
}

/** True when the pattern can match only the name at the start of a line, as in `^[A-Z_]+=` or `^#? ?[A-Z_]*(R2|S3)_`. */
function matchesOnlyNames(pattern) {
  const anchored = !pattern.replace(/\([^()]*\)/g, "").includes("|");
  return anchored && /^\^(\[[\w-]+\]|[\w# ?*+(|)]|\\[s+])+=?$/.test(pattern);
}

const GREP_LONG_VALUED = [
  "regexp", "file", "after-context", "before-context", "context", "max-count", "include", "exclude", "exclude-dir",
  "glob", "type", "type-not", "max-depth", "replace", "color", "colors", "sort",
];

/** Each filter returns the files it reads and whether what it prints from them is limited to named keys. */
const FILTERS = {
  grep(args, valued = "efABCmdD") {
    const { options, operands, has } = readOptions(args, valued, GREP_LONG_VALUED);
    const patterns = options.filter(([name]) => name === "e" || name === "regexp").map(([, value]) => value);
    if (!patterns.length && !has("f", "file")) patterns.push(operands.shift() ?? "");
    const printsNoLines = has(
      "c", "q", "l", "L", "count", "quiet", "silent", "files-with-matches", "files-without-match",
    );
    const printsOtherLines =
      has("v", "invert-match", "f", "file", "A", "B", "C", "after-context", "before-context", "context", "passthru") ||
      options.some(([name]) => /^\d$/.test(name));
    const onlyNames = has("o", "only-matching") && patterns.every(matchesOnlyNames);
    return {
      files: operands,
      narrow: printsNoLines || (!printsOtherLines && (onlyNames || patterns.every(namesKeys))),
    };
  },
  rg: (args) => FILTERS.grep(args, "efABCmgtTjMrE"),
  sed(args) {
    const { options, operands, has } = readOptions(args, "ef", ["expression", "file"]);
    const scripts = options.filter(([name]) => name === "e" || name === "expression").map(([, value]) => value);
    if (!scripts.length && !has("f", "file")) scripts.push(operands.shift() ?? "");
    const namesEachAddress = scripts.every(
      (script) => !/!|[/\d]\s*,/.test(script) && script.split(/[;\n]/).every((part) => !part.trim() || namesKeys(part)),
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
    const text = [program, ...options.filter(([name]) => name === "v").map(([, value]) => value)]
      .join("\n")
      .replace(/\b(BEGIN|END|NR|NF|FS|RS|FNR|OFS|ORS|ENVIRON|FILENAME|SUBSEP|RSTART|RLENGTH)\b/g, "");
    return { files: operands, narrow: KEY.test(text) && !/!/.test(program) };
  },
};
for (const alias of ["egrep", "fgrep", "ggrep", "zgrep"]) FILTERS[alias] = FILTERS.grep;
for (const alias of ["gawk", "mawk", "nawk"]) FILTERS[alias] = FILTERS.awk;
FILTERS.gsed = FILTERS.sed;

const PRINTERS = new Set(
  ("cat bat batcat tac nl head tail less more most view strings xxd od hexdump hd base64 sort uniq cut tr rev fold fmt " +
    "column paste pr expand diff colordiff comm sdiff xargs read done mapfile readarray").split(" "),
);
/** Reads everything it is piped, and prints no values. */
const SUMMARIES = new Set("wc md5 md5sum shasum sha1sum sha256sum cksum".split(" "));
const SHELLS = new Set("sh bash zsh dash ksh".split(" "));
/** Runs the command given in its own arguments. */
const WRAPPERS = new Set(
  "sudo doas env command builtin exec time nohup nice timeout gtimeout stdbuf xargs docker podman ssh".split(" "),
);
const PREFIX = /^([A-Za-z_]\w*\+?=.*|if|then|elif|else|while|until|do|!|\{|\})$/s;

const commandName = (words) => (words[0] ?? "").split("/").pop();

function withoutPrefix(words) {
  const start = words.findIndex((word) => !PREFIX.test(word));
  return start === -1 ? [] : words.slice(start);
}

/** "load" when the command sources a .env file, "print" when it writes one out, else null. */
function inspectCommand(allWords, inputs) {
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
    return flag === -1 ? null : inspectShell(args[flag + 1] ?? "");
  }
  if (Object.hasOwn(FILTERS, name)) {
    const { files, narrow } = FILTERS[name](args);
    return !narrow && (readsEnvInput || files.some(isEnvFile)) ? "print" : null;
  }
  if (PRINTERS.has(name) && (readsEnvInput || (name !== "xargs" && args.some(isEnvFile)))) {
    const comparesQuietly = name === "diff" && args.some((arg) => arg === "-q" || arg === "--brief");
    return comparesQuietly ? null : "print";
  }
  // ssh joins its arguments and has the remote shell parse them again.
  if (name === "ssh") return inspectShell(`env ${args.join(" ")}`);
  if (WRAPPERS.has(name)) {
    // Which arguments belong to the wrapper varies, so try the command at each position.
    for (let n = 0; n < args.length; n++) {
      const found = inspectCommand(args.slice(n), inputs);
      if (found) return found;
    }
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

function inspectShell(text) {
  for (const pipeline of parseShell(text)) {
    for (const [n, { words, inputs }] of pipeline.entries()) {
      const found = inspectCommand(words, inputs);
      if (found === "load") return found;
      const contained = pipeline[n].toFile || pipeline.slice(n + 1).some((next) => next.toFile || narrowsPipe(next));
      if (found === "print" && !contained) return found;
    }
  }
  return null;
}

function inspectToolCall({ tool_name: tool, tool_input: input = {} }) {
  if (tool === "Read") return isEnvFile(input.file_path ?? "") ? "print" : null;
  if (tool === "Grep") {
    const searchesEnv = isEnvFile(input.path ?? "") || isEnvFile(input.glob ?? "");
    const args = ["-A", "-B", "-C"].filter((flag) => input[flag]).map((flag) => `${flag}${input[flag]}`);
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
