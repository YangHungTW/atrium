// The office page's "Hand-offs between offices": every hand-off and reply, straight or through a
// card, with when, from whom to whom, which round, how it went and why, and what was written —
// as text, never as markup — on a phone too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}$`, "m"))?.[0] ?? assert.fail(`${name} is in the page`);
const constant = (name: string) => page.match(new RegExp(`^const ${name} = (?:\\{\\n[\\s\\S]*?^\\};|.*;)$`, "m"))?.[0] ?? assert.fail(`${name} is in the page`);
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

type Node = { tag: string; attrs: Record<string, any>; kids: any[] };
const textOf = (n: any): string => (n == null || n === false ? "" : typeof n === "string" ? n : Array.isArray(n) ? n.map(textOf).join("") : textOf(n.kids));
const all = (n: any, out: Node[] = []): Node[] => {
  if (Array.isArray(n)) n.forEach((x) => all(x, out));
  else if (n && typeof n === "object") { out.push(n); all(n.kids, out); }
  return out;
};

// Today at 14:05, whatever day the tests run: the page says a time from today as hours and minutes only.
const TODAY = new Date();
const AT = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate(), 14, 5).getTime();
/** A hand-off that went straight, and a reply the user did not pass on, whose text is markup. */
const LOG = {
  more: true,
  handoffs: [
    { id: "h2", at: AT + 60_000, kind: "reply", via: "card", status: "declined", why: { code: "thread", round: 7, limit: 6 }, thread: "t1", round: 7, requestId: "h1",
      fromOfficeId: "p1", fromOffice: "pi-atrium", fromName: "Elif", toOfficeId: "a1", toOffice: "atrium", toName: "Yuna", text: "<img src=x onerror=alert(1)>\n<b>Protocol 1.</b>" },
    { id: "h1", at: AT, kind: "ask", via: "direct", status: "delivered", thread: "t1", round: 1,
      fromOfficeId: "a1", fromOffice: "atrium", fromName: "Yuna", toOfficeId: "p1", toOffice: "pi-atrium", toName: "Elif", text: "Which protocol version does the engine speak?", attachments: 2 },
    { id: "h0", at: AT - 60_000, kind: "ask", via: "card", status: "waiting", why: { code: "untrusted", office: "信箱" }, thread: "t0", round: 1,
      fromOfficeId: "m1", fromOffice: "信箱", fromName: "Noor", toOfficeId: "a1", toOffice: "atrium", text: "Look at this mail." },
  ],
};

/** The page's own functions, with h() making plain nodes. */
function page_(state: { inside?: string | null; handoffs?: unknown; thread?: string | null; pages?: number } = {}) {
  return new Function("state", `
    let inside = state.inside ?? null, painted = "", loads = 0;
    const D = { handoffs: state.handoffs ?? null, trust: { perThread: 6, perHour: 10 } };
    const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false) });
    const pill = (text, kind) => h("span", { class: "pill " + (kind || "") }, text);
    const paint = () => {}, load = () => { loads++; };
    ${page.match(/^const clock = .*$/m)![0]}
    ${page.match(/^let handoffPages = .*$/m)![0]}
    ${fn("handoffsUrl")}
    ${fn("whyText")}
    ${constant("HANDOFF_HOW")}
    ${fn("handoff")}
    ${fn("handoffs")}
    if (state.thread) { handoffFor = inside; handoffThread = state.thread; }
    if (state.pages) { handoffFor = inside; handoffPages = state.pages; }
    return { card: () => handoffs(), url: () => handoffsUrl(), whyText, loads: () => loads, pages: () => handoffPages, thread: () => handoffThread, enter: (o) => { inside = o; } };`)(state);
}

test("each hand-off shows, in order: the time, from office (name) to office (name), hand-off or reply, round n of 6, how it went, why, and what was written", () => {
  const card = page_({ handoffs: LOG }).card();
  assert.equal(card.attrs.id, "handoffs");
  assert.equal(textOf(card.kids[0]), "Hand-offs between offices");
  const rows = all(card).filter((n) => n.attrs.class === "line handoff");
  assert.deepEqual(rows.map((r) => r.attrs["data-handoff"]), ["h2", "h1", "h0"], "newest first, as the hub gives them");

  const parts = (r: Node) => (r.kids[0] as Node).kids;
  const [reply, ask] = rows;
  // The reply the user did not pass on.
  const [head, who, how, why, said] = parts(reply);
  assert.deepEqual((head as Node).kids.map(textOf), ["14:06", "Reply", "Round 7 of 6"]);
  assert.equal(textOf(who), "pi-atrium (Elif) → atrium (Yuna)");
  assert.equal(textOf(how), "Pass-on card: you did not pass it on");
  assert.equal(textOf(why), "This matter has gone back and forth 7 times (the limit is 6); it may be going round in circles, so it waited for you.");
  assert.equal((said as Node).tag, "details");
  // The hand-off that went straight: no reason, and its files counted.
  const a = parts(ask);
  assert.deepEqual((a[0] as Node).kids.map(textOf), ["14:05", "Hand-off", "Round 1 of 6"]);
  assert.equal(textOf(a[1]), "atrium (Yuna) → pi-atrium (Elif)");
  assert.equal(textOf(a[2]), "Went directly2 files went with it");
  assert.ok(!a.some((p: Node) => p.attrs?.class === "why small"), "nothing waited on the user");
  assert.equal(textOf((a[3] as Node).kids[1]), "Which protocol version does the engine speak?");
  // One that is still waiting, and nobody has it yet: no name on its side.
  assert.equal(textOf(parts(rows[2])[1]), "信箱 (Noor) → atrium");
  assert.equal(textOf(parts(rows[2])[3]), "信箱 is not among the teams you trust to hand work to each other directly, so it waited for you.");
});

test("what was written is shown as text: inside details, in pre and code, which the page never translates or reads as markup", () => {
  const card = page_({ handoffs: LOG }).card();
  const details = all(card).filter((n) => n.tag === "details");
  const [summary, body] = details[0].kids as Node[];
  assert.equal(summary.tag, "summary");
  assert.equal((summary.kids[0] as Node).tag, "code");
  assert.equal(textOf(summary), "<img src=x onerror=alert(1)>", "the first line, as it was written");
  assert.equal(body.tag, "pre");
  assert.deepEqual(body.kids, [LOG.handoffs[0].text], "the whole text, a string the page puts in as a text node");
  // Names are written by agents too: code, like the text.
  const who = all(card).filter((n) => n.attrs.class === "who")[0];
  assert.deepEqual(who.kids.filter((k: any) => typeof k === "object").map((k: Node) => k.tag), ["code", "code"]);
  // h() appends strings as text (append), and none of this goes through innerHTML.
  for (const name of ["handoff", "handoffs", "whyText"]) assert.doesNotMatch(fn(name), /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.match(fn("h"), /const own = raw \|\| tag === "pre" \|\| tag === "code";/);
  assert.match(fn("h"), /el\.append\(typeof kid === "string" && !own \? tr\(kid\) : kid\)/);
});

test("all offices' hand-offs from the office overview; inside an office only its own, with office=<id>; 30 more at a time; one matter alone", () => {
  const p = page_({ handoffs: LOG });
  assert.equal(p.url(), "/api/handoffs?limit=30");
  p.enter("a1");
  assert.equal(p.url(), "/api/handoffs?office=a1&limit=30");
  const more = all(p.card()).find((n) => n.tag === "button" && textOf(n) === "Show 30 more")!;
  more.attrs.onclick();
  assert.equal(p.loads(), 1, "read again at once");
  assert.equal(p.url(), "/api/handoffs?office=a1&limit=60");
  // Into another office: from its first page again.
  p.enter("p1");
  assert.equal(p.url(), "/api/handoffs?office=p1&limit=30");
  // None more: no button.
  assert.ok(!all(page_({ handoffs: { ...LOG, more: false } }).card()).some((n) => n.tag === "button" && textOf(n) === "Show 30 more"));

  // Only one matter: its hand-offs and replies, a way back to all.
  const only = page_({ handoffs: LOG });
  all(only.card()).find((n) => n.tag === "button" && textOf(n) === "Only this matter")!.attrs.onclick();
  assert.equal(only.thread(), "t1");
  const shown = only.card();
  assert.deepEqual(all(shown).filter((n) => n.attrs.class === "line handoff").map((r) => r.attrs["data-handoff"]), ["h2", "h1"]);
  assert.ok(all(shown).some((n) => n.tag === "button" && textOf(n) === "Show all"));
  // Nothing yet: said so.
  assert.equal(textOf(page_({ handoffs: { handoffs: [], more: false } }).card().kids[1]), "No hand-offs between offices yet.");
});

test("the page reads the hand-offs with everything else it reads, shows the card beside the work, and the settings lead to it", () => {
  const load = page.match(/^async function load\([\s\S]*?^}$/m)?.[0] ?? assert.fail("load is in the page");
  assert.match(load, /api\(handoffsUrl\(\)\)\.catch\(\(\) => null\)\]\);/);
  assert.match(load, /restart, handoffs \};/);
  assert.match(page, /D\.platforms, D\.handoffs, handoffThread,/);
  assert.match(fn("render"), /reports\(\), work\(\), handoffs\(\), inside \? null : posts\(\)/);
  assert.match(fn("laidOut"), /\[reports\(\), work\(\), handoffs\(\), inside \? null : posts\(\)/);
  assert.match(fn("trustList"), /h\("button", \{ style: "min-height:40px", onclick: \(\) => toHandoffs\(\) \}, "See the hand-offs"\)/);
  assert.match(fn("toHandoffs"), /go\(inside, null, "office"\);/);
});

test("on a phone: names and what was written wrap, nothing is wider than the screen, buttons are 40px", () => {
  const css = (sel: string) => page.match(new RegExp(`^${sel.replace(/[.]/g, "\\.")} \\{([^}]*)\\}`, "m"))?.[1] ?? assert.fail(sel);
  assert.match(css(".handoff .who"), /overflow-wrap: anywhere/);
  assert.match(css(".handoff .who code, .handoff summary code"), /white-space: pre-wrap; overflow-wrap: anywhere/);
  assert.match(css(".handoff details pre"), /white-space: pre-wrap; overflow-wrap: anywhere; max-width: 100%/);
  assert.match(css(".handoff .row"), /flex-wrap: wrap/);
  assert.match(css(".handoff button"), /min-height: 40px/);
  assert.doesNotMatch(page, /\.handoff[^{]*\{[^}]*(display: none|white-space: nowrap)/);
});

test("every new text is said in Chinese, with the numbers, names and times kept", () => {
  I18N.lang = "zh-TW";
  const p = page_({ handoffs: LOG });
  const texts = new Set<string>();
  const walk = (n: any) => { if (!n || typeof n !== "object") return; if (n.tag === "code" || n.tag === "pre") return; for (const k of n.kids) typeof k === "string" ? k.trim() && k !== " → " && !/^\d+(\/\d+)? ?\d\d:\d\d$|^\d\d:\d\d$/.test(k) && texts.add(k) : walk(k); };
  walk(p.card());
  walk(page_({ handoffs: LOG, thread: "t1" }).card());
  walk(page_({ handoffs: { handoffs: [], more: false } }).card());
  walk(Object.assign(page_({ handoffs: { handoffs: [], more: false }, inside: "a1" }), {}).card());
  for (const t of texts) assert.notEqual(I18N.tr(t), t, t);
  assert.equal(I18N.tr("Round 7 of 6"), "第 7／6 次");
  // Every reason, the same sentence a card will use.
  const why = p.whyText;
  const said = [
    why({ code: "untrusted", office: "LINE" }), why({ code: "untrusted" }), why({ code: "attachments" }), why({ code: "outside" }),
    why({ code: "thread", round: 7, limit: 6 }), why({ code: "hour", count: 10, limit: 10 }), why({ code: "hour", count: 10, limit: 10, until: AT }), why({ code: "no-lead" }), why({ code: "other" }),
  ].map((s: string) => I18N.tr(s));
  assert.deepEqual(said, [
    "LINE 不在直接交辦的信任清單裡，所以先等你看過。",
    "其中一間 office 不在直接交辦的信任清單裡，所以先等你看過。",
    "它帶了附件，要你先看過。",
    "這件事的源頭來自信件或 LINE 等外部內容（信任清單以外），要你先看過。",
    "這件事已經來回 7 次（上限 6 次），可能在原地打轉，所以先等你看過。",
    "這兩間 office 這一小時已經互相交辦 10 次（上限每小時 10 次），所以先等你看過。",
    `這兩間 office 這一小時已經互相交辦 10 次（上限每小時 10 次），所以先等你看過。${p.whyText({ code: "hour", count: 10, limit: 10, until: AT }).match(/after (.*)\.$/)![1]} 之後恢復直接交辦。`,
    "對方 office 現在沒有負責人可以接，所以先等你看過。",
    "這次要你先看過再決定。",
  ]);
  assert.equal(I18N.tr("See the hand-offs"), "看交辦紀錄");
  I18N.lang = "en";
});

test("a time from today is hours and minutes only; one from yesterday also says the day, across a month or a year too", () => {
  const clock = new Function(`${page.match(/^const clock = .*$/m)![0]}; return clock;`)() as (ms: number) => string;
  assert.equal(clock(AT), "14:05");
  const day = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() - 1, 14, 5);
  assert.equal(clock(day.getTime()), `${day.getMonth() + 1}/${day.getDate()} 14:05`);
});
