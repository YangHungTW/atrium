// /app's offices (src/hub/ui/offices.js): which projects can be given, why one cannot be closed,
// the hub's refusals in Chinese; and that a refused closing leaves the office its connections.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { KIND, kindOf, keepsOpen, projectRows } from "../src/hub/ui/offices.js";
import { Hub } from "../src/hub/hub.ts";
import { Login } from "../src/hub/login.ts";
import { Store } from "../src/hub/store.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";

const file = (name: string) => readFileSync(new URL(`../src/hub/${name}`, import.meta.url), "utf8");
const UI = file("ui/offices.js"), APP = file("app.html");
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
I18N.lang = "zh-TW";

test("what an office is, and the projects it can be given", () => {
  assert.deepEqual([{ id: "main" }, { id: "a" }, { id: "b", standing: true }, { id: "c", group: true }].map(kindOf), ["main", "projects", "duty", "group"]);
  assert.ok(["main", "projects", "duty", "group"].every((k) => k in KIND));
  const offices = [{ id: "a", name: "A", projects: ["/p/one", "/p/client", "/elsewhere"] }, { id: "b", name: "B", projects: ["/p/two"] }];
  const projects = ["one", "client/app", "two", "two/deep", "free"].map((name) => ({ name, path: `/p/${name}` }));
  const rows = Object.fromEntries(projectRows(projects, offices, "a").map((r: any) => [r.name, [r.mine, r.inside, r.owner]]));
  assert.deepEqual(rows, {
    "/p/client": [true, null, null], "/elsewhere": [true, null, null], // its own that the hub does not list are still there to take away
    one: [true, null, null], "client/app": [false, "/p/client", null], two: [false, null, "B"], "two/deep": [false, null, "B"], free: [false, null, null],
  });
});

test("why an office cannot be closed yet", () => {
  const o = { id: "g", name: "G" };
  assert.equal(keepsOpen(o, [o], []), null);
  assert.match(keepsOpen(o, [o], [{ name: "Ann" }])!, /Ann/);
  assert.match(keepsOpen(o, [o, { id: "d", name: "信件", within: "g" }], [])!, /信件/);
});

function world() {
  const dir = tmp("atrium-offices-ui-"), store = new Store(join(dir, "atrium.sqlite"));
  for (const p of ["one", "two"]) mkdirSync(join(dir, "projects", p), { recursive: true });
  return { dir, store, hub: new Hub({ store, projectsRoot: join(dir, "projects"), postsRoot: join(dir, "posts") }) };
}

test("what the hub refuses of an office is said in Chinese", () => {
  const { hub, store } = world();
  const a = hub.saveOffice({ name: "A", projects: ["one"] }), g = hub.saveOffice({ name: "G", group: true });
  hub.saveOffice({ name: "D", standing: true, goal: "x", within: g.id });
  const wrong: (() => unknown)[] = [
    () => hub.saveOffice({ name: "a" }), () => hub.saveOffice({ name: " " }), () => hub.saveOffice({ name: "P", standing: true }),
    () => hub.saveOffice({ name: "P", standing: true, goal: "x", allow: ["&&"] }), () => hub.saveOffice({ name: "B", projects: ["one"] }),
    () => hub.saveOffice({ id: a.id, projects: ["/nowhere/at/all"] }), () => hub.saveOffice({ id: a.id, maxConcurrent: 99 }), () => hub.removeOffice(g.id),
  ];
  const said = wrong.map((f) => { try { f(); } catch (e) { return (e as Error).message; } return assert.fail(String(f)); });
  said.push("Ann of the office A works in /p/one: fire them first, or leave the project where it is", "Ann still works in /p/one: fire them before taking the project from A", "Ann still works in A: fire everyone there first", "the plan \"p\" of A is still under way");
  for (const s of said) assert.match(I18N.tr(s), /[一-鿿]/, s);
  store.close();
});

test("an office the hub refuses to close keeps its connections; one it closes is forgotten by them", async () => {
  const { dir, hub, store } = world(), forgot: string[] = [], hosts = new Set<string>();
  const g = hub.saveOffice({ name: "G", group: true }), d = hub.saveOffice({ name: "D", standing: true, goal: "x", within: g.id });
  const server = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(dir, "login.json")), uploads: new Uploads({ dir: join(dir, "uploads"), store }), hosts, hubUrl: "http://127.0.0.1:0", isLocal: () => true, connections: { forget: (id: string) => forgot.push(id) } as any });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));
  const close = (id: string) => fetch(`${base}/api/offices/remove`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
  try {
    assert.equal((await close(g.id)).status, 400);
    assert.deepEqual(forgot, []);
    assert.equal((await close(d.id)).status, 200);
    assert.deepEqual(forgot, [d.id]);
  } finally { server.close(); store.close(); }
});

test("/app has the offices: each change goes to the hub, closing and letting go are asked in place", () => {
  for (const api of ["/api/offices", "/api/offices/remove", "/api/fire", "/api/hire", "/api/settings"]) assert.ok(UI.includes(`"${api}"`), api);
  assert.match(UI, /confirmIn\(f, "close", /);
  assert.match(UI, /confirmIn\(f, `fire:\$\{e\.id\}`, /);
  assert.doesNotMatch(UI, /innerHTML|insertAdjacentHTML|\bconfirm\(/);
  assert.match(APP, /out\.push\(\.\.\.O\.groups\(row, grp\)\)/);
  // another front desk: the one there goes first (the hub has one at a time), once it was asked; what goes with them is said before
  assert.match(UI, /f\.sure === "swap" \? [^\n]*run\(started, fire, hire\(p\)\)/);
  assert.match(UI, /confirmIn\(f, "leave", /);
  assert.match(UI, /asks\.length \? part\("還沒回答的提問"/);
  // the limits it shows are the hub's
  assert.match(UI, /NAME_MAX = 40, GOAL_MAX = 2000/);
  const hub = file("hub.ts");
  assert.match(hub, /String\(input\.name \?\? ""\)\.trim\(\)\.slice\(0, 40\)/);
  assert.match(hub, /next\.goal = [^\n]*slice\(0, 2000\)/);
});

test("deleting an office is called that, and is offered at the top of its view", () => {
  assert.match(UI, /btn\("刪除", \(\) => toDelete\(f, o\), "danger"\)/);
  assert.match(UI, /kind === "main" \? null : btn\("刪除"/, "not for the main one, which holds what no other has");
  assert.doesNotMatch(UI, /"關閉 office"|"確定關閉"/);
});

test("settings: a duty stands in the frame of the office it belongs to", () => {
  assert.match(UI, /class: "offbox"[^\n]*face\(o\), o\.group \? h\("div", \{ class: "offkids" \}, kids\.map\(\(k\) => face\(k, o\)\)/);
  assert.match(UI, /（在 \$\{up\.name\} 底下）/, "and is said to who does not see it");
});

test("models: picked from a list for a platform, a place and a person; Main is not shown as an office", () => {
  const M = readFileSync(new URL("../src/hub/ui/models.js", import.meta.url), "utf8");
  assert.match(APP, /MODELS\.ofPlatform\(p, c, put\)/);
  assert.match(APP, /models: "\/api\/models"/);
  assert.match(APP, /b\.quiet\.filter\(\(c\) => c\.id !== "main" \|\| c\.members\.length\)/);
  assert.match(UI, /M\.ofPlace\(o, "lead"/);
  assert.match(UI, /o\.id !== "main" \|\| peopleOf\("main"\)\.length/);
  assert.match(M, /ask\(e\.nextModel, true\) \}, "現在就換"/);
  assert.match(M, /其他，自己輸入…/, "a model no list names can still be given");
});

test("direct hand-offs: the limits are said, why an office cannot is said, and the default can be had back", () => {
  assert.match(UI, /同一件事最多來回 \$\{t\.perThread\} 次、每小時最多 \$\{t\.perHour\} 次/);
  for (const k of ["post", "group", "office"]) assert.match(UI, new RegExp(`\\b${k}: "[^"]+"`), k);
  assert.match(UI, /officeTrust: null/);
  assert.match(UI, /"回到預設值"/);
  assert.match(UI, /kind === "duty" \|\| kind === "group" \? trustWhy\(o\)/);
});
