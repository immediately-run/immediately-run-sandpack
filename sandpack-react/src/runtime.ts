/**
 * `@immediately-run/sandpack-react/runtime` — everything needed to RUN a
 * sandbox (provider, contexts, hooks, `SandpackPreview`, layout, themes,
 * types, templates and the `createSandpackFS` helpers) with no code editor in
 * its import graph. A host that never renders `SandpackCodeEditor` imports
 * from here so `@codemirror/*` and `@lezer/*` stay out of its bundle
 * (R3-1299). `src/runtime.test.ts` builds the package and asserts the built
 * graph of `dist/runtime/index.mjs` never reaches either.
 *
 * The root entry (`src/index.ts`) re-exports this module plus the editor and
 * dev-tool components, so the root API is unchanged.
 *
 * Two rules keep this entry honest:
 * - Add nothing here whose import graph reaches `components/CodeEditor` (or
 *   anything else that imports `@codemirror/*` / `@lezer/*` at runtime);
 *   `import type` of a CodeMirror type is fine, it is erased.
 * - `dist/runtime` is a SEPARATE bundle from `dist/index`: each carries its
 *   own copy of the React contexts. A host must import from one entry only,
 *   or a `useSandpack()` from the root will not see a `SandpackProvider` from
 *   `./runtime`. Styles are not affected: vanilla-extract class names come
 *   from the source file scope, so `styles.css` (built from the root) styles
 *   both.
 */

// Hooks
export * from "./hooks";
export { useClassNames } from "./utils/classNames";

// Contexts
export * from "./styles/themeContext";
export * from "./contexts/sandpackContext";

// Components that run a sandbox (no editor)
export * from "./components/icons";
export * from "./components/common";
export * from "./components/Navigator";
export * from "./components/Preview";

// Themes, types, templates
export * from "./themes";
export * from "./types";
export * from "./templates";

// Helpers
export {
  createSandpackFS,
  resolveFile,
  createSandpackFromFS,
} from "./utils/createSandpackFS";
export type {
  CreateSandpackFSOptions,
  SandboxTemplate,
} from "./utils/createSandpackFS";
