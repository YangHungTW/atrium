// Replying to a message: what the line above the box shows of it, what goes to the hub with the
// answer, that it survives a repaint and a reload, and that on a phone it never pushes the box out
// of sight. The rules are the page's own, taken out of it as it is served.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
/** A function of the page, as it is written there: on one line, or down to its closing brace. */
const fn = (name: string) => (page.match(new RegExp(`^function ${name}\\(.*\\}$`, "m")) ?? page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}$`, "m")))?.[0] ?? assert.fail(`${name} is in the page`);
const line = (start: string) => page.split("\n").find((l) => l.startsWith(start)) ?? assert.fail(`${start} is in the page`);

type Reply = { task?: string; part?: number; question?: string };
type Quote = { replyTo: Reply; who: string | null; excerpt: string; to: string; where: string };
const rules = new Function(`${line("const QUOTE_CHARS = ")}\n${["excerptOf", "replyOf", "quoteFrom"].map(fn).join("\n")}; return { QUOTE_CHARS, excerptOf, replyOf, quoteFrom };`)() as {
  QUOTE_CHARS: number; excerptOf(text: unknown, n?: number): string; replyOf(r: unknown): Reply | null; quoteFrom(text: string | null): Quote | null;
};
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

test("the line shows the first words of a message on one line, without the marks it was written with", () => {
  assert.equal(rules.QUOTE_CHARS, 40);
  assert.equal(rules.excerptOf("## 結論\n\n- **先做** `r1`\n- 再做 r2"), "結論 先做 r1 再做 r2");
  assert.equal(rules.excerptOf("看 [這個連結](https://example.com) 和 ![圖](a.png)"), "看 這個連結 和 圖");
  assert.equal(rules.excerptOf("前面\n```\ncode here\n```\n後面"), "前面 後面");
  // Counted in characters as they are seen: a Chinese character, or a picture made of two halves, is one.
  assert.equal(rules.excerptOf("一".repeat(40)), "一".repeat(40));
  assert.equal(rules.excerptOf("一".repeat(41)), "一".repeat(40) + "…");
  assert.equal(rules.excerptOf("😀".repeat(5), 3), "😀😀😀…");
  assert.equal(rules.excerptOf("words and more words", 10), "words and…");
  assert.equal(rules.excerptOf(undefined), "");
  assert.equal(rules.excerptOf("1. 第一題？\n2. 第二題？"), "1. 第一題？ 2. 第二題？", "a numbered point keeps its number");
});

test("what goes to the hub is a task, with the point of it from 1, or a question; nothing else", () => {
  assert.deepEqual(rules.replyOf({ task: "t1" }), { task: "t1" });
  assert.deepEqual(rules.replyOf({ task: "t1", part: 2 }), { task: "t1", part: 2 });
  assert.deepEqual(rules.replyOf({ task: "t1", part: 0 }), { task: "t1" });
  assert.deepEqual(rules.replyOf({ task: "t1", part: 1.5 }), { task: "t1" });
  assert.deepEqual(rules.replyOf({ task: "t1", part: "2" }), { task: "t1" });
  assert.deepEqual(rules.replyOf({ question: "q1" }), { question: "q1" });
  assert.deepEqual(rules.replyOf({ task: "t1", question: "q1", other: 1 }), { task: "t1" }, "only what the hub is told of");
  for (const bad of [null, undefined, {}, { task: "" }, { task: 3 }, { question: "" }, "t1"]) assert.equal(rules.replyOf(bad), null, JSON.stringify(bad));
});

test("a reply that was being written comes back after a reload; what is not one is dropped", () => {
  const q: Quote = { replyTo: { task: "t2", part: 2 }, who: "Ines", excerpt: "長按選單要不要有「複製」？", to: "Ines", where: "Main" };
  assert.deepEqual(rules.quoteFrom(JSON.stringify(q)), q);
  const own: Quote = { replyTo: { question: "q1" }, who: null, excerpt: "x", to: "", where: "" };
  assert.deepEqual(rules.quoteFrom(JSON.stringify(own)), own);
  for (const bad of [null, "", "nope", "null", "[]", JSON.stringify({ ...q, replyTo: {} }), JSON.stringify({ ...q, who: 3 })]) assert.equal(rules.quoteFrom(bad), null, String(bad));
  // Kept on the way out with the drafts, and read once on the way in.
  assert.match(fn("reload"), /sessionStorage\.setItem\("atrium-quote", JSON\.stringify\(quoted\)\)[\s\S]*location\.reload\(\)/);
  assert.match(page, /keptQuote = sessionStorage\.getItem\("atrium-quote"\); sessionStorage\.removeItem\("atrium-quote"\);/);
  assert.match(page, /^let quoted = quoteFrom\(keptQuote\);$/m);
});

test("the line stands between the files and the box, is drawn from what is kept (so a repaint keeps it), and its cross is as large as a finger needs", () => {
  const files = fn("withFiles");
  const tray = files.indexOf('class: "tray", id: "tray"'), quote = files.indexOf('class: "quote", id: "quote", hidden: !quoted }, quoteParts(quoted))');
  assert.ok(tray > 0 && quote > tray, "under the files, above the box");
  assert.match(files, /row\.before\(h\("div", \{ class: "quote"/);
  const parts = fn("quoteParts");
  assert.match(parts, /"Reply to " \+ q\.who/);
  assert.match(parts, /"Goes to " \+ q\.to/);
  assert.match(parts, /plain\(q\.excerpt\)/, "what someone wrote is put as it is");
  assert.match(parts, /h\("button", \{ class: "unquote", title: "Cancel the reply", "aria-label": "Cancel the reply", onclick: unquote/);
  assert.match(page, /^button\.unquote \{[^}]*width: 44px; height: 44px; min-height: 44px;/m);
  assert.match(page, /^\.quote \{[^}]*min-height: 44px;[^}]*\}/m);
  assert.match(page, /^\.quote\[hidden\] \{ display: none; \}/m);
  assert.match(page, /^\.quote \.said > div \{ overflow: hidden; white-space: nowrap; text-overflow: ellipsis; \}/m, "a long name or message never widens the page");
  // Picked or taken away, only the line is drawn again; a toast does not lie on it.
  assert.match(fn("showQuote"), /box\.replaceChildren\(\.\.\.quoteParts\(quoted\)\); box\.hidden = !quoted;/);
  assert.match(fn("dodge"), /"\.composer, \.tray, \.quote, \.jump button"/);
});

test("sent, the reply says what it answers and goes where that came from; the line goes only once it is sent", () => {
  const chat = fn("chat");
  assert.match(chat, /send: \(text, attachmentIds, replyTo\) => api\("\/api\/instruct", \{ text, attachmentIds, replyTo \}\)/);
  // Picked in another office: the answer is not sent to the office looked at now.
  assert.match(chat, /send: \(text, attachmentIds, replyTo\) => api\("\/api\/instruct", \{ text, attachmentIds, replyTo, office: many\(\) && !replyTo \? office : undefined \}\)/);
  assert.match(chat, /const reply = quoted, replyTo = replyOf\(reply\?\.replyTo\) \|\| undefined;/);
  // Taken away in the same step that empties the box, which runs only when the hub took the message (see act); a reply picked meanwhile stays.
  assert.match(chat, /\.then\(\(\) => \{ clear\("tell"\); filesSent\(\); if \(quoted === reply\) unquote\(\); \}\)/);
  assert.match(page, /async function act\(fn, done\) \{[\s\S]*?try \{ await fn\(\); if \(done\) toast\(done\); return true; \}\s*catch \(e\) \{ toast\(e\.message \|\| String\(e\), true\); return false; \}/);
  assert.match(chat, /\(replyTo && reply\.to \? reply\.to : to\.name\) \+ " has it\."/);
});

test("on a phone the line is as wide as the box, and lying on its side with the keyboard up it takes the room of the lines above, not of the box", () => {
  assert.match(page, /body\.chatview #chat > \.tray, body\.chatview #chat > \.quote, body\.chatview #chat > \.composer \{ width: 100%; max-width: 760px;/);
  const side = page.match(/@media \(pointer: coarse\) and \(max-height: 500px\) and \(orientation: landscape\) \{[\s\S]*?\n {2}\}/)?.[0] ?? assert.fail("the rules for a phone on its side");
  assert.match(side, /body\.chatview\.keys #chat:has\(> \.quote:not\(\[hidden\]\)\) > \.row:first-child, body\.chatview\.keys #chat:has\(> \.quote:not\(\[hidden\]\)\) > \.pending-row \{ display: none !important; \}/);
});

test("the line is said in both languages", () => {
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("Reply to Ines"), "回覆 Ines");
  assert.equal(I18N.tr("Reply to your own message"), "回覆你自己的訊息");
  assert.equal(I18N.tr("Goes to Ines · Main"), "會送給 Ines · Main");
  assert.equal(I18N.tr("Point 2: "), "第 2 題：");
  assert.equal(I18N.tr("Cancel the reply"), "取消回覆");
  I18N.lang = "en";
  assert.equal(I18N.tr("Reply to Ines"), "Reply to Ines");
});
