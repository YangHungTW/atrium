// LINE signed out, seen at once: the routine's line among the routines lately says "LINE 已登出",
// why in the user's words and how to sign in again (on the Mac that runs Atrium); on a phone the
// Reports tab is marked in red; on the Connect page the LINE card says it while closed, and its
// top holds the way back in: the button and how a sign-in goes on this computer, the address to
// open on that Mac anywhere else. (2026-12-05: 23 runs ended quietly while LINE was signed out.)
// There is no browser here, so the pages' functions are run with a stand-in for `h`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const office = file("office.html"), connect = file("connect.html");
const fnOf = (page: string, name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^\\}$`, "m"))?.[0] ?? "";
const line = (start: string) => office.split("\n").find((l) => l.startsWith(start)) ?? "";
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
type Node = { tag: string; attrs: Record<string, any>; kids: (Node | string)[]; addEventListener(): void };
const text = (n: Node | string | null): string => (n == null ? "" : typeof n === "string" ? n : n.kids.map(text).join(""));
const all = (n: Node): Node[] => [n, ...n.kids.flatMap((k) => (typeof k === "string" ? [] : all(k)))];
const cls = (n: Node, c: string) => String(n.attrs.class ?? "").split(" ").includes(c);
const kidsOf = (n: Node) => n.kids.filter((k): k is Node => typeof k !== "string");

/** The page's `h`, in the language asked for: text is put in that language on its way to the screen ("own" text and code as they are). */
function maker(lang: string) {
  I18N.lang = lang;
  const tr = (s: string) => I18N.tr(s);
  const h = (tag: string, attrs: Record<string, unknown> | null, ...kids: unknown[]): Node => {
    const own = String(attrs?.class ?? "").split(" ").includes("own") || tag === "code" || tag === "h2";
    return { tag, attrs: attrs ?? {}, kids: (kids.flat(Infinity).filter((k) => k != null && k !== false) as (Node | string)[]).map((k) => (typeof k === "string" && !own ? tr(k) : k)), addEventListener() {} };
  };
  return { tr, h };
}

const at = (hour: number, min = 0) => { const d = new Date(); d.setHours(hour, min, 0, 0); return d.getTime(); };
const offices = [{ id: "g1", name: "助理", group: true }, { id: "p1", name: "LINE", within: "g1" }, { id: "p2", name: "信箱", within: "g1" }];
const signedOut = { kind: "logged_out", todayQuiet: 0, todayUndone: 0, officeLabel: "助理 · LINE", at: at(11), authError: { connection: "line", kind: "revoked", at: at(10, 45) }, undone: "line: LINE signed this device out — usually because the same account logged in somewhere else. Call the `login` tool to reconnect" };
const routine = (last: object, more: object = {}) => ({ id: "r1", name: "LINE", office: "LINE", officeId: "p1", enabled: true, when: "every 30m 09:00-22:00", text: "x", next: at(11, 30), last, ...more });

/** The office page's functions about routines, with the routines given. */
function officePage(lang: string, routines: object[]) {
  const { tr, h } = maker(lang);
  const D = { routines, office: { offices }, readBefore: 0 };
  const roomOf = (o: any) => (o?.within ? offices.find((x) => x.id === o.within) : o);
  const officeOf = (x: any) => offices.find((o) => o.id === x.officeId);
  const consts = ["const routineOf = ", "const gist = ", "const ended = ", "const handDone = ", "const skippedNow = "].map(line).join("\n");
  const fns = ["ending", "spentText", "skippedNote", "whyUndone", "lastSaid", "signedOut", "troubled", "saidWhy", "lastHead", "lately"].map((n) => fnOf(office, n)).join("\n");
  return new Function("D", "h", "tr", "pill", "clock", "shownTasks", "openReport", "roomOf", "officeOf", "inside",
    `const label = (id) => id;\nconst here = (x) => !inside || roomOf(officeOf(x)).id === inside;\n${consts}\n${fns}\nreturn { lastSaid, troubled, lately };`)(
    D, h, tr, (t: string, k: string) => h("span", { class: "pill " + (k || "") }, t), () => "11:00", new Map(), () => {}, roomOf, officeOf, undefined) as { lastSaid(r: object): any; troubled(): object[]; lately(r: object, runs: object[]): Node };
}

test("routines lately: LINE signed out says so, why in the user's words and how to sign in again, with the way to the Connect page", () => {
  const zh = officePage("zh-TW", [routine(signedOut)]).lately(routine(signedOut), []);
  const head = all(zh).find((x) => cls(x, "rs-head"))!, box = all(zh).find((x) => cls(x, "undone"))!;
  assert.equal(text(all(head).find((x) => cls(x, "rs-status"))!), "LINE 已登出");
  assert.ok(all(head).some((x) => cls(x, "dot") && cls(x, "bad")), "in red");
  assert.equal(text(box), "LINE 伺服器把這台電腦登出了，常見原因是同一個帳號在別台電腦登入桌面版 LINE。要你處理：請在跑 Atrium 的 Mac 上開連接頁，按 LINE 的「重新登入」，再到手機 LINE 輸入頁面上顯示的 PIN 並允許這台電腦。 開啟「連接」頁");
  assert.equal(all(box).find((n) => n.tag === "a")!.attrs.href, "/connect");
  assert.ok(all(zh).find((x) => x.tag === "summary")!.kids.includes(box), "in the line's summary: seen while it is closed");
  // Not the service's own English, not the login tool, not "run it now" or "test it again".
  const all$ = text(zh);
  assert.doesNotMatch(all$, /signed this device out|login|立刻執行|重新測試|Run now/);
  assert.doesNotMatch(all$.replace(/LINE|Atrium|Mac|PIN/g, ""), /[A-Za-z]{3,}/, all$);

  const en = text(all(officePage("en", [routine(signedOut)]).lately(routine(signedOut), [])).find((x) => cls(x, "undone"))!);
  assert.equal(en, "LINE's server signed this computer out. The usual cause: the same account signed in to LINE for desktop on another computer.For you to do: On the Mac that runs Atrium, open the Connect page and press Sign in again on LINE, then type the PIN it shows in LINE on your phone and allow this computer. Open the Connect page");

  // Ran out, or never signed in: its own reason, the same way back.
  const said = (kind: string) => text(all(officePage("zh-TW", []).lately(routine({ ...signedOut, authError: { connection: "line", kind, at: 1 } }), [])).find((x) => cls(x, "undone"))!);
  assert.match(said("expired"), /^這台電腦上的 LINE 登入已過期，沒辦法自動續用。要你處理：請在跑 Atrium 的 Mac 上開連接頁/);
  assert.match(said("missing"), /^這台電腦還沒登入過 LINE。要你處理：請在跑 Atrium 的 Mac 上開連接頁/);
  I18N.lang = "en";
});

test("on a phone, the Reports tab is marked in red while a routine's last run went wrong, read or not", () => {
  const routines = [routine(signedOut), routine({ kind: "quiet", todayQuiet: 2 }, { id: "r2", name: "信箱", officeId: "p2" }), routine({ kind: "failed" }, { id: "r3", enabled: false })];
  assert.deepEqual(officePage("en", routines).troubled().map((r: any) => r.id), ["r1"], "the one signed out; not the quiet one, not one turned off");
  for (const kind of ["conn_error", "failed", "refused", "not_given", "spent"]) assert.equal(officePage("en", [routine({ kind, refused: {}, notGiven: { kind: "staffing" }, spent: {} })]).troubled().length, 1, kind);
  assert.equal(officePage("en", [routine({ kind: "quiet_unread" })]).troubled().length, 0);
  // The tab: shown when a routine is in trouble even with no report, its red count beside the unread one.
  const tab = line(`      found().length || troubled().length ? h("button"`);
  assert.ok(tab, "the Reports tab is there when a routine went wrong");
  assert.match(office, /troubled\(\)\.length \? h\("b", \{ class: "bad", role: "img", title: tr\(troubled\(\)\.length \+ " routines need you"\)/);
  assert.match(office, /^\.tabs b\.bad \{ background: var\(--bad\);[^}]*width: 8px; height: 8px;/m, "a red dot");
  assert.match(office, /^\.tabs button \{ white-space: nowrap; \}/m, "its words and dots on one line on a phone");
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("1 routines need you"), "1 個排程需要你處理");
  I18N.lang = "en";
});

/** The Connect page's card of a connection, as the page builds it, from here (`local`) or from afar. */
function card(lang: string, c: object, opts: { local: boolean; now?: object; notes?: Map<string, object>; busy?: string; render?: () => void } = { local: true }) {
  const { tr, h } = maker(lang);
  const D = { local: opts.local, canUpdate: opts.local, localUrl: "http://127.0.0.1:4800/connect", computer: "mac-mini-m4", offices, connections: [c], catalog: [{ source: "kind:line", label: "LINE", signIn: { fields: [], now: opts.now } }] };
  const fns = ["whyNot", "signedOutWhy", "signInRefused", "signInAgain", "lineSteps", "leftOf", "whyEnded", "signInNow", "connection"].map((n) => fnOf(connect, n)).join("\n");
  return new Function("D", "h", "tr", "pill", "act", "api", "ask", "queueUpdate", "cardNotes", "busy", "render",
    `const shown = new Set(), closed = new Set(), pendingUpdates = new Map();\nconst localAddress = () => D?.localUrl || "http://127.0.0.1:4800/connect";\nconst focusCardNote = () => {};\n${fns}\nreturn connection(D.connections[0]);`)(
    D, h, tr, (t: string, k: string) => h("span", { class: "pill " + (k || "") }, t), () => {}, () => {}, () => {}, () => {}, opts.notes ?? new Map(), opts.busy ?? null, opts.render ?? (() => {})) as Node;
}
/** The page's signInRefused, in the language asked for: what a refused sign-in is turned into. */
function refusedAs(lang: string, e: object): Error & { signin?: boolean } {
  const { tr } = maker(lang);
  const f = new Function("tr", "localAddress", `${fnOf(connect, "signInRefused")}\nreturn signInRefused;`)(tr, () => "http://127.0.0.1:4800/connect");
  try { f(e); } catch (err) { return err as Error; }
  throw new Error("it did not throw");
}
const tools = Array.from({ length: 41 }, (_, i) => ({ name: "tool_" + i, description: "x", reads: true }));
const line$ = { id: "c1", name: "line", label: "LINE", source: "kind:line", everyone: false, offices: ["p1"], enabled: true, known: tools, tools: tools.map((t) => t.name), error: "LINE signed this device out — usually because the same account logged in somewhere else.", authError: { kind: "revoked", at: at(10, 45) }, checkedAt: at(11) };

test("Connect page: the LINE card says it is signed out, in red, while closed, without the service's English", () => {
  const c = card("zh-TW", line$);
  const summary = kidsOf(c)[0];
  assert.equal(summary.tag, "summary");
  const pills = all(summary).filter((x) => cls(x, "pill"));
  assert.ok(pills.some((p) => cls(p, "bad") && text(p) === "已登出"), "a red 已登出");
  assert.ok(!pills.some((p) => cls(p, "ok")), "nothing green");
  assert.equal(text(all(summary).find((x) => cls(x, "signed-out"))!), "LINE 伺服器把這台電腦登出了，常見原因是同一個帳號在別台電腦登入桌面版 LINE。");
  assert.doesNotMatch(text(c), /signed this device out/);
  assert.equal(c.attrs.open, true, "it stands open, what to do at its top");
  assert.match(connect, /^\.signed-out \{[^}]*color: var\(--bad\)/m);
  // Signed in again: green again, nothing of it said.
  const fine = card("zh-TW", { ...line$, error: undefined, authError: undefined });
  assert.ok(all(kidsOf(fine)[0]).some((x) => cls(x, "pill") && cls(x, "ok")));
  assert.ok(!all(fine).some((x) => cls(x, "signed-out")));
  I18N.lang = "en";
});

test("Connect page from a phone or the network: beside Sign in again, before it is pressed, why it does nothing here and to open 127.0.0.1:4800/connect on that Mac; pressed, it says so", () => {
  for (const [lang, said, label, tapped] of [
    ["zh-TW", "重新登入要在跑 Atrium 的那台 Mac 上操作：在那台 Mac 開 http://127.0.0.1:4800/connect", "重新登入", "沒有送出：這個頁面不是在跑 Atrium 的 Mac 上開的。請在那台 Mac 上開 http://127.0.0.1:4800/connect，再按那裡的「重新登入」。"],
    ["en", "Signing in again is done on the Mac that runs Atrium: on that Mac open http://127.0.0.1:4800/connect", "Sign in again", "Nothing was sent: this page is not open on the Mac that runs Atrium. Open http://127.0.0.1:4800/connect on that Mac, then press Sign in again there."],
  ]) {
    // LINE signed out, or not: from afar the way back is said all the same.
    for (const c$ of [line$, { ...line$, error: undefined, authError: undefined }]) {
      const notes = new Map<string, object>();
      let rendered = 0;
      const c = card(lang, c$, { local: false, notes, render: () => { rendered++; } });
      const top = kidsOf(c)[1];
      assert.ok(cls(top, "signin-top"), "right under the summary");
      const row = kidsOf(top)[0], [button, why] = kidsOf(row);
      assert.equal(button.tag, "button");
      assert.equal(text(button), label);
      assert.ok(cls(button, "off") && button.attrs["aria-disabled"] === "true", "it looks like it cannot be used here");
      assert.ok(!button.attrs.disabled, "but a tap is not swallowed");
      assert.ok(cls(why, "signin-here") && cls(why, "why-off"), "the reason beside it, wrapping under it at 390 px");
      assert.equal(text(why), said);
      // Pressed: nothing is sent, and it says so beside the button at once.
      button.attrs.onclick();
      assert.equal(rendered, 1);
      const again = card(lang, c$, { local: false, notes });
      const box = all(kidsOf(again)[1]).find((x) => cls(x, "signin-error"))!;
      assert.equal(text(box), tapped);
      assert.ok(!all(again).some((x) => cls(x, "card-note")), "said once, beside the button, not again below");
    }
  }
  assert.match(connect, /^button\.off \{[^}]*cursor: not-allowed/m);
  I18N.lang = "en";
});

test("Connect page on this computer: a sign-in the hub refused (403) says why and what to do beside the button, never nothing; any other refusal its own reason", () => {
  const e403 = refusedAs("zh-TW", Object.assign(new Error("only on the computer the office runs on"), { status: 403, why: "local-only" }));
  assert.equal(e403.message, "重新登入只能在跑 Atrium 的 Mac 本機進行，這次什麼都沒有開始。請在那台 Mac 上開 http://127.0.0.1:4800/connect");
  assert.equal(e403.signin, true);
  assert.equal(refusedAs("en", { status: 403 }).message, "Signing in again is done only on the Mac that runs Atrium. Nothing was started. On that Mac open http://127.0.0.1:4800/connect");
  const other = refusedAs("zh-TW", Object.assign(new Error("a sign-in to LINE is under way"), { status: 400 }));
  assert.equal(other.message, "a sign-in to LINE is under way", "the hub's own reason, as it is");
  assert.equal(other.signin, true);
  // The page puts it beside the button, the button there to press again.
  const notes = new Map<string, object>([["c1", { bad: true, signin: true, text: e403.message }]]);
  const c = card("zh-TW", line$, { local: true, notes });
  const top = kidsOf(c)[1];
  assert.equal(text(all(top).find((x) => cls(x, "signin-error"))!), e403.message);
  assert.equal(all(top).find((x) => cls(x, "signin-error"))!.attrs.role, "alert");
  assert.ok(!all(top).find((x) => x.tag === "button")!.attrs.disabled, "Sign in again can be pressed again");
  assert.ok(!all(c).some((x) => cls(x, "card-note")));
  // Pressed and waiting on the hub: said at once beside it.
  const waiting = card("zh-TW", line$, { local: true, busy: "c1" });
  assert.equal(text(all(kidsOf(waiting)[1]).find((x) => cls(x, "why-off"))!), "已送出：等辦公室開始登入…");
  // Both ways a sign-in is started go through it.
  assert.match(connect, /api\("\/api\/connections\/signin", \{ id: c\.id \}\)\.catch\(signInRefused\)/);
  assert.match(connect, /\)\.catch\(signInRefused\), null\);\n  const fields/);
  assert.match(connect, /throw Object\.assign\(new Error\(j\?\.error \|\| "the hub refused \(" \+ r\.status \+ "\)"\), \{ status: r\.status, why: j\?\.why \}\)/);
  I18N.lang = "en";
});

test("Connect page on this computer: Sign in again and how it goes (the PIN) are at the top of the LINE card, above its 41 tools", () => {
  const c = card("zh-TW", line$, { local: true });
  const top = kidsOf(c)[1];
  assert.ok(cls(top, "signin-top"), "right under the summary");
  const button = all(top).find((x) => x.tag === "button")!;
  assert.equal(text(button), "重新登入");
  assert.ok(cls(button, "primary"), "the thing to press");
  const kids = kidsOf(c), toolsAt = kids.findIndex((x) => x.tag === "div" && all(x).some((y) => cls(y, "tool")));
  assert.ok(toolsAt > 1, "the tools come after it");
  assert.ok(!kids.slice(toolsAt).some((x) => all(x).some((y) => x.tag !== "summary" && y.tag === "button" && text(y) === "重新登入")), "and not again below them");

  // Pressed: how it goes is beside the button, the PIN to type on the phone with it.
  const going = card("zh-TW", line$, { local: true, now: { state: "running", step: "pin", pin: "482913", until: Date.now() + 161_000, lines: ["[Yomi] PIN: 482913"], at: 1 } });
  const top2 = kidsOf(going)[1];
  const again = all(top2).find((x) => x.tag === "button")!;
  assert.equal(text(again), "登入中…");
  assert.ok(again.attrs.disabled, "not pressed twice");
  assert.equal(text(all(top2).find((x) => cls(x, "why-off"))!), "登入進行中：照下面的步驟在手機上完成，或按「取消」停止。", "why it cannot be pressed, beside it");
  assert.equal(text(all(top2).find((x) => cls(x, "pin"))!), "482913");
  assert.match(text(all(top2).find((x) => cls(x, "countdown"))!), /^剩餘時間 2:4\d$/);
  assert.match(text(top2), /請在手機 LINE 上輸入這組 PIN/);
  assert.deepEqual(all(top2).filter((x) => x.tag === "li").map(text), ["打開手機上的 LINE（登入這個 LINE 帳號的那支手機）。", "LINE 會要你輸入 PIN：輸入這裡顯示的 PIN。", "接著在 LINE 允許這台電腦（按「允許」或「確認」）。"]);
  const cancel = all(top2).find((x) => x.tag === "button" && text(x) === "取消")!;
  assert.ok(cancel && !cancel.attrs.disabled, "Cancel can be pressed while it waits");
  I18N.lang = "en";
});

test("Connect page: a LINE sign-in that ran out says why, with Try again and Cancel, in Chinese and English; never a box with nothing to press", () => {
  const ended = { state: "failed", why: "timeout", lines: ["[Yomi] Login failed: PIN verification failed or timed out"], at: 1, ended: 2 };
  for (const [lang, why, retry, cancel] of [["zh-TW", "手機上沒有在時限內輸入 PIN 或按允許，所以這次沒有登入。", "重試", "取消"], ["en", "LINE did not get the PIN or the Allow on your phone in time, so it did not sign in.", "Try again", "Cancel"]]) {
    const c = card(lang, { ...line$, error: undefined, authError: undefined }, { local: true, now: ended });
    assert.equal(c.attrs.open, true, "it opens by itself, so what happened is seen");
    assert.ok(all(kidsOf(c)[0]).some((x) => cls(x, "pill") && cls(x, "bad")), "the closed card says it too");
    const top = kidsOf(c)[1], box = all(top).find((x) => cls(x, "signin-now"))!;
    assert.ok(cls(box, "bad"));
    assert.equal(text(all(box).find((x) => x.tag === "strong")!), why);
    const buttons = all(box).filter((x) => x.tag === "button");
    assert.deepEqual(buttons.map(text), [retry, cancel]);
    assert.ok(buttons.every((b) => !b.attrs.disabled));
    assert.ok(!all(top).find((x) => x.tag === "button")!.attrs.disabled, "Sign in again is back");
  }
  const zh = (now: object) => text(all(card("zh-TW", line$, { local: true, now })).find((x) => cls(x, "signin-now"))!);
  assert.match(zh({ ...ended, why: "cancelled" }), /^你取消了這次登入。/);
  assert.match(zh({ state: "running", step: "approve", until: Date.now() + 5000, lines: [], at: 1 }), /^請在手機 LINE 上允許這台電腦剩餘時間 0:0\d/);
  assert.match(zh({ state: "running", step: "pin", pin: "1", until: Date.now() - 1000, lines: [], at: 1 }), /時間到了，等 LINE 回覆中/);
  I18N.lang = "en";
});

test("Connect page: any sign-in that failed says its reason under the heading, seen without opening anything; the office's own words in Chinese", () => {
  const reasonOf = (lang: string, now: object) => {
    const box = all(card(lang, { ...line$, error: undefined, authError: undefined }, { local: true, now })).find((x) => cls(x, "signin-now"))!;
    const closedAway = new Set(all(box).filter((x) => x.tag === "details").flatMap((d) => all(d)));
    const reason = all(box).find((x) => cls(x, "signin-reason"));
    return { box, reason, hidden: reason ? closedAway.has(reason) : true };
  };
  // A plain failure (here a network error): Yomi's last words are right there, as they are.
  const yomi = "[Yomi] Login failed: request to https://line.example/api failed, reason: getaddrinfo ENOTFOUND line.example — the network was unreachable while waiting for the PIN to be checked";
  for (const lang of ["zh-TW", "en"]) {
    const { box, reason, hidden } = reasonOf(lang, { state: "failed", why: "error", lines: ["Open LINE on your phone.", yomi], at: 1, ended: 2 });
    assert.ok(reason, "a line of its reason");
    assert.equal(hidden, false, "not inside the folded block");
    assert.equal(text(reason!), yomi, "whole, not cut");
    const kids = kidsOf(box);
    assert.ok(kids.indexOf(reason!) === kids.findIndex((x) => x.tag === "strong") + 1, "right under the heading");
    assert.ok(kids.some((x) => x.tag === "details"), "what it said is still kept below");
  }
  assert.match(connect, /^\.signin-reason \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere;/m, "a long reason wraps");
  // Every why: timed out, cancelled, stopped.
  for (const [why, last, zh] of [["cancelled", "the sign-in was cancelled", "登入已取消"], ["timeout", "LINE did not finish signing in within 8 minutes", "LINE 沒有在 8 分鐘內完成登入"], ["interrupted", "the office stopped", "辦公室停止了"]]) {
    const zhSide = reasonOf("zh-TW", { state: "failed", why, lines: [last], at: 1, ended: 2 });
    assert.equal(text(zhSide.reason!), zh, "the office's own words in Chinese");
    assert.equal(zhSide.hidden, false);
    assert.equal(text(reasonOf("en", { state: "failed", why, lines: [last], at: 1, ended: 2 }).reason!), last);
  }
  // Nothing said: no empty line.
  assert.equal(reasonOf("zh-TW", { state: "failed", why: "error", lines: [], at: 1 }).reason, undefined);
  I18N.lang = "en";
});

test("Connect page: while LINE signs in, its name box and Connect wait; the boxes' hints are short enough for 390 px", () => {
  assert.match(connect, /x\.signIn\?\.now\?\.state === "running" \? null : D\.local && !full \? h\("div", \{ class: "row" \}, inputs,/);
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("Name (optional)"), "名稱（選填）");
  assert.equal(I18N.tr("Phone (first time only)"), "手機號碼（僅第一次）");
  I18N.lang = "en";
  assert.doesNotMatch(connect + file("connect.ts"), /its name here \(optional\)|phone number, only the first time/);
});

test("Connect page: the hub not answering is said and the buttons come back; the countdown ticks without building the page again", () => {
  assert.match(connect, /signal: AbortSignal\.timeout\(20000\)/);
  assert.match(connect, /The office did not answer within 20 seconds\. Try again\./);
  assert.match(connect, /Cannot see how the sign-in goes: /);
  assert.match(connect, /querySelectorAll\("\.countdown\[data-until\]"\)\) el\.textContent = leftOf\(/);
  assert.match(connect, /^\.why-off \{ flex: 1 1 220px; min-width: 0; \}/m, "the reason wraps under the button at 390 px");
  assert.doesNotMatch(connect, /gives about a minute/);
  I18N.lang = "zh-TW";
  for (const s of ["The office did not answer within 20 seconds. Try again.", "Cannot see how the sign-in goes: offline. Trying again…", "Already connected: how its sign-in goes, and Sign in again, are on its card under Connected.", "Open LINE on your phone. A PIN shows here: type it in LINE within about 3 minutes, then allow this computer."]) assert.match(I18N.tr(s), /[\u4e00-\u9fff]/, s);
  I18N.lang = "en";
});

test("nothing runs past the screen: the new words wrap, at 390 px as at 1366", () => {
  assert.match(connect, /^body \{[^}]*overflow-wrap: anywhere/m);
  assert.match(connect, /^\.note \{[^}]*overflow-wrap: anywhere/m);
  assert.match(connect, /^\.signed-out \{ flex-basis: 100%;/m, "its own line under the name, not pushed off the side");
  assert.match(office, /^\.tabs b\.bad \{/m);
});
