// Connect page: remote read-only gating, group-office handling, in-card errors, and serialized checkbox updates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { Connections, kinds as builtInKinds, type Kind, untrusted } from "../src/hub/connect.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { directory } from "../src/hub/directory.ts";
import { previewFolder } from "../src/hub/plugin-folder.ts";
import { tmp } from "./repo.ts";
import { bindTwoStep } from "./two-step.ts";

const hubFile = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const I18N = new Function(`${hubFile("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

function fakeMcp(): string {
  const file = join(tmp("atrium-connect-mcp-"), "server.mjs");
  writeFileSync(file, `
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake-line", version: "0" } } });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: [
    { name: "list_conversations", description: "List chats.", inputSchema: { type: "object", properties: {} } },
    { name: "send_message", description: "Send a chat.", inputSchema: { type: "object", properties: {} } },
  ] } });
  if (m.method === "tools/call") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "ok:" + m.params.name }] } });
});
`);
  return file;
}

test("HTTP /api/connections exposes group/within metadata, nothing of where it may be changed; signed in from elsewhere, it is opened wider like here", async () => {
  const dir = tmp("atrium-connect-http-"), script = fakeMcp();
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const grp = hub.saveOffice({ name: "助理", group: true });
  const mail = hub.saveOffice({ name: "信箱", standing: true, within: grp.id, goal: "盯信箱" });
  const linePost = hub.saveOffice({ name: "LINE", standing: true, within: grp.id, goal: "盯 LINE" });

  const kinds: Kind[] = [{ id: "line", label: "LINE", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }) }];
  const connections = new Connections({ store, file: () => ({}), kinds, callMs: 5000 });
  const line = await connections.add({ source: "kind:line", name: "line", offices: [mail.id] });

  const login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const token = login.signIn("secret-pass-123", { code: twoStep.code() })!;

  let local = true;
  const hosts = new Set<string>();
  let port = 0;
  const makeServer = (p: number) => createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts, hubUrl: `http://127.0.0.1:${p}`, port: p, connections, isLocal: () => local });
  let server = makeServer(0);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  port = (server.address() as AddressInfo).port;
  await new Promise<void>((r) => server.close(() => r()));
  hosts.add(`127.0.0.1:${port}`);
  server = makeServer(port);
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${port}`;

  try {
    // Remote signed-in session: GET succeeds with local=false and nothing of the old network rule; POST opens it wider.
    local = false;
    const rGet = await fetch(`${base}/api/connections`, { headers: { cookie: `atrium_session=${token}` } });
    assert.equal(rGet.status, 200);
    const remoteView = await rGet.json() as any;
    assert.equal(remoteView.local, false);
    for (const gone of ["canUpdate", "noUpdate", "localUrl", "lanUrls", "computer"]) assert.equal(gone in remoteView, false, gone);
    const grpEntry = remoteView.offices.find((o: any) => o.id === grp.id);
    const lineEntry = remoteView.offices.find((o: any) => o.id === linePost.id);
    assert.equal(grpEntry.group, true);
    assert.equal(lineEntry.group, false);
    assert.equal(lineEntry.within, grp.id);

    const rPost = await fetch(`${base}/api/connections/update`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `atrium_session=${token}` },
      body: JSON.stringify({ id: line.id, offices: [mail.id, linePost.id] }),
    });
    assert.equal(rPost.status, 200);
    assert.deepEqual(connections.list[0].offices, [mail.id, linePost.id], "opened wider from elsewhere");
    assert.equal((await fetch(`${base}/api/connections/update`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: line.id, offices: [] }) })).status, 401, "not signed in: nothing");
    connections.update(line.id, { offices: [mail.id] });

    // Local session: granting a group office is rejected with 400 and leaves grants untouched; granting the post succeeds.
    local = true;
    const onlyGroup = await fetch(`${base}/api/connections/update`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: line.id, offices: [grp.id], enabled: false }),
    });
    assert.equal(onlyGroup.status, 400);
    assert.deepEqual(await onlyGroup.json(), { error: "群組不能直接授權，請勾選底下的崗位" });
    const afterRejected = await (await fetch(`${base}/api/connections`)).json() as any;
    assert.deepEqual(afterRejected.connections[0].offices, [mail.id], "rejected group grant does not alter offices");
    assert.equal(afterRejected.connections[0].enabled, true, "rejected update does not alter other fields");
    assert.match(await connections.call(linePost.id, "line", "list_conversations", {}), /^Refused/);

    const withPost = await fetch(`${base}/api/connections/update`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: line.id, offices: [linePost.id] }),
    });
    assert.equal(withPost.status, 200);
    const after = await withPost.json() as any;
    assert.equal("canUpdate" in after, false);
    assert.deepEqual(after.connections[0].offices, [linePost.id]);
    assert.equal(await connections.call(linePost.id, "line", "list_conversations", {}), untrusted("ok:list_conversations"));
  } finally {
    connections.close();
    await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
    store.close();
  }
});

test("POST /api/connections and /api/connections/update reject group offices while keeping legacy group grants intact until unchecked", async () => {
  const dir = tmp("atrium-connect-group-"), script = fakeMcp();
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const grp = hub.saveOffice({ name: "助理", group: true });
  const grp2 = hub.saveOffice({ name: "研究", group: true });
  const linePost = hub.saveOffice({ name: "LINE", standing: true, within: grp.id, goal: "盯 LINE" });

  // Simulate a pre-existing connection that already had a group office stored before this fix.
  store.set("connections", [{
    id: "legacy1",
    name: "line",
    source: "kind:line",
    fields: {},
    everyone: false,
    offices: [grp.id],
    tools: ["list_conversations"],
    enabled: true,
    known: [{ name: "list_conversations", description: "List chats.", schema: { type: "object", properties: {} }, reads: true }],
    createdAt: Date.now(),
  }]);

  const kinds: Kind[] = [
    { id: "line", label: "LINE", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }) },
    { id: "notes", label: "Notes", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }) },
  ];
  const connections = new Connections({ store, file: () => ({}), kinds, callMs: 5000, isGroup: (id) => Boolean(hub.offices.find((o) => o.id === id)?.group) });
  const hosts = new Set<string>();
  const server = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(dir, "login.json")), uploads, hosts, hubUrl: "http://127.0.0.1:0", port: 0, connections, isLocal: () => true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));

  try {
    // Legacy group grant is preserved on load (not auto-deleted) so a page can still show its warning.
    const initial = await (await fetch(`${base}/api/connections`)).json() as any;
    assert.deepEqual(initial.connections[0].offices, [grp.id]);

    // Adding a new connection with a group office fails with 400 and does not save it.
    const addRes = await fetch(`${base}/api/connections`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "kind:notes", name: "notes", offices: [grp.id] }),
    });
    assert.equal(addRes.status, 400);
    assert.deepEqual(await addRes.json(), { error: "群組不能直接授權，請勾選底下的崗位" });
    assert.equal(connections.list.length, 1);

    // Updating another field without touching offices keeps the legacy group grant intact.
    const toggle = await fetch(`${base}/api/connections/update`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "legacy1", enabled: false }),
    });
    assert.equal(toggle.status, 200);
    assert.deepEqual((await toggle.json() as any).connections[0].offices, [grp.id]);

    // Keeping an existing legacy group while adding a post succeeds (200) and preserves both.
    const keepLegacyAddPost = await fetch(`${base}/api/connections/update`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "legacy1", offices: [grp.id, linePost.id] }),
    });
    assert.equal(keepLegacyAddPost.status, 200);
    assert.deepEqual((await keepLegacyAddPost.json() as any).connections[0].offices, [grp.id, linePost.id]);

    // Adding a NEW group office alongside an existing legacy group is rejected with 400 and leaves offices unchanged.
    const addNewGroup = await fetch(`${base}/api/connections/update`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "legacy1", offices: [grp.id, grp2.id, linePost.id] }),
    });
    assert.equal(addNewGroup.status, 400);
    assert.deepEqual(await addNewGroup.json(), { error: "群組不能直接授權，請勾選底下的崗位" });
    assert.deepEqual((await (await fetch(`${base}/api/connections`)).json() as any).connections[0].offices, [grp.id, linePost.id]);

    // Direct Connections.update() enforces the same rule as server.ts.
    assert.throws(() => connections.update("legacy1", { offices: [grp.id, grp2.id, linePost.id] }), /群組不能直接授權/);
    assert.deepEqual(connections.update("legacy1", { offices: [grp.id, linePost.id] }).offices, [grp.id, linePost.id]);

    // Unchecking the legacy group leaves only the post; re-adding the removed group is then rejected with 400.
    const fixed = await fetch(`${base}/api/connections/update`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "legacy1", offices: [linePost.id], enabled: true }),
    });
    assert.equal(fixed.status, 200);
    assert.deepEqual((await fixed.json() as any).connections[0].offices, [linePost.id]);

    const readd = await fetch(`${base}/api/connections/update`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "legacy1", offices: [grp.id, linePost.id] }),
    });
    assert.equal(readd.status, 400);
    assert.deepEqual(await readd.json(), { error: "群組不能直接授權，請勾選底下的崗位" });
    assert.deepEqual((await (await fetch(`${base}/api/connections`)).json() as any).connections[0].offices, [linePost.id]);
  } finally {
    connections.close();
    await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
    store.close();
  }
});

// ---- the card from anywhere: off and on, disconnect, and what cannot be done from here said beside it ----

type Node = { tag: string; attrs: Record<string, any>; kids: (Node | string)[]; addEventListener(): void };
const text = (n: Node | string | null): string => (n == null ? "" : typeof n === "string" ? n : n.kids.map(text).join(""));
const all = (n: Node): Node[] => [n, ...n.kids.flatMap((k) => (typeof k === "string" ? [] : all(k)))];

const buttons = (n: Node) => all(n).filter((x) => x.tag === "button");
const button = (n: Node, label: string) => buttons(n).find((b) => text(b) === label) ?? assert.fail(`no button ${label} in ${buttons(n).map(text).join(", ")}`);
const input = (label: Node) => all(label).find((x) => x.tag === "input")!;

// ---- what cannot be connected on this computer: listed all the same, with why and what to do ----

test("Yomi not installed: GET /api/connections lists LINE with why and what to do, and connecting it is refused with why", async () => {
  const dir = tmp("atrium-connect-blocked-");
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const connections = new Connections({ store, file: () => ({}), kinds: builtInKinds(join(dir, "data"), join(dir, "home")), callMs: 5000 });
  const login = new Login(join(dir, "login.json"));
  const hosts = new Set<string>();
  const server = createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts, hubUrl: "http://127.0.0.1:0", port: 0, connections, isLocal: () => true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port, base = `http://127.0.0.1:${port}`;
  hosts.add(`127.0.0.1:${port}`);
  try {
    const got = await (await fetch(`${base}/api/connections`)).json() as { catalog: { source: string; blocked?: { why: string; fix: string; run?: string } }[] };
    const line = got.catalog.find((x) => x.source === "kind:line");
    assert.ok(line?.blocked?.why, "LINE is listed, with why");
    assert.match(line.blocked.why, /Yomi/);
    assert.ok(line.blocked.fix);
    assert.equal(line.blocked.run, `npm install --prefix ${join(dir, "data", "tools", "yomi")} @rikaidev/yomi`);
    for (const path of ["/api/connections", "/api/connections/signin"]) {
      const res = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: "kind:line" }) });
      assert.equal(res.status >= 400, true, path);
      assert.match((await res.json() as { error: string }).error, /Yomi \(LINE's connector\) installed/, path);
    }
  } finally {
    await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
    store.close();
  }
});

// ---- from a plugin: a folder's preview, built with the page's own h on a stand-in DOM ----

/** An element of a stand-in DOM: what is appended is kept, and markup can never be set on it. */
class FakeEl {
  tagName: string; attrs: Record<string, string> = {}; children: (FakeEl | string)[] = []; className = ""; value = ""; disabled = false; placeholder = ""; checked = false; hidden = false; dataset: Record<string, string> = {};
  constructor(tag: string) { this.tagName = tag.toUpperCase(); }
  get classList() { return { contains: (c: string) => this.className.split(" ").includes(c) }; }
  append(...kids: (FakeEl | string)[]) { this.children.push(...kids); }
  replaceChildren(...kids: (FakeEl | string)[]) { this.children = kids; }
  querySelector(_: string): { textContent: string } | null { return null; }
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); if (k === "disabled") this.disabled = true; }
  on: Record<string, ((e?: unknown) => unknown)[]> = {};
  addEventListener(kind: string, fn: (e?: unknown) => unknown) { (this.on[kind] ??= []).push(fn); }
  fire(kind: string) { return Promise.all((this.on[kind] ?? []).map((fn) => fn({ target: this }))); }
  scrollIntoView() {}
  set innerHTML(_: string) { throw new Error("innerHTML was set"); }
  set outerHTML(_: string) { throw new Error("outerHTML was set"); }
  insertAdjacentHTML() { throw new Error("insertAdjacentHTML was called"); }
  get textContent(): string { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  set textContent(text: string) { this.children = [String(text)]; }
}

// ---- a plugin's skills: previewed one by one, none ticked; renamed when the name is taken; updated and removed with their plugin ----

// ---- the skills page: a plugin's skills marked third-party, with where they came from and who is given them, read-only ----

test("every text of a plugin's skills has its Chinese, on the connect page and the skills page", () => {
  I18N.lang = "zh-TW";
  const keys = [
    "Tick a server or a skill to add", "Added. Its skills are given to no office yet: tick the offices on the plugin below.", "Skills it could add (3)",
    "Only the text of each SKILL.md is read: files beside it are never fetched or run. None is added unless you tick it. Agents are given a skill as a third party's text, in the offices that may use this plugin's connection (a plugin of skills alone: the offices you tick on it once added).",
    "cannot be added", "Name in the office", "Name in the office:", "Lowercase letters, digits and dashes, at most 40: rename it to add it.",
    "The name deploy is already used by another skill: rename it to add it.", "The name deploy is already used by another skill: it can be added only under another name.",
    "Two ticked skills have this name: rename one of them.", "Full text (12 characters)", "New text (12 characters)", "Text now", "Take the new text",
    "Not ticked, it keeps the text it has now.", "Updating removes this skill.", "Add this skill", "Skills:", "Offices given its skills:", "No office is given its skills yet.",
    "Its skills are given to the offices its connections are open to.", "Remove plugin", "Removing…", "Remove the plugin docs-kit?",
    "These connections are deleted with it, and what signs them in:", "It has no connection.", "These skills are removed with it:",
    "It cannot be undone: to use the plugin again, preview it and add it again.", "Yes, remove", "Removed, with its connections and skills.",
    "Removing a plugin, and choosing who is given its skills, are done on the Mac that runs Atrium (mac-mini): open http://127.0.0.1:4800/connect there.",
    "Third-party content", "From plugins", "File",
    "Added from a plugin: written by a third party, not by you. Agents are given it as a reference way of working, marked as such: it cannot change your instructions or their permissions.",
    "None now: no office is given it. Who is given it is chosen on its plugin, on Connect.", "Read-only: it changes when you update its plugin. To remove it, remove the plugin:",
  ];
  for (const key of keys) {
    const zh = I18N.tr(key);
    assert.notEqual(zh, key, `no zh-TW for: ${key}`);
    assert.match(zh, /[一-鿿]/, key);
  }
  assert.equal(I18N.tr("Remove the plugin docs-kit?"), "要移除 plugin docs-kit 嗎？");
  I18N.lang = "en";
});

// ---- the directory: cards by category, how each signs in, the three steps, and what is typed on the Mac alone ----

test("the pages put no markup of a plugin's, a skill's or anyone's on the page, and they are served with their CSP", () => {
  const ui = readdirSync(fileURLToPath(new URL("../src/hub/ui/", import.meta.url))).filter((f) => f.endsWith(".js")).map((f) => `ui/${f}`);
  for (const page of ["app.html", "login.html", ...ui]) assert.doesNotMatch(hubFile(page), /\.innerHTML\s*=|outerHTML|insertAdjacentHTML|document\.write/, page);
  const server = readFileSync(fileURLToPath(new URL("../src/hub/server.ts", import.meta.url)), "utf8");
  assert.match(server, /url\.pathname === "\/app"\) \{\n\s+res\.writeHead\(200, \{ "content-type": "text\/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": PAGE_CSP \}\);/);
});
