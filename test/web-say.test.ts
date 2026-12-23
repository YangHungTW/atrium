// What the user says to one person on /app2 (src/hub/web/say-store.js), with a window of the test's
// own: what is sent to the hub and when nothing is, what became of each thing said (being sent, taken,
// in the conversation, not sent and why, late), that nothing is sent twice by itself, and the draft.
// Then the box itself and the rows of what waits, drawn in node from the very files the page is served
// (src/hub/web/say.js, in talk.js's panel): its names (the old page's), why it cannot be used and what
// to do right above it, that its content is not React's, what stands in its place when it broke, the
// panel as it was without "say" in MOVED, and the numbers of a phone's keyboard (keyboard.js).
// No browser here: typing, Enter and the keyboard itself are test/e2e-say.test.ts's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "./vendor/react-dom-server.js";
import { html } from "../src/hub/web/lib.js";
import { TalkView } from "../src/hub/web/talk.js";
import { NO_TALK } from "../src/hub/web/talk-store.js";
import { SayBox, SayBroke, SaidRows, whyNoSay, seeText } from "../src/hub/web/say.js";
import { keyboardOf, KEYBOARD_MIN } from "../src/hub/web/keyboard.js";
import { MOVED, PARTS } from "../src/hub/web/place.js";
import { SayStore, SAY_MAX, LATE, SAID_STATE, NOTHING_SAID, same, whyNotSaid, ofTurns } from "../src/hub/web/say-store.js";
import { TalkStore } from "../src/hub/web/talk-store.js";

type Answer = { status: number; body?: unknown } | Error;
/** A window: fetch answers what `answer` says (an Error is thrown), every call is kept; sessionStorage is a Map (or throws). */
function fakeWin(answer: (path: string, init?: any) => Answer, opts: { noStorage?: boolean } = {}) {
  const calls: { path: string; init: any }[] = [], kept = new Map<string, string>();
  const no = () => { throw new Error("storage is off"); };
  return {
    calls, kept,
    fetch: async (path: string, init?: any) => {
      calls.push({ path, init });
      const a = answer(path, init);
      if (a instanceof Error) throw a;
      return { status: a.status, ok: a.status >= 200 && a.status < 300, json: async () => a.body ?? {} };
    },
    sessionStorage: opts.noStorage ? { getItem: no, setItem: no, removeItem: no } : { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
  };
}
const ok = () => ({ status: 200, body: {} });
const you = (id: string, text: string) => ({ id, kind: "you", text, at: 1 });
const states = (s: SayStore) => s.now.rows.map((r: any) => r.state);

test("say: sent once to POST /api/say as { employeeId, text }, trimmed; the states are sending, taken, then in the conversation", async () => {
  const win = fakeWin(ok), store = new SayStore(win, "sora", { name: "Sora" });
  const seen: string[][] = [];
  store.subscribe(() => seen.push(states(store)));
  assert.equal(store.now, NOTHING_SAID);
  const sent = store.send("  先跑測試\n再回報  ", ["a"]);
  assert.equal(sent.ok, true);
  assert.deepEqual(states(store), ["sending"]);
  assert.equal(store.now.rows[0].text, "先跑測試\n再回報");
  await sent.done;
  assert.deepEqual(states(store), ["held"]);
  assert.equal(win.calls.length, 1);
  assert.equal(win.calls[0].path, "/api/say");
  assert.equal(win.calls[0].init.method, "POST");
  assert.equal(win.calls[0].init.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(win.calls[0].init.body), { employeeId: "sora", text: "先跑測試\n再回報" });
  // What was there before it was sent is not it, the same words or not.
  assert.deepEqual(store.settle([you("a", "先跑測試\n再回報")]), []);
  assert.deepEqual(states(store), ["held"]);
  // What came after, with its white space kept another way, is.
  assert.deepEqual(store.settle([you("a", "先跑測試\n再回報"), { id: "b", kind: "said", text: "先跑測試 再回報" }, you("c", "先跑測試  再回報\n")]), [{ key: sent.key, id: "c" }]);
  assert.deepEqual(states(store), []);
  assert.deepEqual(seen, [["sending"], ["held"], []]);
  assert.deepEqual([SAID_STATE.sending, SAID_STATE.held, SAID_STATE.there], ["送出中…", "辦公室收下了，還沒進對話", "已在對話裡"]);
  assert.equal(win.calls.length, 1, "nothing more was asked of the hub");
  assert.ok(Object.isFrozen(store.now) && Object.isFrozen(store.now.rows));
});

test("say: nothing written, or only white space, is not sent; over 20,000 characters is not sent and says so", () => {
  const win = fakeWin(ok), store = new SayStore(win, "sora");
  for (const t of ["", "   ", "\n\n", " \t\n ", undefined, null]) assert.deepEqual(store.send(t as any), { ok: false, why: "" });
  const long = store.send("字".repeat(SAY_MAX + 1));
  assert.equal(long.ok, false);
  assert.match(long.why!, /20,000/);
  assert.match(long.why!, /20,001/);
  assert.equal(win.calls.length, 0);
  assert.deepEqual(store.now.rows, []);
  assert.equal(store.draft(), "", "what was not sent is not made the draft by the store: it is still in the box");
  assert.equal(store.send("字".repeat(SAY_MAX)).ok, true);
  assert.equal(win.calls.length, 1);
});

test("say: the same words said twice, and one of them arrives: one row leaves, the other waits for an item of its own", async () => {
  const win = fakeWin(ok), store = new SayStore(win, "sora");
  const a = store.send("好", []), b = store.send("好", []);
  await Promise.all([a.done, b.done]);
  assert.deepEqual(store.settle([you("x", "好")]), [{ key: a.key, id: "x" }]);
  assert.deepEqual(store.now.rows.map((r: any) => r.key), [b.key]);
  assert.deepEqual(store.settle([you("x", "好")]), [], "the item that answered the first does not answer the second");
  assert.deepEqual(store.settle([you("x", "好"), you("y", "好")]), [{ key: b.key, id: "y" }]);
  assert.deepEqual(store.now.rows, []);
});

test("say: refused (401, 400 of each kind known, one unknown, 413) and no hub: not sent, why in Chinese, the words kept, sent again only when asked", async () => {
  const cases: [Answer, RegExp, boolean][] = [
    [{ status: 401, body: { error: "sign in first" } }, /這個瀏覽器還沒有登入，所以沒有送出。先登入，再按「重送」。/, true],
    [{ status: 400, body: { error: "Sora is changing models right now: try again in a moment" } }, /Sora 正在換模型，沒有送出/, false],
    [{ status: 400, body: { error: "unknown employee sora" } }, /Sora 已經不在辦公室/, false],
    [{ status: 400, body: { error: "Sora is still busy with its turn before" } }, /Sora 上一輪一直沒有結束/, false],
    [{ status: 400, body: { error: "something new" } }, /辦公室沒有收下（something new）/, false],
    [{ status: 500 }, /辦公室沒有收下（回了 500）/, false],
    [{ status: 413, body: { error: "request body exceeds 1 MB" } }, /太長了/, false],
    [new TypeError("fetch failed"), /連不到 Atrium，沒有送出/, false],
  ];
  for (const [answer, why, signIn] of cases) {
    let next: Answer = answer;
    const win = fakeWin(() => next), store = new SayStore(win, "sora", { name: "Sora" });
    const sent = store.send("改一下標題", []);
    await sent.done;
    const row = store.now.rows[0];
    assert.equal(row.state, "failed");
    assert.match(row.why, why);
    assert.equal(row.signIn, signIn);
    assert.equal(row.text, "改一下標題");
    // Atrium is the program's name in the user's words (the glossary's), and the one word in Latin letters a reason may hold.
    assert.doesNotMatch(row.why.replace(/（.*）/, "").replaceAll("Atrium", ""), /[a-z]{4,}/, "the reason is not the hub's English");
    assert.equal(store.draft(), "改一下標題", "the draft is still there after a sending that failed");
    // Nothing is sent again by itself: not as time passes, not as the conversation is read.
    assert.deepEqual(store.settle([you("z", "改一下標題")]), []);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(win.calls.length, 1);
    assert.equal(store.now.rows[0].state, "failed");
    // Asked to: once more, the same words.
    next = ok();
    const again = store.resend(sent.key);
    assert.deepEqual(states(store), ["sending"]);
    await again;
    assert.equal(win.calls.length, 2);
    assert.deepEqual(JSON.parse(win.calls[1].init.body), { employeeId: "sora", text: "改一下標題" });
    assert.deepEqual(states(store), ["held"]);
    assert.equal(store.draft(), "", "taken: the draft goes");
    assert.equal(store.resend(sent.key), undefined, "what was taken is not sent again");
    assert.equal(win.calls.length, 2);
  }
});

test("say: what was not sent is taken back to be written on; a row that is not a failed one is not", async () => {
  let next: Answer = { status: 400, body: { error: "x" } };
  const win = fakeWin(() => next), store = new SayStore(win, "sora");
  const sent = store.send("第一句", []);
  await sent.done;
  store.keepDraft("寫到一半的第二句");
  assert.equal(store.takeBack(sent.key), "第一句");
  assert.deepEqual(store.now.rows, []);
  assert.equal(store.draft(), "第一句");
  assert.equal(store.takeBack(sent.key), undefined);
  next = ok();
  const held = store.send("第三句", []);
  await held.done;
  assert.equal(store.takeBack(held.key), undefined);
  assert.deepEqual(states(store), ["held"]);
  assert.equal(win.calls.length, 2);
});

test("say: the hub does not answer in time: it may have been taken, so it says so and the conversation is still watched", async () => {
  const win = fakeWin(() => Object.assign(new Error("timed out"), { name: "TimeoutError" })), store = new SayStore(win, "sora");
  const sent = store.send("在嗎", []);
  await sent.done;
  assert.equal(store.now.rows[0].state, "failed");
  assert.match(store.now.rows[0].why, /20 秒沒有回應，不確定有沒有送出/);
  assert.deepEqual(store.settle([you("n", "在嗎")]), [{ key: sent.key, id: "n" }]);
  assert.deepEqual(store.now.rows, []);
  assert.equal(win.calls.length, 1);
});

test("say: taken and not seen for a minute is late; it is never sent again by itself, still leaves when it arrives, and can be put away", async () => {
  let t = 1_000;
  const win = fakeWin(ok), store = new SayStore(win, "sora", { now: () => t });
  const a = store.send("慢慢來", []), b = store.send("第二則", []);
  await Promise.all([a.done, b.done]);
  t += LATE - 1; store.settle([]);
  assert.deepEqual(states(store), ["held", "held"]);
  const before = store.now;
  store.settle([]);
  assert.equal(store.now, before, "nothing changed: the same snapshot, nothing drawn again");
  t += 1; store.settle([]);
  assert.deepEqual(states(store), ["late", "late"]);
  assert.equal(SAID_STATE.late, "等了一分鐘，還沒在對話裡看到");
  t += 10 * LATE; store.settle([]);
  assert.equal(win.calls.length, 2, "one request a thing said, and none since");
  assert.equal(store.resend(a.key), undefined, "it may still be waiting its turn: not sent again");
  assert.equal(store.takeBack(a.key), undefined);
  assert.deepEqual(store.settle([you("late-1", "慢慢來")]), [{ key: a.key, id: "late-1" }]);
  store.forget(b.key);
  assert.deepEqual(store.now.rows, []);
  assert.equal(win.calls.length, 2);
});

test("say: the draft is one a person, kept while written, and a browser that keeps nothing loses it without breaking", async () => {
  const win = fakeWin(ok), sora = new SayStore(win, "sora"), mio = new SayStore(win, "mio");
  sora.keepDraft("給 Sora 的"); mio.keepDraft("給 Mio 的");
  assert.equal(sora.draft(), "給 Sora 的");
  assert.equal(mio.draft(), "給 Mio 的");
  assert.deepEqual([...win.kept.keys()].sort(), ["atrium.say.mio", "atrium.say.sora"]);
  assert.equal(new SayStore(win, "sora").draft(), "給 Sora 的", "a store made again (the page loaded again) has it");
  // Sent and taken while something else was written: what is being written stays.
  const sent = sora.send("給 Sora 的", []);
  sora.keepDraft("下一句");
  await sent.done;
  assert.equal(sora.draft(), "下一句");
  sora.keepDraft("");
  assert.equal(win.kept.has("atrium.say.sora"), false);
  assert.equal(mio.draft(), "給 Mio 的");

  const off = fakeWin(ok, { noStorage: true }), store = new SayStore(off, "sora");
  assert.equal(store.draft(), "");
  assert.doesNotThrow(() => store.keepDraft("x"));
  const s = store.send("沒有地方存也送得出去", []);
  await s.done;
  assert.deepEqual(states(store), ["held"]);
});

test("say: same() is by the words, not the white space; of long texts only what the hub gives of an item is compared", () => {
  assert.ok(same("a  b\n\nc", " a b c "));
  assert.ok(!same("a b c", "a b d"));
  assert.ok(!same("ab", "a b"));
  assert.ok(!same("", "x"));
  const long = "長".repeat(9_000);
  assert.ok(same(long, long.slice(0, 4_000)), "the hub cut the item at 4,000");
  assert.ok(!same(long, `${"長".repeat(3_999)}短`));
  assert.ok(!same(long, "長".repeat(10)), "a short text is not the beginning of a long one");
});

test("say: the summary's turns are read as a list: a thing said after the sending answers it, the hub's own id for each", async () => {
  const win = fakeWin(ok), store = new SayStore(win, "ren");
  const before = [{ kind: "you", at: 5, text: "嗨" }, { kind: "asked", at: 6, text: "嗨", from: "user" }];
  const sent = store.send("嗨", ofTurns(before).map((x) => x.id));
  await sent.done;
  assert.deepEqual(store.settle(ofTurns(before)), []);
  assert.deepEqual(store.settle(ofTurns([...before, { kind: "answer", at: 8, text: "嗨" }])), [], "what they answered is not what the user said");
  assert.deepEqual(store.settle(ofTurns([...before, { kind: "you", at: 9, text: "嗨" }])), [{ key: sent.key, id: "turn you 9" }]);
  assert.deepEqual(ofTurns(undefined), []);
});

test("say: whyNotSaid without a reason from the hub still says what it answered", () => {
  assert.equal(whyNotSaid(502, undefined, "Sora"), "辦公室沒有收下（回了 502）。可以按「重送」。");
});

test("say: 1 MB with no white space is compared within a second, against many items, and what else is asked of the hub goes on", async () => {
  const big = "x".repeat(1024 * 1024);
  const t0 = performance.now();
  assert.ok(same(big, big));
  assert.ok(!same(big, `y${big}`));
  assert.ok(same(big, big.slice(0, 4_000)));
  // The store itself never holds that much (20,000 at most): its rows are compared with items that long.
  const win = fakeWin((path) => (path === "/api/say" ? ok() : { status: 200, body: { source: "claude", cursor: "c", items: [], more: false } }));
  const store = new SayStore(win, "sora");
  const sent = store.send("x".repeat(SAY_MAX), []);
  await sent.done;
  const items = Array.from({ length: 200 }, (_, i) => you(`i${i}`, i === 199 ? "x".repeat(SAY_MAX) : `${big}${i}`.slice(i % 2 ? 0 : 1)));
  const reading = new TalkStore(win as any, "sora").load();
  const there = store.settle(items);
  const ms = performance.now() - t0;
  await reading;
  assert.ok(ms < 1000, `took ${Math.round(ms)} ms`);
  assert.equal(there.length, 1);
  assert.ok(win.calls.some((c) => c.path === "/api/person/sora/talk"), "the conversation was read meanwhile");
});

const sora = { id: "sora", name: "Sora", platform: "claude", state: "idle" };
const markup = (what: unknown) => renderToStaticMarkup(what as any);
const view = (talk: object, person: object = sora, say?: object) => markup(html`<${TalkView} person=${person} talk=${{ ...NO_TALK, ...talk }} say=${say} />`);
const ROW = '<div class="say-row"><textarea rows="1" placeholder="對 Sora 說…" aria-label="對 Sora 說…"></textarea><button type="button" class="btn sm">說</button></div>';
const OFF = '<div class="say-row"><textarea rows="1" placeholder="對 Sora 說…" aria-label="對 Sora 說…" disabled=""></textarea><button type="button" class="btn sm" disabled="">說</button></div>';
const SAY = '<div class="say" role="group" aria-label="對 Sora 說話">';
const read = { source: "claude", items: [{ id: "a.0", at: 1, kind: "said", text: "好" }] };

test("the box: under the conversation, named as on the old page (對 Sora 說…, 說); its content is not React's; nothing says to go to the old page to answer", () => {
  assert.ok(MOVED.includes("say"));
  assert.equal(PARTS.say, "對一個人說話");
  for (const [talk, person] of [[read, sora], [read, { ...sora, state: "working" }], [read, { ...sora, state: "waiting" }], [{}, sora], [{ source: "none", why: "platform", summary: { turns: [], more: false } }, { ...sora, platform: "codex" }], [{ ...read, error: "連不到 Atrium" }, sora]] as const) {
    const page = view(talk, person);
    assert.ok(page.endsWith(`${SAY}${ROW}</div>`), JSON.stringify(talk));
    assert.doesNotMatch(page, /還不能回話|請到舊畫面|talk-foot/);
  }
  // Not a controlled box: no value, no text of its own in the markup, whatever the draft is (it is put in once the box is on the page).
  const drafted = markup(html`<${SayBox} person=${sora} on=${{ draft: () => "寫到一半", send: () => ({ ok: true }) }} />`);
  assert.equal(drafted, `${SAY}${ROW}</div>`);
  assert.doesNotMatch(drafted, /value=|寫到一半/);
  const code = readFileSync(new URL("../src/hub/web/say.js", import.meta.url), "utf8");
  assert.doesNotMatch(code, /<textarea[^>]*\b(value|defaultValue|onChange)=/, "the textarea is given no value by React");
  assert.match(code, /import \{ enterToSend \} from "\.\.\/ui\/dom\.js";/, "Enter is the old page's own rule");
  assert.match(code, /enterToSend\(el, \(\) => doing\.current\(\), \{ touch: touchy \}\)/);
});

test("the box when nothing can be said: it cannot be used, and why and what to do stand right above it", () => {
  // With their terminal a view of the panel ("person" in MOVED): offline, the way to it is a button here, and the old page is not named. The other reasons are the same.
  assert.deepEqual(whyNoSay({ ...sora, state: "offline" }, read, true), { text: "Sora 離線中，現在送不進去。等 Sora 回到待命再說；急的話可以看 Sora 的終端機。", terminal: true });
  assert.equal(seeText("Sora"), "看 Sora 的終端機");
  for (const [talk, person] of [[{ ...read, signIn: true }, sora], [{ gone: true }, sora], [{ source: null, error: "x" }, sora], [read, sora]] as const) assert.deepEqual(whyNoSay(person, talk, true), whyNoSay(person, talk));
  assert.match(markup(html`<${SayBox} person=${{ ...sora, state: "offline" }} cannot=${whyNoSay({ ...sora, state: "offline" }, read, true)} on=${{ terminal() {} }} />`), /<div class="say-why" role="note">Sora 離線中，現在送不進去。等 Sora 回到待命再說；急的話可以看 Sora 的終端機。<button type="button" class="btn sm">看 Sora 的終端機<\/button><\/div>/);
  const cases: [object, object, string][] = [
    [{ ...read, signIn: true }, sora, '<div class="say-why" role="note">這個瀏覽器還沒有登入，所以不能說話。<a href="/login?next=%2Fapp2">去登入</a>登入後回到這一頁就可以說。</div>'],
    [{ gone: true }, sora, '<div class="say-why" role="note">Sora 已經不在辦公室，沒有人收得到。要找別人，關掉這一頁，在「工作中」點那個人。</div>'],
    [read, { ...sora, state: "offline" }, '<div class="say-why" role="note">Sora 離線中，現在送不進去。等 Sora 回到待命再說；急的話到舊畫面看 Sora 的終端機。</div>'],
    [{ error: "連不到 Atrium" }, sora, '<div class="say-why" role="note">連不到 Atrium，現在送不出去。連上後這裡會自己恢復，寫到一半的字會留著。</div>'],
  ];
  for (const [talk, person, why] of cases) {
    const page = view(talk, person);
    assert.ok(page.endsWith(`${SAY}${why}${OFF}</div>`), why);
  }
  assert.equal(new Set(cases.map(([talk, person]) => whyNoSay(person as any, { ...NO_TALK, ...talk } as any)!.text)).size, 4, "four reasons, each its own");
  // Someone at work, or waiting for the user, is spoken to all the same; so is one whose conversation the hub cannot read.
  for (const state of ["idle", "working", "waiting"]) assert.equal(whyNoSay({ ...sora, state }, { ...NO_TALK, ...read } as any), null, state);
  assert.equal(whyNoSay({ ...sora, platform: "codex" }, { ...NO_TALK, source: "none", why: "platform" } as any), null);
});

test("the box says why what was typed was not sent, and that something said was not sent when the reader may be far from it", () => {
  const box = (props: object) => markup(html`<${SayBox} person=${sora} ...${props} />`);
  assert.equal(box({ failed: 2 }), `${SAY}<div class="say-why bad" role="status">有 2 則沒送出，在對話最下面。<button type="button" class="btn sm">去看</button></div>${ROW}</div>`);
  assert.equal(box({ failed: 0 }), `${SAY}${ROW}</div>`);
  // In the panel: the count is of the rows that failed.
  const rows = [{ key: "said-1", text: "一", state: "failed", why: "連不到 Atrium，沒有送出。連上後按「重送」。" }, { key: "said-2", text: "二", state: "held" }];
  assert.match(view(read, sora, { rows }), /有 1 則沒送出，在對話最下面。/);
});

test("what was said and waits is at the end of the conversation, with what became of it; not sent has 重送 and 放回輸入框, and nothing else sends", () => {
  const rows = (list: object[], person: object = sora) => markup(html`<${SaidRows} rows=${list} person=${person} />`);
  // With their terminal a view of the panel ("person" in MOVED; talk.js gives `on.terminal` then): a button to it, and the old page is not named.
  assert.equal(markup(html`<${SaidRows} rows=${[{ key: "k", text: "先跑測試", state: "late" }]} person=${sora} on=${{ terminal() {} }} />`), '<article class="ti you pending s-late" aria-label="你剛說的"><div class="who"><b>你</b><span class="chip" role="status">等了一分鐘，還沒在對話裡看到</span></div><div class="tx">先跑測試</div><div class="said-more">可能還在排隊，沒有再送一次。可以看 Sora 的終端機。</div><div class="said-acts"><button type="button" class="btn sm">看 Sora 的終端機</button><button type="button" class="btn sm">清掉這一列</button></div></article>');
  const head = (state: string, bad = "") => `<article class="ti you pending s-${state}" aria-label="你剛說的"><div class="who"><b>你</b><span class="chip${bad}" role="status">`;
  assert.equal(rows([{ key: "k", text: "先跑測試", state: "sending" }]), `${head("sending")}送出中…</span></div><div class="tx">先跑測試</div></article>`);
  assert.equal(rows([{ key: "k", text: "先跑測試", state: "held" }]), `${head("held")}辦公室收下了，還沒進對話</span></div><div class="tx">先跑測試</div></article>`);
  assert.equal(rows([{ key: "k", text: "先跑測試", state: "held" }], { ...sora, state: "working" }), `${head("held")}辦公室收下了，還沒進對話</span></div><div class="tx">先跑測試</div><div class="said-more">Sora 正在忙，這一輪結束後才會讀到。</div></article>`);
  assert.equal(rows([{ key: "k", text: "先跑測試", state: "late" }]), `${head("late")}等了一分鐘，還沒在對話裡看到</span></div><div class="tx">先跑測試</div><div class="said-more">可能還在排隊，沒有再送一次。到舊畫面可以看 Sora 的終端機。</div><div class="said-acts"><a class="btn sm" href="/app1#board">開舊畫面的這一頁</a><button type="button" class="btn sm">清掉這一列</button></div></article>`);
  assert.equal(rows([{ key: "k", text: "先跑測試", state: "failed", why: "Sora 正在換模型，沒有送出。等一下再按「重送」。" }]), `${head("failed", " bad")}沒送出</span></div><div class="tx">先跑測試</div><div class="said-more" role="alert">Sora 正在換模型，沒有送出。等一下再按「重送」。</div><div class="said-acts"><button type="button" class="btn sm">重送</button><button type="button" class="btn sm">放回輸入框</button></div></article>`);
  assert.match(rows([{ key: "k", text: "x", state: "failed", why: "沒登入", signIn: true }]), /<div class="said-acts"><a class="btn sm" href="\/login\?next=%2Fapp2">去登入<\/a><button type="button" class="btn sm">重送<\/button>/);
  for (const state of ["sending", "held", "late"]) assert.doesNotMatch(rows([{ key: "k", text: "x", state }]), /重送|放回輸入框/, state);
  // A long one is not drawn whole while it waits.
  assert.match(rows([{ key: "k", text: "字".repeat(4_010), state: "held" }]), /<div class="tx">字{4000}…（還有 10 字）<\/div>/);
  assert.equal(rows([]), "");
  // In the panel they come after everything read, inside the conversation; and after the summary where there is no record.
  const page = view(read, sora, { rows: [{ key: "said-1", text: "先跑測試", state: "held" }] });
  assert.match(page, /<div class="tx">好<\/div><\/article><article class="ti you pending s-held" aria-label="你剛說的">.*<\/article><\/div><\/div><div class="say"/);
  const none = view({ source: "none", why: "platform", summary: { turns: [{ kind: "you", at: 1, text: "嗨" }], more: false } }, sora, { rows: [{ key: "said-1", text: "先跑測試", state: "held" }] });
  assert.match(none, /<div class="tx">嗨<\/div><\/article><article class="ti you pending s-held"/);
});

test("the box broke: what stands in its place says the conversation goes on, with the way to answer from the old page; it is in a boundary of its own", () => {
  assert.equal(markup(html`<${SayBroke} name="Sora" at="board" again=${() => {}} />`), '<div class="say say-broke" role="alert" aria-label="對 Sora 說話出錯"><span>輸入框出錯了，上面的對話不受影響。</span><a class="btn" href="/app1#board">開舊畫面回話</a><button type="button" class="btn">再試一次</button></div>');
  const talk = readFileSync(new URL("../src/hub/web/talk.js", import.meta.url), "utf8");
  assert.match(talk, /<\/div><\/div>\n\s*\$\{speaks \? html`<\$\{Boundary\} what=\$\{`\$\{name\} 的\$\{PARTS\.say\}`\} at=\$\{at\} instead=\$\{\(_, again\) => html`<\$\{SayBroke\} name=\$\{name\} at=\$\{at\} again=\$\{again\} \/>`\}>\s*<\$\{SayBox\} /, "the box alone is inside it: the list is outside");
  const boundary = readFileSync(new URL("../src/hub/web/boundary.js", import.meta.url), "utf8");
  assert.match(boundary, /return this\.props\.instead \? this\.props\.instead\(this\.state\.error, again\) : html`<\$\{Broke\} /);
});

test("without \"say\" in MOVED the panel is as it was: no box, one line that says where to answer, with the way there", () => {
  const FOOT = '<div class="talk-foot" role="note"><span>新畫面還不能回話。要對 Sora 說話，請到舊畫面。</span><a class="btn" href="/app1#board">開舊畫面的這一頁</a></div>';
  const LOG = '<div class="talk-box"><div class="talk" role="log" aria-label="Sora 的對話">';
  const at = MOVED.indexOf("say");
  MOVED.splice(at, 1);
  try {
    assert.equal(view({}), `${LOG}<div class="talk-note" role="status">讀取對話中…</div></div></div>${FOOT}`);
    for (const talk of [{}, { source: "claude" }, { source: "none", why: "platform" }, { signIn: true }]) {
      const page = view(talk, sora, { rows: [{ key: "said-1", text: "先跑測試", state: "held" }] });
      assert.ok(page.endsWith(FOOT));
      assert.doesNotMatch(page, /<textarea|<input|<form|pending/);
    }
  } finally { MOVED.splice(at, 0, "say"); }
  assert.ok(view({}).endsWith(`${SAY}${ROW}</div>`), "and with it, the box again");
  // What starts the page holds it to what can be seen only where there is a box to type in.
  assert.match(readFileSync(new URL("../src/hub/web/main.js", import.meta.url), "utf8"), /if \(MOVED\.includes\("say"\)\) trackKeyboard\(window, document\);/);
});

test("a phone's keyboard, in numbers: the page is held to what can be seen, and open is a box typed in on a small screen with the view clearly shorter", () => {
  assert.deepEqual(keyboardOf({ full: 844, height: 844, top: 0, small: true, typing: true }), { height: 844, top: 0, open: false });
  assert.deepEqual(keyboardOf({ full: 844, height: 480, top: 0, small: true, typing: true }), { height: 480, top: 0, open: true });
  assert.deepEqual(keyboardOf({ full: 844, height: 479.6, top: 120.4, small: true, typing: true }), { height: 480, top: 120, open: true }, "iOS pushed the page up: where the view starts is kept too");
  assert.equal(keyboardOf({ full: 844, height: 480, small: true, typing: false }).open, false, "nothing typed in: the view is short for another reason");
  assert.equal(keyboardOf({ full: 900, height: 480, small: false, typing: true }).open, false, "a wide screen has no keyboard of its own");
  assert.equal(keyboardOf({ full: 844, height: 844 - KEYBOARD_MIN, small: true, typing: true }).open, false, "the browser's own bar going is not a keyboard");
  assert.equal(keyboardOf({ full: 844, height: 844 - KEYBOARD_MIN - 1, small: true, typing: true }).open, true);
  // The page is placed by those numbers, and by the whole screen until they are known.
  const css = readFileSync(new URL("../src/hub/web/shell.css", import.meta.url), "utf8");
  assert.match(css, /\.page \{ position: fixed; left: 0; right: 0; top: var\(--vv-top, 0px\); height: var\(--vvh, 100%\);/);
  assert.match(css, /\.say textarea \{[^}]*font-size: 16px;/, "a phone does not zoom in on the box");
  assert.match(css, /\.kb-open \.col\.focus \{ top: 0; height: 100%;/);
});
