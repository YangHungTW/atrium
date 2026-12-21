// React and htm are files kept in the repository (src/hub/vendor/react/, made by scripts/vendor-react.mjs),
// not npm dependencies. These hold them to what their README says: the bytes it lists, nothing the page's
// Content-Security-Policy refuses, one React for the page and for the tests, and a component drawn in node.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = join(ROOT, "src", "hub", "vendor", "react"), TESTS = join(ROOT, "test", "vendor");
/** The three files a page is served. */
const SERVED = ["react.js", "react-dom-client.js", "htm.js"];

/** The files a README lists under "sha256:", each with its hash. */
function listed(dir: string): Map<string, string> {
  const text = readFileSync(join(dir, "README"), "utf8"), at = text.indexOf("\nsha256:\n");
  assert.ok(at >= 0, `${dir}/README has a sha256: list`);
  return new Map([...text.slice(at).matchAll(/^ {2}([0-9a-f]{64}) {2}(\S+)$/gm)].map((m) => [m[2], m[1]]));
}
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

test("the React files are the ones their README lists: every file is listed, and its sha256 is the one written", () => {
  for (const [dir, want] of [[PAGE, [...SERVED, "LICENSE-react", "LICENSE-htm"]], [TESTS, ["react-dom-server.js", "LICENSE-react"]]] as const) {
    const said = listed(dir);
    assert.deepEqual([...said.keys()].sort(), [...want].sort(), `${dir}/README lists exactly its files`);
    assert.deepEqual(readdirSync(dir).filter((f) => f !== "README").sort(), [...want].sort(), `nothing else is in ${dir}`);
    for (const [name, hash] of said) assert.equal(sha256(join(dir, name)), hash, `${name} was changed, or its README was not: it is made by scripts/vendor-react.mjs, never edited`);
  }
});

test("the README says where the files came from: the versions, the packages' hashes, and the commands", () => {
  const text = readFileSync(join(PAGE, "README"), "utf8");
  for (const [name, version] of [["react", "19.3.1"], ["react-dom", "19.3.1"], ["htm", "3.1.1"], ["esbuild", "0.28.2"]])
    assert.match(text, new RegExp(`^ {2}${name} +${version.replaceAll(".", "\\.")} +sha512-[A-Za-z0-9+/]{86}==`, "m"), `${name} ${version} and its integrity`);
  assert.match(text, /npm install --save-exact react@19\.3\.1 react-dom@19\.3\.1 htm@3\.1\.1 esbuild@0\.28\.2/);
  assert.match(text, /scripts\/vendor-react\.mjs/);
  assert.ok(existsSync(join(ROOT, "scripts", "vendor-react.mjs")), "the script the README names is there");
  assert.match(readFileSync(join(TESTS, "README"), "utf8"), /react-dom 19\.3\.1[\s\S]*sha512-[A-Za-z0-9+/]{86}==/);
  // The licences are the ones the packages carry.
  assert.match(readFileSync(join(PAGE, "LICENSE-react"), "utf8"), /^MIT License\n\nCopyright \(c\) Meta Platforms, Inc\. and affiliates\./);
  assert.match(readFileSync(join(PAGE, "LICENSE-htm"), "utf8"), /Apache License\s+Version 2\.0, January 2004/);
});

test("what a page is served has no eval and no new Function: the page's Content-Security-Policy allows neither", () => {
  for (const name of SERVED) {
    const code = readFileSync(join(PAGE, name), "utf8");
    assert.doesNotMatch(code, /\beval\s*\(/, `${name}: eval`);
    assert.doesNotMatch(code, /\bFunction\s*\(/, `${name}: Function(...), with or without new`);
    assert.doesNotMatch(code, /\bset(?:Timeout|Interval)\s*\(\s*["'`]/, `${name}: a timer given a string of code`);
    assert.doesNotMatch(code, /\bimport\s*\(/, `${name}: nothing is loaded later from somewhere else`);
    assert.doesNotMatch(code, /https?:\/\/(?!react\.dev\/|reactjs\.org\/|www\.w3\.org\/)/, `${name}: no address but React's own error pages and the XML namespaces`);
  }
  // The one import between them is the page's own React, by a path beside it.
  assert.deepEqual([...readFileSync(join(PAGE, "react-dom-client.js"), "utf8").matchAll(/\bfrom\s*"([^"]+)"/g)].map((m) => m[1]), ["./react.js"]);
  assert.doesNotMatch(readFileSync(join(PAGE, "react.js"), "utf8"), /\bfrom\s*"/, "react.js imports nothing");
  assert.doesNotMatch(readFileSync(join(PAGE, "htm.js"), "utf8"), /\bfrom\s*"/, "htm.js imports nothing");
});

test("the file for tests is not among what the hub can serve: it is in test/, and nothing of src/hub has it", () => {
  assert.ok(existsSync(join(TESTS, "react-dom-server.js")));
  const under = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? under(join(dir, e.name)) : [join(dir, e.name)]));
  assert.deepEqual(under(join(ROOT, "src")).filter((f) => /react-dom-server|server\.node/.test(f)), []);
  for (const name of SERVED) assert.doesNotMatch(readFileSync(join(PAGE, name), "utf8"), /renderToStaticMarkup|react-dom-server/, `${name} does not bring it along`);
  // It is node's build (it asks node for its own modules), and its React is the page's file.
  const server = readFileSync(join(TESTS, "react-dom-server.js"), "utf8");
  assert.match(server, /^import \{ createRequire as __createRequire \} from "node:module";/);
  assert.match(server, /from\s*"\.\.\/\.\.\/src\/hub\/vendor\/react\/react\.js"/);
});

test("a component written with htm is drawn in node with these files alone, and the test ends by itself", async () => {
  assert.ok(!existsSync(join(ROOT, "node_modules")), "no node_modules in the project: what is drawn with is the files kept here");
  const React = await import("../src/hub/vendor/react/react.js");
  const { default: htm } = await import("../src/hub/vendor/react/htm.js");
  const { renderToStaticMarkup } = await import("./vendor/react-dom-server.js");
  assert.equal(React.version, "19.3.1");
  const html = htm.bind(React.createElement);
  /** One row that opens: a hook, a list with keys, a condition, text that must be escaped. */
  function Row({ title, lines }: { title: string; lines: string[] }) {
    const [open] = React.useState(lines.length < 3);
    return html`<li class="row" data-open=${open ? "yes" : "no"}>
      <button type="button" aria-expanded=${open}>${open ? "▾" : "▸"} ${title}</button>
      ${open && html`<ol>${lines.map((l, i) => html`<li key=${i}>${l}</li>`)}</ol>`}
    </li>`;
  }
  const out = renderToStaticMarkup(html`<ul><${Row} title="讀了 2 個檔" lines=${["a.ts", "<b>.ts"]} /><${Row} title="closed" lines=${["1", "2", "3"]} /></ul>`);
  assert.equal(out, '<ul><li class="row" data-open="yes"><button type="button" aria-expanded="true">▾ 讀了 2 個檔</button><ol><li>a.ts</li><li>&lt;b&gt;.ts</li></ol></li>'
    + '<li class="row" data-open="no"><button type="button" aria-expanded="false">▸ closed</button></li></ul>');
  // The names the page's modules will ask react-dom-client.js for are the ones it has. (It is not loaded here:
  // it is the browser's, and the browser tests load it.)
  assert.match(readFileSync(join(PAGE, "react-dom-client.js"), "utf8"), /export\{[^}]*\bas createPortal\b[^}]*\bas createRoot\b[^}]*\bas flushSync\b[^}]*\}/);
});
