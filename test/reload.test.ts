// Installed as an app, the office page has no browser around it and so no button to reload:
// it brings its own, and what was typed and not sent is still there after the reload.
// The rules are the page's own; they are taken out of the page as it is served.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}$|^function ${name}\\(.*\\}$`, "m"))?.[0] ?? assert.fail(`${name} is in the page`);
const { alone, packed, unpacked } = new Function(`${["alone", "packed", "unpacked"].map(fn).join("\n")}; return { alone, packed, unpacked };`)() as {
  alone(own: unknown, shown: (query: string) => boolean): boolean;
  packed(all: Iterable<[string, unknown]>): string;
  unpacked(text: string | null): [string, string][];
};

test("the page knows when it is shown without a browser around it", () => {
  const shows = (mode: string) => (q: string) => q === `(display-mode: ${mode})`;
  assert.equal(alone(undefined, shows("browser")), false);
  assert.equal(alone(false, shows("browser")), false);
  assert.equal(alone(undefined, shows("standalone")), true);
  assert.equal(alone(undefined, shows("fullscreen")), true);
  // With a little of the browser left there is its own button to reload.
  assert.equal(alone(undefined, shows("minimal-ui")), false);
  // iOS, for a page on the home screen.
  assert.equal(alone(true, shows("browser")), true);
});

test("what was typed is kept over a reload, but no password and nothing empty", () => {
  const drafts = new Map<string, unknown>([["tell", "half a sentence\nand a line"], ["need-q:1", "blue"], ["login-pw", "a secret of ten"], ["routine-at", ""], ["odd", 3]]);
  assert.deepEqual(unpacked(packed(drafts)), [["tell", "half a sentence\nand a line"], ["need-q:1", "blue"]]);
  assert.deepEqual(unpacked(packed(new Map())), []);
});

test("what is not a list of drafts is nothing", () => {
  for (const text of [null, "", "{", "null", "{\"tell\":\"x\"}", "[1,[\"a\"],[\"a\",2]]"]) assert.deepEqual(unpacked(text), [], String(text));
  assert.deepEqual(unpacked("[[\"tell\",\"x\"],[3,\"y\"]]"), [["tell", "x"]]);
});

test("the button is in the top line only for an installed app, and a reload brings the page as it is now", () => {
  assert.match(page, /apart\(\) \? h\("button", \{ class: "reload", title: "Reload the page", "aria-label": "Reload the page", onclick: reload \}/);
  assert.match(file("i18n.js"), /"Reload the page": "重新載入頁面"/);
  // Nothing stands between a reload and the hub: no service worker keeps a copy, and the page may not be stored.
  for (const name of ["office.html", "review.html", "skills.html", "connect.html", "login.html", "i18n.js", "office-scene.js"]) assert.doesNotMatch(file(name), /serviceWorker/, name);
  assert.match(file("server.ts"), /url\.pathname === "\/"\) \{\s*res\.writeHead\(200, \{ "content-type": "text\/html; charset=utf-8", "cache-control": "no-store"/);
});
