// The cards that let something through, where their buttons are on the new page: a refused command's
// (src/hub/web/need-gates.js, with need-model.js's buttons and need-store.js's presses). In node: what
// each says in sight and what a press sends. In a real browser against a real hub: test/e2e-needs.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "./vendor/react-dom-server.js";
import { html } from "../src/hub/web/lib.js";
import { NeedCard } from "../src/hub/web/need-card.js";
import { CANNOT, GATE_FIRST, INSTEAD, NO_RULE_WHY, NOTHING_NARROWER, NOT_ENOUGH, RULE_BOX, refusedSays } from "../src/hub/web/need-gates.js";
import { HERE, actionsOf, gate, gated, prUrlOf, reviewOf, rulesOf, shapeOf, titleOf } from "../src/hub/web/need-model.js";
import { GONE, NO_RULE, NeedStore, RESOLVING, UNTOUCHED, isGone, notARule, whyNotTaken, DRAFT_KEY } from "../src/hub/web/need-store.js";
import { MOVED, PARTS } from "../src/hub/web/place.js";

const NOW = Date.UTC(2026, 11, 22, 4, 0, 0);
type Card = { id: string; kind: "refused"; title: string; text: string; options: string[]; office: string; since: number; rules?: string[]; noRule?: string };
/** A refused command's card as the hub gives it (src/hub/needs.ts): `rules` only when it proposes some, and then "allow" is its one answer. */
const refused = (id: string, rules: string[], more: Partial<Card> = {}): Card => ({ id: `refused:${id}`, kind: "refused", title: "Shop 被擋：curl", text: "Atrium：Shop 的 Kai 想執行下面這個。\n\ncurl https://example.com", options: rules.length ? ["allow"] : [], office: "Shop", since: NOW - 60_000, ...(rules.length ? { rules } : {}), ...more });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const markup = (what: unknown) => renderToStaticMarkup(what);
type Sent = { path: string; body: any };
/** A window of the test's own: what the page asks is kept, and answered as `answer` says. */
function win(answer: (sent: Sent) => { status: number; body?: object } | Promise<{ status: number; body?: object }> = () => ({ status: 200, body: { ok: true } })) {
  const sent: Sent[] = [];
  return { sent, fetch: async (path: string, init: { body?: string } = {}) => {
    const s = { path, body: init.body ? JSON.parse(init.body) : undefined };
    sent.push(s);
    const a = await answer(s);
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body ?? {} };
  } };
}
const drawn = (n: object, store: InstanceType<typeof NeedStore> | null = null) => markup(html`<${NeedCard} need=${n} now=${NOW} store=${store} s=${store ? store.of((n as Card).id) : UNTOUCHED} />`);
/** The card's one note, as markup; and the words of what can be pressed on it, in order (a disabled one in round brackets; 看全部 and the card's address apart). */
const noteOf = (page: string) => { const all = [...page.matchAll(/<div class="need-rule[^"]*" role="note">([\s\S]*?)<\/div>/g)]; assert.equal(all.length, 1, "one note"); assert.equal(page.match(/role="note"/g)?.length, 1); return all[0][1]; };
const pressable = (page: string) => [...page.matchAll(/<(button|a)\b([^>]*)>([^<]*)<\/\1>/g)].filter((m) => !/need-more|need-link/.test(m[2])).map((m) => (/ disabled=""/.test(m[2]) ? `(${m[3]})` : m[3]));
const act = (n: object, label: string) => actionsOf(n).find((a: { label: string }) => a.label === label)!;
const code = (...all: string[]) => all.map((x) => `<code>${esc(x)}</code>`).join("");
function withoutGates<T>(fn: () => T): T {
  const at = MOVED.indexOf("gates");
  MOVED.splice(at, 1);
  try { return fn(); } finally { MOVED.splice(at, 0, "gates"); }
}
const READ = "Read(//Users/u/shared/reports/**)", READ2 = "Read(//srv/data/**)", CURL = "Bash(curl *)", JQ = "Bash(jq *)";

test("which: gates is among what is written again, and a refused command is the kind that is here; its buttons, with what each sends and asks", () => {
  assert.ok(MOVED.includes("gates"));
  assert.equal(PARTS.gates, "放行和合併");
  assert.deepEqual(HERE, ["refused", "land", "branch", "pr"]);
  const b = (label: string, send: string | null, more = {}) => ({ label, send, dismiss: false, danger: false, reason: false, own: false, twice: false, ...more });
  const own = (always: boolean) => b("自己寫規則", "", { own: true, twice: true, sure: "確定照你寫的規則放行？", always }), skip = b("略過", null, { dismiss: true, sure: "維持不放行，這張卡收起來" });
  assert.deepEqual(actionsOf(refused("1", [CURL])), [b("放行", "allow", { twice: true, sure: "確定照上面的規則放行？" }), own(false), skip]);
  assert.deepEqual(actionsOf(refused("2", [])), [own(true), skip]);
  // Rules without the answer, or the answer without rules (a hub that says one and not the other): nothing to allow as it is.
  assert.deepEqual(actionsOf(refused("3", [CURL], { options: [] })), [own(true), skip]);
  assert.deepEqual(actionsOf({ ...refused("4", []), options: ["allow"] }), [own(true), skip]);
  assert.deepEqual([rulesOf(null), rulesOf({ rules: "x" }), rulesOf({ rules: [CURL, 7, "", null, JQ] })], [[], [], [CURL, JQ]]);
  withoutGates(() => { assert.equal(gated(refused("1", [CURL])), true); assert.deepEqual(actionsOf(refused("1", [CURL])), []); });
});

test("in sight, each drawn once: one rule and several, a folder to read and several, both together; with no rule why and what to do; each of the three reasons, alone and beside rules that are not enough", () => {
  const says = (rules: string[], more: Partial<Card> = {}) => noteOf(drawn(refused("1", rules, more)));
  const span = (s: string) => `<span>${esc(s)}</span>`, bad = (s: string) => `<span class="bad">${esc(s)}</span>`;
  const OTHERS = "放行後這個崗位不用問就能用：", ONE = "放行只開放它的指令讀取這個資料夾（不能寫入）：", MANY = "放行只開放它的指令讀取這幾個資料夾（不能寫入）：";
  assert.equal(says([CURL]), span(OTHERS) + code(CURL));
  assert.equal(says([CURL, JQ, "WebSearch"]), span(OTHERS) + code(CURL, JQ, "WebSearch"));
  assert.equal(says([READ]), span(ONE) + code("/Users/u/shared/reports"));
  assert.equal(says([READ, READ2]), span(MANY) + code("/Users/u/shared/reports", "/srv/data"));
  // Mixed: the folders first, then the other rules as they are written.
  assert.equal(says([CURL, READ, JQ]), span(ONE) + code("/Users/u/shared/reports") + span(OTHERS) + code(CURL, JQ));
  // A Read rule that is not written as the office writes them is shown as it stands, less only what surrounds every one.
  assert.equal(says(["Read(notes.md)"]), span(ONE) + code("notes.md"));
  // No rule to offer.
  const cannot = `<b>${CANNOT}</b>`;
  assert.equal(says([]), cannot + span(NOTHING_NARROWER) + span(INSTEAD));
  assert.deepEqual(Object.keys(NO_RULE_WHY), ["wide", "pattern", "unresolved"]);
  for (const [why, words] of Object.entries(NO_RULE_WHY) as [string, string][]) {
    assert.equal(says([], { noRule: why }), cannot + span(words) + span(INSTEAD), why);
    // Beside rules: they are offered, and said not to be enough.
    assert.equal(says([CURL, JQ], { noRule: why }), span(OTHERS) + code(CURL, JQ) + bad(NOT_ENOUGH + words), why);
    assert.equal(says([READ, CURL], { noRule: why }), span(ONE) + code("/Users/u/shared/reports") + span(OTHERS) + code(CURL) + bad(NOT_ENOUGH + words), why);
    assert.doesNotMatch(words, /office|checkout|職務|主管/, "the glossary's words");
  }
  assert.match(INSTEAD, /按「略過」/);
  // A reason this page does not know: nothing is made up for it.
  assert.equal(says([], { noRule: "later" }), cannot + span(INSTEAD));
  assert.equal(says([CURL], { noRule: "later" }), span(OTHERS) + code(CURL) + bad(NOT_ENOUGH));
  assert.deepEqual(refusedSays(refused("1", [READ, CURL], { noRule: "wide" })), { folders: ["/Users/u/shared/reports"], others: [CURL], blocked: false, short: true, why: NO_RULE_WHY.wide });
  assert.deepEqual(refusedSays(null), { folders: [], others: [], blocked: true, short: false, why: NOTHING_NARROWER });
});

test("drawn: the note is outside what is folded and before the buttons; with rules 放行, 自己寫規則 and 略過; with none the box is open from the start and there is no 放行; without a store the card is only read; without gates it is, to the letter, the card of before", () => {
  const store = new NeedStore(win()), long = "很長\n".repeat(30);
  const some = refused("1", [CURL], { text: long }), none = refused("2", [], { text: long, noRule: "wide" });
  const a = drawn(some, store), b = drawn(none, store);
  assert.deepEqual([pressable(a), pressable(b)], [["放行", "自己寫規則", "略過"], ["送出", "略過"]]);
  assert.ok(a.includes('<button type="button" class="btn sm need-more" aria-expanded="false">看全部</button><div class="need-rule" role="note">'), "after the fold's button");
  assert.ok(a.endsWith('</div><div class="need-acts" role="group" aria-label="這張卡可以做的事"><button type="button" class="btn">放行</button><button type="button" class="btn" aria-expanded="false">自己寫規則</button><button type="button" class="btn">略過</button></div></article>'), a.slice(-400));
  assert.ok(b.endsWith(`</div><textarea class="need-box" rows="2" aria-label="自己寫規則，一行一條" placeholder="${esc(RULE_BOX)}"></textarea><div class="need-acts" role="group" aria-label="這張卡可以做的事"><button type="button" class="btn primary">送出</button><button type="button" class="btn">略過</button></div></article>`), b.slice(-500));
  assert.equal(RULE_BOX, "寫一條規則，例如 Read(//資料夾/**)");
  // Only read: the note, nothing to press.
  for (const n of [some, none]) { const read = drawn(n); noteOf(read); assert.deepEqual(pressable(read), []); assert.doesNotMatch(read, /<textarea/); }
  // Without gates: the line and the way to the old page, as D1 wrote them, and nothing of this.
  const NOTE = '<p class="need-note" role="note">合併和放行還沒搬到新畫面，這張卡要到舊畫面處理。</p><a class="btn need-old" href="/app1#needs">到舊畫面處理</a>';
  withoutGates(() => {
    for (const n of [some, none]) {
      const before = drawn(n, store);
      assert.ok(before.endsWith(`<button type="button" class="btn sm need-more" aria-expanded="false">看全部</button>${NOTE}</article>`), before.slice(-300));
      assert.doesNotMatch(before, /need-rule|need-acts|<textarea|放行<|略過/);
      assert.deepEqual(pressable(before), ["到舊畫面處理"]);
    }
  });
});

test("放行: the first press sends nothing and asks, beside 先不要 and not where it was; the second sends allow, once; pressed again while on its way, nothing more; taken, the list is read again", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; }), w = win(async () => { await held; return { status: 200, body: { ok: true } }; }), store = new NeedStore(w), n = refused("1", [CURL, JQ]);
  let reread = 0;
  store.reread = () => { reread++; };
  const allow = act(n, "放行");
  assert.equal(store.press(n, allow), undefined);
  assert.deepEqual([w.sent.length, store.of(n.id).ask], [0, "放行"]);
  const asked = drawn(n, store);
  assert.ok(asked.endsWith('<div class="need-acts" role="group" aria-label="確認放行"><button type="button" class="btn">先不要</button><button type="button" class="btn primary">確定照上面的規則放行？</button></div></article>'), asked.slice(-300));
  noteOf(asked);
  // 先不要: as before, nothing sent.
  store.cancel(n.id);
  assert.deepEqual([pressable(drawn(n, store)), w.sent.length], [["放行", "自己寫規則", "略過"], 0]);
  store.press(n, allow);
  const going = store.press(n, allow);
  assert.ok(going instanceof Promise);
  // On its way: pressed again, twice more, and the other buttons: one request.
  for (const a of [allow, allow, act(n, "自己寫規則"), act(n, "略過")]) assert.equal(store.press(n, a), undefined);
  assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: n.id, text: "allow" } }]);
  assert.deepEqual(pressable(drawn(n, store)), ["(放行)", "(自己寫規則)", "(略過)"]);
  assert.match(drawn(n, store), /<div class="need-say" role="status">送出中…<\/div><\/article>$/);
  release();
  await going;
  assert.deepEqual([w.sent.length, reread, store.of(n.id).sent, store.of(n.id).locked], [1, 1, "放行", true]);
  // The list read again without it, and without the other card the same rules covered: nothing is left of either.
  store.seen([]);
  assert.equal(store.of(n.id), UNTOUCHED);
});

test("自己寫規則: the box opens, 送出 asks once more and then sends what is in the box, a rule to a line, as written; changed after the asking, it is asked again; what is no rule is said in Chinese on the card, stays while it is mended with what was typed, and can be sent again", async () => {
  const storage = new Map<string, string>(), sessionStorage = { get length() { return storage.size; }, key: (i: number) => [...storage.keys()][i] ?? null, getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) };
  const answers: { status: number; body?: object }[] = [{ status: 400, body: { error: "not a tool name: Retry <b>", why: "not-a-rule" } }, { status: 400, body: { error: "no rule to allow: write one (as Claude Code names tools, for instance Bash(curl *))", why: "no-rule" } }, { status: 200, body: { ok: true } }];
  const w = Object.assign(win(() => answers.shift()!), { sessionStorage }), store = new NeedStore(w), n = refused("1", [CURL]), own = act(n, "自己寫規則");
  store.press(n, own);
  assert.deepEqual([store.of(n.id).open, w.sent.length], [{ kind: "own", label: "自己寫規則" }, 0]);
  assert.deepEqual(pressable(drawn(n, store)), ["放行", "送出", "取消", "略過"]);
  // Nothing written: said, not asked, not sent.
  store.press(n, own);
  assert.deepEqual([store.of(n.id).note, store.of(n.id).ask, w.sent.length], ["還沒有寫字", null, 0]);
  store.keepDraft(n.id, "Retry <b>");
  store.press(n, own);
  assert.deepEqual([store.of(n.id).ask, store.of(n.id).open?.label, w.sent.length], ["自己寫規則", "自己寫規則", 0]);
  const asked = drawn(n, store);
  assert.ok(asked.endsWith('</textarea><div class="need-acts" role="group" aria-label="確認放行"><button type="button" class="btn">先不要</button><button type="button" class="btn primary">確定照你寫的規則放行？</button></div></article>'), asked.slice(-300));
  // Another letter: what was asked about is not what is written now.
  store.keepDraft(n.id, "Retry <b>");
  assert.equal(store.of(n.id).ask, null);
  store.press(n, own);
  await store.press(n, own);
  assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: n.id, text: "Retry <b>" } }]);
  // Not a rule: why, in the page's words, an alert on the card; the box open, the words in it (and where a page loaded again finds them).
  const why = "「Retry <b>」不是規則的寫法。規則要像 Read(//資料夾/**)、Bash(curl *) 或 WebSearch 這樣寫，一行一條。";
  assert.deepEqual([store.of(n.id).why, store.of(n.id).stays, store.draft(n.id), store.of(n.id).open?.label], [why, true, "Retry <b>", "自己寫規則"]);
  const failed = drawn(n, store);
  assert.ok(failed.includes(`</textarea><div class="need-say bad" role="alert">${esc(why)}</div><div class="need-acts"`), failed.slice(-500));
  assert.equal(failed.match(/role="alert"/g)?.length, 1);
  assert.doesNotMatch(failed, /not a tool name|<b>」/);
  assert.equal(JSON.parse(storage.get(`${DRAFT_KEY}${n.id}`)!).text, "Retry <b>");
  // Mended, letter by letter: why stays until it is sent again.
  store.keepDraft(n.id, "allow");
  assert.equal(store.of(n.id).why, why);
  store.press(n, own);
  assert.match(drawn(n, store), /role="alert">「Retry .*確定照你寫的規則放行？/);
  await store.press(n, own);
  assert.deepEqual([w.sent.at(-1)!.body, store.of(n.id).why, store.draft(n.id)], [{ id: n.id, text: "allow" }, NO_RULE, "allow"]);
  assert.equal(NO_RULE, "這張卡沒有可以直接放行的規則。請寫一條規則再送出，例如 Read(//Users/你/資料夾/**)。");
  // Several rules, a line each, with the spaces and empty lines the user left between them: sent as written (trimmed at its ends only).
  const rules = "Read(//Users/u/shared/reports/**)\n\nBash(curl -s https://example.com/*)\n  WebSearch";
  store.keepDraft(n.id, `\n${rules}\n `);
  store.press(n, own);
  await store.press(n, own);
  assert.deepEqual([w.sent.length, w.sent.at(-1)!.body, store.of(n.id).sent, store.draft(n.id), storage.size], [3, { id: n.id, text: rules }, "自己寫規則", "", 0]);
  // What the office says, by its code and without it.
  assert.equal(whyNotTaken(400, "not a tool name: 好", "not-a-rule"), notARule("好"));
  assert.equal(whyNotTaken(400, "anything", "no-rule"), NO_RULE);
  assert.equal(whyNotTaken(400, "its office is gone", undefined), "辦公室沒有收下（its office is gone）。可以再按一次。");
  assert.equal(whyNotTaken(400, "its office is gone", "later"), "辦公室沒有收下（its office is gone）。可以再按一次。");
});

test("with no rule to offer: the box is there from the start, 送出 with nothing in it says so, with something asks and then sends it; 略過 asks with what it means, and sends a dismiss, once; allowed elsewhere before the press, the card says so and has no button", async () => {
  const w = win(), store = new NeedStore(w), n = refused("1", [], { noRule: "pattern" }), own = act(n, "自己寫規則"), skip = act(n, "略過");
  assert.equal(own.always, true);
  store.press(n, own);
  assert.deepEqual([store.of(n.id).note, store.of(n.id).open, w.sent.length], ["還沒有寫字", null, 0]);
  store.keepDraft(n.id, READ);
  store.press(n, own);
  assert.deepEqual([store.of(n.id).ask, w.sent.length], ["自己寫規則", 0]);
  assert.match(drawn(n, store), /<textarea class="need-box"[^>]*><\/textarea><div class="need-acts" role="group" aria-label="確認放行">/);
  await store.press(n, own);
  assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: n.id, text: READ } }]);

  // 略過: asked once, in its own words; the press that sends is not where 略過 was.
  const w2 = win(), s2 = new NeedStore(w2), m = refused("2", [CURL]);
  s2.press(m, act(m, "略過"));
  assert.deepEqual([s2.of(m.id).ask, w2.sent.length], ["skip", 0]);
  const asked = drawn(m, s2);
  assert.ok(asked.endsWith('<div class="need-acts" role="group" aria-label="確認略過"><button type="button" class="btn">取消</button><button type="button" class="btn primary">維持不放行，這張卡收起來</button></div></article>'), asked.slice(-300));
  s2.cancel(m.id);
  assert.equal(w2.sent.length, 0);
  s2.press(m, act(m, "略過"));
  const going = s2.press(m, act(m, "略過"));
  s2.press(m, act(m, "略過")); s2.press(m, act(m, "放行"));
  await going;
  assert.deepEqual(w2.sent, [{ path: "/api/needs/dismiss", body: { id: m.id } }]);
  void skip;

  // Dealt with elsewhere: either thing the office says of it. Said on the card, nothing to press, nothing sent again.
  for (const error of ["that no longer waits for an answer", "that is no longer waiting"]) {
    assert.equal(isGone(400, error), true);
    const w3 = win(() => ({ status: 400, body: { error } })), s3 = new NeedStore(w3), c = refused("3", [CURL]);
    let reread = 0;
    s3.reread = () => { reread++; };
    s3.press(c, act(c, "放行"));
    await s3.press(c, act(c, "放行"));
    assert.deepEqual([s3.of(c.id).gone, w3.sent.length, reread], [true, 1, 1]);
    const page = drawn(c, s3);
    assert.ok(page.endsWith(`<div class="need-say bad" role="alert">${GONE}</div></article>`), page.slice(-200));
    assert.deepEqual(pressable(page), []);
    for (const label of ["放行", "自己寫規則", "略過"]) assert.equal(s3.press(c, act(c, label)), undefined);
    assert.equal(w3.sent.length, 1);
  }
});

test("a rule and a command are text, whatever they hold: angle and square brackets, line breaks, a megabyte with no space in it; drawn as written, nothing of it markup, within a second", () => {
  const odd = ['Bash(echo "<script>alert(1)</script>" [a-z]* && <b>x</b>)', "Bash(printf 'a\nb' *)", "Read(//Users/u/<img src=x onerror=alert(1)>/[draft]/**)"];
  const page = drawn(refused("1", odd, { text: `<b>粗體</b> [連結](javascript:alert(1))\n<script>window.hit = 1</script>`, noRule: "pattern" }), new NeedStore(win()));
  assert.doesNotMatch(page, /<script|<b>粗|<img|<b>x/);
  assert.equal(noteOf(page), `<span>放行只開放它的指令讀取這個資料夾（不能寫入）：</span>${code("/Users/u/<img src=x onerror=alert(1)>/[draft]")}<span>放行後這個崗位不用問就能用：</span>${code(odd[0], odd[1])}<span class="bad">${NOT_ENOUGH}${NO_RULE_WHY.pattern}</span>`);
  assert.ok(page.includes(esc("<b>粗體</b> [連結](javascript:alert(1))")));
  const big = "x".repeat(1 << 20), from = performance.now();
  const a = drawn(refused("2", [`Bash(${big})`, `Read(//${big}/**)`], { text: big, title: `Shop 被擋：${big}` }), new NeedStore(win()));
  const b = drawn(refused("3", [], { text: big, noRule: big }), new NeedStore(win()));
  const took = performance.now() - from;
  assert.ok(took < 1000, `${Math.round(took)} ms`);
  assert.ok(a.includes(`<code>Bash(${big})</code>`) && a.includes(`<code>/${big}</code>`), "as written, whole");
  assert.deepEqual(pressable(b), ["送出", "略過"]);
});

// ---- a finished plan: landed, sent out as a pull request, its gate run again, its conflicts resolved ----

const PLAN = "0f63f8de-4c0b-4a33-aa6b-3f87b8b745f7";
type Land = { id: string; kind: "land"; title: string; text: string; options: string[]; office: string; since: number; review?: string };
/** A finished plan's card as the hub gives it (src/hub/needs.ts): its look is told from the answers it offers. */
const land = (options: string[], more: Partial<Land> = {}): Land => ({ id: `land:${PLAN}`, kind: "land", title: options.includes("resolve") ? "合併不了計畫：每週盤點" : options.includes("rerun gate") ? "關卡要重跑才能合併：每週盤點" : "合併計畫：每週盤點", text: "Atrium：計畫「每週盤點」完成了。", options, office: "Shop", since: NOW - 60_000, review: `/review/${PLAN}`, ...more });
const READY = () => land(["land"]), WITH_PR = () => land(["land", "open pr"]), OUTDATED = () => land(["rerun gate"]), CLASH = () => land(["resolve"], { text: "Atrium：計畫「每週盤點」（分支 atrium/plan-0f63f8de）和目前 checkout 有衝突，現在無法直接合併。\n衝突的檔案：\n• shop：a.txt、src/盤點 <b>.js\n• lib：很長的檔名.md\n按「解衝突」派給團隊整合最新 checkout 並解決衝突。" });
const LINK = `<a class="btn" href="/review/${PLAN}" target="_blank" rel="noopener">看證明和改動</a>`;
const D1_NOTE = '<p class="need-note" role="note">合併和放行還沒搬到新畫面，這張卡要到舊畫面處理。</p><a class="btn need-old" href="/app1#needs">到舊畫面處理</a>';

test("a finished plan's buttons, by its look: 合併 and 改開 PR are asked once more, 重跑關卡 and 解衝突 are sent at once; 改開 PR only where the office offers it; 略過 says the work stays on its branch; where its proof is read", () => {
  const b = (label: string, send: string | null, more = {}) => ({ label, send, dismiss: false, danger: false, reason: false, own: false, twice: false, ...more });
  const merge = b("合併", "land", { twice: true, sure: "確定合併進你的專案資料夾？" }), pr = b("改開 PR", "open pr", { twice: true, sure: "確定推送分支並開 PR？" }), skip = b("略過", null, { dismiss: true, sure: "留在分支上，這張卡收起來" });
  assert.deepEqual([shapeOf(READY()), shapeOf(WITH_PR()), shapeOf(OUTDATED()), shapeOf(CLASH())], ["land-ready", "land-ready", "land-outdated", "land-clash"]);
  assert.deepEqual(actionsOf(READY()), [merge, skip]);
  assert.deepEqual(actionsOf(WITH_PR()), [merge, pr, skip]);
  assert.deepEqual(actionsOf(OUTDATED()), [b("重跑關卡", "rerun gate"), skip]);
  assert.deepEqual(actionsOf(CLASH()), [b("解衝突", "resolve"), skip]);
  for (const n of [READY(), WITH_PR(), OUTDATED(), CLASH()]) {
    assert.deepEqual([gate(n), gated(n)], [true, false], n.title);
    withoutGates(() => { assert.deepEqual([gate(n), gated(n), actionsOf(n)], [false, true, []], `${n.title}, without gates`); });
  }
  // What only tells (its team resolves, nothing to land) is no gate: as D1 drew it.
  for (const n of [land([], { title: "解衝突中：每週盤點" }), land([], { title: "沒有東西可以合併：每週盤點" })]) assert.deepEqual([gate(n), gated(n)], [false, false]);
  // Where the proof is read: the hub's own address and nothing else.
  assert.equal(reviewOf(READY()), `/review/${PLAN}`);
  for (const review of [undefined, null, 7, "", "/review/", "/review/a/b", "/review/a?x=1", "/review/a#b", "//evil.example/review/a", "javascript:alert(1)", "https://evil.example/review/a", "/app1", ` /review/${PLAN}`, `/review/${"a".repeat(300)}`]) assert.equal(reviewOf({ review }), null, String(review));
});

test("drawn, each look once: the buttons in the glossary's words with the way to the proof before 略過; a gate to run again says why there is no 合併; a clash has its files in sight; only read without a store; without gates, to the letter, D1's card", () => {
  const store = new NeedStore(win());
  const ready = drawn(READY(), store), both = drawn(WITH_PR(), store), outdated = drawn(OUTDATED(), store), clash = drawn(CLASH(), store);
  assert.deepEqual([pressable(ready), pressable(both), pressable(outdated), pressable(clash)], [["合併", "看證明和改動", "略過"], ["合併", "改開 PR", "看證明和改動", "略過"], ["重跑關卡", "看證明和改動", "略過"], ["解衝突", "看證明和改動", "略過"]]);
  assert.ok(both.endsWith(`<div class="need-acts" role="group" aria-label="這張卡可以做的事"><button type="button" class="btn">合併</button><button type="button" class="btn">改開 PR</button>${LINK}<button type="button" class="btn">略過</button></div></article>`), both.slice(-500));
  assert.deepEqual([titleOf(READY()), titleOf(OUTDATED()), titleOf(CLASH())], ["可以合併：每週盤點", "要重跑關卡才能合併：每週盤點", "合併不了，和你的專案資料夾衝突：每週盤點"]);
  // A gate to run again: one note, in sight, and no 合併.
  assert.ok(outdated.includes(`<p class="need-rule" role="note">${GATE_FIRST}</p><div class="need-acts"`), outdated.slice(-500));
  assert.equal(GATE_FIRST, "關卡是在分支比較舊的樣子上通過的，現在還不能合併。按「重跑關卡」，通過後這張卡會換成可以合併。");
  assert.deepEqual([outdated.match(/role="note"/g)?.length, ready.includes('role="note"'), clash.includes('role="note"')], [1, false, false]);
  assert.doesNotMatch(outdated, /<button[^>]*>合併</);
  // A clash: its words are five lines, more than are shown folded, and they are whole from the start, the files as they are written.
  assert.ok(clash.includes(`<div class="need-text">${esc(CLASH().text)}</div><button type="button" class="btn sm need-more" aria-expanded="true">收起</button>`), clash.slice(0, 900));
  assert.ok(clash.includes("• shop：a.txt、src/盤點 &lt;b&gt;.js\n• lib：很長的檔名.md"));
  // The same words on a card that is not a clash are folded, as any card's.
  assert.match(drawn(land(["land"], { text: CLASH().text }), store), /aria-expanded="false">看全部<\/button>/);
  // No address for the proof, or one that is not the hub's: no link, the buttons as they are.
  assert.deepEqual([pressable(drawn(land(["land"], { review: undefined }), store)), pressable(drawn(land(["land"], { review: "javascript:alert(1)" }), store))], [["合併", "略過"], ["合併", "略過"]]);
  // Only read: nothing to press but the fold.
  for (const n of [READY(), OUTDATED(), CLASH()]) assert.deepEqual(pressable(drawn(n)), [], n.title);
  // Without gates: D1's line and its way to the old page, the clash folded again, nothing of this.
  withoutGates(() => {
    for (const n of [READY(), WITH_PR(), OUTDATED(), CLASH()]) {
      const before = drawn(n, store);
      assert.ok(before.endsWith(`${D1_NOTE}</article>`), before.slice(-300));
      assert.deepEqual(pressable(before), ["到舊畫面處理"]);
      assert.doesNotMatch(before, /need-rule|need-acts|看證明和改動|aria-expanded="true"/);
    }
  });
});

test("合併: the first press asks, beside 先不要 and not where it was, and sends nothing; the second sends land, once, whatever is pressed while it is on its way; taken, the list is read again; 改開 PR the same with its own question; 略過 says what it means", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; }), w = win(async () => { await held; return { status: 200, body: { ok: true } }; }), store = new NeedStore(w), n = WITH_PR();
  let reread = 0;
  store.reread = () => { reread++; };
  const merge = act(n, "合併"), pr = act(n, "改開 PR");
  assert.equal(store.press(n, merge), undefined);
  assert.deepEqual([w.sent.length, store.of(n.id).ask], [0, "合併"]);
  const asked = drawn(n, store);
  assert.ok(asked.endsWith('<div class="need-acts" role="group" aria-label="確認合併"><button type="button" class="btn">先不要</button><button type="button" class="btn primary">確定合併進你的專案資料夾？</button></div></article>'), asked.slice(-300));
  store.cancel(n.id);
  assert.deepEqual([pressable(drawn(n, store)), w.sent.length], [["合併", "改開 PR", "看證明和改動", "略過"], 0]);
  // The other one asks its own question; pressing 合併 then asks that instead: nothing is sent by going from one to the other.
  store.press(n, pr);
  assert.ok(drawn(n, store).endsWith('<div class="need-acts" role="group" aria-label="確認改開 PR"><button type="button" class="btn">先不要</button><button type="button" class="btn primary">確定推送分支並開 PR？</button></div></article>'));
  store.press(n, merge);
  assert.deepEqual([store.of(n.id).ask, w.sent.length], ["合併", 0]);
  const going = store.press(n, merge);
  for (const a of [merge, merge, pr, act(n, "略過")]) assert.equal(store.press(n, a), undefined);
  assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: n.id, text: "land" } }]);
  assert.deepEqual(pressable(drawn(n, store)), ["(合併)", "(改開 PR)", "看證明和改動", "(略過)"]);
  release();
  await going;
  assert.deepEqual([w.sent.length, reread, store.of(n.id).sent, store.of(n.id).locked], [1, 1, "合併", true]);
  store.seen([]);
  assert.equal(store.of(n.id), UNTOUCHED);

  const w2 = win(), s2 = new NeedStore(w2), m = WITH_PR();
  s2.press(m, act(m, "改開 PR"));
  await s2.press(m, act(m, "改開 PR"));
  assert.deepEqual(w2.sent, [{ path: "/api/needs/answer", body: { id: m.id, text: "open pr" } }]);
  // 略過.
  const w3 = win(), s3 = new NeedStore(w3), k = READY();
  s3.press(k, act(k, "略過"));
  assert.ok(drawn(k, s3).endsWith('<div class="need-acts" role="group" aria-label="確認略過"><button type="button" class="btn">取消</button><button type="button" class="btn primary">留在分支上，這張卡收起來</button></div></article>'));
  await s3.press(k, act(k, "略過"));
  assert.deepEqual(w3.sent, [{ path: "/api/needs/dismiss", body: { id: k.id } }]);
});

test("重跑關卡 and 解衝突 are sent at the one press, once; what the office does not take is said in Chinese on the card and the list is read again, so the card is as the office has it now; landed elsewhere, the card says so", async () => {
  for (const [n, label, send] of [[OUTDATED(), "重跑關卡", "rerun gate"], [CLASH(), "解衝突", "resolve"]] as const) {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; }), w = win(async () => { await held; return { status: 200, body: { ok: true } }; }), store = new NeedStore(w);
    const going = store.press(n, act(n, label));
    assert.ok(going instanceof Promise, label);
    store.press(n, act(n, label)); store.press(n, act(n, label));
    release();
    await going;
    assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: n.id, text: send } }], label);
  }
  // Not taken: why, in the page's words; the list is read again at once.
  const cases: [Land, string, string, string][] = [
    [WITH_PR(), "改開 PR", "no pull request: the repository has no remote called origin", "這個專案沒有設定 origin 遠端，開不了 PR。可以改按「合併」，合併進你的專案資料夾。"],
    [CLASH(), "解衝突", "its team is resolving conflicts on this plan already", RESOLVING],
    [READY(), "合併", "answer \"rerun gate\" to run the gate on the branch as it is now; it can land once that passes", "關卡要先重跑，通過後才能合併。"],
  ];
  assert.equal(RESOLVING, "團隊已經在解這個計畫的衝突了，好了會再出現可以合併的卡。");
  for (const [n, label, error, said] of cases) {
    const w = win(() => ({ status: 400, body: { error } })), store = new NeedStore(w);
    let reread = 0;
    store.reread = () => { reread++; };
    const a = act(n, label);
    if (a.twice) store.press(n, a);
    await store.press(n, a);
    assert.deepEqual([store.of(n.id).why, reread, w.sent.length, store.of(n.id).gone], [said, 1, 1, false], label);
    const page = drawn(n, store);
    assert.ok(page.includes(`<div class="need-say bad" role="alert">${esc(said)}</div><div class="need-acts" role="group" aria-label="這張卡可以做的事">`), page.slice(-600));
    assert.equal(page.match(/role="alert"/g)?.length, 1);
    // Read again, the card is still there (its look may be another): it can be pressed again.
    store.seen([n.id]);
    assert.ok(pressable(drawn(n, store)).includes(label), label);
  }
  // Landed from another page before the press.
  const w = win(() => ({ status: 400, body: { error: "that no longer waits for an answer" } })), store = new NeedStore(w), n = READY();
  let reread = 0;
  store.reread = () => { reread++; };
  store.press(n, act(n, "合併"));
  await store.press(n, act(n, "合併"));
  const page = drawn(n, store);
  assert.ok(page.endsWith(`<div class="need-say bad" role="alert">${GONE}</div></article>`), page.slice(-200));
  assert.deepEqual([pressable(page), w.sent.length, reread], [[], 1, 1]);
  for (const label of ["合併", "略過"]) assert.equal(store.press(n, act(n, label)), undefined);
  assert.equal(w.sent.length, 1);
});

test("what the office says when it does not land, open a pull request, run the gate or have conflicts resolved: every sentence it has, read from its source, is said in Chinese; what it says in Chinese already, and anything unknown, is quoted", async () => {
  const { readFileSync } = await import("node:fs");
  const hub = readFileSync(new URL("../src/hub/hub.ts", import.meta.url), "utf8"), needsTs = readFileSync(new URL("../src/hub/needs.ts", import.meta.url), "utf8");
  /** A function's own text in a source: from its first line to the first line that closes it at its depth. */
  const body = (src: string, head: string, close: string) => { const at = src.indexOf(head); assert.ok(at >= 0, head); return src.slice(at, src.indexOf(close, at)); };
  /** The English sentences it throws or returns: template holes filled as the hub would fill them. */
  const said = (text: string) => text.split("\n").filter((l) => /throw new Error\(|refuse\(|\breturn [`"]/.test(l) && !/const refuse/.test(l))
    .flatMap((l) => [...l.matchAll(/`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*"/g)].map((m) => m[0].slice(1, -1).replace(/\\"/g, '"').replace(/\$\{[^}]*\}/g, "x")))
    .filter((x) => /^([a-z]|GitHub )/.test(x) && x.includes(" ") && !["rerun gate", "open pr"].includes(x)); // (those two are answers the hub reads, not what it says)
  const sentences = [
    ...said(body(hub, "  landPlan(planId: string", "\n  }\n")),
    ...said(body(hub, "  cannotPr(plan: Plan)", "\n  }\n")).map((x) => `no pull request: ${x}`),
    ...said(body(hub, "  openPr(planId: string", "\n  }\n")),
    ...said(body(hub, "  rerunGate(planId: string", "\n  }\n")),
    ...said(body(hub, "  resolvePlanConflict(planId: string", "\n  }\n")).filter((x) => !/^Resolve conflicts/.test(x)),
    ...said(body(needsTs, `} else if (need.kind === "land") {`, `} else if (need.kind === "pr") {`)),
    // A pull request.
    ...said(body(hub, "  mergePr(planId: string", "\n  }\n")),
    ...said(body(needsTs, `} else if (need.kind === "pr") {`, `} else if (need.kind === "stuck") {`)),
    // A branch of its own.
    ...["  landBranch(root: string", "  sendBackBranch(root: string", "  recheckBranch(root: string", "  judgeBranch(root: string", "  resolveBranch(root: string", "  deleteBranch(root: string", "  #waitingBranch(root: string", "  #land(root: string"].flatMap((head) => said(body(hub, head, "\n  }\n"))),
    ...said(body(needsTs, `} else if (need.kind === "branch") {`, `} else if (need.kind === "doc") {`))
      // (The last of them is a template within a template, `answer ${…`"${o}"`…}, or dismiss it`: read here as what it makes.)
      .filter((x) => !x.startsWith(").join(")).map((x) => (x.startsWith("answer ${need.options") ? 'answer "land", "judge", or dismiss it' : x)),
  ];
  for (const want of ["this plan has no open pull request", "GitHub did not merge it: x", 'answer "merge" to merge the pull request, or deal with it on GitHub']) assert.ok(sentences.includes(want), `${want}: ${sentences.join(" | ")}`);
  for (const want of ["x has nothing to land in x", "x is working on it; land it when the task has ended", "x is not proven yet: x. Land it anyway, or send it back", "x has nothing to fix: its check and review did not fail", "x is being checked now", "x is with its team already (x has it)", "x does not clash with the checkout: land it instead", "x still works on x: it can be deleted once they have left", "x is checked out in x, which has uncommitted changes: nothing was deleted", "its team has it: the card has its buttons again when they are done", 'answer "land", "judge", or dismiss it', "landing x did not bring its last commit x into x"]) assert.ok(sentences.includes(want), `${want}: ${sentences.join(" | ")}`);
  assert.ok(sentences.length >= 37, `${sentences.length} sentences read: ${sentences.join(" | ")}`);
  for (const want of ["this plan is already landed", "its team is resolving conflicts on this plan already", "no pull request: the repository has no remote called origin", "this plan has no failed gate to run again", "the branch is pushed, but the pull request could not be opened: x"]) assert.ok(sentences.includes(want), want);
  for (const s of sentences) {
    const zh = whyNotTaken(400, s, undefined);
    assert.doesNotMatch(zh, /^辦公室沒有收下（/, `not in the table: ${s}`);
    // Nothing of the office's English but what it quotes of the world (an address, what gh said, file names: the "x" here).
    assert.doesNotMatch(zh.replace(/（x）|x|origin|its check failed/g, ""), /[a-z]{4,}/, `${s} → ${zh}`);
    assert.match(zh, /。$/, zh);
  }
  // Nothing to land (review.ts nothingToLand, as landPlan and cannotPr say it).
  assert.equal(whyNotTaken(400, "the plan's branch atrium/plan-1 has no change that /p/shop does not already have: there is nothing to land. If the items' work is on another branch, ask the manager to bring it onto this one, then land again."), "計畫的分支沒有你的專案資料夾還沒有的改動，沒有東西可以合併。");
  assert.equal(whyNotTaken(400, "no pull request: the plan's branch atrium/plan-1 does not exist in /p/shop: its work was never integrated there, so there is nothing to land."), "計畫的分支不見了，沒有東西可以合併。請負責人把項目的成果整合進分支，再按一次。");
  assert.equal(whyNotTaken(400, "your checkout of /p/shop moved on (to 1a2b3c4) after the gate passed, and the branch atrium/plan-1 does not hold that: the two together have not been through the gate."), "關卡通過之後，你的專案資料夾又有新的提交，兩邊合在一起還沒有跑過關卡。重跑關卡，通過後就能合併。");
  // A branch that clashes with the folder at the press, as the office says it in either language: which files, that nothing was changed, and what to do.
  const CLASHES = "合併不了：它和你的專案資料夾現在的內容衝突（a.txt、src/b <c>.js）。什麼都沒有改。要先解衝突，再合併。";
  assert.equal(whyNotTaken(400, "無法合併 atrium/desk-kai-1：與目前 checkout 衝突的檔案：a.txt、src/b <c>.js。未更動任何內容。請先將目前 checkout 整合進分支並解決衝突，再重新合併。"), CLASHES);
  assert.equal(whyNotTaken(400, "could not land atrium/desk-kai-1: it conflicts with what your checkout has now, in a.txt、src/b <c>.js. Nothing was changed. The branch has to take in the checkout first: ask the manager to bring it up to date, then land again."), CLASHES);
  assert.equal(whyNotTaken(400, "atrium/desk-kai-1 is not proven yet: its check failed (npm test). Land it anyway, or send it back"), "這個分支還沒通過驗證（its check failed (npm test)）。可以按「照樣合併」，或按「退回」。");
  assert.equal(whyNotTaken(400, "atrium/desk-kai-1 is with its team already (Nadia has it)"), "團隊已經在處理這個分支了（Nadia），好了這張卡會再有按鈕。");
  assert.equal(whyNotTaken(400, "atrium/desk-kai-1 is with its team already (a team has it)"), "團隊已經在處理這個分支了（負責的團隊），好了這張卡會再有按鈕。");
  assert.equal(whyNotTaken(400, "Kai still works on atrium/desk-kai-1: it can be deleted once they have left"), "Kai 還在用這個分支，等離開辦公室後才能刪除。");
  assert.equal(whyNotTaken(400, 'answer "resolve", "judge", "delete branch", or dismiss it'), "這張卡現在不能這樣做了。等清單更新，再照卡上的按鈕按。");
  assert.equal(whyNotTaken(400, "GitHub did not merge it: gh: To get started with GitHub CLI, please run: gh auth login"), "GitHub 沒有合併（gh: To get started with GitHub CLI, please run: gh auth login）。確認這台電腦的 gh 已經登入 GitHub，或到 GitHub 上看是什麼擋住，再按一次。");
  // What it quotes stays whole and is text.
  assert.equal(whyNotTaken(400, "this plan is out as a pull request (https://github.com/o/r/pull/7): merge it there"), "這個計畫已經開成 PR 了（https://github.com/o/r/pull/7），要在 GitHub 上合併。");
  assert.equal(whyNotTaken(400, "the branch is pushed, but the pull request could not be opened: gh: <not> logged in"), "分支已經推送了，但 PR 沒有開成（gh: <not> logged in）。確認這台電腦的 gh 已經登入 GitHub，再按一次。");
  assert.equal(whyNotTaken(400, "the plan's branch atrium/plan-1 conflicts with the checkout of /p/shop in a.txt, b/c.js: resolve the conflicts first"), "計畫的分支和你的專案資料夾衝突（a.txt, b/c.js），要先解衝突。");
  // Said in Chinese by the office (a guard's reason), or not known here: quoted, with that it can be pressed again.
  assert.equal(whyNotTaken(400, "關卡通過之後分支又多了提交，要先重跑關卡。"), "辦公室沒有收下（關卡通過之後分支又多了提交，要先重跑關卡。）。可以再按一次。");
  assert.equal(whyNotTaken(500, "boom"), "辦公室沒有收下（boom）。可以再按一次。");
  // A megabyte of it: cut, at once.
  const from = performance.now(), long = whyNotTaken(400, `no pull request: ${"x".repeat(1 << 20)}`);
  assert.ok(performance.now() - from < 200 && long.length < 400, `${long.length}`);
});

// ---- a branch of its own, outside a plan ----

const AT = "branch:/work/shop\natrium/desk-sora-11112222";
type Branch = { id: string; kind: "branch"; title: string; text: string; options: string[]; office: string; since: number; branch: { root: string; branch: string } };
/** A branch's card as the hub gives it (src/hub/needs.ts): its look is told from the answers it offers, and from its title where it offers none to decide by. */
const branch = (title: string, options: string[], text = "Sora 在計畫之外做的工作，在分支 atrium/desk-sora-11112222，有 1 個 commit 還不在 /work/shop 裡。"): Branch => ({ id: AT, kind: "branch", title, text, options, office: "Shop", since: NOW - 60_000, branch: { root: "/work/shop", branch: "atrium/desk-sora-11112222" } });
const PROOF = "Sora 在計畫之外做的工作，在分支 atrium/desk-sora-11112222，有 1 個 commit 還不在 /work/shop 裡。\n\n• 盤點腳本\n\n改到的檔案：stock.js\n\n檢查：office 在 1a2b3c4 上跑了 `npm test` → ✗ 沒過（exit 3）\n```\ntwo tests <b>failed</b>\n```\n\n按「退回」把上面的結果交給做的人修，修好會再檢查一次。確定要的話也可以「仍要合併」。";
const B_READY = () => branch("合併 Sora 的工作：盤點腳本", ["land", "recheck", "judge", "delete branch"]), B_OWNED = () => branch("合併 Sora 的工作：盤點腳本", ["land", "judge"]);
const B_FAILED = () => branch("沒通過：Sora 的工作：盤點腳本", ["send back", "land anyway", "recheck", "judge", "delete branch"], PROOF);
const B_VERIFYING = () => branch("驗證中：Sora 的工作：盤點腳本", ["land anyway", "judge", "delete branch"], PROOF.replace("→ ✗ 沒過（exit 3）", "…"));
const B_CLASH = () => branch("合併不了 Sora 的工作：盤點腳本", ["resolve", "judge", "delete branch"]);

test("a branch's buttons, by its look and by what the office offers: 合併, 照樣合併 and 刪除分支 are asked once more, 退回, 重新驗收, 請團隊判斷 and 解衝突 are sent at once; nothing the office does not offer; no box to write in", () => {
  const b = (label: string, send: string | null, more = {}) => ({ label, send, dismiss: false, danger: false, reason: false, own: false, twice: false, ...more });
  const skip = b("略過", null, { dismiss: true, sure: "留在分支上，這張卡收起來" }), judge = b("請團隊判斷", "judge"), again = b("重新驗收", "recheck"), del = b("刪除分支", "delete branch", { danger: true, twice: true, sure: "確定刪除這個分支？" });
  assert.deepEqual([B_READY(), B_OWNED(), B_FAILED(), B_VERIFYING(), B_CLASH()].map(shapeOf), ["branch-ready", "branch-ready", "branch-failed", "branch-verifying", "branch-clash"]);
  assert.deepEqual(actionsOf(B_READY()), [b("合併", "land", { twice: true, sure: "確定合併進你的專案資料夾？" }), again, judge, del, skip]);
  assert.deepEqual(actionsOf(B_OWNED()), [b("合併", "land", { twice: true, sure: "確定合併進你的專案資料夾？" }), judge, skip]);
  assert.deepEqual(actionsOf(B_FAILED()), [b("退回", "send back"), b("照樣合併", "land anyway", { twice: true, sure: "還沒通過，確定照樣合併？" }), again, judge, del, skip]);
  // Being verified, it only tells: landed without waiting, or noted. What else the office would take is not offered on a card that is not the user's to decide.
  assert.deepEqual(actionsOf(B_VERIFYING()), [b("照樣合併", "land anyway", { twice: true, sure: "還沒驗證完，確定照樣合併？" }), b("知道了", null, { dismiss: true })]);
  assert.deepEqual(actionsOf(B_CLASH()), [b("解衝突", "resolve"), judge, del, skip]);
  for (const n of [B_READY(), B_OWNED(), B_FAILED(), B_VERIFYING(), B_CLASH()]) {
    assert.deepEqual([gate(n), gated(n), actionsOf(n).some((a: { own: boolean; reason: boolean }) => a.own || a.reason)], [true, false, false], n.title);
    withoutGates(() => { assert.deepEqual([gate(n), actionsOf(n)], [false, []], `${n.title}, without gates`); });
  }
  // With its team, or verified with nothing to press: no gate, as D1 drew it.
  for (const n of [branch("解衝突中：Sora 的工作", []), branch("團隊判斷中：Sora 的工作", []), branch("驗證中：Sora 的工作：x", ["judge"])]) assert.deepEqual([gate(n), gated(n), actionsOf(n)], [false, false, []], n.title);
});

test("a branch drawn: what the office ran and what came of it is in sight on one that did not pass and one being verified, as text; a clash too; one to land is folded as any card; 刪除分支 looks dangerous; without gates, to the letter, D1's cards", () => {
  const store = new NeedStore(win());
  const ready = drawn(B_READY(), store), failed = drawn(B_FAILED(), store), verifying = drawn(B_VERIFYING(), store), clash = drawn(B_CLASH(), store);
  assert.deepEqual([pressable(ready), pressable(failed), pressable(verifying), pressable(clash)], [["合併", "重新驗收", "請團隊判斷", "刪除分支", "略過"], ["退回", "照樣合併", "重新驗收", "請團隊判斷", "刪除分支", "略過"], ["照樣合併", "知道了"], ["解衝突", "請團隊判斷", "刪除分支", "略過"]]);
  assert.ok(ready.endsWith('<div class="need-acts" role="group" aria-label="這張卡可以做的事"><button type="button" class="btn">合併</button><button type="button" class="btn">重新驗收</button><button type="button" class="btn">請團隊判斷</button><button type="button" class="btn danger">刪除分支</button><button type="button" class="btn">略過</button></div></article>'), ready.slice(-600));
  // The proof: all of the card's words from the start (収起 to fold them), what would be markup as text. The line on what to answer in the office's own words stays as it names the buttons.
  for (const page of [failed, verifying]) {
    assert.match(page, /<div class="need-text">[^<]*檢查：office 在 1a2b3c4 上跑了 `npm test`[^<]*two tests &lt;b&gt;failed&lt;\/b&gt;[^<]*<\/div><button type="button" class="btn sm need-more" aria-expanded="true">收起<\/button>/);
  }
  assert.match(failed, /→ ✗ 沒過（exit 3）/);
  assert.deepEqual([failed.includes("need-note"), failed.includes("<textarea"), verifying.includes('class="need n-tell"'), failed.includes('class="need n-decide"')], [false, false, true, true]);
  // The same words on a branch that passed are folded, as any card's.
  assert.match(drawn(branch("合併 Sora 的工作：盤點腳本", ["land", "judge"], PROOF), store), /aria-expanded="false">看全部<\/button>/);
  // Only read: nothing to press but the fold.
  for (const n of [B_READY(), B_FAILED(), B_VERIFYING(), B_CLASH()]) assert.deepEqual(pressable(drawn(n)), [], n.title);
  // Without gates: D1's line for the three that are the user's to decide, nothing to press on the one that tells, all folded.
  withoutGates(() => {
    for (const n of [B_READY(), B_FAILED(), B_CLASH()]) {
      const before = drawn(n, store);
      assert.ok(before.endsWith(`${D1_NOTE}</article>`), before.slice(-300));
      assert.deepEqual(pressable(before), ["到舊畫面處理"]);
      assert.doesNotMatch(before, /need-rule|need-acts|aria-expanded="true"/);
    }
    const told = drawn(B_VERIFYING(), store);
    assert.deepEqual(pressable(told), []);
    assert.doesNotMatch(told, /need-acts|need-note|aria-expanded="true"/);
  });
});

test("刪除分支: the first press only asks, with what the office keeps of it said beside; 先不要 puts the card back and nothing was sent; the second press sends delete branch once; 照樣合併 asks in the words of why; 退回 is sent at the one press with nothing to write", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; }), w = win(async () => { await held; return { status: 200, body: { ok: true } }; }), store = new NeedStore(w), n = B_FAILED();
  const del = act(n, "刪除分支"), anyway = act(n, "照樣合併");
  assert.equal(store.press(n, del), undefined);
  assert.deepEqual([w.sent.length, store.of(n.id).ask], [0, "刪除分支"]);
  const asked = drawn(n, store);
  assert.ok(asked.endsWith('<div class="need-acts" role="group" aria-label="確認刪除分支"><button type="button" class="btn">先不要</button><button type="button" class="btn primary danger">確定刪除這個分支？</button></div><p class="need-rule" role="note">刪掉之後，辦公室會記著這個分支指到哪裡，要的話還救得回來。</p></article>'), asked.slice(-400));
  store.cancel(n.id);
  assert.deepEqual([pressable(drawn(n, store)), w.sent.length], [["退回", "照樣合併", "重新驗收", "請團隊判斷", "刪除分支", "略過"], 0]);
  assert.doesNotMatch(drawn(n, store), /救得回來/);
  // 照樣合併: its own question, and no word about deleting beside it.
  store.press(n, anyway);
  const sure = drawn(n, store);
  assert.ok(sure.endsWith('<div class="need-acts" role="group" aria-label="確認照樣合併"><button type="button" class="btn">先不要</button><button type="button" class="btn primary">還沒通過，確定照樣合併？</button></div></article>'), sure.slice(-300));
  // From one question to the other: nothing is sent by it.
  store.press(n, del);
  assert.deepEqual([store.of(n.id).ask, w.sent.length], ["刪除分支", 0]);
  const going = store.press(n, del);
  for (const a of [del, del, anyway, act(n, "退回"), act(n, "略過")]) assert.equal(store.press(n, a), undefined);
  assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: AT, text: "delete branch" } }]);
  release();
  await going;
  assert.equal(w.sent.length, 1);

  // The ones sent at once: one request each, whatever is pressed while it is on its way, and no box.
  for (const [label, send] of [["退回", "send back"], ["重新驗收", "recheck"], ["請團隊判斷", "judge"]] as const) {
    let go!: () => void;
    const wait = new Promise<void>((r) => { go = r; }), w2 = win(async () => { await wait; return { status: 200, body: { ok: true } }; }), s2 = new NeedStore(w2), m = B_FAILED();
    const sending = s2.press(m, act(m, label));
    assert.ok(sending instanceof Promise, label);
    assert.deepEqual([s2.of(m.id).open, drawn(m, s2).includes("<textarea")], [null, false], label);
    s2.press(m, act(m, label)); s2.press(m, act(m, "刪除分支"));
    go();
    await sending;
    assert.deepEqual(w2.sent, [{ path: "/api/needs/answer", body: { id: AT, text: send } }], label);
  }
  // Being verified: 照樣合併 asks in its own words; 知道了 puts the card aside at once (nothing is decided by it).
  const w3 = win(), s3 = new NeedStore(w3), v = B_VERIFYING();
  s3.press(v, act(v, "照樣合併"));
  assert.ok(drawn(v, s3).endsWith('<button type="button" class="btn">先不要</button><button type="button" class="btn primary">還沒驗證完，確定照樣合併？</button></div></article>'));
  await s3.press(v, act(v, "照樣合併"));
  const w4 = win(), s4 = new NeedStore(w4), v2 = B_VERIFYING();
  await s4.press(v2, act(v2, "知道了"));
  assert.deepEqual([w3.sent, w4.sent], [[{ path: "/api/needs/answer", body: { id: AT, text: "land anyway" } }], [{ path: "/api/needs/dismiss", body: { id: AT } }]]);
});

test("a branch the office does not land because the folder clashes with it: the card says which files and that nothing was changed, in Chinese, and the list is read again; dealt with elsewhere, it says so", async () => {
  const refusal = "無法合併 atrium/desk-sora-11112222：與目前 checkout 衝突的檔案：b.txt。未更動任何內容。請先將目前 checkout 整合進分支並解決衝突，再重新合併。";
  const w = win(() => ({ status: 400, body: { error: refusal } })), store = new NeedStore(w), n = B_READY();
  let reread = 0;
  store.reread = () => { reread++; };
  store.press(n, act(n, "合併"));
  await store.press(n, act(n, "合併"));
  const said = "合併不了：它和你的專案資料夾現在的內容衝突（b.txt）。什麼都沒有改。要先解衝突，再合併。";
  assert.deepEqual([store.of(n.id).why, reread, w.sent.length], [said, 1, 1]);
  assert.ok(drawn(n, store).includes(`<div class="need-say bad" role="alert">${said}</div><div class="need-acts" role="group" aria-label="這張卡可以做的事">`));
  const w2 = win(() => ({ status: 400, body: { error: "that no longer waits for an answer" } })), s2 = new NeedStore(w2), m = B_CLASH();
  await s2.press(m, act(m, "解衝突"));
  const page = drawn(m, s2);
  assert.ok(page.endsWith(`<div class="need-say bad" role="alert">${GONE}</div></article>`), page.slice(-200));
  assert.deepEqual([pressable(page), s2.press(m, act(m, "請團隊判斷")), w2.sent.length], [[], undefined, 1]);
});

test("a branch's name and its commit's title with angle brackets, a new line and a long word with no space: drawn as written, and the card's address is its id there and back", async () => {
  const { linkOf, idOf } = await import("../src/hub/web/need-model.js") as any;
  const name = `atrium/<b id=hit>desk</b>-${"x".repeat(300)}`, id = `branch:/work/<i>shop</i>\n${name}`, subject = `<img src=x onerror="window.hit=1"> ${"長".repeat(200)}`;
  const n = { ...branch(`合併不了 Sora 的工作：${subject}\n第二行`, ["resolve", "judge", "delete branch"], `Sora 在計畫之外做的工作，在分支 ${name}，有 1 個 commit。\n\n• ${subject}`), id, branch: { root: "/work/<i>shop</i>", branch: name } };
  const store = new NeedStore(win()), page = drawn(n, store);
  assert.doesNotMatch(page, /<b id=hit>|<img|<i>shop/);
  assert.ok(page.includes(esc(`• ${subject}`).slice(0, 60)) && page.includes("&lt;b id=hit&gt;desk&lt;/b&gt;"));
  // The title is one line.
  assert.match(page, /<h3 class="need-title">合併不了 Sora 的工作：&lt;img src=x onerror=&quot;window.hit=1&quot;&gt; [^\n<]*<\/h3>/);
  const link = linkOf(id);
  assert.ok(link.startsWith("#needs/branch%3A%2Fwork%2F%3Ci%3Eshop%3C%2Fi%3E%0Aatrium%2F%3Cb%20id%3Dhit%3E"), link.slice(0, 120));
  assert.ok(page.includes(`href="${esc(link)}"`));
  assert.equal(decodeURIComponent(link.slice("#needs/".length)), id);
  assert.equal(idOf(link), id);
});

// ---- a plan out as a pull request ----

const PR_AT = "https://github.com/acme/shop/pull/7";
type Pr = { id: string; kind: "pr"; title: string; text: string; options: string[]; office: string; since: number; review?: string };
/** A pull request's card as the hub gives it (src/hub/needs.ts prCard): the address is a line of its words. */
const prReady = (url = PR_AT): Pr => ({ id: `pr:${PLAN}:ready`, kind: "pr", title: "合併 PR：每週盤點", text: `Atrium：「每週盤點」的 PR 準備好了。\n${url}\n檢查：通過。審查：已核准。可以乾淨合併。\n回答 "merge" 在 GitHub 上合併，或自己到那邊合併。`, options: ["merge"], office: "Shop", since: NOW - 60_000, review: `/review/${PLAN}` });
const prStuck = (url = PR_AT): Pr => ({ id: `pr:${PLAN}:stuck:2`, kind: "pr", title: "PR 需要你：每週盤點", text: `Atrium：「每週盤點」的 PR 沒辦法自己走完。\n${url}\n檢查修了 2 次還是沒過：lint <b>failed</b>\n檢查：failing。審查：changes requested。它和基底分支有衝突。\n到 GitHub 上看，或從審閱頁把項目退回並說明要怎麼做。`, options: [], office: "Shop", since: NOW - 60_000, review: `/review/${PLAN}` });
const GH = `<a class="btn" href="${PR_AT}" target="_blank" rel="noopener noreferrer">開 GitHub</a>`;

test("where a pull request is on GitHub: the first thing in the card's words that begins with https://github.com/, to the next space; nothing else is taken for it", () => {
  assert.equal(prUrlOf(prReady()), PR_AT);
  assert.equal(prUrlOf(prStuck()), PR_AT);
  const of = (text: unknown) => prUrlOf({ kind: "pr", text });
  assert.equal(of(`看這裡 ${PR_AT} 然後 https://github.com/other/x/pull/9`), PR_AT, "the first of two");
  assert.equal(of(`\t${PR_AT}\n`), PR_AT);
  assert.equal(of("https://github.com/acme/shop/pull/7?x=<b>&y=\"1\""), "https://github.com/acme/shop/pull/7?x=<b>&y=\"1\"", "to the space, as written");
  // Another way of addressing, another site, something before it, a name before an @, a port, or nothing: no address.
  for (const text of [
    "javascript:alert(1)", "javascript://github.com/%0aalert(1)", "JaVaScRiPt:alert(1) https://evil.example/pull/7", "data:text/html,<script>alert(1)</script>",
    "http://github.com/acme/shop/pull/7", "https://evil.example/acme/shop/pull/7", "https://github.com.evil.example/acme/pull/7", "https://github.com@evil.example/pull/7", "https://github.com:8443/acme/pull/7",
    "https://evil.example/?next=https://github.com/acme/shop/pull/7", "xhttps://github.com/acme/shop/pull/7", "//github.com/acme/shop/pull/7", "github.com/acme/shop/pull/7", "https://GITHUB.com/acme/shop/pull/7",
    "https://github.com", "https://github.com/", `https://github.com/${"a".repeat(500)}`, "沒有網址", "", undefined, null, 7, {},
  ]) assert.equal(of(text), null, String(text));
  // A megabyte of words: looked through at once.
  const from = performance.now();
  assert.equal(of(`${"x ".repeat(1 << 19)}${PR_AT}`), null, "only the beginning of the words is looked through");
  assert.ok(performance.now() - from < 200);
});

test("a pull request's buttons and links: one that can be merged has 在 GitHub 合併 (asked once more), 開 GitHub, 看證明和改動 and 略過; one that is stuck has no button that answers and no box, only the two links, where it is dealt with said in sight, and 略過; without an address of GitHub's there is no 開 GitHub; without gates, D1's cards", () => {
  const b = (label: string, send: string | null, more = {}) => ({ label, send, dismiss: false, danger: false, reason: false, own: false, twice: false, ...more });
  const skip = b("略過", null, { dismiss: true, sure: "PR 留在 GitHub 上，這張卡收起來" });
  assert.deepEqual([shapeOf(prReady()), shapeOf(prStuck())], ["pr-ready", "pr-stuck"]);
  assert.deepEqual(actionsOf(prReady()), [b("在 GitHub 合併", "merge", { twice: true, sure: "確定在 GitHub 上合併這個 PR？" }), skip]);
  assert.deepEqual(actionsOf(prStuck()), [skip]);
  const store = new NeedStore(win()), ready = drawn(prReady(), store), stuck = drawn(prStuck(), store);
  assert.deepEqual([pressable(ready), pressable(stuck)], [["在 GitHub 合併", "開 GitHub", "看證明和改動", "略過"], ["開 GitHub", "看證明和改動", "略過"]]);
  assert.ok(ready.endsWith(`<div class="need-acts" role="group" aria-label="這張卡可以做的事"><button type="button" class="btn">在 GitHub 合併</button>${GH}${LINK}<button type="button" class="btn">略過</button></div></article>`), ready.slice(-600));
  // Stuck: why is in its words, whole from the start and as text; the note; no box.
  assert.ok(stuck.includes(`<div class="need-text">${esc(prStuck().text)}</div><button type="button" class="btn sm need-more" aria-expanded="true">收起</button><p class="need-rule" role="note">到 GitHub 上看，或從審查頁把項目退回。</p><div class="need-acts" role="group" aria-label="這張卡可以做的事">${GH}${LINK}<button type="button" class="btn">略過</button></div>`), stuck.slice(-900));
  assert.deepEqual([stuck.includes("<textarea"), stuck.includes("need-note"), ready.includes('role="note"'), stuck.match(/role="note"/g)?.length], [false, false, false, 1]);
  assert.deepEqual([titleOf(prReady()), titleOf(prStuck())], ["PR 可以合併：每週盤點", "PR 卡住，要你看：每週盤點"]);
  // No address that is GitHub's: no such button; the rest as it is.
  for (const url of ["javascript:alert(1)", "https://evil.example/acme/shop/pull/7", "（還沒有網址）"]) {
    assert.deepEqual([pressable(drawn(prReady(url), store)), pressable(drawn(prStuck(url), store))], [["在 GitHub 合併", "看證明和改動", "略過"], ["看證明和改動", "略過"]], url);
    assert.doesNotMatch(drawn(prReady(url), store) + drawn(prStuck(url), store), /開 GitHub|href="javascript|href="https:\/\/evil/);
  }
  // No review either: the stuck one can only be put aside.
  assert.deepEqual(pressable(drawn({ ...prStuck("x"), review: undefined }, store)), ["略過"]);
  // Only read: nothing to press.
  for (const n of [prReady(), prStuck()]) assert.deepEqual(pressable(drawn(n)), [], n.title);
  // Every kind that lets something through is here: none says it is decided on the old page. Without gates each of the four kinds does, to the letter.
  const four = [READY(), OUTDATED(), CLASH(), B_READY(), B_FAILED(), B_CLASH(), prReady(), prStuck(), refused("1", [CURL]), refused("2", [])];
  for (const n of four) {
    assert.equal(gated(n), false);
    assert.doesNotMatch(drawn(n, store), /合併和放行還沒搬到新畫面|到舊畫面處理/);
    withoutGates(() => {
      const before = drawn(n, store);
      assert.ok(before.endsWith(`${D1_NOTE}</article>`), before.slice(-300));
      assert.deepEqual(pressable(before), ["到舊畫面處理"]);
      assert.doesNotMatch(before, /need-rule|need-acts|aria-expanded="true"|開 GitHub|看證明和改動/);
    });
  }
});

test("在 GitHub 合併: the first press asks, beside 先不要; the second sends merge, once, whatever is pressed while it is on its way; what GitHub or the office does not take is said in Chinese and the list is read again; 略過 says the pull request stays", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; }), w = win(async () => { await held; return { status: 200, body: { ok: true } }; }), store = new NeedStore(w), n = prReady();
  const merge = act(n, "在 GitHub 合併");
  assert.equal(store.press(n, merge), undefined);
  assert.deepEqual([w.sent.length, store.of(n.id).ask], [0, "在 GitHub 合併"]);
  const asked = drawn(n, store);
  assert.ok(asked.endsWith('<div class="need-acts" role="group" aria-label="確認在 GitHub 合併"><button type="button" class="btn">先不要</button><button type="button" class="btn primary">確定在 GitHub 上合併這個 PR？</button></div></article>'), asked.slice(-300));
  store.cancel(n.id);
  assert.deepEqual([pressable(drawn(n, store)), w.sent.length], [["在 GitHub 合併", "開 GitHub", "看證明和改動", "略過"], 0]);
  store.press(n, merge);
  const going = store.press(n, merge);
  for (const a of [merge, merge, act(n, "略過")]) assert.equal(store.press(n, a), undefined);
  assert.deepEqual(w.sent, [{ path: "/api/needs/answer", body: { id: n.id, text: "merge" } }]);
  // While it is on its way the links still lead where they lead; the buttons do not answer.
  assert.deepEqual(pressable(drawn(n, store)), ["(在 GitHub 合併)", "開 GitHub", "看證明和改動", "(略過)"]);
  release();
  await going;
  assert.equal(w.sent.length, 1);

  for (const [error, said] of [
    ["GitHub did not merge it: gh: not logged in", "GitHub 沒有合併（gh: not logged in）。確認這台電腦的 gh 已經登入 GitHub，或到 GitHub 上看是什麼擋住，再按一次。"],
    ["this plan has no open pull request", "這個計畫現在沒有開著的 PR，這張卡等一下就會消失。"],
  ]) {
    const w2 = win(() => ({ status: 400, body: { error } })), s2 = new NeedStore(w2), m = prReady();
    let reread = 0;
    s2.reread = () => { reread++; };
    s2.press(m, act(m, "在 GitHub 合併"));
    await s2.press(m, act(m, "在 GitHub 合併"));
    assert.deepEqual([s2.of(m.id).why, reread, w2.sent.length], [said, 1, 1]);
    assert.ok(drawn(m, s2).includes(`<div class="need-say bad" role="alert">${esc(said)}</div><div class="need-acts" role="group" aria-label="這張卡可以做的事">`));
  }
  // 略過, on the stuck one: asked with what it means, then put aside.
  const w3 = win(), s3 = new NeedStore(w3), k = prStuck();
  s3.press(k, act(k, "略過"));
  assert.ok(drawn(k, s3).endsWith('<div class="need-acts" role="group" aria-label="確認略過"><button type="button" class="btn">取消</button><button type="button" class="btn primary">PR 留在 GitHub 上，這張卡收起來</button></div></article>'));
  await s3.press(k, act(k, "略過"));
  assert.deepEqual(w3.sent, [{ path: "/api/needs/dismiss", body: { id: k.id } }]);
});
