// The pages' second language: what is looked up, what is left alone, and that the hub's own
// texts (what waits on the user, what an agent is told) follow the same setting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defaultSettings, mergeSettings } from "../src/hub/settings.ts";
import { landCard, planCard } from "../src/hub/needs.ts";
import type { Plan } from "../src/core/types.ts";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

test("i18n: English is left as it is; Chinese is looked up whole, with names and numbers kept", () => {
  assert.equal(I18N.tr("Send"), "Send");
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("Send"), "送出");
  assert.equal(I18N.tr("Tell Mika what you want"), "告訴 Mika 你想做什麼");
  assert.equal(I18N.tr("3 of 5 working"), "5 人中 3 人工作中");
  assert.equal(I18N.tr("2 working"), "2 人工作中");
  assert.equal(I18N.tr("Theme: dark"), "主題：深色");
  assert.equal(I18N.tr("12 min ago"), "12 分鐘前");
  // A number is asked for where one stands: somebody's own words are not taken for a count.
  assert.equal(I18N.tr("Keep working"), "Keep working");
  assert.equal(I18N.tr("修好登入頁"), "修好登入頁");
  I18N.lang = "en";
});

test("i18n: what the pages show with a name or a number in it has a Chinese text", () => {
  I18N.lang = "zh-TW";
  // Texts the pages build from pieces; each must come out changed.
  const built = [
    "Mateo manages", "4 waiting for you", "Mateo was told to stop.", "Let Mateo go? Its terminal ends; committed work stays on its branch.",
    "Mateo has it.", "Tell Mateo what to do", "Mail has no manager yet. Hire one on:", "PR open, checks passing", "Mateo · 2 workers", "Mateo · 1 worker",
    "Close Mail? Its projects go back to Main.", "Mail is a post now. Someone is hired for it when work comes.", "Set: 08:00.", "Given to Mail.",
    "Send back to Ada", "exit 1", "3 files", "1 file", "by Ada · after a, b", "Round 2 (after being sent back)", "2 comments on lines will be sent along",
    "Merge branch plan/x into your checkout now?", "You have 2 comment(s) that were not sent back. Merge branch plan/x into your checkout now?",
    "checks: failing", "review: changes requested", "2 of 3 landed", "50% right the first time", "4 items · 2026/11/30",
  ];
  for (const text of built) assert.notEqual(I18N.tr(text), text, text);
  I18N.lang = "en";
});

test("i18n: every page loads the translations, and asks nothing with the browser's dialogs", () => {
  // The page written again in React (app2.html) with its modules (web/): they ask nothing with the browser's dialogs either.
  for (const f of readdirSync(new URL("../src/hub/web/", import.meta.url)).filter((f) => f.endsWith(".js"))) assert.doesNotMatch(file(`web/${f}`), /\b(confirm|alert|prompt)\(/, `web/${f}: no browser dialogs`);
  for (const page of ["app.html", "login.html", "app2.html"]) {
    assert.match(file(page), /<script src="\/i18n\.js(\?v=[\w]+)?"><\/script>/, page);
    // (login.html has a confirm() of its own, which binds the code: not the browser's.)
    const own = /(function|const|let) confirm\b/.test(file(page));
    assert.doesNotMatch(file(page), own ? /\b(alert|prompt)\(|window\.confirm\(/ : /\b(confirm|alert|prompt)\(/, `${page}: no browser dialogs`);
  }
  assert.match(file("i18n.js"), /api\.ask = /);
});

test("settings: the language is English or Chinese, nothing else", () => {
  assert.equal(defaultSettings().language, "en");
  assert.equal(mergeSettings(defaultSettings(), { language: "zh-TW" }).language, "zh-TW");
  assert.throws(() => mergeSettings(defaultSettings(), { language: "fr" }), /language/);
});

test("needs: a card is written in the language asked for, and is answered with the same words", () => {
  const plan = { id: "p1", title: "登入頁", status: "done", branch: "plan/p1", repos: ["/x/site"], items: [{ id: "a", title: "改表單", to: "Ada", kind: "work", status: "done", dependsOn: [], accept: ["能登入"] }] } as unknown as Plan;
  assert.match(landCard(plan, true), /Answer "land"/);
  // In Chinese a card does not teach what to type (the page has buttons for it): it says what can be done (test/needs-words.test.ts).
  assert.match(landCard(plan, true, true), /也可以不直接合併，改成推送分支並開 PR/);
  assert.doesNotMatch(landCard(plan, true, true), /回答 "/);
  assert.match(planCard(plan, (to) => to), /approve plan/);
  assert.match(planCard(plan, (to) => to, true), /要核准計畫「登入頁」嗎？[\s\S]*✓ 能登入/);
  assert.doesNotMatch(planCard(plan, (to) => to, true), /回答 "/);
});

test("connections: from another computer, signed in, everything but the agents' own office tools is let through", () => {
  assert.match(file("server.ts"), /if \(url\.pathname\.startsWith\("\/api\/office\/"\)\) return json\(res, 403, onlyHere\(\)\);/);
  for (const gone of ["FROM_AFAR", "canUpdateConnections", "noUpdate(", "widens("]) assert.ok(!file("server.ts").includes(gone), gone);
});

test("the script of every page parses", () => {
  // The pages are served from disk as they are: one stray brace and a page stays on "Loading…".
  // (/app's modules are imported, and checked by the tests that import them; its plain scripts are here.)
  for (const page of ["app", "login"]) {
    const html = readFileSync(new URL(`../src/hub/${page}.html`, import.meta.url), "utf8");
    const scripts = [...html.matchAll(/<script(?![^>]*\b(src=|type="(module|importmap)"))[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[3]);
    assert.ok(scripts.length, `${page} has a script`);
    for (const s of scripts) assert.doesNotThrow(() => new Function(s), `${page}.html`);
  }
});
