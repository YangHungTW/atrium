// /app's offices (src/hub/ui/offices.js): which projects can be given, why one cannot be closed,
// the hub's refusals in Chinese; and that a refused closing leaves the office its connections.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { KIND, kindOf, keepsOpen, projectRows } from "../src/hub/ui/offices.js";
import { GH_HELP, PROJECT_NAME, SOURCES, ghHelp, matches, nameProblem, repoState, rowWhy } from "../src/hub/ui/projects.js";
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

// ---- where an office's projects come from (ui/projects.js): a folder there, GitHub, or a new one ----
const SRC = file("ui/projects.js");

test("projects: three ways in the office and in a new one; no path is typed", () => {
  assert.deepEqual(SOURCES.map(([k, l]) => [k, l]), [["folders", "現有資料夾"], ["github", "GitHub"], ["new", "建立新專案"]]);
  assert.match(UI, /P\.pick\(f, o, projectRows\(C\.projects\.projects, all\(\), o\.id\)\)/, "the office's part");
  assert.match(UI, /P\.pickNew\(f, projectRows\(C\.projects\.projects, all\(\), null\)\)/, "and the new office's");
  assert.doesNotMatch(UI, /開好之後再給它專案/);
  // A new office takes the folders ticked with it, and opens on GitHub or a new project to finish there.
  assert.match(UI, /given\.length \? \{ projects: given \}/);
  assert.match(UI, /openOffice\(made\.id, f\.make === "projects" \? f\.src : undefined\)/);
  assert.match(UI, /const openNewOffice = [^\n]*\["office", "projects"\]/);
  for (const api of ['"/api/projects/github"', '"/api/projects/clone"', '"/api/projects/create"', 'loadSettings("projects")']) assert.ok(SRC.includes(api), api);
  assert.doesNotMatch(SRC, /placeholder: "[^"]*(路徑|path)/i, "no box asks for a path");
  assert.doesNotMatch(SRC + UI, /innerHTML|insertAdjacentHTML|outerHTML|\bconfirm\(/);
});

test("projects: each folder says whether it is git, given, inside one given, another office's, or worked in", () => {
  const offices = [{ id: "a", name: "A", projects: ["/p/one", "/p/mono"] }, { id: "b", name: "B", projects: ["/p/two"] }];
  const projects = [{ name: "one", path: "/p/one", git: true }, { name: "mono/app", path: "/p/mono/app", git: true }, { name: "two", path: "/p/two", git: true }, { name: "notes", path: "/p/notes", git: false }, { name: "busy", path: "/p/busy", git: true }];
  const rows = Object.fromEntries(projectRows(projects, offices, "a").map((r: any) => [r.name, r]));
  const people = [{ name: "Ann", role: "worker", officeId: "a", cwd: "/p/one/.wt/ann" }, { name: "Bo", role: "worker", officeId: "b", cwd: "/p/busy" }, { name: "Mia", role: "manager", officeId: "a", cwd: "/p" }];
  const w = (n: string) => rowWhy(rows[n], people, "a");
  assert.deepEqual(w("one").chips.map(([t]: string[]) => t), ["git", "已指派", "1 位進行中"]);
  assert.equal(w("one").off, true);
  assert.match(w("one").why!, /Ann 還在這裡工作（1 位進行中），先讓他們離開才能移出/);
  assert.equal(w("mono/app").off, true);
  assert.match(w("mono/app").why!, /已經包含在指派的 mono 裡/);
  assert.equal(w("two").off, true);
  assert.match(w("two").why!, /屬於 B：一個專案只屬於一間 office/);
  assert.equal(w("notes").off, false);
  assert.deepEqual(w("notes").chips.map(([t]: string[]) => t), ["非 git"]);
  assert.match(w("notes").why!, /不是 git 專案/);
  assert.equal(w("busy").off, true);
  assert.match(w("busy").why!, /其他 office 的 Bo 正在這裡工作/);
  assert.deepEqual(w("busy").chips.map(([t]: string[]) => t), ["git", "1 位進行中"]);
  // The search box hides in place what does not match: no drawing again under the caret.
  assert.equal(matches("", "x"), true);
  assert.equal(matches(" MONO ", "mono/app"), true);
  assert.equal(matches("shop", "mono/app", "B"), false);
  assert.match(SRC, /box\.addEventListener\("input", apply\)/);
  assert.match(SRC, /r\.hidden = !matches\(box\.value, r\.dataset\.find\)/);
  assert.match(SRC, /btn\("重新掃描", \(\) => void loadSettings\("projects"\)\)/);
});

test("projects: GitHub not installed, not signed in, or unsure is said with the command to run, a copy button and one to check again", () => {
  assert.equal(ghHelp({ status: "ready" }), null);
  assert.equal(ghHelp({ status: "missing" })!.cmd, "brew install gh");
  assert.match(ghHelp({ status: "missing" })!.title, /這台 Mac 還沒安裝 GitHub CLI（gh）/);
  assert.equal(ghHelp({ status: "logged_out" })!.cmd, "gh auth login");
  assert.match(ghHelp({ status: "logged_out" })!.title, /這台 Mac 的 GitHub CLI 還沒登入/);
  assert.match(ghHelp({ status: "logged_out" })!.say, /請在執行 Atrium 的 Mac 終端機執行 gh auth login 後再按重新檢查/);
  assert.equal(ghHelp({ status: "error" }), GH_HELP.error);
  assert.equal(ghHelp({ status: "something new" } as any), GH_HELP.error);
  assert.match(SRC, /"複製指令"/);
  assert.match(SRC, /navigator\.clipboard\.writeText\(help\.cmd\)/);
  assert.match(SRC, /btn\(G\.loading \? "檢查中…" : "重新檢查", \(\) => void loadGithub\(\)/);
  // Asked when the tab is opened, with a way to ask again.
  assert.match(SRC, /f\.src === "github" && !G\.list && !G\.loading\) void loadGithub\(\)/);
  assert.match(SRC, /"重新整理"/);
  // Wide or 390 px: long names and commands wrap, buttons are a finger high.
  assert.match(APP, /code\.cmd, pre\.cmd \{[^}]*overflow-wrap: anywhere/);
  assert.match(APP, /\.prow \.nm \{[^}]*overflow-wrap: anywhere/);
  assert.match(APP, /\.srcmode button \{[^}]*min-height: 44px/);
  assert.match(APP, /\.src \.btn, \.src \.btn\.sm, \.src \.srcfind \{ min-height: 44px; \}/);
  assert.match(APP, /\.prow \{[^}]*min-height: 44px/);
});

test("projects: a repository here is ticked, another office's is said, one not here is cloned once; a folder in the way can be renamed", () => {
  const repo = (localPath: string | null, office: string | null) => ({ name: "shop", nameWithOwner: "octo/shop", localPath, office });
  assert.equal(repoState(repo(null, null), "A"), "remote");
  assert.equal(repoState(repo("/p/shop", "A"), "A"), "mine");
  assert.equal(repoState(repo("/p/shop", "B"), "A"), "other");
  assert.equal(repoState(repo("/p/shop", null), "A"), "local");
  assert.match(SRC, /"已在本機"/);
  assert.match(SRC, /已在本機，屬於 \$\{repo\.office\}/);
  assert.match(SRC, /doing \? "下載中…" : "下載並指派"/);
  assert.match(SRC, /disabled: !!S\.busy, onclick: \(\) => void clone\(repo\)/, "locked while one is cloned");
  // 409: another name for the folder, or the folder that is there.
  assert.match(SRC, /r\.status === 409 && j\.why === "exists"/);
  assert.match(SRC, /"用這個名稱下載"/);
  assert.match(SRC, /"到「現有資料夾」勾選"/);
  assert.match(SRC, /r\.hasCommit === false \? "此 repo 尚無初始 commit，建立工作分支前需先有 commit。"/);
});

test("projects: a new one's name is checked as it is typed; GitHub with it is off unless ticked, and cannot be while gh is not ready", () => {
  const there = [{ name: "shop", path: "/p/shop" }, { name: "client/app", path: "/p/client/app" }];
  assert.match(nameProblem("")!, /先取一個名稱/);
  for (const bad of ["../x", "-a", "a b", "x/y", ".hidden", "x".repeat(65)]) assert.match(nameProblem(bad, there)!, /只能用英文字母、數字/, bad);
  assert.match(nameProblem("Shop", there)!, /已經有 shop：換一個名稱，或到「現有資料夾」直接勾選它/);
  assert.equal(nameProblem("app", there), null, "a folder deeper down is no clash");
  assert.equal(nameProblem("my-site_2.0", there), null);
  assert.equal(String(PROJECT_NAME), String(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/));
  assert.match(file("projects.ts"), /PROJECT_NAME = \/\^\[A-Za-z0-9\]\[A-Za-z0-9\._-\]\{0,63\}\$\//, "the hub's own rule");
  assert.match(SRC, /checked: ready && !!f\.withGh, disabled: !ready/);
  assert.match(SRC, /"同時建立私有 GitHub repo"/);
  assert.match(SRC, /ready \? null : status \? ghCard\(status\) : null/, "why, and what to do, next to it");
  assert.match(SRC, /"建立並指派"/);
  assert.match(SRC, /box\.addEventListener\("input", check\)/);
});

test("projects: on a phone its small buttons (重新掃描, 重新檢查, 重新整理) stay 44px high, whatever .btn.sm says there", () => {
  // The rule that makes .btn.sm 40px on a phone, and the one of the picker: the picker's must weigh more, as order would not save it.
  const weight = (sel: string) => [(sel.match(/#/g) ?? []).length, (sel.match(/[.:[]/g) ?? []).length, (sel.replace(/[.#:[][\w-]+/g, "").match(/[a-z]+/g) ?? []).length];
  const phone = APP.slice(APP.indexOf("@media (max-width: 760px) {\n  .app {"));
  assert.match(phone, /\n  \.btn\.sm \{ min-height: 40px; \}/, "the phone's rule this guards against");
  const ours = /([^\n{}]*\.src \.btn\.sm[^{]*)\{ min-height: 44px; \}/.exec(APP);
  assert.ok(ours, ".src .btn.sm is given 44px");
  const sel = ours![1].split(",").map((x) => x.trim()).find((x) => x === ".src .btn.sm")!;
  assert.ok(weight(sel).join() > weight(".btn.sm").join(), `${sel} ${weight(sel)} outweighs .btn.sm ${weight(".btn.sm")}`);
  assert.doesNotMatch(phone, /\.src \.btn[^{]*\{[^}]*min-height: (?!44px)\d+px/, "and nothing on a phone makes them lower");
  for (const label of ["重新掃描", "重新檢查", "重新整理"]) assert.match(SRC, new RegExp(`btn\\([^)]*"${label}"`), label);
});
