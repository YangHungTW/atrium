// The new UI's shared pieces (src/hub/ui): one set of tokens in CSS and JS, the indicators beside the
// people (worked out once for the pages and Herdr), the words every screen uses, and the hub serving them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { Server } from "node:http";
import { TOKENS } from "../src/hub/ui/tokens.js";
import { tone, planSegments, heartbeat, flat, restOf } from "../src/hub/ui/signals.js";
import { clock, kindOf, answerLabel, needTitle, DANGER, URGENT } from "../src/hub/ui/needs.js";
import { platformTitle, tagClass, PLATFORMS } from "../src/hub/ui/people.js";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer, PAGE_CSP } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";

const UI = join(import.meta.dirname, "../src/hub/ui");
const file = (name: string) => readFileSync(join(UI, name), "utf8");

/** The custom properties a CSS block sets, by name. */
function block(css: string, selector: string): Record<string, string> {
  const at = css.indexOf(`${selector} {`);
  assert.ok(at >= 0, selector);
  const body = css.slice(at, css.indexOf("}", at));
  return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{3,8})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
}

test("ui tokens: theme.css says what tokens.js says, in dark, light and the forced themes", () => {
  const css = file("theme.css");
  const media = css.slice(css.indexOf("@media (prefers-color-scheme: light)"));
  assert.deepEqual(block(css, ":root, html.t-dark, .t-dark"), TOKENS.dark);
  assert.deepEqual(block(media, "  :root"), TOKENS.light);
  assert.deepEqual(block(css, ".t-light"), TOKENS.light);
  assert.deepEqual(Object.keys(TOKENS.dark).sort(), Object.keys(TOKENS.light).sort());
  // the state colours are the ones /m always had
  assert.deepEqual([TOKENS.dark.bg, TOKENS.dark.work, TOKENS.dark.check, TOKENS.dark.wait, TOKENS.dark.plan], ["#07090f", "#53e3f0", "#4ee39a", "#ff5d73", "#a99bff"]);
  // motion goes when asked for none
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[^]*animation: none !important/);
});

test("ui signals: a person's tone, the plan as segments, the heartbeat line, rest and sleep", () => {
  assert.equal(tone({ state: "working", tag: "開發 #2" }), "work");
  assert.equal(tone({ state: "working", tag: "檢查 #3" }), "check");
  assert.equal(tone({ state: "waiting", tag: "檢查 #3" }), "wait");
  assert.equal(tone({ state: "idle" }), "idle");
  assert.equal(tone({ state: "offline" }), "idle");
  assert.deepEqual(planSegments({ items: [{ status: "done" }, { status: "running" }, { status: "planned", taskId: "t" }, { status: "planned" }, { status: "failed" }, { status: "blocked" }, { status: "cancelled" }] }),
    ["done", "active", "active", "todo", "fail", "fail", "skip"]);
  assert.deepEqual(planSegments(null), []);
  // flat when nothing happened: one straight line across the box
  assert.equal(heartbeat([0, 0], 100, 20), "M0 10L50.0 10L100.0 10");
  assert.ok(flat([0, 0, 0]) && !flat([0, 0.3, 0]));
  // a spike goes up as far as what happened, never out of the box
  const spike = (v: number) => Math.min(...[...heartbeat([v], 100, 24).matchAll(/L[\d.]+ ([\d.]+)/g)].map((m) => Number(m[1])));
  assert.ok(spike(1) > spike(3));
  assert.ok(spike(50) >= 1);
  assert.match(heartbeat([1, 0, 2]), /^M0 12(L[\d.]+ [\d.]+)+$/);
  const now = 1_800_000_000_000;
  assert.deepEqual(restOf({ state: "idle", since: now - 3 * 60_000 }, now), { minutes: 3, asleep: false });
  assert.deepEqual(restOf({ state: "idle", since: now - 10 * 60_000 }, now), { minutes: 10, asleep: true });
  assert.deepEqual(restOf({ state: "working", since: now - 60 * 60_000 }, now), { minutes: null, asleep: false });
  assert.deepEqual(restOf({ state: "idle", since: null }, now), { minutes: null, asleep: false });
});

test("ui words: kinds, answers and clocks every screen shares", () => {
  assert.deepEqual(kindOf({ kind: "plan" }), ["Plan", "c-plan"]);
  assert.deepEqual(kindOf({ kind: "land", options: ["land"] }), ["ready to land", "c-check"]);
  assert.deepEqual(kindOf({ kind: "land", options: ["resolve"] }), ["Conflicts", "c-wait"]);
  assert.deepEqual(kindOf({ kind: "land", options: [], title: "解衝突中：計畫乙" }), ["Resolving conflicts", "c-plan"]);
  assert.deepEqual(kindOf({ kind: "land", options: [], title: "Resolving: Plan B" }), ["Resolving conflicts", "c-plan"]);
  assert.deepEqual(kindOf({ kind: "land", options: ["rerun gate"] }), ["Rerun gate", "c-wait"]);
  assert.deepEqual(kindOf({ kind: "something-new" }), ["something-new", "c-dim"]);
  assert.equal(answerLabel("open pr"), "Open PR");
  assert.equal(answerLabel("whatever"), "whatever");
  assert.ok(DANGER.has("reject") && DANGER.has("cancel plan") && !DANGER.has("land"));
  assert.ok(URGENT.has("question") && !URGENT.has("plan"));
  assert.equal(needTitle({ title: "Approve plan: 新 UI" }), "新 UI");
  assert.equal(needTitle({ title: "Land plan: x" }), "x");
  const now = 1_800_000_000_000;
  assert.equal(clock(null, now), "");
  assert.equal(clock(now - 134_000, now), "2:14");
  assert.equal(clock(now - (2 * 3600 + 5 * 60) * 1000, now), "2h05");
  assert.equal(clock(now + 5000, now), "0:00");
});

test("ui people: the platform badge's words and the role tag's colour", () => {
  assert.equal(platformTitle("claude", "claude-opus-5-5"), "Claude Code · claude-opus-5-5");
  assert.equal(platformTitle("pi", "openrouter/qwen/qwen3-coder"), "Pi · provider openrouter · model qwen/qwen3-coder");
  assert.equal(platformTitle("agy", null), "Antigravity");
  assert.deepEqual(["claude", "agy", "pi"].map((p) => PLATFORMS[p].mark), ["C", "G", "π"]);
  assert.equal(tagClass({ state: "waiting", tag: "開發 #1" }), "c-wait");
  assert.equal(tagClass({ state: "working", tag: "檢查 #3" }), "c-check");
  assert.equal(tagClass({ state: "working", tag: "開發 #2" }), "c-work");
  assert.equal(tagClass({ state: "working", tag: "lead" }), "c-dim");
});

test("ui pages: no HTML from text, the shared pieces used, the words in the one table", () => {
  for (const name of ["kit.html", "mock.html", "kit.js", "avatar.js", "dom.js", "needs.js", "people.js", "signals.js"]) assert.doesNotMatch(file(name), /innerHTML|outerHTML|insertAdjacentHTML/, name);
  const m = readFileSync(join(UI, "../app.html"), "utf8");
  assert.doesNotMatch(m, /innerHTML|outerHTML|insertAdjacentHTML/, "app.html");
  assert.match(m, /<link rel="stylesheet" href="\/ui\/theme\.css">/);
  assert.match(m, /<script src="\/i18n\.js"><\/script>\s*<script type="module">/);
  for (const mod of ["/ui/board-model.js", "/ui/dom.js", "/ui/avatar.js", "/ui/needs.js", "/ui/kit.js"]) assert.ok(m.includes(`from "${mod}"`), mod);
  assert.doesNotMatch(m, /--bg: #/, "/app has no tokens of its own");
  assert.doesNotMatch(m, /function h\(|const KIND =/, "/app has no copies of the shared helpers");
  // no furniture anywhere: people and readouts (the user's call, 2026-12-11)
  assert.doesNotMatch(file("theme.css") + file("kit.js") + m, /furniture|--f-ink/);
  // /i18n.js declares `const I18N`: a global binding, never a property of globalThis, so the modules name it directly
  assert.doesNotMatch(file("i18n.js"), /globalThis\.I18N|window\.I18N/);
  assert.match(file("i18n.js"), /typeof I18N !== "undefined" \? I18N\.tr\(text\)/);
  const zh = new Function(`${readFileSync(join(UI, "../i18n.js"), "utf8")}; I18N.lang = "zh-TW"; return I18N;`)();
  for (const [word] of Object.values(KINDS())) assert.notEqual(zh.tr(word), word, word);
});
const KINDS = () => Object.fromEntries(["plan", "land", "question", "waiting", "stuck", "setup", "referral", "refused"].map((k) => [k, kindOf({ kind: k })]));

function get(server: Server, path: string): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((done) => {
    const req = Object.assign(Readable.from([]), { method: "GET", url: path, headers: { host: "127.0.0.1:4800" }, socket: { remoteAddress: "127.0.0.1" } });
    const sent: Record<string, string> = {};
    const res = {
      headersSent: false, statusCode: 200,
      setHeader(name: string, value: string) { sent[name.toLowerCase()] = String(value); },
      writeHead(status: number, more: Record<string, string> = {}) { this.statusCode = status; this.headersSent = true; for (const [k, v] of Object.entries(more)) sent[k.toLowerCase()] = String(v); return this; },
      end(data?: string | Buffer) { done({ status: this.statusCode, headers: sent, body: String(data ?? "") }); },
    };
    server.emit("request", req, res);
  });
}

test("ui: the hub serves the shared pieces by plain name, the board's model from the Herdr mod, and the kit page", async () => {
  const dir = tmp("atrium-ui-");
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const server = createHubHttpServer({ hub, login: new Login(join(dir, "login.json")), uploads, hosts: new Set(["127.0.0.1:4800"]), hubUrl: "http://127.0.0.1:4800", port: 4800 });
  try {
    const page = await get(server, "/ui/kit");
    assert.equal(page.status, 200);
    assert.equal(page.headers["content-security-policy"], PAGE_CSP);
    assert.match(page.body, /from "\/ui\/kit\.js"/);
    const mock = await get(server, "/ui/mock");
    assert.equal(mock.status, 200);
    assert.equal(mock.headers["content-security-policy"], PAGE_CSP);
    assert.match(mock.body, /from "\/ui\/kit\.js"/);
    const css = await get(server, "/ui/theme.css");
    assert.equal(css.status, 200);
    assert.match(css.headers["content-type"], /text\/css/);
    for (const mod of ["tokens", "signals", "kit", "avatar", "people", "needs", "dom", "i18n"]) {
      const r = await get(server, `/ui/${mod}.js`);
      assert.equal(r.status, 200, mod);
      assert.match(r.headers["content-type"], /javascript/, mod);
    }
    const model = await get(server, "/ui/board-model.js");
    assert.equal(model.body, readFileSync(join(import.meta.dirname, "../herdr-app/mods/atrium-board/model.js"), "utf8"));
    for (const bad of ["/ui/../server.ts", "/ui/kit.html", "/ui/furniture", "/ui/nope.js", "/ui/Theme.css", "/ui/sub/x.js"]) assert.equal((await get(server, bad)).status, 404, bad);
  } finally {
    store.close();
  }
});

test("ui dom: typing is a text box, a textarea or a list; a box ticked or a file chosen is not, so a page answers it at once", async () => {
  const saved = (globalThis as any).document;
  try {
    const { typingIn } = await import("../src/hub/ui/dom.js");
    const root = { contains: () => true };
    const at = (tagName: string, type = "") => { (globalThis as any).document = { activeElement: { tagName, type } }; return typingIn(root); };
    for (const [tag, type] of [["INPUT", "text"], ["INPUT", "password"], ["INPUT", ""], ["INPUT", "url"], ["TEXTAREA", ""], ["SELECT", ""]]) assert.equal(at(tag, type), true, `${tag} ${type}`);
    for (const type of ["checkbox", "radio", "file", "button", "CHECKBOX"]) assert.equal(at("INPUT", type), false, type);
    assert.equal(at("BUTTON"), false);
    (globalThis as any).document = { activeElement: { tagName: "INPUT", type: "text" } };
    assert.equal(typingIn({ contains: () => false }), false, "outside the part being drawn");
  } finally { (globalThis as any).document = saved; }
});
