// Bundles the extension into one file, dist/extension.js, which VS Code loads.
//
//   node esbuild.mjs               one build, with source maps (for F5 debugging)
//   node esbuild.mjs --watch       rebuild on every save
//   node esbuild.mjs --production  minified, no source maps (for the packaged extension)
import * as esbuild from "esbuild";

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

const options = {
  entryPoints: ["src/extension.ts"],
  bundle: true,
  outfile: "dist/extension.js",
  format: "cjs", // VS Code loads extensions as CommonJS
  platform: "node",
  target: "node22",
  external: ["vscode"], // provided by VS Code at run time, never bundled
  minify: production,
  sourcemap: !production,
  logLevel: "info",
};

if (watch) {
  const context = await esbuild.context(options);
  await context.watch();
} else {
  await esbuild.build(options);
}
