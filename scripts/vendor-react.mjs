#!/usr/bin/env node
// Makes the React files the page is served (src/hub/vendor/react/) and the one the tests draw with
// (test/vendor/), from the npm packages. Atrium has no npm dependencies and no build: this is run by
// hand, once for a version, in a folder of its own outside the repository, and what it writes is
// committed. src/hub/vendor/react/README says the versions and the commands.
//
//   node <this file> <the repository>      (from the folder the packages were installed in)
//
// react.js              all of React, as one ES module: its default and every name it has.
// react-dom-client.js   createRoot, flushSync and createPortal. Its React is ./react.js, the same
//                       one the page's own modules import: two Reacts on a page share no hooks.
// htm.js                htm's own ES module, as published, byte for byte.
// react-dom-server.js   renderToStaticMarkup for node (react-dom/server.node: the browser's keeps a
//                       MessageChannel open and a test would never end). For tests only: the hub
//                       serves nothing of test/.
import { createRequire } from "node:module";
import { copyFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

if (!process.argv[2]) { console.error("usage: node vendor-react.mjs <the repository>"); process.exit(2); }
const repo = resolve(process.argv[2]);
// The packages are the ones of the folder this is run in, not of the repository (it has none).
const here = createRequire(join(process.cwd(), "package.json"));
const { build } = here("esbuild");
const out = join(repo, "src", "hub", "vendor", "react"), testOut = join(repo, "test", "vendor");
mkdirSync(out, { recursive: true });
mkdirSync(testOut, { recursive: true });

process.env.NODE_ENV = "production";
const INTERNALS = "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE";
const names = Object.keys(here("react")).filter((k) => k !== "default" && k !== INTERNALS).sort();
const shared = { bundle: true, format: "esm", minify: true, legalComments: "eof", define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error" };
const from = (contents) => ({ contents, resolveDir: process.cwd(), sourcefile: "entry.js" });

/** "react", asked for by react-dom's CommonJS, is a small ES module that hands on the one shared file at `path`. */
const oneReact = (path) => ({
  name: "one-react",
  setup(b) {
    b.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "one-react" }));
    b.onResolve({ filter: /react\.js$/, namespace: "one-react" }, () => ({ path, external: true }));
    b.onLoad({ filter: /.*/, namespace: "one-react" }, () => ({ contents: `import R from "${path}"; export default R; export const { ${names.join(", ")} } = R; export const ${INTERNALS} = R.${INTERNALS};`, resolveDir: process.cwd() }));
  },
});

await build({ ...shared, platform: "browser", stdin: from(`import R from "react"; export default R; export const { ${names.join(", ")} } = R; export const ${INTERNALS} = R.${INTERNALS};`), outfile: join(out, "react.js") });
await build({ ...shared, platform: "browser", plugins: [oneReact("./react.js")], stdin: from(`export { createRoot } from "react-dom/client"; export { flushSync, createPortal } from "react-dom";`), outfile: join(out, "react-dom-client.js") });
await build({
  ...shared, platform: "node", plugins: [oneReact("../../src/hub/vendor/react/react.js")],
  // What react-dom's CommonJS requires of node itself (util, stream, crypto, async_hooks).
  banner: { js: `import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);` },
  stdin: from(`export { renderToStaticMarkup } from "react-dom/server.node";`), outfile: join(testOut, "react-dom-server.js"),
});
const pkg = (name, file) => join(process.cwd(), "node_modules", name, file);
copyFileSync(pkg("htm", "dist/htm.module.js"), join(out, "htm.js"));
copyFileSync(pkg("react", "LICENSE"), join(out, "LICENSE-react"));
copyFileSync(pkg("htm", "LICENSE"), join(out, "LICENSE-htm"));
copyFileSync(pkg("react-dom", "LICENSE"), join(testOut, "LICENSE-react"));
console.log(`written: ${out} and ${testOut}`);
