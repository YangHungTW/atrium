// The office's page is being written again in React, beside the page as it was: /app1 is always the
// old page, /app2 always the new one, and /app the one the settings say (appPage), the old one until the
// user changes over. Changing over, and back, needs no restart, and is the user's to do. /web/ (the new
// page's modules) and /vendor/react/ send the files of their folders and nothing else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { request, type AddressInfo } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login, SESSION_COOKIE } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer, appPage, app2Page, PAGE_CSP } from "../src/hub/server.ts";
import { defaultSettings, mergeSettings } from "../src/hub/settings.ts";
import { tmp } from "./repo.ts";

const HUB_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "hub");
const PASSWORD = "test-password-1";

/** A hub that listens, as it is run on this computer: deciding anything needs a session. `reopen()`: the same data under a hub started again. */
async function office(t: { after: (fn: () => Promise<void> | void) => void }) {
  const dir = tmp("atrium-app2-");
  const store = new Store(join(dir, "atrium.sqlite"));
  const login = new Login(join(dir, "login.json"));
  login.setPassword(PASSWORD);
  const hosts = new Set<string>();
  const hub = new Hub({ store, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const server = createHubHttpServer({ hub, login, uploads: new Uploads({ dir: join(dir, "uploads"), store }), hosts, hubUrl: "http://127.0.0.1:0" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port, base = `http://127.0.0.1:${port}`;
  hosts.add(base.slice(7));
  t.after(() => new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); }));
  /** One request with its path sent as written (fetch would tidy the dots away before the hub saw them). */
  const ask = (path: string, opts: { method?: string; cookie?: string; headers?: Record<string, string>; body?: object } = {}) => new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>((done, fail) => {
    const data = opts.body ? Buffer.from(JSON.stringify(opts.body)) : undefined;
    const req = request({ host: "127.0.0.1", port, path, method: opts.method ?? (data ? "POST" : "GET"), headers: { ...(data ? { "content-type": "application/json", "content-length": String(data.length), origin: base } : {}), ...(opts.cookie ? { cookie: opts.cookie } : {}), ...opts.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", fail);
    req.end(data);
  });
  const signedIn = await ask("/api/login", { body: { password: PASSWORD } });
  assert.equal(signedIn.status, 200, signedIn.body.toString());
  const cookie = `${SESSION_COOKIE}=${/=([^;]+)/.exec([signedIn.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${SESSION_COOKIE}=`)) ?? "")?.[1]}`;
  return { hub, store, dir, ask, cookie, base };
}
const sha1 = (b: Buffer | string) => createHash("sha1").update(b).digest("hex");

test("/app is the page as it was until the settings say otherwise: the same bytes as /app1, and as the old page made directly", async (t) => {
  const { hub, ask } = await office(t);
  assert.equal(hub.settings.appPage, undefined, "nothing is kept for the default");
  assert.deepEqual(hub.settings, defaultSettings(), "the settings a new office starts with are what they were");
  const app = await ask("/app"), app1 = await ask("/app1"), made = Buffer.from(appPage());
  assert.equal(app.status, 200);
  assert.equal(app1.status, 200);
  assert.ok(app.body.equals(app1.body), "/app and /app1: byte for byte");
  assert.ok(app.body.equals(made), "/app: what appPage() makes of src/hub/app.html, byte for byte");
  // And appPage() is the old page's file with its files' versions put in, nothing more: taken out again, it is the file.
  const file = readFileSync(join(HUB_DIR, "app.html"), "utf8");
  const plain = made.toString().replace(/<script type="importmap" id="files">.*<\/script>\n<\/head>/, "</head>").replace(/(href="\/ui\/theme\.css|src="\/i18n\.js)\?v=[0-9a-f]{10}"/g, '$1"');
  assert.equal(plain, file);
  for (const r of [app, app1]) {
    assert.equal(r.headers["content-type"], "text/html; charset=utf-8");
    assert.equal(r.headers["cache-control"], "no-store");
    assert.equal(r.headers["content-security-policy"], PAGE_CSP);
  }
  assert.doesNotMatch(made.toString(), /\/web\/|\/vendor\/react\/|app2/, "the old page knows nothing of the new one");
});

test("the settings change /app over to the new page and back at once, with no restart; /app1 and /app2 stay what they are; a hub started again keeps it", async (t) => {
  const { hub, store, dir, ask, cookie } = await office(t);
  const old = Buffer.from(appPage()), again = Buffer.from(app2Page());
  assert.ok(!old.equals(again));
  const pages = async () => Promise.all(["/app", "/app1", "/app2"].map(async (p) => sha1((await ask(p)).body)));
  assert.deepEqual(await pages(), [sha1(old), sha1(old), sha1(again)]);

  // Read: GET /api/settings, settings.appPage ("new", or absent for the old page).
  const read = async () => JSON.parse((await ask("/api/settings", { cookie })).body.toString()).settings.appPage;
  assert.equal(await read(), undefined);
  // Changed: POST /api/settings { appPage: "new" | "old" }, the answer being the settings as they now are.
  const to = await ask("/api/settings", { cookie, body: { appPage: "new" } });
  assert.equal(to.status, 200, to.body.toString());
  assert.equal(JSON.parse(to.body.toString()).settings.appPage, "new");
  assert.equal(await read(), "new");
  assert.deepEqual(await pages(), [sha1(again), sha1(old), sha1(again)], "/app is the new page at the next request");
  const app = await ask("/app");
  assert.equal(app.headers["content-security-policy"], PAGE_CSP);
  assert.equal(app.headers["cache-control"], "no-store");

  // Kept where the settings are kept: a hub started again on the same data serves the new page.
  assert.equal((store.get("settings") as { appPage?: string }).appPage, "new");
  assert.equal(new Hub({ store, projectsRoot: dir, postsRoot: join(dir, "posts") }).settings.appPage, "new");

  const back = await ask("/api/settings", { cookie, body: { appPage: "old" } });
  assert.equal(back.status, 200, back.body.toString());
  assert.equal("appPage" in JSON.parse(back.body.toString()).settings, false, "the default is kept as nothing");
  assert.deepEqual(await pages(), [sha1(old), sha1(old), sha1(again)], "and the old page again at the next");
  assert.deepEqual(hub.settings, defaultSettings());

  // A value that is neither is refused, and nothing changes.
  const bad = await ask("/api/settings", { cookie, body: { appPage: "newer" } });
  assert.equal(bad.status, 400, bad.body.toString());
  assert.match(bad.body.toString(), /appPage must be old or new/);
  assert.deepEqual(await pages(), [sha1(old), sha1(old), sha1(again)]);
  assert.throws(() => mergeSettings(defaultSettings(), { appPage: true }), /appPage must be old or new/);
  assert.equal(mergeSettings(mergeSettings(defaultSettings(), { appPage: "new" }), { language: "zh-TW" }).appPage, "new", "another setting changed leaves it");
});

test("changing /app over is the user's to do: with no session it is refused and nothing changes, from this computer or through a proxy", async (t) => {
  const { hub, ask, cookie, base } = await office(t);
  const before = sha1((await ask("/app")).body);
  for (const [what, opts] of [
    ["no cookie", {}],
    ["a cookie that is no session", { cookie: `${SESSION_COOKIE}=${"0".repeat(64)}` }],
    ["no cookie, said to come through a proxy", { headers: { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" } }],
  ] as const) {
    const r = await ask("/api/settings", { ...opts, body: { appPage: "new" } });
    assert.ok(r.status === 401 || r.status === 403, `${what}: ${r.status} ${r.body.toString()}`);
    assert.equal(hub.settings.appPage, undefined, what);
  }
  // A page of another site cannot press it with the user's cookie either: the hub's own rule for every POST.
  const cross = await ask("/api/settings", { cookie, headers: { origin: "https://elsewhere.example" }, body: { appPage: "new" } });
  assert.equal(cross.status, 403, cross.body.toString());
  assert.equal(hub.settings.appPage, undefined);
  assert.equal(sha1((await ask("/app")).body), before);
  // With the session it is taken (so the refusals above are of the missing session, not of the request).
  assert.equal((await ask("/api/settings", { cookie, headers: { origin: base }, body: { appPage: "new" } })).status, 200);
  assert.equal(hub.settings.appPage, "new");
});

test("/app2: the new page with its files' versions in an import map, the page's Content-Security-Policy, and a way to the old page that needs no script", async (t) => {
  const { ask } = await office(t);
  const r = await ask("/app2"), page = r.body.toString();
  assert.equal(r.status, 200);
  assert.equal(r.headers["content-security-policy"], (await ask("/app")).headers["content-security-policy"]);
  assert.equal(r.headers["content-security-policy"], PAGE_CSP);
  assert.equal(r.headers["cache-control"], "no-store");
  assert.equal(page, app2Page());
  // The way to the old page says nothing of failing: the program may still be on its way (test/web-talk.test.ts).
  assert.match(page, /<a href="\/app1">開舊畫面<\/a>/);
  assert.match(page, /role="status">讀取中…</);
  assert.match(page, /<html lang="zh-Hant">/);
  assert.match(page, /href="\/ui\/theme\.css\?v=[0-9a-f]{10}"/);
  // The import map: React's three files, every module of /web/, and what the page shares with the old one, each by what is in it.
  const { imports } = JSON.parse(/<script type="importmap" id="files">(.*)<\/script>\n<\/head>/.exec(page)![1]) as { imports: Record<string, string> };
  const v = (file: string) => sha1(readFileSync(join(HUB_DIR, file))).slice(0, 10);
  // What the page itself names (its styles, the translations, the module it starts with) has its version too.
  assert.match(page, new RegExp(`<link rel="stylesheet" href="/web/shell\\.css\\?v=${v("web/shell.css")}">`));
  assert.match(page, new RegExp(`<script type="module" src="/web/main\\.js\\?v=${v("web/main.js")}"></script>`));
  assert.match(page, new RegExp(`<script src="/i18n\\.js\\?v=${v("i18n.js")}"></script>`));
  for (const f of ["react.js", "react-dom-client.js", "htm.js"]) assert.equal(imports[`/vendor/react/${f}`], `/vendor/react/${f}?v=${v(`vendor/react/${f}`)}`);
  assert.equal(imports["/web/lib.js"], `/web/lib.js?v=${v("web/lib.js")}`);
  assert.equal(imports["/ui/dom.js"], `/ui/dom.js?v=${v("ui/dom.js")}`);
  const under = (dir: string, at = ""): string[] => readdirSync(join(HUB_DIR, dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? under(dir, `${at}${e.name}/`) : [`${at}${e.name}`]));
  assert.deepEqual(Object.keys(imports).filter((k) => k.startsWith("/web/")).sort(), under("web").filter((f) => f.endsWith(".js")).map((f) => `/web/${f}`).sort(), "every module of src/hub/web/, with nothing added here for a new one");
  // Every address the map gives is one the hub answers.
  for (const to of Object.values(imports)) assert.equal((await ask(to)).status, 200, to);
  // The page itself asks for nothing the Content-Security-Policy would refuse: no script or style from elsewhere.
  assert.doesNotMatch(page, /(src|href)="https?:/);
});

test("/web/ sends the files of src/hub/web/ from the disk each time, and nothing outside it", async (t) => {
  const { ask } = await office(t);
  const lib = await ask("/web/lib.js");
  assert.equal(lib.status, 200);
  assert.ok(lib.body.equals(readFileSync(join(HUB_DIR, "web", "lib.js"))));
  assert.equal(lib.headers["content-type"], "text/javascript; charset=utf-8");
  // Asked about at each request and read again from the disk (a change is live at once); unchanged, it is not sent again (test/talk-routes.test.ts).
  assert.equal(lib.headers["cache-control"], "no-cache");
  assert.ok((await ask("/web/lib.js?v=0123456789")).body.equals(lib.body));
  for (const path of [
    "/web/../server.ts", "/web/../app.html", "/web/../login.html", "/web/../../core/types.ts", "/web/../ui/dom.ts",
    "/web/%2e%2e/server.ts", "/web/%2e%2e%2fserver.ts", "/web/..%2fserver.ts", "/web/..%5cserver.ts", "/web/%2e%2e/%2e%2e/%2e%2e/package.json",
    "/web/", "/web", "/web/.", "/web/lib", "/web/lib.js/", "/web//lib.js", "/web/LIB.js", "/web/lib.ts", "/web/lib.js%00.css", "/web/.lib.js", "/web/nothing.js",
    "/web//etc/passwd", "/web/%2fetc%2fpasswd", "/web/sub/../../server.ts",
  ]) {
    const r = await ask(path);
    assert.equal(r.status, 404, `${path}: ${r.status}`);
    assert.doesNotMatch(r.body.toString(), /createHubHttpServer|<!doctype html>|"private": true|root:/, path);
  }
  // The folder's own parent is the office's address, which leads to /app as it always did: a redirect, no file.
  const up = await ask("/web/..");
  assert.deepEqual([up.status, up.headers.location, up.body.length], [302, "/app", 0]);
});

test("/vendor/react/ sends React's three files, kept for good when asked for by their version, and nothing else of the folder or outside it", async (t) => {
  const { ask } = await office(t);
  for (const f of ["react.js", "react-dom-client.js", "htm.js"]) {
    const file = readFileSync(join(HUB_DIR, "vendor", "react", f)), v = sha1(file).slice(0, 10);
    const plain = await ask(`/vendor/react/${f}`), byVersion = await ask(`/vendor/react/${f}?v=${v}`);
    assert.equal(plain.status, 200, f);
    assert.ok(plain.body.equals(file) && byVersion.body.equals(file), f);
    assert.equal(plain.headers["content-type"], "text/javascript; charset=utf-8");
    assert.equal(plain.headers["cache-control"], "max-age=86400", "by its plain name: for a day, as the other vendor files");
    assert.equal(byVersion.headers["cache-control"], "max-age=31536000, immutable", "by its version: another version is another address");
  }
  for (const path of [
    "/vendor/react/README", "/vendor/react/LICENSE-react", "/vendor/react/LICENSE-htm", "/vendor/react/", "/vendor/react", "/vendor/react/react", "/vendor/react/react-dom-server.js",
    "/vendor/react/../../server.ts", "/vendor/react/%2e%2e/%2e%2e/server.ts", "/vendor/react/..%2f..%2fserver.ts", "/vendor/react/%2e%2e%2f%2e%2e%2fapp.html", "/vendor/react/../../../../test/vendor/react-dom-server.js",
    "/vendor/react/x/react.js", "/vendor/react//react.js", "/vendor/react/react.js/", "/vendor/react/REACT.js", "/vendor/react/react.js%00", "/vendor/../web/../server.ts",
  ]) {
    const r = await ask(path);
    assert.equal(r.status, 404, `${path}: ${r.status}`);
    assert.doesNotMatch(r.body.toString(), /createHubHttpServer|renderToStaticMarkup|MIT License|Apache License/, path);
  }
  // What was served before is served as before.
  const xterm = await ask("/vendor/xterm/xterm.js");
  assert.equal(xterm.status, 200);
  assert.equal(xterm.headers["cache-control"], "max-age=86400");
  assert.equal((await ask("/vendor/xterm/xterm.js?v=0123456789")).headers["cache-control"], "max-age=86400");
});

test("the new page is added beside the old one: the old page's files do not name it, and the hub's CSP is the one it was", () => {
  assert.equal(PAGE_CSP, "default-src 'none'; frame-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' blob:; manifest-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  for (const f of ["app.html", "login.html", ...readdirSync(join(HUB_DIR, "ui")).map((f) => `ui/${f}`)])
    assert.doesNotMatch(readFileSync(join(HUB_DIR, f), "utf8"), /\/app2\b|\/app1\b|\/web\/|vendor\/react|appPage/, `${f} is as it was`);
});
