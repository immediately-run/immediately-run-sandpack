/**
 * Drops every `.css` asset from the bundle. Used by the `./runtime` build:
 * vanilla-extract must still run (it compiles the `.css.ts` modules to class
 * names), but the stylesheet it extracts is a subset of the root build's
 * `dist/styles.css`, which is the one stylesheet consumers import.
 */
module.exports = function dropCssAssets() {
  return {
    name: "sandpack-drop-css-assets",
    generateBundle(_options, bundle) {
      for (const [fileName, file] of Object.entries(bundle)) {
        if (file.type === "asset" && fileName.endsWith(".css")) {
          delete bundle[fileName];
        }
      }
    },
  };
};
