// The cards that let something through, where their buttons are on the new page: a refused command's
// (src/hub/web/need-gates.js, with need-model.js's buttons and need-store.js's presses). In node: what
// each says in sight and what a press sends. In a real browser against a real hub: test/e2e-needs.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "./vendor/react-dom-server.js";
import { html } from "../src/hub/web/lib.js";
import { NeedCard } from "../src/hub/web/need-card.js";
import { CANNOT, INSTEAD, NO_RULE_WHY, NOTHING_NARROWER, NOT_ENOUGH, RULE_BOX, refusedSays } from "../src/hub/web/need-gates.js";
import { HERE, actionsOf, gated, rulesOf } from "../src/hub/web/need-model.js";
import { GONE, NO_RULE, NeedStore, UNTOUCHED, isGone, notARule, whyNotTaken, DRAFT_KEY } from "../src/hub/web/need-store.js";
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
  assert.deepEqual(HERE, ["refused"]);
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
