/**
 * @jest-environment node
 */
/**
 * R3-1299: `@immediately-run/sandpack-react/runtime` must carry no CodeMirror.
 *
 * Reads the BUILT output, not the source: the property that matters is what a
 * host bundler sees when it follows `dist/runtime/index.mjs`. CI runs `yarn
 * test` without building this package (turbo's `test` depends on `^build`,
 * the dependencies' builds only), so `beforeAll` runs the real `rollup -c`
 * first; a stale `dist/` can never pass this test.
 */
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

import * as acorn from "acorn";
import * as walk from "acorn-walk";
import * as ts from "typescript";

const PKG_ROOT = path.resolve(__dirname, "..");
const DIST = path.join(PKG_ROOT, "dist");
const RUNTIME_ESM = path.join(DIST, "runtime", "index.mjs");
const RUNTIME_CJS = path.join(DIST, "runtime", "index.js");
const RUNTIME_DTS = path.join(DIST, "runtime.d.ts");
const ROOT_ESM = path.join(DIST, "index.mjs");

const EDITOR_PACKAGES = /@codemirror|@lezer/;

/**
 * FIXTURE — every name site-main imports from `@immediately-run/sandpack-react`
 * today, read 2026-12-03 from immediately-run-site-main@0ef8c363 (origin/main)
 * with `git grep -h "from '@immediately-run/sandpack-react'" origin/main -- src`
 * (multi-line import lists included). It is a snapshot, not a live read: a new
 * site-main import of a name missing here is caught by site-main's own build
 * once it imports from `./runtime`.
 */
const SITE_MAIN_VALUES = [
  "SANDBOX_TEMPLATES",
  "SandpackLayout",
  "SandpackPreview",
  "SandpackProvider",
  "createSandpackFromFS",
  "useSandpack",
  "useSandpackNavigation",
  "useSandpackSelector",
];
const SITE_MAIN_TYPES = ["SandpackFiles", "SandpackSetup"];

type Graph = { files: string[]; specifiers: string[] };

const parse = (code: string, sourceType: "module" | "script") =>
  acorn.parse(code, { ecmaVersion: "latest", sourceType });

/** Every import/export/dynamic-import/require specifier in one file. */
const specifiersOf = (file: string): string[] => {
  const code = fs.readFileSync(file, "utf8");
  const isEsm = file.endsWith(".mjs");
  const ast = parse(code, isEsm ? "module" : "script");
  const found: string[] = [];
  const addLiteral = (node: acorn.Node | null | undefined) => {
    if (node && node.type === "Literal") {
      found.push(String((node as acorn.Literal).value));
    }
  };
  walk.simple(ast, {
    ImportDeclaration: (node) => addLiteral(node.source),
    ExportNamedDeclaration: (node) => addLiteral(node.source),
    ExportAllDeclaration: (node) => addLiteral(node.source),
    ImportExpression: (node) => addLiteral(node.source),
    CallExpression: (node) => {
      if (node.callee.type === "Identifier" && node.callee.name === "require") {
        addLiteral(node.arguments[0] as acorn.Node);
      }
    },
  });
  return found;
};

/** Follow relative specifiers (rollup chunks) from an entry file. */
const graphOf = (entry: string): Graph => {
  const files: string[] = [];
  const specifiers: string[] = [];
  const queue = [entry];
  while (queue.length) {
    const file = queue.shift()!;
    if (files.includes(file)) continue;
    files.push(file);
    for (const spec of specifiersOf(file)) {
      specifiers.push(spec);
      if (spec.startsWith(".")) {
        queue.push(path.resolve(path.dirname(file), spec));
      }
    }
  }
  return { files, specifiers };
};

/** Names a built ES module exports (`export { a, b as c }`, declarations). */
const esmExportNames = (file: string): string[] => {
  const ast = parse(fs.readFileSync(file, "utf8"), "module");
  const names: string[] = [];
  walk.simple(ast, {
    ExportNamedDeclaration: (node) => {
      for (const s of node.specifiers) {
        const exported = s.exported as acorn.Identifier | acorn.Literal;
        names.push(
          exported.type === "Identifier"
            ? exported.name
            : String(exported.value),
        );
      }
      const decl = node.declaration;
      if (decl?.type === "VariableDeclaration") {
        for (const d of decl.declarations) {
          if (d.id.type === "Identifier") names.push(d.id.name);
        }
      } else if (decl && "id" in decl && decl.id) {
        names.push(decl.id.name);
      }
    },
  });
  return names;
};

/** Names `dist/runtime.d.ts` exports, values and types, per the compiler. */
const dtsExportNames = (file: string): string[] => {
  const program = ts.createProgram([file], {
    noEmit: true,
    skipLibCheck: true,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    module: ts.ModuleKind.ESNext,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file)!;
  const moduleSymbol = checker.getSymbolAtLocation(source)!;
  return checker.getExportsOfModule(moduleSymbol).map((s) => s.getName());
};

beforeAll(() => {
  const rollupBin = require.resolve("rollup/dist/bin/rollup");
  execFileSync(process.execPath, [rollupBin, "-c"], {
    cwd: PKG_ROOT,
    stdio: "pipe",
  });
}, 300_000);

describe("./runtime entry (built)", () => {
  it("emits the ESM, CJS and type entries", () => {
    for (const file of [RUNTIME_ESM, RUNTIME_CJS, RUNTIME_DTS]) {
      expect(fs.existsSync(file)).toBe(true);
    }
  });

  it.each([
    ["ESM", RUNTIME_ESM],
    ["CJS", RUNTIME_CJS],
  ])(
    "%s import graph reaches no @codemirror or @lezer module",
    (_kind, entry) => {
      const graph = graphOf(entry);
      // Non-vacuity: the walker does see the externals the entry really uses.
      expect(graph.specifiers).toContain("react");
      expect(graph.specifiers).toContain("@immediately-run/sandpack-client");
      expect(graph.files.filter((f) => EDITOR_PACKAGES.test(f))).toEqual([]);
      expect(graph.specifiers.filter((s) => EDITOR_PACKAGES.test(s))).toEqual(
        [],
      );
    },
  );

  it("the walker does flag CodeMirror where it is (the root entry)", () => {
    const graph = graphOf(ROOT_ESM);
    expect(graph.specifiers.some((s) => EDITOR_PACKAGES.test(s))).toBe(true);
  });

  it("exports every value site-main imports (fixture)", () => {
    const names = esmExportNames(RUNTIME_ESM);
    const missing = SITE_MAIN_VALUES.filter((n) => !names.includes(n));
    expect(missing).toEqual([]);
  });

  it("types every name site-main imports (fixture)", () => {
    const names = dtsExportNames(RUNTIME_DTS);
    const missing = [...SITE_MAIN_VALUES, ...SITE_MAIN_TYPES].filter(
      (n) => !names.includes(n),
    );
    expect(missing).toEqual([]);
  });

  it("does not export the editor", () => {
    const names = esmExportNames(RUNTIME_ESM);
    expect(names).not.toContain("SandpackCodeEditor");
    expect(names).not.toContain("CodeEditor");
    expect(names).not.toContain("Sandpack");
  });

  it("uses the same vanilla-extract class names as the root build, so the root styles.css styles it", () => {
    const classNames = (file: string) =>
      new Set(
        fs.readFileSync(file, "utf8").match(/\b\w+_\w+__[a-z0-9]+\b/g) ?? [],
      );
    const runtime = classNames(RUNTIME_ESM);
    const root = classNames(ROOT_ESM);
    expect(runtime.size).toBeGreaterThan(0);
    expect([...runtime].filter((c) => !root.has(c))).toEqual([]);
  });
});
