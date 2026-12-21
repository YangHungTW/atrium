// What the user says to one person on /app2 (src/hub/web/say-store.js), with a window of the test's
// own: what is sent to the hub and when nothing is, what became of each thing said (being sent, taken,
// in the conversation, not sent and why, late), that nothing is sent twice by itself, and the draft.
// No browser and nothing drawn here.
import { test } from "node:test";
import assert from "node:assert/strict";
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
  assert.deepEqual([SAID_STATE.sending, SAID_STATE.held, SAID_STATE.there], ["送出中…", "hub 收下了，還沒進對話", "已在對話裡"]);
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
    [{ status: 400, body: { error: "something new" } }, /hub 沒有收下（something new）/, false],
    [{ status: 500 }, /hub 沒有收下（回了 500）/, false],
    [{ status: 413, body: { error: "request body exceeds 1 MB" } }, /太長了/, false],
    [new TypeError("fetch failed"), /連不到 hub，沒有送出/, false],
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
    assert.doesNotMatch(row.why.replace(/（.*）/, ""), /[a-z]{4,}/, "the reason is not the hub's English");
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
  assert.equal(whyNotSaid(502, undefined, "Sora"), "hub 沒有收下（回了 502）。可以按「重送」。");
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
