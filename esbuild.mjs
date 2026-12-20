// Bundles the extension into two files:
//   dist/extension.js  the extension itself (Node, loaded by VS Code)
//   dist/webview.js    the file-map panel's script (a browser page inside VS Code), including elkjs
//
//   node esbuild.mjs               one build, with source maps (for F5 debugging)
//   node esbuild.mjs --watch       rebuild on every save
//   node esbuild.mjs --production  minified, no source maps (for the packaged extension)
import * as esbuild from "esbuild";

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

const shared = {
  bundle: true,
  minify: production,
  sourcemap: !production,
  logLevel: "info",
};

const builds = [
  {
    ...shared,
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.js",
    format: "cjs", // VS Code loads extensions as CommonJS
    platform: "node",
    target: "node22",
    external: ["vscode"], // provided by VS Code at run time, never bundled
  },
  {
    ...shared,
    entryPoints: ["src/webview/main.ts"],
    outfile: "dist/webview.js",
    format: "iife", // a plain <script>: no module loader in the webview
    platform: "browser",
    target: "es2022",
    // elkjs's own license header isn't marked as a legal comment, so minifying would drop it: state it ourselves.
    banner: {
      js: "/*! PyFlow Visualizer panel. Includes elkjs (Eclipse Layout Kernel), Copyright (c) 2017 Kiel University and others, EPL-2.0 (https://www.eclipse.org/legal/epl-2.0), source: https://github.com/kieler/elkjs. See THIRD_PARTY_NOTICES.md. */",
    },
  },
];

if (watch) {
  for (const options of builds) {
    const context = await esbuild.context(options);
    await context.watch();
  }
} else {
  await Promise.all(builds.map((options) => esbuild.build(options)));
}
