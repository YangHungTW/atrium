// Web Push: the encryption a browser can open (RFC 8291's own example, and a round trip as a browser
// decrypts), the VAPID signature, which endpoints may be sent to, the subscriptions, and what is pushed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { encrypt, checkSubscription, pushHost, vapidAuth, newVapid, Push, messageOf, idOf, pushNew, type Send } from "../src/hub/push.ts";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login, SESSION_COOKIE } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";

const b = (s: string) => Buffer.from(s, "base64url");

/** What a browser does with a message: its own private key and auth secret open it (RFC 8291 §3.4). */
function decrypt(msg: Buffer, uaPrivate: Buffer, auth: Buffer): string {
  const salt = msg.subarray(0, 16), rs = msg.readUInt32BE(16), idlen = msg[20], asPublic = msg.subarray(21, 21 + idlen), ct = msg.subarray(21 + idlen);
  assert.equal(rs, 4096);
  const ecdh = createECDH("prime256v1"); ecdh.setPrivateKey(uaPrivate);
  const ua = ecdh.getPublicKey(), secret = ecdh.computeSecret(asPublic);
  const ikm = Buffer.from(hkdfSync("sha256", secret, auth, Buffer.concat([Buffer.from("WebPush: info\0"), ua, asPublic]), 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(plain.at(-1), 2, "the last record ends with 0x02");
  return plain.subarray(0, -1).toString();
}

// RFC 8291, Appendix A.
const RFC = {
  plain: "When I grow up, I want to be a watermelon",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

test("push: a message a browser opens with its own key (RFC 8291's example, and a fresh one)", () => {
  const known = encrypt(Buffer.from(RFC.plain), { p256dh: RFC.uaPublic, auth: RFC.auth }, { privateKey: b(RFC.asPrivate) }, b(RFC.salt));
  assert.equal(known.toString("base64url"), RFC.body, "byte for byte the RFC's answer");
  assert.equal(decrypt(known, b(RFC.uaPrivate), b(RFC.auth)), RFC.plain);
  assert.equal(known.length, 16 + 4 + 1 + 65 + RFC.plain.length + 1 + 16);
  // a browser's own keys, a one-time server key each time
  const ua = createECDH("prime256v1"); ua.generateKeys();
  const keys = { p256dh: ua.getPublicKey().toString("base64url"), auth: Buffer.alloc(16, 7).toString("base64url") };
  const one = encrypt(Buffer.from("等你 · atrium"), keys), two = encrypt(Buffer.from("等你 · atrium"), keys);
  assert.equal(decrypt(one, ua.getPrivateKey(), Buffer.alloc(16, 7)), "等你 · atrium");
  assert.notDeepEqual(one, two, "a new salt and key every time");
});

test("push: the VAPID header is a JWT for the endpoint's origin, signed with the hub's key", () => {
  const v = newVapid();
  assert.equal(b(v.publicKey).length, 65);
  const h = vapidAuth("https://fcm.googleapis.com/fcm/send/abc", v, "mailto:atrium@example.com", 1_000_000_000_000);
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(h)!;
  assert.ok(m, h);
  assert.deepEqual(JSON.parse(b(m[1]).toString()), { typ: "JWT", alg: "ES256" });
  assert.deepEqual(JSON.parse(b(m[2]).toString()), { aud: "https://fcm.googleapis.com", exp: 1_000_000_000 + 12 * 3600, sub: "mailto:atrium@example.com" });
  assert.equal(m[4], v.publicKey);
  const raw = b(v.publicKey);
  const pub = createPublicKey({ key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") }, format: "jwk" });
  assert.ok(verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key: pub, dsaEncoding: "ieee-p1363" }, b(m[3])));
});

test("push: only the browsers' push services are sent to", () => {
  for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/QN", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x", "https://api.push.apple.com/x"]) assert.ok(pushHost(ok), ok);
  for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://evil.com/fcm.googleapis.com", "https://fcm.googleapis.com.evil.com/x", "https://127.0.0.1/x", "https://user:pw@fcm.googleapis.com/x", "https://notify.windows.com.evil/x", "nope", "file:///etc/passwd"]) assert.ok(!pushHost(bad), bad);
});

test("push: a subscription is checked before it is kept", () => {
  const ua = createECDH("prime256v1"); ua.generateKeys();
  const good = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: Buffer.alloc(16).toString("base64url") } };
  const s = checkSubscription(good, "iPhone Safari", 5);
  assert.deepEqual(s, { ...good, at: 5, agent: "iPhone Safari" });
  assert.match(checkSubscription(null) as string, /subscription/);
  assert.match(checkSubscription({ ...good, endpoint: "https://evil.com/x" }) as string, /push service/);
  assert.match(checkSubscription({ ...good, keys: { ...good.keys, p256dh: "abc" } }) as string, /P-256/);
  assert.match(checkSubscription({ ...good, keys: { ...good.keys, auth: Buffer.alloc(8).toString("base64url") } }) as string, /16 bytes/);
  assert.match(checkSubscription({ ...good, keys: { ...good.keys, auth: "a+b/" } }) as string, /base64url/);
});

function memory() {
  const kv = new Map<string, unknown>();
  return { get: <T>(k: string) => kv.get(k) as T | undefined, set: (k: string, v: unknown) => void kv.set(k, structuredClone(v)), kv };
}
function browser(endpoint: string) {
  const ua = createECDH("prime256v1"); ua.generateKeys();
  const auth = Buffer.alloc(16, 3);
  return { ua, auth, sub: checkSubscription({ endpoint, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } }) as never };
}

test("push: the hub keeps one key, sends to each browser what it alone can read, and drops one that is gone", async () => {
  const store = memory();
  const sent: { url: string; headers: Record<string, string>; body: Buffer }[] = [];
  const status = new Map([["https://web.push.apple.com/gone", 410]]);
  const send: Send = async (url, init) => { sent.push({ url, headers: init.headers, body: init.body }); return { status: status.get(url) ?? 201 }; };
  const push = new Push({ store, send });
  assert.equal(new Push({ store, send }).publicKey, push.publicKey, "the same key after a restart");
  const phone = browser("https://web.push.apple.com/phone"), gone = browser("https://web.push.apple.com/gone");
  push.subscribe(phone.sub); push.subscribe(gone.sub); push.subscribe(phone.sub);
  assert.equal(push.list.length, 2, "the same browser once");
  assert.ok(!JSON.stringify(push.list).includes("phone"), "the list names no endpoint");
  const r = await push.send({ title: "提問 · atrium", body: "要不要導向 /app？", tag: "question:q1", url: "/app#needs" }, { urgent: true });
  assert.deepEqual(r, { sent: 1, dropped: 1, failed: 0 });
  assert.equal(push.list.length, 1);
  assert.equal(push.has("https://web.push.apple.com/phone"), true);
  const toPhone = sent.find((x) => x.url.endsWith("/phone"))!;
  assert.equal(toPhone.headers["content-encoding"], "aes128gcm");
  assert.equal(toPhone.headers.urgency, "high");
  assert.match(toPhone.headers.authorization, /^vapid t=.+, k=/);
  assert.equal(toPhone.headers.topic.length, 32);
  assert.deepEqual(JSON.parse(decrypt(toPhone.body, phone.ua.getPrivateKey(), phone.auth)), { title: "提問 · atrium", body: "要不要導向 /app？", tag: "question:q1", url: "/app#needs" });
  // a test to one browser only, and unsubscribing by the id the list gives
  sent.length = 0;
  push.subscribe(browser("https://fcm.googleapis.com/fcm/send/other").sub);
  await push.send({ title: "t", body: "b", tag: "test", url: "/app" }, { only: idOf("https://fcm.googleapis.com/fcm/send/other") });
  assert.deepEqual(sent.map((x) => x.url), ["https://fcm.googleapis.com/fcm/send/other"]);
  assert.equal(push.unsubscribe(idOf("https://web.push.apple.com/phone")), true);
  assert.equal(push.list.length, 1);
  // a push service that fails is counted and kept
  const flaky = new Push({ store: memory(), send: async () => { throw new Error("offline"); } });
  flaky.subscribe(phone.sub);
  assert.deepEqual(await flaky.send({ title: "t", body: "b", tag: "x", url: "/" }), { sent: 0, dropped: 0, failed: 1 });
  assert.equal(flaky.list.length, 1);
});

test("push: what waits on the user is pushed, in short; the rest is not", () => {
  assert.deepEqual(messageOf({ id: "question:q", kind: "question", title: "Yuna 問：/m 要直接導向 /app 嗎？", office: "atrium" }, true),
    { title: "提問 · atrium", body: "Yuna 問：/m 要直接導向 /app 嗎？", tag: "question:q", url: "/app#needs" });
  assert.equal(messageOf({ id: "plan:p", kind: "plan", title: "Approve plan: S5c", office: "pi-atrium" }, false)!.body, "S5c");
  assert.equal(messageOf({ id: "plan:p", kind: "plan", title: "x", office: "" }, true)!.title, "計畫要核准");
  for (const k of ["question", "waiting", "stuck", "plan", "land", "referral"]) assert.ok(messageOf({ id: k, kind: k, title: "x" }, true), k);
  for (const k of ["setup", "refused", "pr"]) assert.equal(messageOf({ id: k, kind: k, title: "x" }, true), undefined, k);
  assert.equal(messageOf({ id: "q", kind: "question", title: "長".repeat(300) }, true)!.body.length, 140);
});

test("push: only what is the user's to decide is pushed (counted): a team resolving conflicts, a plan with nothing to land, a stuck plan its manager is putting right are not; once one of them becomes the user's it is pushed, once", async () => {
  const sent: string[] = [];
  const push = { list: [{ id: "a", at: 1, service: "web.push.apple.com" }], send: async (m: { tag: string }) => { sent.push(m.tag); return { sent: 1, dropped: 0, failed: 0 }; } };
  const n = (id: string, kind: string, title: string, options: string[] = []) => ({ id, kind, title, text: "", options, office: "Shop" });
  const tells = [
    n("land:p1", "land", "解衝突中：結帳頁改版"), n("land:p2", "land", "Resolving: Checkout"), n("land:p3", "land", "計畫做完了，沒有改動要合併：看一下庫存"),
    n("stuck:p4:1", "stuck", "計畫卡住，等負責人處理：修測試", ["cancel plan"]), n("stuck:p5:1", "stuck", "Stuck, with its manager: Fix the tests", ["cancel plan"]),
    n("branch:/work/shop\natrium/desk-kai-1", "branch", "辦公室正在驗證 Kai 的工作：改表單", ["land anyway", "judge"]), n("branch:/work/shop\natrium/desk-kai-2", "branch", "團隊正在修：Kai 的工作"),
    n("held:e:t:limit", "held", "排隊：數箱子"),
  ];
  const decide = [
    n("question:q", "question", "Kai 問你"), n("waiting:e:1", "waiting", "Kai 在終端機等你"), n("stuck:p6:1", "stuck", "計畫卡住，等你決定：修測試", ["rerun gate", "cancel plan"]), n("plan:p7", "plan", "核准計畫：年底大掃除", ["approve", "reject"]),
    n("land:p8", "land", "可以合併：每週盤點", ["land"]), n("land:p9", "land", "合併不了，和你的專案資料夾衝突：改結帳頁", ["resolve"]), n("referral:r1", "referral", "轉交給 Shop：買鑰匙", ["approve"]),
  ];
  const told = new Set<string>();
  assert.equal(await pushNew(push as never, tells as never, told, true), 0);
  assert.deepEqual([sent, [...told]], [[], []], "nothing sent, and none of them taken for told");
  assert.equal(await pushNew(push as never, [...tells, ...decide] as never, told, true), 7);
  assert.deepEqual(sent, decide.map((d) => d.id));
  assert.equal(await pushNew(push as never, [...tells, ...decide] as never, told, true), 0, "told once");
  // The team is done resolving, the manager gave up: the same card (the same id) is now the user's, and that is pushed, once.
  const theirs = [n("land:p1", "land", "可以合併：結帳頁改版", ["land"]), n("stuck:p4:1", "stuck", "計畫卡住，等你決定：修測試", ["cancel plan"])];
  assert.equal(await pushNew(push as never, theirs as never, told, true), 2);
  assert.deepEqual(sent.slice(-2), ["land:p1", "stuck:p4:1"]);
  assert.equal(await pushNew(push as never, theirs as never, told, true), 0);
  assert.equal(sent.length, 9);
  // The hub's own loop starts from what is the user's to decide: a card that only told when the hub started is pushed when it becomes theirs.
  assert.match(readFileSync(fileURLToPath(new URL("../src/hub/server.ts", import.meta.url)), "utf8"), /function watchPush\(\): void \{\n    const told = new Set\(needs\(hub\)\.filter\(theirsToDecide\)\.map\(\(n\) => n\.id\)\);/);
});

test("push: the notification opens 待辦, not the card: the old page, open already, does not come to 待辦 from an address with a card after #needs", () => {
  // Tried in a browser on the old page at a phone's width (r7): from #board, the address #needs/<id> shows no tab at all, where #needs shows 待辦.
  // The service worker sends an open page exactly that way (sw.js: navigate to the address). Until the old page is gone the link names no card.
  for (const [id, kind] of [["question:q1", "question"], ["plan:p1", "plan"], ["land:p1", "land"], ["stuck:p1:7", "stuck"], ["waiting:e1:7", "waiting"], ["referral:r1", "referral"]]) {
    assert.deepEqual([messageOf({ id, kind, title: "x" }, true)!.url, messageOf({ id, kind, title: "x" }, true)!.tag], ["/app#needs", id]);
  }
  const old = readFileSync(fileURLToPath(new URL("../src/hub/app.html", import.meta.url)), "utf8");
  assert.ok(old.includes(`addEventListener("hashchange", () => { const p = planInHash(); if (p) { S.tab = "plan"; return openPlan(p); } const t = location.hash.slice(1); if (t === "ask") return openChat(); if (t && t !== S.tab) showTab(t); });`), "the old page takes all that follows # for the name of a tab: when this no longer holds, the link can name its card");
});

test("push: only what newly waits is pushed, once; nothing when no browser subscribed", async () => {
  const sent: string[] = [];
  const push = { list: [{ id: "a", at: 1, service: "web.push.apple.com" }], send: async (m: { tag: string }) => { sent.push(m.tag); return { sent: 1, dropped: 0, failed: 0 }; } };
  const told = new Set(["question:old"]);
  const list = [{ id: "question:old", kind: "question", title: "old" }, { id: "plan:p", kind: "plan", title: "p", office: "atrium" }, { id: "setup:s", kind: "setup", title: "s" }];
  assert.equal(await pushNew(push as never, list, told, true), 1);
  assert.deepEqual(sent, ["plan:p"]);
  assert.equal(await pushNew(push as never, list, told, true), 0, "told once");
  const none = { list: [], send: async () => { throw new Error("not sent"); } };
  assert.equal(await pushNew(none as never, [{ id: "question:new", kind: "question", title: "q" }], new Set(), true), 0);
});

test("push: the hub serves the service worker and /api/push; subscribing and testing need a session", async (t) => {
  const data = tmp("atrium-push-");
  const store = new Store(join(data, "atrium.sqlite"));
  const hub = new Hub({ store, uploads: new Uploads({ dir: join(data, "uploads"), store }), projectsRoot: data, postsRoot: join(data, "posts") });
  hub.updateSettings({ language: "zh-TW" });
  const login = new Login(join(data, "login.json"));
  login.setPassword("correct horse battery");
  const cookie = `${SESSION_COOKIE}=${login.signIn("correct horse battery", { here: true })}`;
  const sent: { url: string; body: Buffer }[] = [];
  const push = new Push({ store, send: async (url, init) => { sent.push({ url, body: init.body }); return { status: 201 }; } });
  const hosts = new Set<string>();
  const server = createHubHttpServer({ hub, login, uploads: new Uploads({ dir: join(data, "uploads"), store }), hosts, hubUrl: "http://127.0.0.1:0", push });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  hosts.add(`127.0.0.1:${port}`);
  t.after(() => new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); }));
  const at = (p: string) => `http://127.0.0.1:${port}${p}`;
  const post = async (p: string, body: unknown, c?: string) => {
    const r = await fetch(at(p), { method: "POST", headers: { "content-type": "application/json", ...(c ? { cookie: c } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  };

  const sw = await fetch(at("/sw.js"));
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get("content-type")!, /javascript/);
  assert.equal(sw.headers.get("service-worker-allowed"), "/");
  const swText = await sw.text();
  assert.match(swText, /showNotification/);
  assert.doesNotMatch(swText, /innerHTML|importScripts|fetch\(/, "the worker shows text and fetches nothing");
  assert.equal((await fetch(at("/api/push"))).status, 401, "the browsers subscribed are read signed in");
  const info = await (await fetch(at("/api/push"), { headers: { cookie } })).json();
  assert.deepEqual(info, { on: true, publicKey: push.publicKey, subscriptions: [] });

  const phone = browser("https://web.push.apple.com/phone");
  const sub = { endpoint: "https://web.push.apple.com/phone", keys: (phone.sub as { keys: unknown }).keys };
  assert.equal((await post("/api/push/subscribe", { subscription: sub })).status, 401, "a session first");
  const bad = await post("/api/push/subscribe", { subscription: { ...sub, endpoint: "https://169.254.169.254/latest" } }, cookie);
  assert.equal(bad.status, 400);
  assert.match(String(bad.body.error), /push service/);
  const ok = await post("/api/push/subscribe", { subscription: sub }, cookie);
  assert.equal(ok.status, 200);
  assert.equal((ok.body.subscriptions as unknown[]).length, 1);
  assert.equal((await post("/api/push/test", { endpoint: "https://web.push.apple.com/other" }, cookie)).status, 404);
  const tried = await post("/api/push/test", { endpoint: sub.endpoint }, cookie);
  assert.deepEqual(tried.body, { sent: 1, dropped: 0, failed: 0 });
  assert.match(JSON.parse(decrypt(sent[0].body, phone.ua.getPrivateKey(), phone.auth)).body, /推播開好了/);
  assert.equal((await post("/api/push/unsubscribe", { endpoint: sub.endpoint }, cookie)).status, 200);
  assert.equal(push.list.length, 0);

  // a hub without push says so
  const off = createHubHttpServer({ hub, login, uploads: new Uploads({ dir: join(data, "uploads"), store }), hosts, hubUrl: "http://127.0.0.1:0" });
  await new Promise<void>((r) => off.listen(0, "127.0.0.1", () => r()));
  const offPort = (off.address() as AddressInfo).port;
  hosts.add(`127.0.0.1:${offPort}`);
  t.after(() => new Promise<void>((r) => { off.close(() => r()); off.closeAllConnections(); }));
  assert.deepEqual(await (await fetch(`http://127.0.0.1:${offPort}/api/push`, { headers: { cookie } })).json(), { on: false });
});
