import { test } from "node:test";
import type { Server } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer, PAGE_CSP } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";
import assert from "node:assert/strict";
import { buildBoard, terminalName } from "../herdr-app/mods/atrium-board/model.js";
import { withBoard } from "../herdr-app/layout.mjs";
import { terminalName as hubTerminalName } from "../src/adapters/launch.ts";

const NOW = 1_800_000_000_000;
const emp = (name, role, officeId, extra = {}) => ({ id: `${name.toLowerCase()}-0001-aaaa`, name, platform: "claude", role, officeId, status: "idle", cwd: "/p", ...extra });

const STATE = {
  offices: [
    { id: "main", name: "Main", projects: [] },
    { id: "o1", name: "atrium", projects: ["/p/atrium"], team: true },
    { id: "o2", name: "yxr-nas", projects: ["/p/yxr-nas"], team: true },
    { id: "g", name: "助理", projects: [], group: true },
    { id: "mail", name: "信箱", projects: [], standing: true, within: "g" },
  ],
  employees: [
    emp("Ines", "desk", undefined),
    emp("Nils", "manager", "o1", { status: "working", currentTaskId: "tl" }),
    emp("Kai", "worker", "o1", { status: "working", currentTaskId: "t2" }),
    emp("Mio", "worker", "o1", { status: "working", currentTaskId: "t1" }),
    emp("Tomas", "worker", "o1", { status: "working", currentTaskId: "tx" }),
    emp("Sora", "worker", "o1"),
    emp("Mika", "manager", "mail", { status: "waiting", currentTaskId: "tm" }),
  ],
  tasks: [
    { id: "tl", title: "讀回報", assigneeId: "nils", status: "running", updatedAt: NOW - 60_000 },
    { id: "t1", title: "輸入框", planId: "p1", itemId: "i1", status: "running", updatedAt: NOW - 5 * 60_000 },
    { id: "t2", title: "檢查輸入框", planId: "p1", itemId: "i2", status: "running", updatedAt: NOW - 3 * 60_000 },
    { id: "tx", title: "臨時的事", status: "running", updatedAt: NOW - 60_000 },
    { id: "tm", title: "收信", status: "running", updatedAt: NOW - 4 * 60_000 },
  ],
  plans: [
    { id: "p0", officeId: "o1", title: "舊的", status: "done", items: [] },
    { id: "p1", officeId: "o1", title: "打字不中斷", status: "running", updatedAt: NOW, items: [
      { id: "i1", to: "Mio", kind: "work", status: "running" },
      { id: "i2", to: "Kai", kind: "check", status: "planned" },
      { id: "i3", to: "Mio", kind: "work", status: "done" },
    ] },
  ],
};

test("avatars: the same seed draws the same face, and the license names Notionists' CC0", async () => {
  const { avatar } = await import("../src/hub/vendor/dicebear/dicebear.js");
  const a = avatar("3032922207");
  assert.match(a, /^<svg /);
  assert.equal(avatar("3032922207"), a);
  assert.notEqual(avatar("17"), a);
  const license = (await import("node:fs")).readFileSync(new URL("../src/hub/vendor/dicebear/LICENSE", import.meta.url), "utf8");
  assert.match(license, /Notionists[\s\S]*CC0 1\.0/);
  assert.match(license, /MIT License/);
});

test("terminalName is the hub's", () => {
  for (const [n, id] of [["Mio", "9e8a59aa-x"], ["Ines", "073302bc-a454"], ["小明", "abc"], ["--Zed--", "ZZ-99"]]) assert.equal(terminalName(n, id), hubTerminalName(n, id));
});

test("board: offices as cards, lead first, tags from the plan", () => {
  const b = buildBoard({ state: STATE, now: NOW });
  assert.deepEqual(b.desk.map((m) => [m.name, m.tag]), [["Ines", "前台"]]);
  // the group with someone waiting comes first, then the working team; the empty ones are quiet
  assert.deepEqual(b.offices.map((c) => c.name), ["助理", "atrium"]);
  assert.deepEqual(b.quiet.map((c) => c.name).sort(), ["Main", "yxr-nas"]);
  const atrium = b.offices[1];
  assert.deepEqual(atrium.plan, { id: "p1", title: "打字不中斷", status: "running", done: 1, total: 3,
    // each item's state, for the plan's progress segments (src/hub/ui/signals.js planSegments)
    items: [{ status: "running", taskId: null }, { status: "planned", taskId: null }, { status: "done", taskId: null }] });
  assert.deepEqual(atrium.members.map((m) => [m.name, m.tag, m.state]), [
    ["Nils", "lead", "working"],
    ["Mio", "開發 #1", "working"],
    ["Kai", "檢查 #2", "working"],
    ["Tomas", "開發 · 臨時", "working"],
    ["Sora", "", "idle"],
  ]);
  assert.equal(atrium.members[1].minutes, 5);
  assert.equal(atrium.members[1].seed, STATE.employees.find((e) => e.name === "Mio").id);
  assert.deepEqual(b.offices[0].members.map((m) => [m.name, m.tag, m.state, m.minutes]), [["Mika", "值班 · 信箱", "waiting", 4]]);
  assert.deepEqual(b.counts, { working: 4, waiting: 1, needs: 0 });
});

test("board: Herdr's terminals give the address, the title and the waiting state", () => {
  const mio = STATE.employees.find((e) => e.name === "Mio");
  const sora = STATE.employees.find((e) => e.name === "Sora");
  const b = buildBoard({
    state: STATE, now: NOW,
    terminals: [{ address: "t-mio", name: terminalName(mio.name, mio.id), state: "live" }, { address: "t-sora", name: terminalName(sora.name, sora.id), state: "live" }],
    agents: [{ address: "t-mio", status: "working", title: "npm test", tab: "tab1" }, { address: "t-sora", status: "blocked", title: terminalName(sora.name, sora.id), tab: "tab2" }],
    spaces: [{ tabs: [{ id: "tab1", working_since: NOW - 12 * 60_000 }] }],
  });
  const m = b.offices.flatMap((c) => c.members);
  const got = (n) => m.find((x) => x.name === n);
  assert.equal(got("Mio").terminal, "t-mio");
  assert.equal(got("Mio").activity, "npm test");
  assert.equal(got("Mio").minutes, 12);
  // stuck at a question in its terminal: waiting, and its title (only the terminal's name) is not an activity
  assert.equal(got("Sora").state, "waiting");
  assert.equal(got("Sora").activity, "");
  // agent.next follows the board: the waiting team first
  assert.deepEqual(b.order, ["t-sora", "t-mio"]);
});

test("board: no hub state yet is an empty board, not an error", () => {
  assert.deepEqual(buildBoard({ state: null }), { desk: [], offices: [], quiet: [], counts: { working: 0, waiting: 0, needs: 0 }, order: [] });
});

// The shape of DustyPolk's office layout, as atrium-office already changed it.
const BASE = {
  id: "root", type: "row", preview: "layouts/office.svg", background: "canvas",
  children: [
    { id: "sidebar", type: "column", size: { px: 268 }, children: [
      { id: "brand", type: "block", content: { mod: "workspace-chrome" }, size: { px: 46 } },
      { id: "sidebar-lists", type: "column", children: [
        { id: "spaces", type: "block", content: { mod: "spaces" }, size: { weight: 1 } },
        { id: "atrium", type: "block", content: { mod: "atrium", props: { hub: "x" } }, size: { weight: 1 } },
      ] },
    ] },
    { id: "work", type: "column", children: [
      { id: "tabs", type: "block", content: { mod: "tabs" }, size: { px: 42 } },
      { id: "office", type: "block", content: { mod: "office" }, size: { px: 250 } },
      { id: "work-body", type: "row", children: [
        { id: "main", type: "block", tab: "active" },
        { id: "panel", type: "column", size: { px: 368 }, children: [{ id: "panel-body", type: "stack", children: [] }] },
      ] },
    ] },
  ],
};

test("withBoard: board in the sidebar, spaces hidden, no office picture, needs on the right", () => {
  const hub = "http://127.0.0.1:4800";
  const out = withBoard(BASE, { hub, width: 340 });
  const json = JSON.stringify(out);
  assert.doesNotMatch(json, /"mod":"office"/);
  assert.equal(out.preview, undefined);
  const sidebar = out.children[0];
  assert.deepEqual(sidebar.size, { px: 340 });
  const lists = sidebar.children[1].children;
  assert.deepEqual(lists.map((c) => [c.id, c.content.mod, Boolean(c.hidden)]), [["board", "atrium-board", false], ["spaces", "spaces", true]]);
  assert.equal(lists[0].content.props.hub, hub);
  const panel = out.children[1].children[1].children[1];
  assert.deepEqual(panel.children.map((c) => c.id), ["atrium", "panel-body"]);
  assert.deepEqual(panel.children[1].size, { weight: 1 });
  // the base is left as it was
  assert.match(JSON.stringify(BASE), /"mod":"office"/);
});

test("withBoard: a base without spaces is refused, one without a panel gets the needs under the board", () => {
  assert.throws(() => withBoard({ id: "root", type: "row", children: [] }, { hub: "h" }), /spaces/);
  const out = withBoard({ id: "root", type: "column", children: [{ id: "spaces", type: "block", content: { mod: "spaces" } }, { id: "main", type: "block", tab: "active" }] }, { hub: "h" });
  assert.deepEqual(out.children.map((c) => c.id), ["board", "spaces", "atrium", "main"]);
  // a hidden panel (the office layout's own) is left hidden, and the needs go under the board
  const hidden = structuredClone(BASE);
  hidden.children[1].children[2].children[1].hidden = true;
  const o2 = withBoard(hidden, { hub: "h" });
  assert.deepEqual(o2.children[0].children[1].children.map((c) => [c.id, c.size?.weight]), [["board", 2], ["spaces", 1], ["atrium", 1]]);
  assert.deepEqual(o2.children[1].children[1].children[1].children.map((c) => c.id), ["panel-body"]);
});

function get(server: Server, path: string): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((done) => {
    const req = Object.assign(Readable.from([]), { method: "GET", url: path, headers: { host: "127.0.0.1:4800" }, socket: { remoteAddress: "127.0.0.1" } });
    const sent: Record<string, string> = {};
    const res = {
      headersSent: false, statusCode: 200,
      setHeader(name: string, value: string) { sent[name.toLowerCase()] = String(value); },
      writeHead(status: number, more: Record<string, string> = {}) { this.statusCode = status; this.headersSent = true; for (const [k, v] of Object.entries(more)) sent[k.toLowerCase()] = String(v); return this; },
      end(data?: string | Buffer) { done({ status: this.statusCode, headers: sent, body: String(data ?? "") }); },
    };
    server.emit("request", req, res);
  });
}

test("/app, stage 3: a plan, the conversation and a live terminal open in the focus area; ⌘K finds people, plans and actions", () => {
  const page = readFileSync(new URL("../src/hub/app.html", import.meta.url), "utf8");
  // a plan: its review, sending an item back, Land, the gate again, a pull request; asked in place, never confirm()
  for (const api of ["/api/review/", "/api/revise", "/api/land", "/api/gate", "/api/pr", "/api/pr/merge"]) assert.ok(page.includes(api), api);
  assert.doesNotMatch(page, /\bconfirm\(/);
  assert.match(page, /function viewPlan\(f\)/);
  // the plan rows open the plan here; with a modifier key, the full review page as before
  assert.match(page, /e\.metaKey \|\| e\.ctrlKey \|\| e\.shiftKey\) return; e\.preventDefault\(\); openPlan\(p\.id\)/);
  // the conversation: what the user asked the leads, and a reply to one of them
  assert.match(page, /conversation\(st, f\)/); // worked out in ui/talk.js: test/app-talk-ui.test.ts
  assert.match(page, /replyTo: \{ task: replier\.to \}, attachmentIds/);
  // a live terminal: xterm from vendor, its events, keys and size posted back; read-only remains, and is the phone's first
  for (const x of ['<script src="/vendor/xterm/xterm.js"></script>', '<link rel="stylesheet" href="/vendor/xterm/xterm.css">', "/api/term/in", "/api/term/size", "new EventSource(`/api/term/"]) assert.ok(page.includes(x), x);
  assert.match(page, /live: canLive && !phone\.matches/);
  // no retrying by itself: each try would put another viewer on the terminal
  assert.match(page, /es\.onerror = over;/);
  // ⌘K
  assert.match(page, /\(e\.metaKey \|\| e\.ctrlKey\) && e\.key\.toLowerCase\(\) === "k"/);
  for (const g of ['grp: "人"', 'grp: "計畫"', 'grp: "動作"']) assert.ok(page.includes(g), g);
  assert.doesNotMatch(page, /innerHTML/);
});

test("/app, settings: its own tab (the settings, platforms, connections, signing in, push, the hub), each change posted, a restart asked in place", () => {
  const page = readFileSync(new URL("../src/hub/app.html", import.meta.url), "utf8");
  for (const api of ['"/api/settings"', '"/api/connections"', '"/api/login"', '"/api/push"', '"/api/hub/restart"', '"/api/login/out"']) assert.ok(page.includes(api), api);
  assert.match(page, /function viewSettings\(\)/);
  assert.match(page, /S\.tab === "set" \? viewSettings\(\)/);
  // the nav and the phone's tab bar open it here, not on another page
  assert.match(page, /tab\("set", "設定"\)/);
  assert.doesNotMatch(page, /away\("設定"/);
  // a setting is posted as it is changed; a platform by its own key
  assert.match(page, /setSetting\(\{ platforms: \{ \[p\.id\]: \{ enabled: v \} \} \}/);
  // a restart: asked once; if work would be stopped, asked again with what it is; then watched until a new hub answers
  assert.match(page, /r\.status === 409 && j\.why === "busy"/);
  assert.match(page, /body: JSON\.stringify\(force \? \{ force: true \} : \{\}\)/);
  assert.match(page, /now\.bootId !== before/);
  // a platform's details: its roles, how many at once, its model; the user's Chrome only after asking in place
  assert.match(page, /function platformMore\(p, c\)/);
  assert.match(page, /MODELS\.ofPlatform\(p, c, put\)/);
  assert.match(page, /askIn\(C, "chrome"\)/);
  // the password (at least 10 characters), two-step verification bound again here with its QR code and backup codes, or turned off after asking
  for (const api of ['"/api/login/set"', '"/api/login/two-step/start"', '"/api/login/two-step/finish"', '"/api/login/two-step/drop"']) assert.ok(page.includes(api), api);
  assert.match(page, /pw\.value\.length < 10/);
  assert.ok(page.includes('<script src="/vendor/qrcode/qrcodegen.js"></script>\n<script src="/qr.js"></script>'));
  assert.match(page, /qrSvg\(t\.uri, /);
  assert.match(page, /C\.two = \{ backup: j\.backup \}/);
  assert.match(page, /confirmIn\(C, "drop", /);
  // letting other computers in is asked first; closing it is not
  assert.match(page, /!v \? loginAct\("\/api\/login\/set", \{ open: false \}/);
  // connections here: one opened in the focus area (who may use it, its tools, signing in, test, off, disconnect, delete), or adding one
  assert.match(page, /function viewConn\(f\)/);
  assert.match(page, /function viewAddConn\(f\)/);
  for (const api of ['"/api/connections/update"', '"/api/connections/test"', '"/api/connections/restart"', '"/api/connections/disconnect"', '"/api/connections/reconnect"', '"/api/connections/remove"', '"/api/connections/revoke"', '"/api/connections/signin"', '"/api/connections/signin-cancel"', '"/api/connections/google-client"', "/api/connections/impact?id="]) assert.ok(page.includes(api), api);
  // Restarting one by force is answered by the hub (POST /api/connections/restart), as test and reconnect are.
  const serverTs = readFileSync(new URL("../src/hub/server.ts", import.meta.url), "utf8");
  for (const api of ["remove", "revoke", "test", "restart", "disconnect"]) assert.match(serverTs, new RegExp(`if \\(id === "${api}"\\) (await )?deps\\.connections\\.${api}\\(String\\(body\\.id \\?\\? ""\\)\\);`), api);
  // OAuth comes back to /app
  assert.match(page, /"\/api\/connections\/oauth\/ticket", \{ id: c\.id, back: "app" \}/);
  // a tool that changes things is asked about in place before it is opened; a reading one opens at once
  assert.match(page, /if \(e\.target\.checked && !t\.reads\) \{ e\.target\.checked = false; return askIn\(f, `tool:\$\{t\.name\}`\)/);
  // turning off and disconnecting say first who loses it
  assert.match(page, /askImpact\("off"\)/);
  assert.match(page, /askImpact\("disconnect"\)/);
  // a remote server by its https address, every tool closed
  assert.match(page, /made\(\{ source: "remote", name: g\("name"\), url: g\("url"\)/);
  // LINE's phone sign-in here too: the checks first, the PIN and LINE's deadline counting down, a new PIN, Cancel, why it ended
  assert.match(page, /function phoneSignIn\(x, who, now, again\)/);
  assert.match(page, /phoneSignIn\(x, \{ source: x\.source \}/);
  assert.match(page, /phoneSignIn\(cat, \{ id: c\.id \}/);
  for (const api of ['"/api/connections/signin-renew"']) assert.ok(page.includes(api), api);
  assert.match(page, /querySelectorAll\("\.countdown\[data-until\]"\)/);
  // in the Connect page's words, one wording in i18n.js
  assert.ok(page.includes('tr("In LINE: Home → Settings → Account → Allow login on other devices is on.")'));
  // /i18n.js once (it declares a const), and the settings left alone when only the office's state changed
  assert.equal(page.split('<script src="/i18n.js"></script>').length, 2);
  assert.match(page, /dataOnly && S\.tab === "set"/);
  assert.match(page, /I18N\.lang = "zh-TW"/);
  // the hub's English is put through i18n.js
  assert.ok(page.includes('<script src="/i18n.js"></script>'));
  // the old pages are gone: nothing leads to them
  assert.doesNotMatch(page, /"舊版介面"|href: "\/"[,} ]/);
  // the look and the agents' language are chosen here: the theme on this device (before anything is drawn), the language posted
  assert.match(page, /row\("主題", "這個裝置自己記得"/);
  assert.match(page, /\["", "跟著系統"\], \["light", "淺色"\], \["dark", "深色"\]/);
  assert.match(page, /setSetting\(\{ language: e\.target\.value \}/);
  assert.ok(page.indexOf('localStorage.getItem("atrium-theme")') < page.indexOf("<style>"), "the theme is set before the styles draw");
  assert.doesNotMatch(page, /\bconfirm\(/);
  assert.doesNotMatch(page, /innerHTML/);
});

test("/app: the office as one page (/m leads there), the board's model and its home-screen manifest", async () => {
  const dir = tmp("atrium-m-");
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const login = new Login(join(dir, "login.json"));
  const server = createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts: new Set(["127.0.0.1:4800"]), hubUrl: "http://127.0.0.1:4800", port: 4800 });
  try {
    const old = await get(server, "/m");
    assert.equal(old.status, 302);
    assert.equal(old.headers.location, "/app");
    const page = await get(server, "/app");
    assert.equal(page.status, 200);
    assert.equal(page.headers["content-security-policy"], PAGE_CSP);
    assert.equal(page.headers["cache-control"], "no-store");
    assert.match(page.body, /import \{ buildBoard \} from "\/ui\/board-model\.js"/);
    for (const api of ["/api/state", "/api/needs", "/api/needs/answer", "/api/instruct", "/api/say", "/api/screen/", "/api/reports", "/api/read", "/api/interrupt"]) assert.ok(page.body.includes(api), api);
    // what agents and others wrote is put in as text, never as HTML
    assert.doesNotMatch(page.body, /innerHTML/);
    // the reports column: none yet, and a `before` that is not a time is ignored
    const reports = await get(server, "/api/reports?before=nope&limit=5");
    assert.equal(reports.status, 200);
    assert.deepEqual(JSON.parse(reports.body), { reports: [], more: false, unread: 0 });
    const model = await get(server, "/m/board-model.js");
    assert.equal(model.status, 200);
    assert.match(model.headers["content-type"], /javascript/);
    assert.match(model.body, /export function buildBoard/);
    const manifest = JSON.parse((await get(server, "/m/manifest.webmanifest")).body);
    assert.deepEqual([manifest.start_url, manifest.scope, manifest.id], ["/app", "/", "/m"]);
    assert.equal(JSON.parse((await get(server, "/manifest.webmanifest")).body).start_url, "/");
    // the avatars: DiceBear Notionists, served from vendor with its licenses, same face for the same seed
    assert.match(page.body, /import \{ face, tagClass, platformTitle, PLATFORMS \} from "\/ui\/avatar\.js"/);
    const dice = await get(server, "/vendor/dicebear/dicebear.js");
    assert.equal(dice.status, 200);
    assert.match(dice.headers["content-type"], /javascript/);
    assert.equal((await get(server, "/vendor/dicebear/../server.ts")).status, 404);
    assert.equal((await get(server, "/vendor/xterm/xterm.js")).status, 200);
  } finally {
    store.close();
  }
});

test("board: free in its terminal while the office tests what it handed in is not idle: the gate for the lead, a verify or the check of a turn for a worker", () => {
  const state = {
    offices: [{ id: "o1", name: "atrium", projects: ["/p"], team: true }],
    employees: [
      { id: "l", name: "Ida", role: "manager", officeId: "o1", status: "idle", platform: "claude" },
      { id: "w", name: "Tom", role: "worker", officeId: "o1", status: "idle", platform: "claude", currentTaskId: "t1" },
      { id: "v", name: "Ivy", role: "worker", officeId: "o1", status: "idle", platform: "claude", currentTaskId: "t2" },
    ],
    tasks: [{ id: "t1", status: "running", updatedAt: 10, planId: "p1", itemId: "a", title: "x" }, { id: "t2", status: "running", updatedAt: 20, planId: "p1", itemId: "b", title: "y" }],
    plans: [{ id: "p1", officeId: "o1", title: "P", status: "gating", updatedAt: 1, gateRun: { status: "running", command: "npm test", startedAt: 30, results: [] },
      items: [{ id: "a", status: "done" }, { id: "b", status: "running", verifyRun: { status: "running", at: 40 } }] }],
  };
  const b = buildBoard({ state, now: 100 });
  const m = Object.fromEntries(b.offices[0].members.map((x) => [x.name, x.checking]));
  assert.deepEqual(m.Ida, { what: "跑關卡：npm test", since: 30 });
  assert.deepEqual(m.Tom, { what: "檢查、整合交出的工作", since: 10 });
  assert.deepEqual(m.Ivy, { what: "跑驗收指令", since: 40 });
});
