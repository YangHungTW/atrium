// Review page chrome, shared theme migration, mobile/PWA layout, and HTTP serving:
// /review and /review/<id> match office/skills/connect in header, theme storage, spacing,
// and safe-area behavior while keeping all review actions intact.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";

const hubFile = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = hubFile("review.html");
const I18N = new Function(`${hubFile("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

const syncThemeFn = page.match(/^function syncTheme\([\s\S]*?^\}/m)?.[0] ?? assert.fail("syncTheme is in review.html");
const syncTheme = new Function(`const THEMES = ["auto", "light", "dark"]; ${syncThemeFn}; return syncTheme;`)() as (
  store: { getItem(k: string): string | null; setItem(k: string, v: string): void } | null,
) => { theme: string; prefs: Record<string, unknown> };

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
  };
}

test("review page shares atrium-theme and migrates legacy atrium-review-prefs.theme once while keeping split", () => {
  // Legacy user with only atrium-review-prefs.theme: migrate into atrium-theme and keep split.
  const legacy = memoryStore({ "atrium-review-prefs": JSON.stringify({ split: true, theme: "dark" }) });
  const r1 = syncTheme(legacy);
  assert.equal(r1.theme, "dark");
  assert.deepEqual(r1.prefs, { split: true });
  assert.equal(legacy.getItem("atrium-theme"), "dark");
  assert.deepEqual(JSON.parse(legacy.getItem("atrium-review-prefs")!), { split: true });

  // User picked dark in Office (atrium-theme): wins over stale atrium-review-prefs.theme.
  const officeDark = memoryStore({
    "atrium-theme": "dark",
    "atrium-review-prefs": JSON.stringify({ split: true, theme: "light" }),
  });
  const r2 = syncTheme(officeDark);
  assert.equal(r2.theme, "dark");
  assert.deepEqual(r2.prefs, { split: true });
  assert.equal(officeDark.getItem("atrium-theme"), "dark");
  assert.deepEqual(JSON.parse(officeDark.getItem("atrium-review-prefs")!), { split: true });

  // User switched back to light in Office: review follows light.
  const officeLight = memoryStore({ "atrium-theme": "light", "atrium-review-prefs": JSON.stringify({ split: false }) });
  assert.equal(syncTheme(officeLight).theme, "light");

  // Missing or unreadable storage falls back to auto cleanly.
  assert.deepEqual(syncTheme(memoryStore()), { theme: "auto", prefs: { split: false } });
  assert.deepEqual(syncTheme(null), { theme: "auto", prefs: { split: false } });
  assert.equal(syncTheme(memoryStore({ "atrium-theme": "bogus", "atrium-review-prefs": "{bad" })).theme, "auto");

  // No standalone theme toggle button remains; html lang and storage sync are wired.
  assert.doesNotMatch(page, /themeButton/);
  assert.match(page, /document\.documentElement\.lang = I18N\.lang;/);
  assert.match(page, /addEventListener\("storage",[\s\S]*atrium-theme/);
});

test("review page uses the unified Atrium header across all states, keeps mobile sticky safe-area styling, and has no serviceWorker", () => {
  // No service worker anywhere in review.html.
  assert.doesNotMatch(page, /serviceWorker/);

  // Static initial loading markup already shows the unified header.
  assert.match(page, /<div id="app"><header class="top"><a class="brand" href="\/"><img src="\/icon\.svg"[^>]*><span>Atrium<\/span><\/a><div class="seg"><a href="\/">Office<\/a><span class="on">Review<\/span><a href="\/skills">Skills<\/a><a href="\/connect">Connect<\/a><\/div><\/header>/);

  // Shared topBar() helper builds the Atrium brand + 4-tab .seg nav (Review active) and is used in loading, list, detail, and not-found views.
  assert.match(page, /function topBar\(\) \{[\s\S]*h\("header", \{ class: "top" \},[\s\S]*h\("a", \{ class: "brand", href: "\/" \}[\s\S]*src: "\/icon\.svg"[\s\S]*"Atrium"[\s\S]*h\("div", \{ class: "seg" \},[\s\S]*href: "\/"[\s\S]*"Office"[\s\S]*class: "on"[\s\S]*"Review"[\s\S]*href: "\/skills"[\s\S]*"Skills"[\s\S]*href: "\/connect"[\s\S]*"Connect"/);
  assert.match(page, /function renderLoading\(\) \{[\s\S]*topBar\(\)/);
  assert.match(page, /function render\(\) \{[\s\S]*topBar\(\)/);
  assert.match(page, /function renderList\(plans, record\) \{[\s\S]*topBar\(\)/);
  assert.match(page, /catch \(e\) \{[\s\S]*topBar\(\)/);

  // Header stays sticky on mobile and respects safe-area-inset-top; bottom layout respects safe-area-inset-bottom.
  assert.match(page, /header\.top \{[^}]*position: sticky;[^}]*padding-top: max\(10px, env\(safe-area-inset-top\)\)/);
  assert.doesNotMatch(page, /header\.top\s*\{\s*position:\s*static/);
  assert.match(page, /\.layout \{[^}]*env\(safe-area-inset-bottom\)/);
  assert.match(page, /main\.single \{[^}]*env\(safe-area-inset-bottom\)/);

  // Typography, button, and card tokens match office/skills/connect.
  assert.match(page, /body \{[^}]*font: 15px\/1\.5/);
  assert.match(page, /button \{[^}]*border-radius: 8px;[^}]*min-height: 38px;/);
  assert.match(page, /\.card \{[^}]*border-radius: 12px;/);

  // Detail subbar has back link to /review, list has back link to /, narrow sidebar is collapsible <details>.
  assert.match(page, /h\("section", \{ class: "subbar" \}[\s\S]*href: "\/review"[\s\S]*"← All plans"/);
  assert.match(page, /function renderList[\s\S]*href: "\/"[\s\S]*"← Office"/);
  assert.match(page, /h\("details", \{ class: "card side-box", open: sideOpen \}/);

  // Core review functionality remains wired.
  for (const needle of ["/api/review", "/api/revise", "/api/land", "/api/pr", "/api/pr/merge", "atrium-review-", "By item", "Everything that lands", "Side by side", "How the plans went"]) {
    assert.ok(page.includes(needle), `keeps ${needle}`);
  }

  // New labels translate to zh-TW.
  I18N.lang = "zh-TW";
  for (const label of ["← All plans", "← Office", "Contents", "1 item", "3 items"]) {
    assert.notEqual(I18N.tr(label), label, label);
  }
  I18N.lang = "en";
});

function getHtml(server: Server, path: string): Promise<{ status: number; headers: Record<string, string>; body: string }> {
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

test("GET /review and GET /review/<id> serve the updated review page with no-store", async () => {
  const dir = tmp("atrium-review-http-");
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const login = new Login(join(dir, "login.json"));
  const server = createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts: new Set(["127.0.0.1:4800"]), hubUrl: "http://127.0.0.1:4800", port: 4800 });
  try {
    for (const path of ["/review", "/review/plan-123"]) {
      const r = await getHtml(server, path);
      assert.equal(r.status, 200, path);
      assert.equal(r.headers["cache-control"], "no-store", path);
      assert.match(r.body, /<header class="top">/);
      assert.match(r.body, /atrium-theme/);
      assert.doesNotMatch(r.body, /serviceWorker/);
    }
  } finally {
    store.close();
  }
});
