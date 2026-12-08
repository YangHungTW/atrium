// The pages' second language: what is looked up, what is left alone, and that the hub's own
// texts (what waits on the user, what an agent is told) follow the same setting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

test("i18n: every page loads the translations, and asks before acting in the language in use", () => {
  for (const page of ["office.html", "review.html", "login.html"]) assert.match(file(page), /<script src="\/i18n\.js"><\/script>/, page);
  // Asked in the page itself (a popup of its own, in its language), never with the browser's dialogs.
  for (const page of ["office.html", "review.html", "connect.html", "skills.html"]) {
    assert.doesNotMatch(file(page), /\b(confirm|alert|prompt)\(/, `${page}: no browser dialogs`);
    assert.match(file(page), /const ask = \(text\) => I18N\.ask\(text\);/, page);
    assert.doesNotMatch(file(page).replace("const ask = (text) => I18N.ask(text);", ""), /(?<!await )\bask\(/, `${page}: the answer is waited for`);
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
  assert.match(landCard(plan, true, true), /回答 "land".*"open pr"/);
  assert.match(planCard(plan, (to) => to), /approve plan/);
  assert.match(planCard(plan, (to) => to, true), /要核准計畫「登入頁」嗎？[\s\S]*回答 "approve"/);
});

test("skills: the page of their own is served with the others and written in both languages", () => {
  assert.match(file("skills.html"), /<script src="\/i18n\.js"><\/script>/);
  assert.match(file("server.ts"), /url\.pathname === "\/skills"/);
  for (const page of ["office.html", "review.html"]) assert.match(file(page), /href: "\/skills"/, page);
  I18N.lang = "zh-TW";
  for (const text of ["New skill", "Nothing matches.", "2 of 5 shown", "Find a skill: by name, or by anything in it"]) assert.notEqual(I18N.tr(text), text, text);
  I18N.lang = "en";
});

test("connections: the page is served with the others, and changed on the office's own computer, or who uses one from its own network", () => {
  assert.match(file("connect.html"), /<script src="\/i18n\.js"><\/script>/);
  assert.match(file("server.ts"), /url\.pathname === "\/connect"/);
  // Every change to a connection is refused to another computer, but these: turned off or on and who uses it (wider only as
  // noUpdate allows), disconnected, and reconnected (as noUpdate allows); each checked again where it is done.
  assert.match(file("server.ts"), /const FROM_AFAR = new Set\(\["\/api\/connections\/update", "\/api\/connections\/disconnect", "\/api\/connections\/reconnect"\]\);/);
  assert.match(file("server.ts"), /\(req\.method === "POST" && url\.pathname\.startsWith\("\/api\/connections"\) && !FROM_AFAR\.has\(url\.pathname\)\)\) return json\(res, 403, onlyHere\(req, url\)\);/);
  assert.match(file("server.ts"), /if \(no && cur && widens\(cur, body\)\.length\) return json\(res, 403/);
  assert.match(file("server.ts"), /const canUpdateConnections = \(req: IncomingMessage, local: boolean\) => noUpdate\(req, local\) === undefined;/);
  for (const page of ["office.html", "review.html", "skills.html"]) assert.match(file(page), /href: "\/connect"/, page);
  I18N.lang = "zh-TW";
  for (const text of ["Connect", "3 of 19 tools open", "2 offices", "Open gmail_send on mail? It can change things in that account, and whoever may use this connection may then use it without asking you.", "Disconnect mail?", "Delete mail and what signs it in? It cannot be reconnected afterwards."]) assert.notEqual(I18N.tr(text), text, text);
  I18N.lang = "en";
});

test("the script of every page parses", () => {
  // The pages are served from disk as they are: one stray brace and a page stays on "Loading…".
  for (const page of ["office", "review", "skills", "connect", "login"]) {
    const html = readFileSync(new URL(`../src/hub/${page}.html`, import.meta.url), "utf8");
    const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.ok(scripts.length, `${page} has a script`);
    for (const s of scripts) assert.doesNotThrow(() => new Function(s), `${page}.html`);
  }
});
