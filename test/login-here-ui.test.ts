// Signing in on this Mac (M1): the sign-in page takes a one-time code off its address and signs
// this browser in with it, or has this Mac's browser opened with one, or takes the password; an
// office page already open says why nothing can be decided from it yet, and goes on by itself
// once this browser is signed in. From another computer, the sign-in page is as it was.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
const tick = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

type Answer = { status: number; body?: object };
/** What the hub answers, by method and path; every request, in order, with what happened before it. */
function hubOf(routes: Record<string, Answer | (() => Answer)>, log: string[]) {
  return async (path: string, init: { method?: string; body?: string } = {}) => {
    const key = `${init.method ?? "GET"} ${path}`;
    log.push(init.body ? `${key} ${init.body}` : key);
    const route = routes[key];
    const a = typeof route === "function" ? route() : route ?? { status: 404, body: { error: "no such route" } };
    return { status: a.status, ok: a.status >= 200 && a.status < 300, json: async () => a.body ?? {} };
  };
}

// ---- the sign-in page --------------------------------------------------------------------

const LOGIN = file("login.html");
// The page's own scripts, after /qr.js (which every page loads for its QR code).
const loginScript = file("qr.js") + "\n" + [...LOGIN.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");

/** login.html's script on a page of stand-in elements, at `address`, with the hub answering `routes`. */
async function signInPage(address: string, routes: Record<string, Answer | (() => Answer)>) {
  const url = new URL(address, "http://127.0.0.1:4801");
  const log: string[] = [], went: string[] = [], timers = new Map<number, () => void>();
  const el = (id: string, text = "") => ({ id, textContent: text, hidden: false, disabled: false, value: "", placeholder: "", focused: false, on: {} as Record<string, (e?: unknown) => unknown>,
    addEventListener(type: string, f: (e?: unknown) => unknown) { this.on[type] = f; }, focus() { this.focused = true; }, select() {} });
  // The page's own words, as written in it.
  const words = (id: string) => LOGIN.match(new RegExp(`id="${id}"[^>]*>([^<]*)<`))?.[1] ?? "";
  const els: Record<string, ReturnType<typeof el> & { children?: { textContent: string }[] }> = Object.fromEntries(["why", "here", "or", "by-password", "pw", "code", "go", "said", "err"].map((id) => [id, el(id, words(id))]));
  els.main = el("main"); els.main.hidden = true;
  // Setting up two-step verification: hidden until the hub says it must come first.
  for (const id of ["setup", "set-pw", "newpw", "set-pw-go", "bind", "uri", "secret", "copy-uri", "copy-secret", "bindcode", "bind-go", "backup", "codes", "copy-codes", "done"]) els[id] = el(id, words(id));
  // Where the QR code of the link goes (none here: this stand-in page has no QR generator loaded).
  els.qr = Object.assign(el("qr"), { kids: [] as unknown[], replaceChildren(...k: unknown[]) { this.kids = k; } });
  for (const id of ["here", "or", "code", "setup", "set-pw", "bind", "backup"]) els[id].hidden = true;
  const location = { pathname: url.pathname, search: url.search, hash: url.hash, replace: (u: string) => { went.push(u); log.push(`go ${u}`); } };
  const history = { replaceState: (_s: unknown, _t: string, u: string) => { const n = new URL(u, "http://127.0.0.1:4801"); Object.assign(location, { pathname: n.pathname, search: n.search, hash: n.hash }); log.push(`address ${u}`); } };
  const document = { documentElement: {} as { lang?: string }, getElementById: (id: string) => els[id], querySelector: (s: string) => (s === "main" ? els.main : null), querySelectorAll: () => [] as unknown[] };
  let next = 1;
  const setInterval = (f: () => void) => { timers.set(next, f); return next++; };
  const clearInterval = (id: number) => timers.delete(id);
  new Function("document", "location", "history", "fetch", "setInterval", "clearInterval", "I18N", loginScript)(document, location, history, hubOf(routes, log), setInterval, clearInterval, I18N);
  await tick();
  /** One look of the page's watch, as every 2 s. */
  const look = async () => { for (const f of [...timers.values()]) f(); await tick(); };
  return { els, log, went, location, timers, look };
}

test("opened with #here=<code>: the code is off the address before anything is sent, is used once, and the page goes on", async () => {
  I18N.lang = "zh-TW";
  const p = await signInPage("/login?next=%2Freview%3Fplan%3Dp1#here=c0de", {
    "GET /api/login": { status: 200, body: { remote: false, hasPassword: false, signedIn: false } },
    "POST /api/login/here/use": { status: 200, body: { ok: true } },
  });
  assert.equal(p.log[0], "address /login?next=%2Freview%3Fplan%3Dp1", "the code is taken off the address first, so it is not in the history");
  assert.equal(p.location.hash, "");
  assert.ok(!p.log.some((l) => l.startsWith("address") && l.includes("c0de")));
  assert.deepEqual(p.log.filter((l) => l.startsWith("POST")), ['POST /api/login/here/use {"code":"c0de"}']);
  assert.deepEqual(p.went, ["/review?plan=p1"], "back where the user was");
  assert.equal(p.els.err.textContent, "");
  I18N.lang = "en";
});

test("a code that does not sign in: the hub's reason in Chinese, and the button to have another page opened", async () => {
  I18N.lang = "zh-TW";
  const p = await signInPage("/login#here=old", {
    "GET /api/login": { status: 200, body: { remote: false, hasPassword: false, signedIn: false } },
    "POST /api/login/here/use": { status: 401, body: { error: "that code does not sign in now: open the office here again", why: "code" } },
  });
  assert.equal(p.location.hash, "");
  assert.deepEqual(p.went, []);
  assert.equal(p.els.err.textContent, "這個代碼現在不能登入了：請在這台電腦上重新打開辦公室");
  assert.equal(p.els.here.hidden, false);
  assert.equal(p.els.here.textContent, "在這台 Mac 上確認");
  I18N.lang = "en";
});

test("on this Mac without a code: why, the button that has this Mac's browser opened, and the page goes on once signed in elsewhere in it", async () => {
  I18N.lang = "zh-TW";
  let signedIn = false;
  const p = await signInPage("/login?next=%2F%23%2F%3Foffice", {
    "GET /api/login": () => ({ status: 200, body: { remote: false, hasPassword: false, signedIn } }),
    "POST /api/login/here": { status: 202, body: { ok: true } },
  });
  assert.equal(p.els.main.hidden, false);
  assert.match(p.els.why.textContent, /^請確認是你在這台 Mac 前：.*不能代替你按。如果這不是 Mac 的預設瀏覽器/);
  assert.equal(p.els.here.hidden, false);
  assert.equal(p.els["by-password"].hidden, true, "no password is set: nothing to type");
  assert.equal(p.els.or.hidden, true);
  assert.ok(!p.log.some((l) => l.startsWith("POST")), "nothing is asked of the hub until the button is pressed");

  await p.els.here.on.click();
  await tick();
  assert.ok(p.log.includes("POST /api/login/here {}"));
  assert.equal(p.els.said.textContent, "已在這台 Mac 的瀏覽器開了一個登入頁面。那邊登入完成後，這一頁會自己繼續。");
  assert.equal(p.timers.size, 1, "it looks whether it is signed in");
  await p.look();
  assert.deepEqual(p.went, [], "not yet");
  signedIn = true;
  await p.look();
  assert.deepEqual(p.went, ["/#/?office"], "signed in by the other page: on, without reloading");
  assert.equal(p.timers.size, 0, "and it stops looking");
  I18N.lang = "en";
});

test("with a password set, it may be typed on this Mac too; a browser opened a moment ago, or none to open, is said in Chinese", async () => {
  I18N.lang = "zh-TW";
  let answer: Answer = { status: 429, body: { error: "a browser was opened a moment ago: wait 27 s", why: "wait" } };
  const p = await signInPage("/login", {
    "GET /api/login": { status: 200, body: { remote: false, hasPassword: true, signedIn: false } },
    "POST /api/login/here": () => answer,
    "POST /api/login": { status: 200, body: { ok: true } },
  });
  assert.equal(p.els["by-password"].hidden, false);
  assert.equal(p.els.or.textContent, "或輸入辦公室的密碼登入。");
  assert.equal(p.els.or.hidden, false);
  assert.ok(p.els.pw.focused);
  await p.els.here.on.click(); await tick();
  assert.equal(p.els.err.textContent, "剛剛已經開過瀏覽器：請等 27 秒");
  answer = { status: 409, body: { error: "this hub cannot open a browser: sign in with the password", why: "no-browser" } };
  await p.els.here.on.click(); await tick();
  assert.equal(p.els.err.textContent, "這個 hub 沒辦法開瀏覽器：請用密碼登入");
  p.els.pw.value = "a long password";
  await p.els.go.on.click(); await tick();
  assert.ok(p.log.includes('POST /api/login {"password":"a long password"}'));
  assert.deepEqual(p.went, ["/"]);
  I18N.lang = "en";
});

test("already signed in on this Mac: straight on", async () => {
  const p = await signInPage("/login?next=%2Fskills", { "GET /api/login": { status: 200, body: { remote: false, hasPassword: false, signedIn: true } } });
  assert.deepEqual(p.went, ["/skills"]);
});

test("from another computer: the password and the app's code, no button, nothing watched; both are sent", async () => {
  I18N.lang = "zh-TW";
  const p = await signInPage("/login", { "GET /api/login": { status: 401, body: { error: "sign in first" } }, "POST /api/login": { status: 401, body: { error: "wrong password or code" } } });
  assert.equal(p.els.main.hidden, false);
  assert.equal(p.els.why.textContent, "這個辦公室在另一台電腦上。請輸入密碼和驗證 App 上的代碼。");
  assert.equal(p.els.here.hidden, true);
  assert.equal(p.els.or.hidden, true);
  assert.equal(p.els["by-password"].hidden, false);
  assert.equal(p.els.code.hidden, false);
  assert.equal(p.els.setup.hidden, true);
  assert.equal(p.els.go.textContent, "登入");
  assert.equal(p.els.pw.placeholder, "密碼");
  assert.equal(p.els.code.placeholder, "App 上的 6 位數代碼，或一組備用碼");
  assert.equal(p.timers.size, 0);
  assert.ok(!p.log.some((l) => l.startsWith("POST")));
  // The password alone is not sent: the code is asked for first.
  p.els.pw.value = "secret-pass-123";
  await p.els.go.on.click();
  assert.ok(!p.log.some((l) => l.startsWith("POST")));
  assert.equal(p.els.code.focused, true);
  p.els.code.value = " 123456 ";
  await p.els.go.on.click();
  await tick();
  assert.ok(p.log.includes(`POST /api/login ${JSON.stringify({ password: "secret-pass-123", code: "123456" })}`), p.log.join("\n"));
  assert.equal(p.els.err.textContent, "密碼或代碼不對");
  assert.equal(p.els.code.value, "", "a code that did not sign in is cleared for the next one");
  I18N.lang = "en";
});

test("from another computer before two-step verification is bound: the password alone, then the page sets it up and goes on", async () => {
  I18N.lang = "zh-TW";
  let setup = false;
  const p = await signInPage("/login?next=%2Fapp", {
    "GET /api/login": () => ({ status: 200, body: { remote: true, hasPassword: true, twoStep: false, signedIn: false, setup } }),
    "POST /api/login": () => { setup = true; return { status: 200, body: { ok: true, setup: true } }; },
    "POST /api/login/two-step/start": { status: 200, body: { secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/Atrium%3Amac?secret=JBSWY3DPEHPK3PXP&issuer=Atrium" } },
    "POST /api/login/two-step/finish": { status: 200, body: { backup: ["abcd-efgh", "ijkl-mnop"] } },
  });
  assert.equal(p.els.why.textContent, "第一次登入：輸入密碼後，接著設定兩步驟驗證。");
  assert.equal(p.els["by-password"].hidden, false);
  assert.equal(p.els.code.hidden, true, "no app is bound yet: no code to ask for");
  assert.equal(p.els.setup.hidden, true);
  p.els.pw.value = "secret-pass-123";
  await p.els.go.on.click();
  await tick();
  assert.ok(p.log.includes(`POST /api/login ${JSON.stringify({ password: "secret-pass-123" })}`), p.log.join("\n"));
  assert.deepEqual(p.went, [], "not on yet: two-step verification comes first");
  assert.equal(p.els.setup.hidden, false);
  assert.equal(p.els["by-password"].hidden, true);
  assert.equal(p.els["set-pw"].hidden, true, "there is a password already");
  assert.equal(p.els.bind.hidden, false);
  assert.match(p.els.why.textContent, /^繼續之前，先設定兩步驟驗證。/);
  assert.equal(p.els.uri.textContent, "otpauth://totp/Atrium%3Amac?secret=JBSWY3DPEHPK3PXP&issuer=Atrium");
  assert.equal(p.els.secret.textContent, "JBSWY3DPEHPK3PXP");
  p.els.bindcode.value = " 123456 ";
  await (p.els["bind-go"] as any).onclick();
  await tick();
  assert.ok(p.log.includes(`POST /api/login/two-step/finish ${JSON.stringify({ code: "123456" })}`), p.log.join("\n"));
  assert.equal(p.els.bind.hidden, true);
  assert.equal(p.els.backup.hidden, false);
  assert.equal(p.els.codes.textContent, "abcd-efgh\nijkl-mnop");
  assert.deepEqual(p.went, [], "the backup codes stay until the user has kept them");
  (p.els.done as any).onclick();
  assert.deepEqual(p.went, ["/app"]);
  I18N.lang = "en";
});

test("on this Mac, signed in with two-step verification still to set up and no password: a password first, then the app", async () => {
  I18N.lang = "zh-TW";
  const p = await signInPage("/login", {
    "GET /api/login": { status: 200, body: { remote: false, hasPassword: false, twoStep: false, signedIn: true, setup: true } },
    "POST /api/login/set": { status: 200, body: { hasPassword: true } },
    "POST /api/login/two-step/start": { status: 200, body: { secret: "S", uri: "otpauth://totp/x?secret=S" } },
  });
  assert.deepEqual(p.went, []);
  assert.equal(p.els.setup.hidden, false);
  assert.equal(p.els["set-pw"].hidden, false);
  assert.equal(p.els.bind.hidden, true);
  assert.equal(p.els.here.hidden, true);
  p.els.newpw.value = "a-long-password";
  await (p.els["set-pw-go"] as any).onclick();
  await tick();
  assert.ok(p.log.includes(`POST /api/login/set ${JSON.stringify({ password: "a-long-password" })}`), p.log.join("\n"));
  assert.equal(p.els["set-pw"].hidden, true);
  assert.equal(p.els.bind.hidden, false);
  assert.equal(p.els.secret.textContent, "S");
  I18N.lang = "en";
});

test("where the page goes on to is a page of this site only", async () => {
  for (const next of ["//evil.example/x", "/\\evil.example", "https://evil.example/", "javascript:alert(1)", "/login?next=/", "review"]) {
    const p = await signInPage(`/login?next=${encodeURIComponent(next)}`, { "GET /api/login": { status: 200, body: { remote: false, hasPassword: false, signedIn: true } } });
    assert.deepEqual(p.went, ["/"], next);
  }
});

test("the sign-in page keeps its markup plain: the reason, the button and the password, and the code is read from the address's fragment only", () => {
  assert.match(LOGIN, /<button id="here" type="button" hidden>Confirm on this Mac<\/button>/);
  assert.match(LOGIN, /<div id="err" role="alert"><\/div>/);
  assert.match(LOGIN, /new URLSearchParams\(location\.hash\.slice\(1\)\)\.get\("here"\)/);
  assert.doesNotMatch(LOGIN, /innerHTML|localStorage|sessionStorage/, "the code is kept nowhere");
  // A phone: nothing wider than the screen.
  assert.match(LOGIN, /main \{ width: 100%; max-width: 360px;/);
  assert.match(LOGIN, /input, button \{ width: 100%;/);
});

// ---- an office page already open ---------------------------------------------------------

const OFFICE = file("office.html");
const fn = (name: string) => OFFICE.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^}$`, "m"))?.[0] ?? assert.fail(`${name} is in the page`);

type Node = { tag: string; attrs: Record<string, any>; kids: any[]; textContent?: string; disabled?: boolean };
const textOf = (n: any): string => (n == null || n === false ? "" : typeof n === "string" ? n : Array.isArray(n) ? n.map(textOf).join("") : (n.textContent ?? "") + textOf(n.kids));
const all = (n: any, out: Node[] = []): Node[] => {
  if (Array.isArray(n)) n.forEach((x) => all(x, out));
  else if (n && typeof n === "object" && n.tag) { out.push(n); all(n.kids, out); }
  return out;
};

/** api(), signInFirst() and hereNote() as the page runs them, with h() making plain nodes. */
function officePage(routes: Record<string, Answer | (() => Answer)>, stateText: string | null = "{}") {
  const log: string[] = [], went: string[] = [], toasts: string[] = [], timers = new Map<number, () => void>(), loads: unknown[] = [];
  const box = { hidden: true, kids: [] as any[], replaceChildren(...k: any[]) { this.kids = k; } };
  const location = { pathname: "/", search: "", hash: "#/?office", replace: (u: string) => went.push(u), assign: (u: string) => went.push(u) };
  const page = new Function("fetch", "location", "box", "timers", "toasts", "loads", "I18N", "stateText", `
    let painted = "x";
    const document = { getElementById: (id) => (id === "here" ? box : null), documentElement: { style: { setProperty: () => {} } } };
    const ResizeObserver = class { observe() {} disconnect() {} };
    const tr = (t) => I18N.tr(t);
    const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false).map((k) => (typeof k === "string" ? tr(k) : k)) });
    let n = 1;
    const setInterval = (f) => { timers.set(n, f); return n++; };
    const clearInterval = (id) => timers.delete(id);
    const toast = (t) => toasts.push(tr(t)), load = (now) => loads.push(now);
    ${fn("api")}
    ${fn("signInFirst")}
    ${OFFICE.match(/^let hereWatch = .*$/m)![0]}
    ${fn("hereNote")}
    return { api, painted: () => painted };`)(hubOf(routes, log), location, box, timers, toasts, loads, I18N, stateText);
  const look = async () => { for (const f of [...timers.values()]) f(); await tick(); };
  return { ...page, box, log, went, toasts, timers, loads, look };
}

test("an office page opened on this Mac before signing in, with nothing read yet: to the sign-in page, and back where it was", async () => {
  const p = officePage({ "GET /api/needs": { status: 401, body: { why: "here" } } }, null);
  void p.api("/api/needs");
  await tick();
  assert.deepEqual(p.went, ["/login?next=%2F%23%2F%3Foffice"]);
  assert.equal(p.box.hidden, true);
});

test("an office page open on this Mac, refused with why:\"here\": it stays, says why and how in Chinese, and nothing is lost", async () => {
  I18N.lang = "zh-TW";
  let signedIn = false;
  const p = officePage({
    "POST /api/needs/answer": { status: 401, body: { error: "sign in on this computer first: open the office here, or sign in with the password", why: "here" } },
    "GET /api/login": () => ({ status: 200, body: { remote: false, hasPassword: true, signedIn } }),
    "POST /api/login/here": { status: 202, body: { ok: true } },
  });
  await assert.rejects(p.api("/api/needs/answer", { id: "n1", answer: "approve" }), { message: "Not done: this browser is not signed in on this Mac yet. Confirm on this Mac (at the top), then do it again." });
  assert.equal(I18N.tr("Not done: this browser is not signed in on this Mac yet. Confirm on this Mac (at the top), then do it again."), "沒有做成：這個瀏覽器還沒在這台 Mac 上登入。請按上方的「在這台 Mac 上確認」，再做一次。", "the toast says it in Chinese");
  await tick();
  assert.deepEqual(p.went, [], "not sent away to the sign-in page");
  assert.equal(p.box.hidden, false);
  const note = p.box.kids[0] as Node;
  assert.equal(note.attrs.class, "note warn");
  assert.equal(note.attrs.role, "alert");
  assert.equal(textOf(note.kids[0]), "這個瀏覽器還沒在這台 Mac 上登入");
  assert.match(textOf(note.kids[1]), /^現在核准、回答、送出和改設定，即使在這台 Mac 上也要先登入，這樣在這台電腦上跑的程式就不能代替你按。/);
  const buttons = all(note).filter((n) => n.tag === "button");
  assert.deepEqual(buttons.map(textOf), ["在這台 Mac 上確認", "用密碼登入"]);
  assert.equal(buttons[0].attrs.class, "primary");

  // Refused again meanwhile: one note, one watch.
  await assert.rejects(p.api("/api/needs/answer", {}));
  await tick();
  assert.equal(p.timers.size, 1);

  // The button has this Mac's browser opened with a code; the password, the sign-in page that comes back here.
  const pressed = { disabled: false };
  await buttons[0].attrs.onclick({ currentTarget: pressed }); await tick();
  assert.ok(p.log.includes("POST /api/login/here"));
  assert.equal(textOf(note.kids[3]), "已在這台 Mac 的瀏覽器開了一個登入頁面。那邊登入完成後，這一頁會自己繼續。");
  assert.equal(pressed.disabled, false);
  buttons[1].attrs.onclick();
  assert.deepEqual(p.went, ["/login?next=%2F%23%2F%3Foffice"]);

  // Signed in (by that page, in the same browser): the note goes and the office is read again, without reloading.
  p.went.length = 0;
  await p.look();
  assert.equal(p.box.hidden, false, "not yet");
  signedIn = true;
  await p.look();
  assert.equal(p.box.hidden, true);
  assert.deepEqual(p.box.kids, []);
  assert.equal(p.timers.size, 0);
  assert.deepEqual(p.toasts, ["已在這台 Mac 上登入，可以從剛才的地方繼續。"]);
  assert.deepEqual(p.loads, [true]);
  assert.equal(p.painted(), "", "painted anew");
  assert.deepEqual(p.went, []);
  I18N.lang = "en";
});

test("no password set: only the button; a reason from the hub in Chinese", async () => {
  I18N.lang = "zh-TW";
  const p = officePage({
    "POST /api/settings": { status: 401, body: { why: "here" } },
    "GET /api/login": { status: 200, body: { remote: false, hasPassword: false, signedIn: false } },
    "POST /api/login/here": { status: 429, body: { error: "a browser was opened a moment ago: wait 12 s", why: "wait" } },
  });
  await assert.rejects(p.api("/api/settings", { language: "en" }));
  await tick();
  const note = p.box.kids[0] as Node, buttons = all(note).filter((n) => n.tag === "button");
  assert.deepEqual(buttons.map(textOf), ["在這台 Mac 上確認"]);
  await buttons[0].attrs.onclick({ currentTarget: {} }); await tick();
  assert.equal(textOf(note.kids[3]), "剛剛已經開過瀏覽器：請等 12 秒");
  I18N.lang = "en";
});

test("refused from another computer (no why): to the sign-in page, and back where it was", async () => {
  const p = officePage({ "POST /api/plan": { status: 401, body: { error: "sign in first" } } });
  p.api("/api/plan", {});
  await tick();
  assert.deepEqual(p.went, ["/login?next=%2F%23%2F%3Foffice"]);
  assert.equal(p.box.hidden, true);
  assert.equal(p.timers.size, 0);
});

test("the note stands under the top line, also on a phone, and every way the page is refused goes through it", () => {
  assert.match(OFFICE, /<div id="top"><\/div>\n<div id="here" hidden><\/div>\n/);
  const css = (sel: string) => OFFICE.match(new RegExp(`^${sel.replace(/[.#]/g, "\\$&")} \\{([^}]*)\\}`, "m"))?.[1] ?? assert.fail(sel);
  assert.match(css("#here"), /position: sticky; top: var\(--top, 56px\);/);
  assert.match(css("#here .row"), /flex-wrap: wrap/);
  assert.match(css("#here button"), /min-height: 44px/);
  assert.doesNotMatch(OFFICE, /#here[^{]*\{[^}]*(white-space: nowrap|display: none)/);
  // A toast at the top (a phone) stands under the note, not on its reason.
  assert.match(OFFICE, /#here:not\(\[hidden\]\) ~ #toast \{ top: calc\(var\(--top, 56px\) \+ var\(--here, 0px\) \+ 8px\); \}/);
  assert.match(fn("hereNote"), /setProperty\("--here", box\.offsetHeight \+ "px"\)/);
  // A file sent up, a file shown, a restart: refused here, the note; from elsewhere, the sign-in page.
  assert.match(fn("fetchFile"), /if \(r\.status === 401\) return signInFirst\(r\);/);
  assert.match(fn("postRestart"), /if \(r\.status === 401\) return signInFirst\(r\);/);
  assert.match(OFFICE, /if \(why !== "here"\) return void location\.replace\("\/login"\);\n\s+hereNote\(\);\n\s+return failed\("Not done: this browser is not signed in on this Mac yet/);
});

test("the review, Connect and skills pages go to the sign-in page, which comes back to them once signed in", () => {
  for (const page of ["review.html", "connect.html", "skills.html"]) {
    assert.match(file(page), /if \(r\.status === 401\) \{ location\.replace\("\/login\?next=" \+ encodeURIComponent\(location\.pathname \+ location\.search \+ location\.hash\)\); return new Promise\(\(\) => \{\}\); \}/, page);
  }
});

test("every new text has its Chinese", () => {
  I18N.lang = "zh-TW";
  const texts = [
    "Confirm on this Mac", "Or sign in with the office's password.", "Signing in on this Mac…", "Signed in on this Mac.",
    "Confirm that it is you at this Mac: Atrium opens a page in this Mac's browser that signs it in. Approving, answering and changing settings need it, so that a program running here cannot press for you.",
    "Confirm that it is you at this Mac: Atrium opens a page in this Mac's browser that signs it in. Approving, answering and changing settings need it, so that a program running here cannot press for you. If this is not the Mac's default browser, open the office in that one instead.",
    "A page opened in this Mac's browser to sign it in. This page goes on by itself once that is done.",
    "This browser is not signed in on this Mac", "Sign in with the password", "Signed in on this Mac. You can go on where you were.",
    "Approving, answering, sending and changing settings now need this browser signed in, on this Mac too, so that a program running here cannot press for you.",
    "Not done: this browser is not signed in on this Mac yet. Confirm on this Mac (at the top), then do it again.",
    // What the hub says, shown as it is said.
    "that code does not sign in now: open the office here again", "this hub cannot open a browser: sign in with the password", "a browser was opened a moment ago: wait 30 s",
    "this computer's browser signs in on this computer itself", "sign in on this computer first: open the office here, or sign in with the password", "no password is set", "too many wrong passwords: wait 5 min",
  ];
  for (const t of texts) assert.notEqual(I18N.tr(t), t, t);
  for (const t of texts.slice(0, 12)) assert.ok(LOGIN.includes(t) || OFFICE.includes(t), `${t} is on a page`);
  I18N.lang = "en";
});
