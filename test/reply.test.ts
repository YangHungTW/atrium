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
  assert.match(side, /body\.chatview\.keys #chat > \.row:first-child, body\.chatview\.keys #chat > \.pending-row \{ display: none !important; \}/);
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

// ---- what a reply answers, on the reply -------------------------------------------------------
type T = { id: string; status: string; createdBy: string; assigneeRole?: string; officeId?: string; forTask?: string; title?: string; body?: string; createdAt?: number; updatedAt?: number; assigneeName?: string; replyTo?: Sent };
type Sent = { kind: "ask" | "answer" | "question"; id: string; part?: number; officeId?: string; from: string; at: number; excerpt: string };
type Place = { key?: string; reach?: number; need?: string; office?: string; why?: string };
const place = new Function(`${fn("replyPlace")}; return replyPlace;`)() as (r: Sent, tasks: T[], needs: { id: string }[], asked: T[], kin: Map<string, T[]>, inside: string | null, roomOf: (t: T) => string) => Place;
const said = (kind: Sent["kind"], id: string, over: Partial<Sent> = {}): Sent => ({ kind, id, from: "Ines", at: 1000, excerpt: "first words", ...over });

test("a reply goes to the piece of what it answers: the user's own words, the answer, or what a worker was given", () => {
  const tasks: T[] = [
    { id: "t1", status: "done", createdBy: "user", assigneeRole: "desk", officeId: "main" },
    { id: "t2", status: "done", createdBy: "user", assigneeRole: "manager", officeId: "shop" },
    { id: "m2", status: "done", createdBy: "hub", assigneeRole: "manager", officeId: "shop", forTask: "t2" },
    { id: "w2", status: "done", createdBy: "e1", assigneeRole: "worker", officeId: "shop", forTask: "t2" },
  ];
  const asked = [tasks[1], tasks[0]], kin = new Map([["t2", [tasks[2], tasks[3]]]]), room = (t: T) => t.officeId ?? "main";
  assert.deepEqual(place(said("ask", "t1"), tasks, [], asked, kin, null, room), { key: "q:t1", reach: 2 });
  assert.deepEqual(place(said("answer", "t1"), tasks, [], asked, kin, null, room), { key: "a:t1", reach: 2 });
  // What followed from a request is reached by drawing that request.
  assert.deepEqual(place(said("answer", "m2"), tasks, [], asked, kin, null, room), { key: "a:m2", reach: 1 });
  assert.deepEqual(place(said("answer", "w2"), tasks, [], asked, kin, null, room), { key: "p:w2", reach: 1 });
});

test("a reply to a message far up is reached by drawing as many requests as it takes", () => {
  const asked: T[] = Array.from({ length: 60 }, (_, i) => ({ id: "t" + (60 - i), status: "done", createdBy: "user", officeId: "main" }));
  assert.deepEqual(place(said("answer", "t20"), asked, [], asked, new Map(), null, () => "main"), { key: "a:t20", reach: 41 });
});

test("a message in another office's conversation says which; one cancelled or gone says why and is not gone to", () => {
  const tasks: T[] = [
    { id: "s1", status: "done", createdBy: "user", officeId: "shop" },
    { id: "s2", status: "done", createdBy: "hub", officeId: "shop", forTask: "s1" },
    { id: "x1", status: "cancelled", createdBy: "user", officeId: "main" },
    { id: "r1", status: "done", createdBy: "routine", officeId: "main" },
  ];
  const room = (t: T) => t.officeId ?? "main";
  // Looked at in Main: the shop's conversation has it (what followed from a request is in the request's office).
  assert.deepEqual(place(said("answer", "s1"), tasks, [], [], new Map(), "main", room), { key: "a:s1", office: "shop" });
  assert.deepEqual(place(said("answer", "s2"), tasks, [], [], new Map(), "main", room), { key: "a:s2", office: "shop" });
  assert.match(place(said("answer", "x1"), tasks, [], [], new Map(), null, room).why ?? "", /cancelled/);
  assert.match(place(said("answer", "gone"), tasks, [], [], new Map(), null, room).why ?? "", /not here any more/);
  assert.match(place(said("answer", "r1"), tasks, [], [], new Map(), null, room).why ?? "", /not in this conversation/);
  // A question is gone to while it waits on the user, on its card.
  assert.deepEqual(place(said("question", "q1"), tasks, [{ id: "question:q1" }], [], new Map(), null, room), { need: "question:q1" });
  assert.match(place(said("question", "q2"), tasks, [{ id: "question:q1" }], [], new Map(), null, room).why ?? "", /answered already/);
});

test("when only what a reply answers changes, only that reply's piece is drawn again", () => {
  let note = "a";
  const pieces = new Function("I18N", "from", "clock", "h", "workingPiece", "answerPiece", "askedPiece", "replyNote",
    `${line("const OWN = ")}\n${line("const going = ")}\n${fn("pieces")}; return pieces;`)(
    { lang: "en" }, () => "Ines", (ms: number) => "at" + ms, () => "passed", () => "w", () => "a", () => "q", () => note,
  ) as (list: T[], kin: Map<string, T[]>, fresh: Set<string>) => { key: string; v: string }[];
  const ask = (id: string, k: number, replyTo?: Sent): T => ({ id, status: "done", createdBy: "user", title: id, body: "# Request from the user\n" + id, createdAt: k, updatedAt: k + 1, summary: "x", replyTo } as T);
  const list = [ask("t1", 1), ask("t2", 5, said("answer", "t1"))];
  const before = pieces(list, new Map(), new Set());
  note = "b"; // the message it answers was cancelled meanwhile
  const after = pieces(list, new Map(), new Set());
  assert.deepEqual(before.map((p) => p.key), after.map((p) => p.key));
  const changed = before.filter((p, i) => p.v !== after[i].v).map((p) => p.key);
  assert.deepEqual(changed, ["q:t2"]);
});

test("going to what a reply answers is a leap: drawn first, put in the middle, marked a moment; nothing passed is read by it", () => {
  const jump = fn("jumpTo");
  assert.match(jump, /if \(reach > chatShown\) chatShown = Math\.min\(reach, chatShown \+ CHAT_REACH\);/);
  assert.match(jump, /chatAt\.bottom = false; leaps\+\+;\s*mendChat\(\);/, "a leap, as to the first answer not read, before anything is drawn");
  // Scrolled there at once, not smoothly past everything between.
  assert.doesNotMatch(jump, /smooth|scrollIntoView/);
  assert.match(jump, /mark\.classList\.add\("flash"\);\s*setTimeout\(\(\) => mark\.classList\.remove\("flash"\), 1600\);/);
  assert.match(jump, /"The message is further up: " \+ CHAT_REACH \+ " more were drawn\. Press the quote again to go on\."/);
  // What was in view when the leap came is not read: seen only after the moment, and only with no leap meanwhile.
  assert.match(fn("seeing"), /const leap = leaps;[\s\S]*leap !== leaps\) return;/);
  const go = fn("toReply");
  assert.match(go, /if \(at\.why\) return toast\(at\.why, true\);/);
  assert.match(go, /if \(at\.office\) \{ chatJump = r; return go\(at\.office, null, "chat"\); \}/);
  assert.match(page, /if \(chatJump && document\.getElementById\("thread"\)\) \{ const r = chatJump; chatJump = null; toReply\(r\); \}/);
});

test("the line above a reply says who and when and its first words; one that can not be gone to is no button, and says why", () => {
  const line = fn("repliedTo");
  assert.match(line, /h\("b", \{\}, "Reply to " \+ \(r\.from === "user" \? "you" : r\.from\)\), plain\(" " \+ clock\(r\.at\)\), ": "/);
  assert.match(line, /plain\(r\.excerpt\)/, "what someone wrote is put as it is");
  assert.match(line, /if \(at\.why\) return h\("div", \{ class: "replied gone" \}, said, h\("div", \{ class: "why" \}, at\.why\)\);/);
  assert.match(line, /h\("button", \{ class: "replied", [^}]*onclick: \(\) => toReply\(r\) \}/);
  assert.match(line, /"In " \+ where \+ ": press to go there"/);
  assert.match(fn("askedPiece"), /h\("div", \{ class: "msg me" \}, t\.replyTo \? repliedTo\(t\.replyTo\) : null, h\("div", \{ class: "bubble" \}/);
  assert.match(page, /^\.msg \.replied \{[^}]*min-height: 44px;/m);
  assert.match(page, /^#chat \.msg \.replied \{ white-space: normal; \}/m, "two lines, not one cut off, on a phone too");
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("Reply to Ines"), "回覆 Ines");
  assert.equal(I18N.tr("Reply to you"), "回覆 你");
  assert.equal(I18N.tr("Point 2"), "第 2 題");
  assert.equal(I18N.tr("In Shop: press to go there"), "在 Shop：點一下切過去");
  assert.equal(I18N.tr("The message is further up: 150 more were drawn. Press the quote again to go on."), "原訊息還在更上面：已多載入 150 則，再點一次引用繼續找。");
  for (const why of ["The message it answers is not here any more.", "The message it answers was cancelled; it cannot be gone to.", "The message it answers is not in this conversation.", "That question was answered already; it is no longer waiting on you."]) assert.notEqual(I18N.tr(why), why, why);
  I18N.lang = "en";
});

// ---- a message held, or swiped, with a finger ---------------------------------------------------
const hand = new Function(`${line("const PRESS_MS = ")}\n${line("const SWIPE_WAY = ")}\n${line("const SWIPE_LOCK = ")}\n${line("const EDGE_PX = ")}\n${["offEdge", "lockOf", "swiped", "pointsOf"].map(fn).join("\n")}; return { PRESS_MS, PRESS_SLOP, SWIPE_WAY, SWIPE_PX, SWIPE_LOCK, EDGE_PX, offEdge, lockOf, swiped, pointsOf };`)() as {
  PRESS_MS: number; PRESS_SLOP: number; SWIPE_WAY: number; SWIPE_PX: number; SWIPE_LOCK: number; EDGE_PX: number;
  offEdge(x: number, width: number): boolean; lockOf(dx: number, dy: number): "swipe" | "scroll" | null; swiped(dx: number): boolean; pointsOf(text: string): { n: number; text: string }[];
};

test("held still for 450ms a message opens its menu; moved more than 10px first, it does not", () => {
  assert.equal(hand.PRESS_MS, 450);
  assert.equal(hand.PRESS_SLOP, 10);
  assert.equal(hand.lockOf(6, -8), null, "still held");
  assert.equal(hand.lockOf(0, 11), "scroll");
  assert.equal(hand.lockOf(0, -11), "scroll");
  // The time is the page's own: a phone tells of no long press. Moving gives it up.
  const fingers = fn("fingers");
  assert.match(fingers, /finger\.timer = setTimeout\(\(\) => \{ if \(!finger \|\| finger\.lock\) return; finger\.held = true; messageMenu\(finger\.key, finger\.node\); \}, PRESS_MS\);/);
  assert.match(fingers, /if \(!finger\.lock\) return;\s*clearTimeout\(finger\.timer\);/);
  // Moved a little, within what Chrome does not tell of as a touch move: the pointer's move gives it up too.
  assert.match(fingers, /el\.addEventListener\("pointermove", \(e\) => \{\s*if \(finger && !finger\.held && e\.pointerType === "touch" && Math\.max\(Math\.abs\(e\.clientX - finger\.x\), Math\.abs\(e\.clientY - finger\.y\)\) > PRESS_SLOP\) clearTimeout\(finger\.timer\);/);
  // Let go after the menu came up: what is now under the finger is not pressed by it.
  assert.match(fingers, /if \(held\) return e\.preventDefault\(\);/);
});

test("swiped to the left 56px it replies to the whole message; sideways only when well more than up or down", () => {
  assert.equal(hand.SWIPE_WAY, -1, "the one line to change for the other way");
  assert.equal(hand.SWIPE_PX, 56);
  assert.equal(hand.SWIPE_LOCK, 1.5);
  assert.equal(hand.lockOf(-20, 5), "swipe");
  assert.equal(hand.lockOf(-20, 14), "scroll", "not 1.5 times as much sideways");
  assert.equal(hand.lockOf(20, 0), "scroll", "the other way is no reply");
  assert.equal(hand.swiped(-55), false);
  assert.equal(hand.swiped(-56), true);
  assert.equal(hand.swiped(80), false);
  assert.match(fn("fingers"), /if \(lock === "swipe" && swiped\(dx\)\) \{ const r = replyable\(key\); if \(r\?\.why\) toast\(r\.why, true\); else if \(r\) quoteTask\(r\.t, r\.own, undefined, r\.text\); \}/);
  // Up and down stay the browser's, and are not waited for.
  assert.match(page, /@media \(pointer: coarse\) \{\n {2}#thread \.msg \{ touch-action: pan-y; \}/);
  assert.match(fn("fingers"), /el\.addEventListener\("touchmove", [\s\S]*?\}, \{ passive: true \}\);/);
});

test("nothing begins near an edge of the screen, in code, a table or files; a link keeps the phone's own menu", () => {
  assert.equal(hand.EDGE_PX, 24);
  assert.equal(hand.offEdge(23, 390), false);
  assert.equal(hand.offEdge(24, 390), true);
  assert.equal(hand.offEdge(366, 390), true);
  assert.equal(hand.offEdge(367, 390), false);
  const untouched = line("const UNTOUCHED = ");
  for (const s of ["a", ".md pre", ".tablewrap", ".files", ".tray", "button"]) assert.match(untouched, new RegExp(`[" ]${s.replace(".", "\\.")}[,"]`), s);
  assert.match(fn("fingers"), /e\.target\.closest\(UNTOUCHED \+ ", \.selectable"\) \|\| !offEdge\(t\.clientX, innerWidth\)/);
  assert.match(page, /#thread \.msg \.bubble \{ -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; \}/);
  assert.match(page, /#thread \.msg \.bubble a \{ -webkit-touch-callout: default; \}/);
  assert.match(fn("fingers"), /!e\.target\.closest\("a"\)\)\) return void e\.preventDefault\(\);/);
});

test("the menu: reply, reply to each numbered point, copy, select text; each as high as a finger needs; reply puts the box in focus at once", () => {
  assert.deepEqual(hand.pointsOf("我先確認三件事：\n\n1. 縮圖？\n2. 複製？\n3) 刪掉時？\n\n你分別回覆就好。"), [{ n: 1, text: "縮圖？" }, { n: 2, text: "複製？" }, { n: 3, text: "刪掉時？" }]);
  assert.deepEqual(hand.pointsOf("**1.** 第一\n**2.** 第二"), [{ n: 1, text: "第一" }, { n: 2, text: "第二" }], "bold numbers are counted as the hub counts them");
  assert.deepEqual(hand.pointsOf("1. only one"), [], "one point is the whole answer");
  assert.deepEqual(hand.pointsOf("  1. inside\n  2. another"), [], "points inside a list are not the answer's");
  assert.deepEqual(hand.pointsOf("2026 年 1 月"), []);
  const menu = fn("messageMenu");
  assert.match(menu, /item\("Reply", reply\(undefined, r\.text\), r\.why\)/);
  assert.match(menu, /points\.map\(\(p\) => item\(\["Reply to point " \+ p\.n \+ ": "/);
  assert.match(menu, /item\("Copy", /);
  assert.match(menu, /item\("Select text", /);
  // In the same press: a phone brings up its keyboard only for a box put in focus by the user's own touch.
  assert.match(menu, /const reply = \(part, text\) => \(\) => \{ closeMenu\(\); quoteTask\(r\.t, r\.own, part, text\); \};/);
  assert.match(fn("quote"), /if \(quoted\) document\.querySelector\('#chat textarea\[data-k="tell"\]'\)\?\.focus\(/);
  assert.match(page, /^\.sheet > button \{[^}]*min-height: 44px;/m);
  assert.match(fn("chat"), /fingers\(h\("div", \{ class: "thread", id: "thread", onscroll: scrolled \}\)\)/);
  I18N.lang = "zh-TW";
  for (const [en, zh] of [["Reply", "回覆"], ["Reply to point 2: ", "回覆第 2 題："], ["Copy", "複製"], ["Select text", "選取文字"]]) assert.equal(I18N.tr(en), zh);
  I18N.lang = "en";
});

// ---- the way to reply, on a computer ---------------------------------------------------------
test("on a computer every message has a reply button beside its time, seen with the mouse on it or with the focus, reached with Tab", () => {
  assert.match(fn("answerPiece"), /h\("div", \{ class: "when" \}, clock\(t\.updatedAt\), replyButton\(key\)\)/);
  assert.match(fn("askedPiece"), /h\("div", \{ class: "when" \}, clock\(t\.createdAt\), replyButton\("q:" \+ t\.id\)\)/);
  const button = fn("replyButton");
  // A button like any other: in the order Tab goes, with a name, and no way of hiding that takes it out of that order.
  assert.match(button, /h\("button", \{ class: "reply", title: label, "aria-label": label, onclick: \(\) => replyNow\(key, part, text\) \}, mark\(REPLY\)\)/);
  assert.doesNotMatch(button, /tabindex/);
  assert.match(page, /^#thread button\.reply \{[^}]*opacity: 0; \}/m);
  assert.doesNotMatch(page.match(/^#thread button\.reply \{[^}]*\}/m)?.[0] ?? "", /display: none|visibility: hidden/);
  assert.match(page, /^#thread \.msg:hover > \.when > button\.reply, #thread li:hover > button\.reply, #thread button\.reply:focus-visible \{ opacity: 1; \}/m);
  assert.match(page, /^@media \(hover: none\) \{ #thread button\.reply \{ display: none; \} \}/m, "with a finger the message is held or swiped instead");
  assert.match(fn("replyNow"), /if \(r\.why\) return toast\(r\.why, true\);\s*quoteTask\(r\.t, r\.own, part, part \? text : r\.text\);/);
});

test("each numbered point of an answer has its own reply button, which says the point and sends it", () => {
  const points = fn("pointButtons");
  assert.match(points, /const points = pointsOf\(text\), lines = \[\.\.\.bubble\.querySelectorAll\("\.md > ol > li"\)\];/);
  assert.match(points, /if \(!points\.length \|\| lines\.length !== points\.length\) return;/, "only when what is drawn is what the hub counts");
  assert.match(points, /li\.append\(replyButton\(key, points\[i\]\.n, points\[i\]\.text\)\)/);
  assert.match(fn("answerPiece"), /pointButtons\(bubble, key, said\(t\)\);/);
  // The line above the box says the point; what is sent carries it.
  assert.match(fn("quoteParts"), /q\.replyTo\.part \? "Point " \+ q\.replyTo\.part \+ ": " : null/);
  assert.match(fn("quoteTask"), /quote\(\{ task: t\.id, part \}/);
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("Reply to point 2"), "回覆第 2 題");
  assert.equal(I18N.tr("Reply to this message"), "回覆這則");
  assert.equal(I18N.tr("Point 2: "), "第 2 題：");
  I18N.lang = "en";
});

test("the other mouse button opens the same menu where it was pressed; selected words, a link and a box keep the browser's own", () => {
  const fingers = fn("fingers");
  assert.match(fingers, /const node = !touch && e\.target\.closest\?\.\("#thread > \[data-key\]"\);\s*if \(!node \|\| e\.target\.closest\("a, textarea, input"\) \|\| String\(getSelection\(\)\)\.trim\(\) \|\| !replyable\(node\.dataset\.key\)\) return;\s*e\.preventDefault\(\);/);
  assert.match(fingers, /messageMenu\(node\.dataset\.key, node, e\.clientX \|\| e\.clientY \? \{ x: e\.clientX, y: e\.clientY \} : \{ x: box\.left \+ 16, y: box\.top \+ 16 \}\);/, "from the keyboard's menu key, at the message");
  const menu = fn("messageMenu");
  assert.match(menu, /class: "sheet-shade" \+ \(at \? " pointed" : ""\)/);
  assert.match(menu, /sheet\.style\.left = Math\.max\(8, Math\.min\(at\.x, innerWidth - size\.width - 8\)\) \+ "px";/);
  // Closed without a choice, the focus goes back where it was.
  assert.match(fn("closeMenu"), /if \(back && menuFrom\?\.isConnected\) menuFrom\.focus\(\{ preventScroll: true \}\);/);
});

// ---- what can not be replied to, a question's card, and a phone on its side ------------------
test("a question's card has a Reply: the line above the box is that question, and on a phone the conversation is shown in the same press", () => {
  assert.match(fn("need"), /n\.kind === "question" \? h\("button", \{ title: "Answer it in the conversation, with the question above the box", onclick: \(\) => replyQuestion\(n\) \}, "Reply"\) : null,/);
  const reply = fn("replyQuestion");
  assert.match(reply, /const id = n\.id\.slice\("question:"\.length\)/);
  assert.match(reply, /if \(view !== "chat" && !WIDE\.matches\) \{ go\(inside, null, "chat"\); readPlace\(\); painted = ""; paint\(\); \}/);
  assert.match(reply, /quote\(\{ question: id \}, who, n\.text, who, n\.office\);/);
  // Its answer, given so, is the user's words alone in the conversation: no "ended without a report" under it.
  assert.match(fn("pieces"), /else if \(!\(t\.replyTo\?\.kind === "question" && t\.status === "done" && !t\.summary\)\) answer\(t\);/);
});

test("the user's answer to a question is drawn without an answer under it; a reply to a question that is still answered later gets its answer", () => {
  const pieces = new Function("I18N", "from", "clock", "h", "workingPiece", "answerPiece", "askedPiece", "replyNote",
    `${line("const OWN = ")}\n${line("const going = ")}\n${fn("pieces")}; return pieces;`)(
    { lang: "en" }, () => "Ines", (ms: number) => "at" + ms, () => "passed", () => "w", () => "a", () => "q", () => "",
  ) as (list: T[], kin: Map<string, T[]>, fresh: Set<string>) => { key: string }[];
  const q: Sent = { kind: "question", id: "q1", from: "Mori", at: 1, excerpt: "port?" };
  const ask = (id: string, over: Partial<T>): T => ({ id, status: "done", createdBy: "user", title: id, body: "# Request from the user\n4801", createdAt: 1, updatedAt: 2, replyTo: q, ...over } as T);
  assert.deepEqual(pieces([ask("t1", {})], new Map(), new Set()).map((p) => p.key), ["q:t1"]);
  assert.deepEqual(pieces([ask("t2", { summary: "ok, 4801" } as Partial<T>)], new Map(), new Set()).map((p) => p.key), ["q:t2", "a:t2"], "answered by the lead: its answer is drawn");
  assert.deepEqual(pieces([ask("t3", { replyTo: undefined })], new Map(), new Set()).map((p) => p.key), ["q:t3", "a:t3"]);
});

test("what can not be replied to says why and what to do, in words on the page, not only on hover", () => {
  const need = fn("need");
  assert.match(need, /: h\("div", \{ class: "why" \}, NO_WORDS\[n\.kind\] \|\| NO_WORDS\.other\)\);/);
  const words = page.match(/^const NO_WORDS = \{[\s\S]*?^\};/m)?.[0] ?? assert.fail("NO_WORDS");
  for (const kind of ["land", "pr", "waiting", "other"]) assert.match(words, new RegExp(`\\b${kind}: "`), kind);
  assert.match(page, /^\.need \.why \{[^}]*overflow-wrap: anywhere;/m, "a narrow phone breaks it, it is not cut");
  const able = fn("replyable");
  assert.match(able, /if \(failed\) return \{ t, why: "The hub does not answer, so no reply can be sent now: wait until it is back, or reload the page\." \};/);
  // In the menu the reason stands under the item, not in a title.
  assert.match(fn("messageMenu"), /why \? h\("div", \{ class: "why" \}, why\) : null/);
  I18N.lang = "zh-TW";
  for (const text of [...words.matchAll(/: "([^"]+)"/g)].map((m) => m[1]).concat(["The hub does not answer, so no reply can be sent now: wait until it is back, or reload the page.", "Answer it in the conversation, with the question above the box", "Reply"])) assert.notEqual(I18N.tr(text), text, text);
  I18N.lang = "en";
});
