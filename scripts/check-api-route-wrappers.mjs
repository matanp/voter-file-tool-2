#!/usr/bin/env node

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveReviewDir } from "./review/review-dir.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = join(SCRIPT_DIR, "..");
const REVIEW_DIR = resolveReviewDir(WORKSPACE_ROOT);
// The root package doesn't depend on typescript, so use the frontend's copy.
const ts = createRequire(join(WORKSPACE_ROOT, "apps", "frontend", "package.json"))("typescript");
const APP_ROOT = join(
  WORKSPACE_ROOT,
  "apps",
  "frontend",
  "src",
  "app",
);

const HTTP_METHODS = [
  "GET",
  "POST",
  "PATCH",
  "PUT",
  "DELETE",
  "OPTIONS",
  "HEAD",
];
/** Next serves a route file with any of these extensions, inside or outside /api. */
const ROUTE_FILE = /^route\.(ts|tsx|js|jsx)$/;
const WRAPPERS = ["withPrivilege", "withBackendCheck", "withPublic"];

/** Methods a library handles, so they can't use a wrapper. */
const UNWRAPPED_METHODS = new Map([
  ["/api/auth/[...nextauth]", ["GET", "POST"]], // NextAuth's own sign-in handlers
]);

async function listRouteFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listRouteFiles(fullPath)));
    } else if (entry.isFile() && ROUTE_FILE.test(entry.name)) {
      files.push(fullPath);
    }
  }

  return files;
}

function routePathFor(filePath) {
  const relativePath = relative(APP_ROOT, filePath)
    .split(sep)
    .slice(0, -1)
    .join("/");
  return `/${relativePath}`;
}

/** Every wrapper called anywhere in the expression. */
function findWrappers(node) {
  const wrappers = [];
  const visit = (child) => {
    if (
      ts.isCallExpression(child) &&
      ts.isIdentifier(child.expression) &&
      WRAPPERS.includes(child.expression.text)
    ) {
      wrappers.push(child.expression.text);
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return wrappers;
}

/** The call that produces the export, looking through `as`, `satisfies`, `!` and parentheses. */
function outermostWrapperCall(initializer) {
  let node = initializer;
  while (
    node &&
    (ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isParenthesizedExpression(node))
  ) {
    node = node.expression;
  }
  return node &&
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    WRAPPERS.includes(node.expression.text)
    ? node
    : undefined;
}

function boundNames(pattern) {
  return pattern.elements.flatMap((element) => {
    if (ts.isOmittedExpression(element)) return [];
    return ts.isIdentifier(element.name) ? [element.name] : boundNames(element.name);
  });
}

function inventoryRow(filePath, method, line, wrapper, requiredPrivilege) {
  return {
    method,
    route: routePathFor(filePath),
    wrapper,
    requiredPrivilege,
    path: relative(WORKSPACE_ROOT, filePath),
    line,
  };
}

function checkSource(filePath, source) {
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true);
  const unwrappedMethods = UNWRAPPED_METHODS.get(routePathFor(filePath)) ?? [];
  const findings = [];
  const inventory = [];
  const exportedMethods = new Set();

  /** Records one exported name. `problem` is set when the export's form can't carry a wrapper. */
  function record(node, method, initializer, problem) {
    if (!HTTP_METHODS.includes(method)) return;
    exportedMethods.add(method);
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1;

    if (unwrappedMethods.includes(method)) {
      inventory.push(inventoryRow(filePath, method, line, "ALLOWLISTED", ""));
      return;
    }

    const call = outermostWrapperCall(initializer);
    const wrappers = call ? findWrappers(call) : [];
    let wrapper = "MISSING";
    let message = problem ?? "missing withPrivilege, withBackendCheck, or withPublic wrapper";
    if (wrappers.length === 1) {
      wrapper = wrappers[0];
      message = undefined;
    } else if (wrappers.length > 1) {
      wrapper = "AMBIGUOUS";
      message = `has ambiguous wrappers: ${wrappers.join(", ")}`;
    }
    const privilege =
      wrapper === "withPrivilege" ? (call.arguments[0]?.getText() ?? "UNKNOWN") : "";
    inventory.push(inventoryRow(filePath, method, line, wrapper, privilege));
    if (message) findings.push({ filePath, method, line, message });
  }

  const hiddenWrapper = "is exported in a form that hides its wrapper; export it as a const";

  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
          if (!element.isTypeOnly) record(element, element.name.text, undefined, hiddenWrapper);
        }
      } else if (statement.exportClause) {
        // `export * as GET from "./x"`
        record(statement, statement.exportClause.name.text, undefined, hiddenWrapper);
      } else {
        findings.push({
          filePath,
          method: "*",
          line: sourceFile.getLineAndCharacterOfPosition(statement.getStart()).line + 1,
          message: "`export *` hides which methods the route exports",
        });
      }
      continue;
    }

    const isExported = statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    );
    if (!isExported) continue;

    if (ts.isFunctionDeclaration(statement)) {
      record(
        statement,
        statement.name?.text,
        undefined,
        "exports a direct handler function; wrap it with withPrivilege, withBackendCheck, or withPublic",
      );
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          record(declaration, declaration.name.text, declaration.initializer);
        } else {
          for (const name of boundNames(declaration.name)) {
            record(name, name.text, undefined, hiddenWrapper);
          }
        }
      }
    }
  }

  // Request bodies go through `readJson` (app/api/lib/routeErrors.ts), so a bad body
  // gets the same 400/422 everywhere.
  const visitBodyReads = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "json" &&
      ts.isIdentifier(node.expression.expression) &&
      ["req", "request"].includes(node.expression.expression.text)
    ) {
      findings.push({
        filePath,
        method: "*",
        line: sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        message: `reads the body with ${node.getText()}; use readJson(req, schema) instead`,
      });
    }
    ts.forEachChild(node, visitBodyReads);
  };
  visitBodyReads(sourceFile);

  return { exportedMethods, findings, inventory };
}

async function writeInventory(rows) {
  await mkdir(REVIEW_DIR, { recursive: true });
  const header = "method\troute\twrapper\trequired_privilege\tpath\tline";
  const body = rows.map((row) =>
    [
      row.method,
      row.route,
      row.wrapper,
      row.requiredPrivilege,
      row.path,
      String(row.line),
    ].join("\t"),
  );
  const outputPath = join(REVIEW_DIR, "api-route-inventory.tsv");
  await writeFile(outputPath, `${[header, ...body].join("\n")}\n`);
  return outputPath;
}

async function main() {
  const writeInventoryFlag = process.argv.includes("--inventory");
  const inventoryOnly = process.argv.includes("--inventory-only");
  const routeFiles = (await listRouteFiles(APP_ROOT)).sort();
  const allFindings = [];
  const inventoryRows = [];
  let checkedMethods = 0;

  for (const filePath of routeFiles) {
    const source = await readFile(filePath, "utf8");
    const { exportedMethods, findings, inventory } = checkSource(filePath, source);
    checkedMethods += exportedMethods.size;
    allFindings.push(...findings);
    inventoryRows.push(...inventory);
  }

  if (writeInventoryFlag || inventoryOnly) {
    const outputPath = await writeInventory(inventoryRows);
    console.log(`API route inventory written: ${relative(WORKSPACE_ROOT, outputPath)}`);
    console.log(
      `  methods: ${checkedMethods} across ${routeFiles.length} route files`,
    );
    if (inventoryOnly) return;
  }

  if (allFindings.length > 0) {
    console.error("API route trust-boundary check failed.\n");
    for (const finding of allFindings) {
      const path = relative(WORKSPACE_ROOT, finding.filePath);
      console.error(
        `- ${finding.method} ${routePathFor(finding.filePath)} (${path}:${finding.line}) ${finding.message}`,
      );
    }
    console.error(
      "\nEvery exported API method must make its trust boundary explicit with exactly one wrapper,\nand read its JSON body with readJson.",
    );
    process.exit(1);
  }

  console.log(
    `API route trust-boundary check passed: ${checkedMethods} methods across ${routeFiles.length} route files.`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
