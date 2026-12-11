// Office page hub-restart UI: placement inside Settings only, disabled explanations,
// confirmation dialog & 409 force retry, bootId auto-recovery, 60s timeout + Retry, and i18n.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login, type OwnAddress } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";

const hubFile = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = hubFile("office.html");
const I18N = new Function(`${hubFile("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^\\}`, "m"))?.[0] ?? assert.fail(`${name} is in office.html`);

test("restart button lives only at the bottom of Settings and stale banner links there only when restart is allowed", () => {
  // Rendered inside settings(), right after otherComputers(), and nowhere else.
  assert.match(page, /otherComputers\(\),\n\s*hubRestart\(\)\);/);
  assert.equal((page.match(/\bhubRestart\(/g) || []).length, 2, "only defined once and called once inside settings()");
  assert.match(page, /id: "restart-hub-btn"/);
  assert.match(page, /class: "danger", id: "restart-hub-btn"/);
  assert.match(page, /\.note \{[^}]*overflow-wrap: anywhere/);

  // Stale notice adds a jump link only when D.restart?.can is true, and never triggers restart directly.
  const notices = new Function("D", "h", "restartState", `${fn("notices")}; return notices();`) as (
    D: unknown,
    h: (tag: string, attrs: Record<string, unknown>, ...kids: unknown[]) => unknown,
    restartState: unknown,
  ) => any[];
  const h = (tag: string, attrs: Record<string, unknown>, ...kids: unknown[]) => ({ tag, attrs, kids });

  const [staleNoCan] = notices({ state: { hub: { stale: true } }, restart: { can: false } }, h, null);
  assert.equal(staleNoCan.kids[1], null);

  const [staleCan] = notices({ state: { hub: { stale: true } }, restart: { can: true } }, h, null);
  assert.ok(Array.isArray(staleCan.kids[1]));
  assert.equal(staleCan.kids[1][1].tag, "a");
  assert.equal(staleCan.kids[1][1].attrs.href, "#hub-restart");
  assert.equal(staleCan.kids[1][1].kids[0], "Go to settings to restart");

  // During restart waiting/timeout, notices() replaces the stale/failure banner.
  const [waiting] = notices({ state: { hub: { stale: true } } }, h, { phase: "waiting" });
  assert.equal(waiting.attrs.class, "stale");
  assert.match(waiting.kids[0], /Restarting the hub/);

  const [timedOut] = notices({ state: { hub: { stale: true } } }, h, { phase: "timeout" });
  assert.equal(timedOut.attrs.class, "stale bad");
  assert.match(timedOut.kids[0], /60 seconds/);
  assert.equal(timedOut.kids[1].tag, "button");
  assert.equal(timedOut.kids[1].kids[0], "Retry");

  // Normal red "hub stopped answering" banner is suppressed while restartState is active.
  assert.match(page, /failed && !restartState \?/);
});

test("whyNoRestart explains every blocked reason with actionable instructions in both languages", () => {
  const whyNoRestart = new Function("r", "tr", `${fn("whyNoRestart")}; return whyNoRestart(r);`) as (r: unknown, tr: (s: string) => string) => string;
  const lan = ["http://10.0.1.3:4800/"], computer = "mac-mini";
  const cases: [unknown, RegExp][] = [
    [{ why: "proxy", lanUrls: lan, computer }, /http:\/\/10\.0\.1\.3:4800\/.*mac-mini/],
    [{ why: "proxy", lanUrls: [], computer }, /mac-mini/],
    [{ why: "network", lanUrls: lan, computer }, /http:\/\/10\.0\.1\.3:4800\/.*mac-mini/],
    [{ why: "network", lanUrls: [], computer }, /mac-mini/],
    [{ why: "not-launchd", lanUrls: lan, computer }, /launchd/],
    [{ why: "restarting", lanUrls: lan, computer }, /restarting/i],
    [{ why: "signin", lanUrls: lan, computer }, /Sign in/i],
    [null, /terminal/i],
  ];

  for (const [input, re] of cases) {
    const en = whyNoRestart(input, (s) => s);
    assert.match(en, re);
    I18N.lang = "zh-TW";
    const zh = I18N.tr(whyNoRestart(input, (s) => I18N.tr(s)));
    assert.notEqual(zh, en, en);
    assert.match(zh, /[一-鿿]/, en);
    I18N.lang = "en";
  }

  // Verify specific zh-TW phrasing keeps the LAN address and computer name intact.
  I18N.lang = "zh-TW";
  const proxyZh = I18N.tr(whyNoRestart({ why: "proxy", lanUrls: lan, computer }, (s) => I18N.tr(s)));
  assert.match(proxyZh, /http:\/\/10\.0\.1\.3:4800\//);
  assert.match(proxyZh, /mac-mini/);
  assert.match(proxyZh, /對外網址/);
  I18N.lang = "en";
});

test("confirmation dialog, 409 force flow, bootId polling, terminal reconnect, and i18n are wired cleanly", () => {
  // No browser-native dialogs.
  assert.doesNotMatch(page, /\b(confirm|alert|prompt)\(/);
  // Confirmation uses existing await ask(...) for initial impact and 409 busy force retry.
  assert.match(page, /if \(!await ask\(buildRestartDialog\(info\.impact\)\)\) return;/);
  assert.match(page, /if \(res\.status === 409 && res\.json\?\.why === "busy"\) \{\s*if \(!await ask\(buildForceDialog\(res\.json\.blocking\)\)\) return;\s*res = await postRestart\(true\);/);

  // Polling constants and recovery logic: 1s poll, 60s timeout, bootId comparison, live.connect() reconnect, toast.
  assert.match(page, /const RESTART_POLL_MS = 1000;/);
  assert.match(page, /const RESTART_TIMEOUT_MS = 60_000;/);
  assert.match(page, /s\?\.hub\?\.bootId && s\.hub\.bootId !== cur\.prevBootId/);
  assert.match(page, /if \(live && picked === live\.id\) live\.connect\(\);/);
  assert.match(page, /toast\("Hub restarted\."\);/);
  assert.match(page, /Date\.now\(\) - cur\.startedAt >= RESTART_TIMEOUT_MS/);

  // All key zh-TW strings translate.
  I18N.lang = "zh-TW";
  const strings = [
    "Restart hub", "Restarting…", "Go to settings to restart", "Restart the hub now?",
    "Running (2) — turns will be picked up again after the restart:",
    "No tasks are running right now.",
    "Queued (3) — will stay queued and run after the restart:",
    "No tasks are queued.",
    "… and 4 more",
    "Warning: meeting in progress — it will NOT survive a restart",
    "Meetings are kept in memory only. Restarting now will discard proposals and the meeting will not come back.",
    "Running gate(s) will be interrupted and run again from the start:",
    "Running verify command(s) will be interrupted and run again after the restart:",
    "Connection sign-in in progress will be interrupted: gmail",
    "1 open terminal view will disconnect briefly (agent terminals keep running; this page will reconnect).",
    "2 open terminal views will disconnect briefly (agent terminals keep running; this page will reconnect).",
    "Downtime is about 5–15 seconds. Agents keep running, queued work and sign-in stay, and open terminal views will reconnect after recovery.",
    "Work that a restart would interrupt is running:",
    "Force restart the hub anyway?",
    "Restarting the hub… This page will come back automatically.",
    "Hub restarted.",
    "The hub did not come back within 60 seconds.",
    "Retry",
    "gate: Ship it",
    "verify: Lint (Mika)",
    "meeting: Design",
    "merging a meeting's proposals: Design",
  ];
  for (const s of strings) {
    assert.notEqual(I18N.tr(s), s, s);
  }
  assert.match(I18N.tr("Hub restarted."), /已重開/);
  I18N.lang = "en";
});

test("GET /api/hub/restart includes lanUrls and computer name for actionable disabled guidance", async () => {
  const dir = tmp("atrium-restart-view-");
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const login = new Login(join(dir, "login.json"));
  const own: OwnAddress[] = [
    { address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: true },
    { address: "10.0.1.3", netmask: "255.255.255.0", family: "IPv4", internal: false },
  ];
  const server: Server = createHubHttpServer({
    hub, login, uploads,
    hosts: new Set(["127.0.0.1:4800", "office.example"]),
    hubUrl: "http://127.0.0.1:4800", port: 4800,
    interfaces: () => own, isLocal: () => true,
  });
  try {
    const view = (host: string) => new Promise<{ status: number; json: any }>((done) => {
      const req = Object.assign(Readable.from([]), { method: "GET", url: "/api/hub/restart", headers: { host }, socket: { remoteAddress: "127.0.0.1" } });
      const r = {
        headersSent: false, statusCode: 200,
        setHeader() {},
        writeHead(status: number) { this.statusCode = status; this.headersSent = true; return this; },
        end(data?: string | Buffer) { done({ status: this.statusCode, json: JSON.parse(String(data ?? "{}")) }); },
      };
      server.emit("request", req, r);
    });
    // Not started by launchd: it cannot restart itself, and the answer says where it runs.
    const res = await view("127.0.0.1:4800");
    assert.equal(res.status, 200);
    assert.equal(res.json.can, false);
    assert.equal(res.json.why, "not-launchd");
    assert.deepEqual(res.json.lanUrls, ["http://10.0.1.3:4800/"]);
    assert.ok(typeof res.json.computer === "string" && res.json.computer.length > 0);
    // Through a tunnel on this computer (a public name over loopback) nothing is read, this neither.
    const through = await view("office.example");
    assert.equal(through.status, 403);
    assert.equal(through.json.why, "proxy");
  } finally {
    store.close();
  }
});
