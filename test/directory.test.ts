// The directory of services on GET /api/connections: grouped by what they are for, in a fixed
// order; each with how it is set up, signed in and from where, the three steps, and what
// connecting it starts. Written in English with a Chinese text for each; never a secret in it.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Connections, kinds, offsiteOAuth, type Kind } from "../src/hub/connect.ts";
import { directory, PRESETS, STEPS, type DirectoryEntry } from "../src/hub/directory.ts";
import { staticUrlProblem } from "../src/hub/safe-net.ts";
import { Hub } from "../src/hub/hub.ts";
import { Login } from "../src/hub/login.ts";
import { Secrets } from "../src/hub/secrets.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { Store } from "../src/hub/store.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { tmp } from "./repo.ts";
import { bindTwoStep } from "./two-step.ts";

const I18N = new Function(`${readFileSync(fileURLToPath(new URL("../src/hub/i18n.js", import.meta.url)), "utf8")}; return I18N;`)() as { lang: string; tr(s: string): string };
const PORT = 4800, PUBLIC = "office.example.com", NAS = "::ffff:10.0.1.2";
const SECRETS = ["ghp-CANARY-header", "client-secret-CANARY", "at-CANARY-1", "rt-CANARY-1", "env-CANARY"];

function get(server: Server, q: { from: string; host: string; cookie?: string; headers?: Record<string, string> }): Promise<{ status: number; body: string; json: any }> {
  return new Promise((done) => {
    const req = Object.assign(Readable.from([]), { method: "GET", url: "/api/connections", headers: { host: q.host, ...(q.cookie ? { cookie: q.cookie } : {}), ...(q.headers ?? {}) }, socket: { remoteAddress: q.from } });
    const res = {
      headersSent: false, statusCode: 200, setHeader() {}, appendHeader() {},
      writeHead(status: number) { this.statusCode = status; this.headersSent = true; return this; },
      end(data?: string) { const body = String(data ?? ""); done({ status: this.statusCode, body, json: JSON.parse(body) }); },
    };
    server.emit("request", req, res);
  });
}

/** A hub with Gmail and LINE as kinds, a remote OAuth connection signed in, one with a token in a header, and the office open with two-step verification. */
function office(t: TestContext, opts: { line?: boolean; proxies?: boolean } = {}) {
  const dir = tmp("atrium-directory-");
  const store = new Store(join(dir, "atrium.sqlite")), uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const secrets = new Secrets(dir);
  secrets.write("notes", { accessToken: "at-CANARY-1", refreshToken: "rt-CANARY-1", issuer: "https://auth.example.com/a", clientId: "c", clientSecret: "client-secret-CANARY", tokenEndpoint: "https://auth.example.com/a/token" } as any);
  const at = (id: string, source: string, more = {}) => ({ id, name: id, source, fields: {}, everyone: false, offices: [], tools: [], enabled: true, known: [], createdAt: 1, ...more });
  const notesRemote = { url: "https://mcp.example.com/m/notes", transport: "http", oauth: { scopes: ["notes:read"] } };
  store.set("connections", [
    at("notes", "remote:notes", { remote: notesRemote }),
    at("keyed", "remote:keyed", { fields: { "header:Authorization": "Bearer ghp-CANARY-header" }, remote: { url: "https://mcp.example.com/k", transport: "http" } }),
  ]);
  const gmail: Kind = { id: "gmail", label: "Gmail", category: "mail", auth: "oauth", note: "", fields: [], launch: () => ({ command: process.execPath, args: ["-e", ""], env: { X: "env-CANARY" } }) };
  const line: Kind = { id: "line", label: "LINE", category: "chat", auth: "phone", note: "", fields: [], available: () => opts.line ?? true, launch: () => ({ command: process.execPath, args: ["-e", ""] }) };
  const login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const oauth = { signedIn: (id: string) => id === "notes", signIn: async () => ({}), headers: async () => ({}), renew: async () => false, revoke: async () => ({ revoked: true, said: "" }) } as any;
  const connections = new Connections({ store, file: () => ({}), kinds: [gmail, line], oauth, callMs: 5000, offsiteOAuth: () => offsiteOAuth({ open: login.open, proxies: opts.proxies ?? true, publicCallback: true }) });
  const server = createHubHttpServer({ hub, login, uploads, hosts: new Set([`127.0.0.1:${PORT}`, PUBLIC]), hubUrl: `http://127.0.0.1:${PORT}`, port: PORT, connections, proxies: new Set(["10.0.1.2"]), localAuth: "trust" });
  t.after(() => { connections.close(); store.close(); });
  const away = `atrium_session=${login.signIn("secret-pass-123", { code: twoStep.code() })}`;
  return { server, away, notesRemote };
}

const HERE = { from: "127.0.0.1", host: `127.0.0.1:${PORT}` };
const entriesOf = (groups: { category: string; entries: DirectoryEntry[] }[]) => groups.flatMap((g) => g.entries);

test("GET /api/connections has the directory, by category in a fixed order, every value one of those allowed", async (t) => {
  const o = office(t);
  const r = await get(o.server, HERE);
  assert.equal(r.status, 200);
  const groups = r.json.directory;
  assert.deepEqual(groups.map((g: any) => g.category), ["mail", "calendar-files", "docs", "projects", "code", "design", "chat", "business"]);
  for (const g of groups) for (const e of g.entries) assert.equal(e.category, g.category, e.id);
  const all = entriesOf(groups);
  assert.deepEqual(all.map((e) => e.id).sort(), ["gmail", "google", "line", ...Object.keys(PRESETS)].sort());
  for (const e of all) {
    assert.deepEqual(Object.keys(e).sort(), ["action", "auth", "category", "id", "label", "offsite", "setup", "steps", ...(e.about ? ["about"] : []), ...(e.setup === "needs-user" ? ["needs"] : [])].sort(), e.id);
    assert.ok(["one-click", "needs-user", "unavailable"].includes(e.setup), e.id);
    assert.ok(["none", "token", "oauth"].includes(e.auth), e.id);
    assert.ok([...Object.keys(PRESETS).map((id) => `preset:${id}`), "builtin:google", "kind:gmail", "kind:line"].includes(e.action), e.id);
    assert.ok(e.offsite === "ok" || (typeof e.offsite.why === "string" && typeof e.offsite.how === "string"), e.id);
    assert.deepEqual(e.steps, STEPS);
    assert.equal(e.steps.length, 3);
    if (e.setup === "needs-user") assert.ok(e.needs?.what && e.needs.where, e.id);
  }
});

test("Notion is one-click; GitHub and Google need the user first, with what and where in Chinese; Gmail and LINE as they are", async (t) => {
  const o = office(t);
  const by = Object.fromEntries(entriesOf((await get(o.server, HERE)).json.directory).map((e) => [e.id, e]));
  assert.equal(by.notion.setup, "one-click");
  assert.equal(by.notion.action, "preset:notion");
  assert.equal(by.notion.auth, "oauth");
  assert.equal(by.github.setup, "needs-user");
  assert.equal(by.github.auth, "token");
  assert.equal(by.github.action, "preset:github");
  assert.match(by.github.needs.what, /fine-grained, read-only GitHub token/);
  assert.match(by.github.needs.where, /Connect page of this Mac/);
  assert.equal(by.google.setup, "needs-user");
  assert.equal(by.google.action, "builtin:google");
  assert.match(by.google.needs.what, /Google Cloud OAuth client for a web application \(its JSON file\)/);
  assert.match(by.google.needs.where, /^Uploaded on the Connect page of this Mac$/);
  // Gmail and LINE: what this computer has of them now; LINE without its connector is unavailable.
  assert.deepEqual([by.gmail.setup, by.gmail.auth, by.gmail.action], ["one-click", "oauth", "kind:gmail"]);
  assert.deepEqual([by.line.setup, by.line.auth, by.line.action], ["one-click", "none", "kind:line"]);
  const noLine = office(t, { line: false });
  assert.equal(entriesOf((await get(noLine.server, HERE)).json.directory).find((e) => e.id === "line")!.setup, "unavailable");
  assert.deepEqual(directory({ kinds: [], blocked: () => undefined }).flatMap((g) => g.entries).filter((e) => e.action.startsWith("kind:")).map((e) => e.setup), ["unavailable", "unavailable"]);
  // Never from elsewhere: LINE, Gmail (a program on the Mac), a token. Notion and Google as an OAuth connection is now.
  for (const id of ["line", "gmail", "github"]) assert.notEqual(by[id].offsite, "ok", id);
  assert.equal(by.notion.offsite, "ok");
  assert.notEqual(entriesOf((await get(office(t, { proxies: false }).server, HERE)).json.directory).find((e) => e.id === "notion")!.offsite, "ok");
  // Every text of it has its Chinese: labels, steps, what and where, why and how.
  I18N.lang = "zh-TW";
  try {
    assert.equal(I18N.tr(by.github.needs.what), "GitHub 的 fine-grained 唯讀 token");
    assert.equal(I18N.tr(by.github.needs.where), "這台 Mac 的連線頁");
    assert.match(I18N.tr(by.google.needs.what), /Google Cloud.*網頁.*JSON/);
    assert.equal(I18N.tr(by.google.needs.where), "在這台 Mac 的連線頁上傳");
    assert.deepEqual(STEPS.map((s) => I18N.tr(s)), ["選服務", "授權", "指派辦公室"]);
    for (const e of Object.values(by) as DirectoryEntry[]) {
      const texts = [...(e.about ? [e.about] : []), ...(e.needs ? [e.needs.what, e.needs.where] : []), ...(e.offsite === "ok" ? [] : [e.offsite.why, e.offsite.how]), ...(/[()]/.test(e.label) ? [e.label] : [])];
      for (const s of texts) assert.notEqual(I18N.tr(s), s, `${e.id}: ${s}`);
    }
    const off = directory({ kinds: [], blocked: () => undefined, offsiteOAuth: () => offsiteOAuth({ open: false, proxies: false, publicCallback: false }) }).flatMap((g) => g.entries);
    for (const e of off) if (e.offsite !== "ok") for (const s of [e.offsite.why, e.offsite.how]) assert.notEqual(I18N.tr(s), s, s);
  } finally { I18N.lang = "en"; }
});

test("every service of the list but GitHub is one click: its own public https address, OAuth, and what is in it", () => {
  const entries = directory({ kinds: [], blocked: () => undefined }).flatMap((g) => g.entries);
  const urls = Object.values(PRESETS).map((p) => p.url);
  assert.equal(new Set(urls).size, urls.length);
  for (const [id, p] of Object.entries(PRESETS)) {
    assert.equal(staticUrlProblem(p.url), undefined, id);
    if (id === "github") continue;
    const e = entries.find((x) => x.action === `preset:${id}`)!;
    assert.deepEqual([e.setup, e.auth, e.needs], ["one-click", "oauth", undefined], id);
    assert.ok(e.about, id);
  }
});

test("no secret is answered, here or from elsewhere; the old remote field is as it was", async (t) => {
  const o = office(t);
  const here = await get(o.server, HERE);
  const away = await get(o.server, { from: NAS, host: PUBLIC, cookie: o.away, headers: { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" } });
  assert.equal(away.status, 200, away.body);
  assert.ok(away.json.directory.length);
  for (const r of [here, away]) {
    for (const s of SECRETS) assert.ok(!r.body.includes(s), s);
    assert.doesNotMatch(JSON.stringify(r.json.directory), /"(access_?token|refresh_?token|client_?secret|secret|token|fields|filled)":|Bearer|header:/i);
    const notes = r.json.connections.find((c: any) => c.id === "notes");
    assert.deepEqual(notes.remote, o.notesRemote);
    assert.equal(notes.signedIn, true);
    assert.deepEqual(r.json.connections.find((c: any) => c.id === "keyed").remote, { url: "https://mcp.example.com/k", transport: "http" });
  }
});

test("Notion's old way (an integration secret, its connector run on this Mac) is still there, under Other ways; the directory offers the one-step preset", () => {
  const data = tmp("atrium-directory-kinds-");
  const old = kinds(data, data).find((k) => k.id === "notion")!;
  assert.ok(old, "kind:notion is still a kind");
  assert.deepEqual(old.fields.map((f) => [f.key, f.secret]), [["token", true]]);
  const c = new Connections({ store: new Store(":memory:"), file: () => ({}), kinds: kinds(data, data) });
  try {
    assert.ok(c.catalog.some((x) => x.source === "kind:notion"), "still offered in the catalog");
    const actions = c.directory.flatMap((g) => g.entries).map((e) => e.action);
    assert.ok(actions.includes("preset:notion"));
    assert.ok(!actions.some((a) => a === "kind:notion"), "the old way is not in the directory");
  } finally { c.close(); }
  const page = readFileSync(fileURLToPath(new URL("../src/hub/connect.html", import.meta.url)), "utf8");
  assert.match(page, /const OTHER_WAYS = new Set\(\["kind:notion"\]\);/);
  assert.match(page, /"Other ways to connect"/);
  assert.match(page, /D\.catalog\.filter\(\(x\) => !OTHER_WAYS\.has\(x\.source\) && /, "the main list leaves the old way out");
  I18N.lang = "zh-TW";
  try { assert.equal(I18N.tr("Other ways to connect"), "其他方式"); } finally { I18N.lang = "en"; }
});
