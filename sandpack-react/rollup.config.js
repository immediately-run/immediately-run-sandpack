/* eslint-disable @typescript-eslint/no-var-requires */
const commonjs = require("@rollup/plugin-commonjs");
const replace = require("@rollup/plugin-replace");
const typescript = require("@rollup/plugin-typescript");
const { vanillaExtractPlugin } = require("@vanilla-extract/rollup-plugin");
const filesize = require("rollup-plugin-filesize");

const sandpackClientPkg = require("../sandpack-client/package.json");

const pkg = require("./package.json");
const generateUnstyledTypes = require("./scripts/rollup-generate-unstyled-types");
const inlineCssText = require("./scripts/rollup-inline-css-text");
const stubCss = require("./scripts/rollup-stub-css");
const dts = require("rollup-plugin-dts").dts;
const dropCssAssets = require("./scripts/rollup-drop-css-assets");

const basePlugins = [commonjs({ requireReturnsDefault: "preferred" })];

const externalPackages = [
  "react/jsx-runtime",
  ...Object.keys(pkg.dependencies),
  ...Object.keys(pkg.devDependencies),
  ...Object.keys(pkg.peerDependencies),
];

const external = (id) => {
  if (externalPackages.includes(id)) return true;
  return externalPackages.some((pkgName) => id.startsWith(`${pkgName}/`));
};

// One home for the styled builds' defines: the root and `./runtime` bundles must
// replace the same `process.env.*` names, or a define added to one leaves the
// other throwing a ReferenceError in a browser host (review r1 on #38).
const styledDefines = {
  "process.env.TEST_ENV": "false",
  "process.env.SANDPACK_UNSTYLED_COMPONENTS": `"false"`,
  "process.env.SANDPACK_CLIENT_VERSION": `"${sandpackClientPkg.version}"`,
};

const baseConfig = { input: "src/index.ts", external };

const configBase = [
  {
    ...baseConfig,
    plugins: basePlugins.concat(
      vanillaExtractPlugin({
        extract: { name: "styles.css" },
      }),
      replace({ preventAssignment: true, values: styledDefines }),
      typescript({ tsconfig: "./tsconfig.json" }),
      inlineCssText({ cssFileName: "styles.css" }),
      filesize(),
    ),
    output: [
      {
        dir: "dist",
        exports: "named",
        format: "cjs",
        inlineDynamicImports: true,
        interop: "auto",
        banner: `"use client";\n`,
        preserveModules: false,
        assetFileNames: "[name][extname]",
      },
      {
        dir: "dist",
        chunkFileNames: "[name]-[hash].mjs",
        entryFileNames: "[name].mjs",
        exports: "named",
        format: "es",
        inlineDynamicImports: true,
        banner: `"use client";\n`,
        preserveModules: false,
        assetFileNames: "[name][extname]",
      },
    ],
  },

  // `./runtime` (R3-1299): the editor-free entry, a separate bundle beside the
  // root one. vanilla-extract still compiles its `.css.ts` files (class names
  // come from the source file scope, so they match the root `styles.css`);
  // the subset stylesheet it extracts is dropped, `styles.css` is the one
  // stylesheet consumers import.
  {
    input: "src/runtime.ts",
    external,
    plugins: basePlugins.concat(
      vanillaExtractPlugin({
        extract: { name: "styles.css" },
      }),
      replace({ preventAssignment: true, values: styledDefines }),
      typescript({
        tsconfig: "./tsconfig.json",
        compilerOptions: {
          outDir: "dist/runtime/",
          declaration: false,
          declarationMap: false,
          emitDeclarationOnly: false,
        },
      }),
      dropCssAssets(),
      filesize(),
    ),
    output: [
      {
        dir: "dist/runtime",
        entryFileNames: "index.js",
        exports: "named",
        format: "cjs",
        inlineDynamicImports: true,
        interop: "auto",
        banner: `"use client";\n`,
      },
      {
        dir: "dist/runtime",
        chunkFileNames: "[name]-[hash].mjs",
        entryFileNames: "index.mjs",
        exports: "named",
        format: "es",
        inlineDynamicImports: true,
        banner: `"use client";\n`,
      },
    ],
  },

  {
    ...baseConfig,
    treeshake: {
      preset: "smallest",
    },
    plugins: basePlugins.concat(
      stubCss(),
      replace({
        preventAssignment: true,
        values: {
          "process.env.TEST_ENV": "false",
          "process.env.SANDPACK_UNSTYLED_COMPONENTS": `"true"`,
        },
      }),
      typescript({
        tsconfig: "./tsconfig.json",
        compilerOptions: { outDir: "dist/unstyled/" },
      }),
      generateUnstyledTypes(),
      filesize(),
    ),
    output: [
      {
        dir: "dist/unstyled",
        exports: "named",
        format: "cjs",
        inlineDynamicImports: true,
        interop: "auto",
      },
      {
        dir: "dist/unstyled",
        chunkFileNames: "[name]-[hash].mjs",
        entryFileNames: "[name].mjs",
        exports: "named",
        format: "es",
        inlineDynamicImports: true,
      },
    ],
  },

  {
    input: "./dist/src/index.d.ts",
    output: {
      file: "./dist/index.d.ts",
      format: "es",
    },
    plugins: [dts()],
  },

  {
    input: "./dist/src/runtime.d.ts",
    output: {
      file: "./dist/runtime.d.ts",
      format: "es",
    },
    plugins: [dts()],
  },
];

module.exports = configBase;
