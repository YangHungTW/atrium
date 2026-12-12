import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore: a plain module, shared with the installer
import { withAtrium } from "../herdr-app/layout.mjs";

test("the office layout gets Atrium beside the office, which keeps its height; nothing else changes", () => {
  const office = { id: "office", type: "block", size: { px: 250 }, min: 170, max: 520, content: { mod: "office" } };
  const layout = { id: "root", type: "row", titlebar: "none", children: [
    { id: "sidebar", type: "block", content: { mod: "spaces" } },
    { id: "work", type: "column", children: [{ id: "tabs", type: "block", content: { mod: "tabs" } }, office, { id: "main", type: "block", content: { tab: "active" } }] },
  ] };
  const out = withAtrium(layout, { hub: "http://127.0.0.1:4800", width: 340 });
  assert.equal(out.titlebar, "none");
  assert.deepEqual(out.children[0], layout.children[0]);
  const [tabs, row, main] = out.children[1].children;
  assert.deepEqual([tabs, main], [layout.children[1].children[0], layout.children[1].children[2]]);
  assert.deepEqual(row, {
    id: "office-row", type: "row", size: { px: 250 }, min: 170, max: 520,
    children: [
      { id: "office", type: "block", content: { mod: "office" }, size: { weight: 1 } },
      { id: "atrium", type: "block", size: { px: 340 }, min: 220, max: 640, content: { mod: "atrium", props: { hub: "http://127.0.0.1:4800" } } },
    ],
  });
  assert.deepEqual(layout.children[1].children[1], office, "the given layout is left as it was");
});

test("a layout without the office mod is refused", () => {
  assert.throws(() => withAtrium({ id: "root", type: "block", content: { mod: "tabs" } }, { hub: "x", width: 1 }), /no block showing the "office" mod/);
});

test("with a list of spaces in a column, Atrium goes under it and the office keeps its full width", () => {
  const office = { id: "office", type: "block", size: { px: 250 }, content: { mod: "office" } };
  const lists = { id: "lists", type: "column", children: [{ id: "spaces", type: "block", content: { mod: "spaces" }, size: { weight: 1 } }] };
  const layout = { id: "root", type: "row", children: [
    { id: "sidebar", type: "column", children: [{ id: "brand", type: "block", content: { mod: "chrome" } }, lists] },
    { id: "work", type: "column", children: [office, { id: "main", type: "block", content: { tab: "active" } }] },
  ] };
  const out = withAtrium(layout, { hub: "http://127.0.0.1:4800", width: 340 });
  assert.deepEqual(out.children[0].children[1].children, [
    lists.children[0],
    { id: "atrium", type: "block", content: { mod: "atrium", props: { hub: "http://127.0.0.1:4800" } }, size: { weight: 1 }, min: 140 },
  ]);
  assert.deepEqual(out.children[1], layout.children[1], "the office is not touched");
  assert.equal(lists.children.length, 1, "the given layout is left as it was");
});

// ---- the Atrium mod: what decides is refused here (401, why "here") --------------------------

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MOD = readFileSync(fileURLToPath(new URL("../herdr-app/mods/atrium/main.js", import.meta.url)), "utf8");
const HUB = "http://127.0.0.1:4801";
type El = { id?: string; kids: any[]; click?: (e: unknown, cx: unknown) => unknown };
const textOf = (n: any): string => (typeof n === "string" ? n : n?.kids ? n.kids.map(textOf).join(" ") : "");
const all = (n: any, out: El[] = []): El[] => { if (n?.kids) { out.push(n); n.kids.forEach((k: any) => all(k, out)); } return out; };

/** The mod as Herdr runs it, on stand-ins: every element keeps its id, what is in it and what a click does. */
function panel(answers: Record<string, { status: number; body: object }>) {
  const sent: { url: string; method: string; headers?: Record<string, string>; body?: string }[] = [], opened: string[] = [], pending: Promise<unknown>[] = [];
  const el = (): any => {
    const node: El = { kids: [] };
    const p: any = new Proxy(node, { get(target: any, key) {
      if (key in target) return target[key];
      if (key === "child") return (x: unknown) => { target.kids.push(x); return p; };
      if (key === "children") return (xs: unknown[]) => { target.kids.push(...xs); return p; };
      if (key === "id") return (v: string) => { target.id = v; return p; };
      if (key === "on_click") return (f: El["click"]) => { target.click = f; return p; };
      if (key === "when") return (c: unknown, f: (x: unknown) => unknown) => (c ? f(p) : p);
      return () => p;
    } });
    return p;
  };
  const stubs = {
    View: class {}, div: el, v_flex: el, h_flex: el, Input: { new: () => el() },
    InputState: { new: (o: { value: string }) => { let v = o.value; return { value: () => v, set_value: (x: string) => { v = x; }, on() {}, focus() {} }; } },
    props: () => ({ hub: HUB }), theme: () => ({}), notify() {}, checking: () => true,
  };
  const fetch = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    sent.push({ url: url.replace(HUB, ""), method: init.method ?? "GET", headers: init.headers, body: init.body });
    // What waits is read again after each answer: as the hub has it, the same.
    const a = answers[`${init.method ?? "GET"} ${url.replace(HUB, "")}`] ?? { status: 200, body: { needs: mod.needs, office: mod.office } };
    return { status: a.status, ok: a.status < 300, json: async () => a.body };
  };
  const source = MOD.replace(/^import .*$/gm, "").replace("export default class Atrium", "class Atrium");
  const Atrium = new Function("stubs", "fetch", `const { View, div, v_flex, h_flex, InputState, Input, props, theme, notify, checking } = stubs;\n${source}\nreturn Atrium;`)(stubs, fetch);
  const cx = { spawn: (f: (cx: unknown) => Promise<unknown>) => void pending.push(f(cx)), notify() {}, open_url: (u: string) => void opened.push(u) };
  const mod = new Atrium();
  mod.init({}, cx);
  const settle = async () => { while (pending.length) await pending.shift(); };
  const find = (id: string) => all(mod.render()).find((n) => n.id === id);
  return { mod, cx, sent, opened, settle, find, ids: () => all(mod.render()).map((n) => n.id).filter(Boolean) };
}
const HERE = { status: 401, body: { error: "sign in on this computer first: open the office here, or sign in with the password", why: "here" } };
const PLAN = { id: "plan:p1", kind: "plan", title: "Approve plan: tidy", text: "Approve it?", options: ["approve", "reject"], review: "/review?plan=p1" };

test("Atrium mod: an answer refused with why \"here\" is not tried again; the buttons that decide become \"decide on the office page\", with why", async () => {
  const p = panel({ "POST /api/needs/answer": HERE });
  p.mod.needs = [PLAN, { id: "land:p2", kind: "land", title: "Land plan: x", text: "Land it?", options: ["land"] }];
  p.mod.open = "plan:p1";
  assert.ok(p.find("op-plan:p1-approve"), "before: the answer buttons");
  p.mod.answer("plan:p1", "approve", p.cx);
  await p.settle();
  assert.deepEqual(p.sent.map((s) => `${s.method} ${s.url}`), ["POST /api/needs/answer", "GET /api/needs"], "sent once, then only read");
  assert.equal(p.mod.here, true);
  assert.equal(p.mod.failed, null, "not shown as the hub's error");

  const ids = p.ids();
  for (const gone of ["op-plan:p1-approve", "op-plan:p1-reject"]) assert.ok(!ids.includes(gone), gone);
  const go = p.find("op-plan:p1-office")!;
  assert.equal(textOf(go), "decide on the office page");
  assert.ok(p.find("op-plan:p1-review"), "the review page still opens: it only reads");
  const detail = textOf(p.mod.render());
  assert.match(detail, /On this Mac too, deciding needs a browser signed in to the office, so that a program running here cannot press for you\. This panel has no sign-in: decide it on the office page\./);
  go.click!({}, p.cx);
  assert.deepEqual(p.opened, [`${HUB}/#/?office`]);

  // A land card opened: no "leave on branch" either.
  p.mod.open = "land:p2";
  assert.ok(!p.ids().includes("op-land:p2-dismiss"));
  assert.ok(p.find("op-land:p2-office"));

  // Nothing that decides is sent from here any more: an answer, a dismissal, a hire, the settings, an office, a routine.
  const before = p.sent.length;
  p.mod.answer("plan:p1", "approve", p.cx);
  p.mod.post("dismiss", { id: "land:p2" }, "land:p2", p.cx);
  p.mod.hire("claude", "o1", p.cx);
  p.mod.change({ maxConcurrent: 3 }, p.cx);
  p.mod.saveOffice({ name: "new" }, p.cx);
  p.mod.saveRoutine({ at: "03:00", text: "x" }, p.cx);
  await p.settle();
  assert.equal(p.sent.length, before);
  // Reading goes on.
  p.mod.saveRoutine(null, p.cx);
  p.mod.refresh(p.cx);
  await p.settle();
  assert.deepEqual(p.sent.slice(before).map((s) => `${s.method} ${s.url}`), ["GET /api/routines", "GET /api/needs"]);
});

test("Atrium mod: the settings and hiring refused with why \"here\" lead to their page on the office", async () => {
  const p = panel({ "POST /api/settings": HERE });
  p.mod.settings = { settings: { platforms: {}, maxConcurrent: 2, taskTimeoutMin: 0, waitingAlertMin: 5, independentChecks: true }, platforms: [] };
  p.mod.showSettings = true;
  p.mod.change({ maxConcurrent: 3 }, p.cx);
  await p.settle();
  assert.equal(p.mod.here, true);
  assert.equal(p.mod.settingsError, null);
  const go = p.find("op-settings-office")!;
  assert.equal(textOf(go), "decide on the office page");
  go.click!({}, p.cx);
  assert.deepEqual(p.opened, [`${HUB}/#/?settings`]);

  const q = panel({ "POST /api/hire": HERE });
  q.mod.office = { offices: [{ id: "o1", name: "atrium", manager: null, workers: 0, projects: [] }], managerPlatforms: [{ id: "claude", label: "Claude" }] };
  assert.ok(q.find("op-hire-o1-claude"));
  q.mod.hire("claude", "o1", q.cx);
  await q.settle();
  assert.ok(!q.ids().includes("op-hire-o1-claude"));
  q.find("op-hire-o1-office")!.click!({}, q.cx);
  assert.deepEqual(q.opened, [`${HUB}/#/?office`]);
});

test("Atrium mod: any other refusal is said as before, and the buttons stay", async () => {
  for (const answer of [{ status: 401, body: { error: "sign in first" } }, { status: 400, body: { error: "there is no such plan" } }]) {
    const p = panel({ "POST /api/needs/answer": answer });
    p.mod.needs = [PLAN];
    p.mod.open = "plan:p1";
    p.mod.answer("plan:p1", "approve", p.cx);
    await p.settle();
    assert.equal(p.mod.here, false);
    assert.deepEqual(p.mod.failed, { id: "plan:p1", message: answer.body.error });
    assert.ok(p.find("op-plan:p1-approve"));
    assert.ok(!p.ids().includes("op-plan:p1-office"));
  }
});

test("Atrium mod: refused for not being signed in, it says where to look, never that nothing waits", async () => {
  const p = panel({ "GET /api/needs": HERE });
  p.mod.refresh(p.cx);
  await p.settle();
  assert.match(p.mod.error, /signed in only/);
});

test("Atrium mod: no key or code is asked for, kept or sent; only JSON goes out", async () => {
  for (const word of [/cookie/i, /here=/, /\/api\/login/, /localStorage|sessionStorage|writeFile|keychain/i, /\.headers\.get|getSetCookie/, /token/i, /password/i]) assert.doesNotMatch(MOD, word, String(word));
  const p = panel({ "POST /api/needs/answer": HERE });
  p.mod.answer("plan:p1", "approve", p.cx);
  await p.settle();
  for (const s of p.sent) assert.ok(!s.headers || Object.keys(s.headers).join() === "content-type", JSON.stringify(s.headers));
  const kept = JSON.stringify(Object.entries(p.mod).filter(([, v]) => typeof v !== "object" || v === null || Array.isArray(v)));
  assert.doesNotMatch(kept, /sign in on this computer first|why/, "the refusal itself is not kept, only that it happened");
});
