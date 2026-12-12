// A plan's card says where the plan is: one line with the stage it is at and the next one that
// waits on the user ("Stage 3/6: …"), the other stages only counted; on a phone only the first.
// The page gets the stages with the plans of /api/state (src/core/stages.ts); nothing is kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { stageView } from "../src/core/stages.ts";
import type { AgentAdapter, AgentEvent, Plan, PlanItem, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

const item = (id: string, status: PlanItem["status"] = "planned", kind: PlanItem["kind"] = "work"): PlanItem =>
  ({ id, to: "Mika", title: `Item ${id}`, body: "", dependsOn: [], kind, status });
const plan = (status: Plan["status"], items: PlanItem[], more: Partial<Plan> = {}) =>
  ({ status, items, gate: "npm test", ...more }) as Pick<Plan, "items" | "gate" | "status" | "gateRun" | "landed">;
const at = (p: ReturnType<typeof plan>) => { const v = stageView(p); return [v.stageIndex === null ? null : v.stages[v.stageIndex]?.id ?? "end", v.waitingFor === null ? null : v.stages[v.waitingFor].id]; };

test("the stage a plan is at, and the next one that waits on the user", () => {
  // approve, item:a, item:c (a check), item:b, gate, deliver
  const items = (a: PlanItem["status"], c: PlanItem["status"], b: PlanItem["status"]) => [item("a", a), item("c", c, "check"), item("b", b)];
  assert.deepEqual(stageView(plan("proposed", items("planned", "planned", "planned"))).stages.map((s) => s.id), ["approve", "item:a", "item:c", "item:b", "gate", "deliver"]);
  assert.deepEqual(at(plan("proposed", items("planned", "planned", "planned"))), ["approve", "approve"], "approving it is the user's, now");
  assert.deepEqual(at(plan("running", items("running", "planned", "planned"))), ["item:a", "deliver"]);
  assert.deepEqual(at(plan("running", items("done", "running", "planned"))), ["item:c", "deliver"]);
  assert.deepEqual(at(plan("gating", items("done", "done", "done"))), ["gate", "deliver"]);
  assert.deepEqual(at(plan("blocked", items("done", "failed", "blocked"))), ["item:c", "deliver"]);
  assert.deepEqual(at(plan("blocked", items("done", "done", "done"), { gateRun: { status: "failed", command: "npm test", startedAt: 0, results: [] } })), ["gate", "deliver"]);
  assert.deepEqual(at(plan("done", items("done", "done", "done"))), ["deliver", "deliver"], "landing it or opening its pull request is the user's");
  assert.deepEqual(at(plan("done", items("done", "done", "done"), { landed: { at: 1, commits: {} } })), ["end", null], "landed: past the last stage, nothing waits");
  assert.deepEqual(at(plan("cancelled", items("done", "cancelled", "cancelled"))), [null, null]);
  assert.deepEqual(at(plan("rejected", items("planned", "planned", "planned"))), [null, null]);
  // Without a gate the running plan goes on to the delivery once its items are done.
  assert.deepEqual(at(plan("running", [item("a", "done")], { gate: undefined })), ["deliver", "deliver"]);
});

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_o: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt() { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() {}
}

test("/api/state gives every plan its stages, the one it is at and the next that is yours; the hub keeps none of it", async () => {
  const data = tmp("atrium-stages-"), root = tmp("atrium-projects-");
  mkdirSync(join(root, "shop"), { recursive: true });
  const store = new Store(join(data, "atrium.sqlite")), uploads = new Uploads({ dir: join(data, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: root, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new Fake(p) });
  hub.updateSettings({ independentChecks: false });
  const m = await hub.hire({ platform: "claude", role: "manager", name: "Nadia" });
  await hub.hire({ platform: "claude", cwd: join(root, "shop"), name: "Mika" });
  hub.submitPlan(m.id, "Cart", [{ id: "w1", to: "Mika", title: "Cart button", body: "x", accept: ["ok"] }], "npm test");
  const hosts = new Set<string>();
  const server = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(data, "login.json")), uploads, hosts, hubUrl: "http://127.0.0.1:0", isLocal: () => true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));
  try {
    const state = await (await fetch(`${base}/api/state`)).json() as any;
    const p = state.plans[0];
    assert.deepEqual(p.stages.map((s: any) => [s.kind, s.name]), [["approve", "Approve the plan"], ["implement", "Cart button"], ["gate", "Gate"], ["pr", "Land or open a pull request"]]);
    assert.equal(p.stageIndex, 0);
    assert.equal(p.waitingFor, 0);
    hub.resolvePlan(p.id, true);
    const after = (await (await fetch(`${base}/api/state`)).json() as any).plans[0];
    assert.deepEqual([after.stageIndex, after.waitingFor], [1, 3]);
    assert.ok(!("stages" in hub.snapshot().plans[0]), "not kept on the plan");
  } finally {
    await new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  }
});

/** The page's own stageLine, drawn with an h() that translates what it is given, as the page's does. */
function drawn(p: object, lang: "en" | "zh-TW") {
  I18N.lang = lang;
  const fn = page.match(/^function stageLine\(p\) \{[\s\S]*?^\}$/m)?.[0] ?? assert.fail("stageLine is in office.html");
  type Node = { attrs: Record<string, string>; kids: (Node | string)[] };
  const h = (_tag: string, attrs: Record<string, string>, ...kids: unknown[]): Node =>
    ({ attrs, kids: kids.flat().filter((k) => k !== null && k !== undefined).map((k) => (typeof k === "string" ? I18N.tr(k) : k as Node)) });
  const node = new Function("h", "tr", `${fn}; return stageLine;`)(h, I18N.tr)(p) as Node | null;
  const text = (n: Node | string): string => (typeof n === "string" ? n : n.kids.map(text).join(""));
  const part = (cls: string) => node?.kids.find((k) => typeof k !== "string" && k.attrs.class === cls);
  I18N.lang = "en";
  return { node, now: part("stage-now") && text(part("stage-now")!), you: part("stage-you") && text(part("stage-you")!) };
}

test("the card's line, in English and in Chinese: the stage now and the next one that is yours, nothing else", () => {
  const running = { ...stageView(plan("running", [item("a", "done"), item("b", "running")])) };
  running.stages[2].name = "Cart button";
  assert.deepEqual([drawn(running, "en").now, drawn(running, "en").you], ["Stage 3/5: Cart button", "Next for you: Land or open a pull request"]);
  assert.deepEqual([drawn(running, "zh-TW").now, drawn(running, "zh-TW").you], ["第 3/5 階：Cart button", "下一個等你的：合併或開 PR"]);
  const gating = stageView(plan("gating", [item("a", "done")]));
  assert.equal(drawn(gating, "zh-TW").now, "第 3/4 階：關卡");
  // When the stage now is the user's, it says so and names no other.
  const proposed = stageView(plan("proposed", [item("a")]));
  assert.deepEqual([drawn(proposed, "en").now, drawn(proposed, "en").you], ["Stage 1/4: Approve the plan · yours", undefined]);
  assert.deepEqual([drawn(proposed, "zh-TW").now, drawn(proposed, "zh-TW").you], ["第 1/4 階：核准計畫 · 等你", undefined]);
  // Landed, cancelled, or a plan from a hub that gives no stages: no line.
  assert.equal(drawn(stageView(plan("done", [item("a", "done")], { landed: { at: 1, commits: {} } })), "en").node, null);
  assert.equal(drawn(stageView(plan("cancelled", [item("a", "cancelled")])), "en").node, null);
  assert.equal(drawn({ id: "x" }, "en").node, null);
});

test("the line is on the plan's cards and adds to them; on a phone it is the one line 'Stage n/m: …'", () => {
  const work = page.match(/^function work\(\) \{[\s\S]*?^\}$/m)?.[0] ?? "";
  assert.match(work, /p\.pr \? pill\("PR " [^\n]*\),\n {6}stageLine\(p\),\n {6}p\.items\.map\(/, "in Work, between the plan's title and its items");
  const need = page.match(/^function need\(n\) \{[\s\S]*?^\}$/m)?.[0] ?? "";
  assert.match(need, /stageLine\(D\.state\.plans\.find\(\(p\) => p\.id === \/\^\(\?:plan\|land\|stuck\|pr\):\(\[\^:\]\+\)\/\.exec\(n\.id\)\?\.\[1\]\)\),/);
  // What the cards said and offered is all still there.
  for (const kept of [
    `h("pre", { "data-s": n.id }, n.text)`,
    `n.options.map((o, i) => h("button", { class: i === 0 ? "primary" : o.startsWith("cancel") ? "danger" : "", onclick: () => press(o) }, o[0].toUpperCase() + o.slice(1)))`,
    `n.review ? h("a", { href: n.review, class: "seg" }, h("span", {}, "Review the result")) : null`,
    `"Dismiss")`,
  ]) assert.ok(need.includes(kept), kept);
  for (const kept of [`pill(p.status === "done" ? "ready to land" : p.status`, `h("a", { style: "flex:1 1 200px;font-weight:600", href: "/review/" + p.id }, p.title)`, `h("span", { class: "muted" }, i.to + " · " + tr(i.status))`]) assert.ok(work.includes(kept), kept);
  // A phone: only the stage now, wrapped rather than cut.
  assert.ok(page.includes("@media (pointer: coarse) and (max-height: 500px), (max-width: 700px) { .stage .stage-you { display: none; } }"));
  assert.match(page, /\.stage > span \{ min-width: 0; overflow-wrap: anywhere; \}/);
});

test("the stage words are in both languages", () => {
  I18N.lang = "zh-TW";
  for (const [en, zh] of [["Approve the plan", "核准計畫"], ["Gate", "關卡"], ["Land or open a pull request", "合併或開 PR"], ["yours", "等你"], ["Stage 2/6: Gate", "第 2/6 階：關卡"], ["Next for you: Approve the plan", "下一個等你的：核准計畫"]]) assert.equal(I18N.tr(en), zh, en);
  I18N.lang = "en";
  for (const en of ["Approve the plan", "Stage 2/6: Gate", "Next for you: Gate"]) assert.equal(I18N.tr(en), en);
});
