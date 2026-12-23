// HTTP front door of the hub: what the Herdr app's Atrium mod and the office MCP bridge talk
// to. Listens on this computer only and asks it nothing. Opened to the network (login.ts, a
// setting), it asks everyone who is not this computer for the password first.
//
// Every agent runs as its vendor's own interactive CLI in a terminal of herdr-core (`hc`), the
// runtime under the Herdr app: it shows up in the app's window, and what needs the user is
// shown by the Atrium mod (herdr-app/ in this repository).
import { keepOf, turnsWith } from "./person.ts";
import { reportsOf } from "./reports.ts";
import { Live } from "./live.ts";
import { Push, checkSubscription, pushNew } from "./push.ts";
import { decides as theirsToDecide } from "./waiting.ts";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createReadStream, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { homedir, hostname, networkInterfaces } from "node:os";
import { DEFAULT_TRUST, Hub } from "./hub.ts";
import { Store } from "./store.ts";
import { defaultProjectsRoot, ProjectError } from "./projects.ts";
import { RuleError } from "./refused.ts";
import { loadPrices } from "./prices.ts";
import { checkAccount, SIGN_IN } from "./accounts.ts";
import { modelsOf } from "./models.ts";
import { cspOf, DocKeys } from "./docs.ts";
import { PLATFORM_LABEL, persona } from "./persona.ts";
import { ALL_PLATFORMS } from "./settings.ts";
import { takeLock } from "./lock.ts";
import { installLog } from "./log.ts";
import { keyOf } from "./keys.ts";
import { HcAdapter } from "../adapters/hc.ts";
import { agyHasOffice } from "../adapters/launch.ts";
import { answerNeed, needs, pending, pendingView, Reminders, reminderText } from "./needs.ts";
import { reviewOf } from "./review.ts";
import { FORWARD_HEADERS, HERE_COOKIE, HERE_SECONDS, Login, SESSION_COOKIE, SESSION_SECONDS, cookieOf, sessionKey, isLoopback, plainAddress, proxiesOf } from "./login.ts";
import { Terminals } from "./term.ts";
import { Connections, SEES_IMAGES, offsiteOAuth, readMcpFile, imagesAsFiles, impactOf, isImageAnswer, kinds, type Launch } from "./connect.ts";
import { previewFolder } from "./plugin-folder.ts";
import { Market, digestOf, oldPluginSkills } from "./market.ts";
import { makePrivate, privateDataDir, privateGmail } from "./perms.ts";
import { callbackUrls, MAC_ONLY_SIGN_IN, OAuth, SIGN_IN_MS } from "./oauth.ts";
import { OnePassword } from "./onepassword.ts";
import { Secrets } from "./secrets.ts";
import { foundClients, Google } from "./google.ts";
import { safeFetch } from "./safe-net.ts";
import { ALLOWED_EXTENSIONS, INLINE_IMAGE_MIMES, UploadError, Uploads, uploadLimitsFromEnv } from "./uploads.ts";
import type { Platform, Task } from "../core/types.ts";
import { withStages } from "../core/stages.ts";
import { PLAYWRIGHT_CLOSED, PLAYWRIGHT_SOURCE, WEBWRIGHT, ensureWebwright, playwrightKind, playwrightOut, webwrightReady, webwrightRuns, webwrightSkill } from "./builtin-tools.ts";

const here = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = resolve(here, "..");
const STALE_CHECK_EVERY_MS = 30_000;
/** Where a sign-in sends the browser back to: the page it began on (only these two). */
type Back = "/app#set";
const PORT = Number(process.env.ATRIUM_PORT ?? 4800);
const DATA_DIR = resolve(process.env.ATRIUM_DATA ?? join(here, "../../data"));
// Whether to ask the vendors' CLIs if they are signed in and what their limits are, and how often.
const ACCOUNTS = process.env.ATRIUM_ACCOUNTS !== "0";
const ACCOUNTS_EVERY_MS = 5 * 60_000;
// Whether a routine is left out while its platform has used up its usage, until the time the platform gave. ATRIUM_SKIP_SPENT=0: it is given all the same.
const SKIP_SPENT = process.env.ATRIUM_SKIP_SPENT !== "0";
// How often the hub goes round the office looking for work that is stuck.
const SWEEP_EVERY_MS = 30_000;
// Where the user's projects live: the manager starts here and projects can be named instead of typed as paths.
const PROJECTS = process.env.ATRIUM_PROJECTS ? resolve(process.env.ATRIUM_PROJECTS.replace(/^~(?=\/|$)/, homedir())) : defaultProjectsRoot();
const OFFICE_SCRIPT = join(here, "office-mcp.ts");
// Platforms that cannot be given the office tools as things are. Antigravity reads MCP servers
// only from its global configuration: it can be hired once the office bridge is registered
// there, which is the user's to do (it is their configuration). Looked up every time, so the
// office need not be restarted afterwards.
const UNSUPPORTED: Partial<Record<Platform, string>> = {
  get agy() {
    return agyHasOffice(OFFICE_SCRIPT) ? undefined : "Antigravity takes the office tools only from its own global configuration, and they are not in it yet. Add them once with: node herdr-app/install.mjs --agy";
  },
};

// The office on a phone (/m): the board as cards, what waits for you, and a request box. It draws the
// board with the Herdr board mod's own model.js, so both say the same about who does what.
const APP_PAGE = join(here, "app.html");
const SW_FILE = join(here, "sw.js");
const BOARD_MODEL = join(here, "../../herdr-app/mods/atrium-board/model.js");
// What every new screen shares (theme.css, faces, indicators, words), a file by its plain name, and the
// kit page that shows them all, to agree on the look. The board's model is the Herdr mod's own file.
const UI_DIR = join(here, "ui");
const UI_TYPES: Record<string, string> = { js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8" };
/** The new UI's own pages: the kit (every piece, to agree on the look) and the mock-ups of every screen. */
const UI_PAGES: Record<string, string> = { "/ui/kit": join(UI_DIR, "kit.html"), "/ui/mock": join(UI_DIR, "mock.html") };
/**
 * /app with the version of each of its files in their addresses (?v=, from what is in them). A browser,
 * or a proxy in front of the hub, may keep a script for hours whatever the hub says; a new page with an
 * old script does not run at all. The import map also covers what the modules import from each other.
 */
export function appPage(): string {
  const v = (file: string) => createHash("sha1").update(readFileSync(file)).digest("hex").slice(0, 10);
  const imports: Record<string, string> = { "/ui/board-model.js": `/ui/board-model.js?v=${v(BOARD_MODEL)}` };
  for (const f of readdirSync(UI_DIR)) if (/^[a-z0-9-]+\.js$/.test(f)) imports[`/ui/${f}`] = `/ui/${f}?v=${v(join(UI_DIR, f))}`;
  return readFileSync(APP_PAGE, "utf8")
    .replace('href="/ui/theme.css"', `href="/ui/theme.css?v=${v(join(UI_DIR, "theme.css"))}"`)
    .replace('src="/i18n.js"', `src="/i18n.js?v=${v(join(here, "i18n.js"))}"`)
    .replace("</head>", () => `<script type="importmap" id="files">${JSON.stringify({ imports })}</script>\n</head>`);
}
// The office's page written again in React, beside the one above until the user changes over: /app2 is
// always it, /app1 always the page above, and /app the one the settings say (appPage: the page above
// unless "new"). Its own modules are the files of src/hub/web/, served at /web/ whatever they are named
// (a new one needs nothing here); React and htm are files kept in vendor/react/ (see its README).
const APP2_PAGE = join(here, "app2.html");
const WEB_DIR = join(here, "web");
const WEB_TYPES: Record<string, string> = { js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8" };
/** The three files of vendor/react/ a page is served, and no other. */
const REACT_FILES = ["react.js", "react-dom-client.js", "htm.js"];
/** The files of src/hub/web/ a page may be served, by their path under it: lower-case names, in folders of lower-case names. */
const WEB_FILE = /^(?:[a-z0-9-]+\/)*[a-z0-9-]+\.(js|css)$/;
function webFiles(dir = WEB_DIR, under = ""): string[] {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? webFiles(join(dir, e.name), `${under}${e.name}/`) : e.isFile() && WEB_FILE.test(`${under}${e.name}`) ? [`${under}${e.name}`] : [])).sort();
}
/**
 * /app2 with the version of each of its files in their addresses, as appPage() does for /app: React's
 * three files (which a browser may then keep for good: another version is another address), every file
 * of /web/, and what it shares with the page above (/ui/, the board's model).
 */
export function app2Page(): string {
  const v = (file: string) => createHash("sha1").update(readFileSync(file)).digest("hex").slice(0, 10);
  const imports: Record<string, string> = { "/ui/board-model.js": `/ui/board-model.js?v=${v(BOARD_MODEL)}` };
  for (const f of REACT_FILES) imports[`/vendor/react/${f}`] = `/vendor/react/${f}?v=${v(join(VENDOR, "react", f))}`;
  for (const f of webFiles()) if (f.endsWith(".js")) imports[`/web/${f}`] = `/web/${f}?v=${v(join(WEB_DIR, f))}`;
  for (const f of readdirSync(UI_DIR)) if (/^[a-z0-9-]+\.js$/.test(f)) imports[`/ui/${f}`] = `/ui/${f}?v=${v(join(UI_DIR, f))}`;
  return readFileSync(APP2_PAGE, "utf8")
    .replace('href="/ui/theme.css"', `href="/ui/theme.css?v=${v(join(UI_DIR, "theme.css"))}"`)
    .replace('src="/i18n.js"', `src="/i18n.js?v=${v(join(here, "i18n.js"))}"`)
    // The page's own styles and the module it starts with, which no import map reaches (they are named in the page itself).
    .replace(/(href|src)="\/web\/([a-z0-9/-]+\.(?:css|js))"/g, (all, attr, f) => (WEB_FILE.test(f) && statSync(join(WEB_DIR, f), { throwIfNoEntry: false })?.isFile() ? `${attr}="/web/${f}?v=${v(join(WEB_DIR, f))}"` : all))
    .replace("</head>", () => `<script type="importmap" id="files">${JSON.stringify({ imports })}</script>\n</head>`);
}
const LOGIN_PAGE = join(here, "login.html");
// What lets a phone keep the office on its home screen as an app: the mark, in the sizes the
// systems ask for, and the manifest; and the QR code generator and its drawing (/qr.js), which the
// sign-in page draws the authenticator app's link with. They say nothing about the office, so they need no session.
const APP_FILES: Record<string, string> = { "/icon.svg": "image/svg+xml", "/icon-loading.svg": "image/svg+xml", "/icon-180.png": "image/png", "/icon-192.png": "image/png", "/icon-512.png": "image/png", "/vendor/qrcode/qrcodegen.js": "text/javascript; charset=utf-8", "/qr.js": "text/javascript; charset=utf-8" };
/** Where iOS looks for the home-screen picture by itself, whatever the page says. */
const APP_ALIASES: Record<string, string> = { "/apple-touch-icon.png": "/icon-180.png", "/apple-touch-icon-precomposed.png": "/icon-180.png" };
const MANIFEST = JSON.stringify({
  name: "Atrium", short_name: "Atrium", description: "Your office of coding agents", start_url: "/", scope: "/", display: "standalone",
  background_color: "#070b16", theme_color: "#070b16",
  icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }, { src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
});
/** /app kept on the home screen (once /m: the id stays, so a phone keeps it as the same app) opens on /app. */
const M_MANIFEST = JSON.stringify({ ...JSON.parse(MANIFEST), id: "/m", name: "Atrium", short_name: "Atrium", start_url: "/app", scope: "/" });
function appFile(path: string, res: ServerResponse): boolean {
  if (path === "/m/manifest.webmanifest") { res.writeHead(200, { "content-type": "application/manifest+json", "cache-control": "no-cache" }); res.end(M_MANIFEST); return true; }
  if (path === "/manifest.webmanifest") { res.writeHead(200, { "content-type": "application/manifest+json", "cache-control": "no-cache" }); res.end(MANIFEST); return true; }
  path = APP_ALIASES[path] ?? path;
  if (!APP_FILES[path]) return false;
  res.writeHead(200, { "content-type": APP_FILES[path], "cache-control": "max-age=86400" });
  res.end(readFileSync(join(here, path.slice(1))));
  return true;
}
const I18N_SCRIPT = join(here, "i18n.js");
const VENDOR = join(here, "vendor");
const VENDOR_TYPES: Record<string, string> = { js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8" };
/** What is told while two-step verification must be bound before anything else. */
export const TWO_STEP_SETUP = "set up two-step verification first: sign in, and the sign-in page sets it up";
export const PAGE_CSP = "default-src 'none'; frame-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' blob:; manifest-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export const MAX_JSON_BYTES = 1024 * 1024;
const UPLOAD_IDLE_MS = 60_000;
/** How often a page may have this computer's browser opened with a one-time code. */
const HERE_EVERY_MS = 30_000;

export async function readJson(req: IncomingMessage, maxBytes = MAX_JSON_BYTES): Promise<any> {
  const len = Number(req.headers["content-length"]);
  if (Number.isFinite(len) && len > maxBytes) throw new UploadError(413, "request body exceeds 1 MB");
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new UploadError(413, "request body exceeds 1 MB");
    chunks.push(buf);
  }
  const body = Buffer.concat(chunks, total).toString("utf8");
  return body ? JSON.parse(body) : {};
}

function json(res: ServerResponse, status: number, data: unknown): void {
  // Never kept by a browser: a phone's Safari would otherwise show a list from before what was just done.
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(data ?? { ok: true }));
}

/**
 * JSON a page asks for again and again (GET /api/state, every few seconds): its hash is a strong
 * ETag, and a request that names that ETag in If-None-Match gets 304 with nothing in it. Only
 * what has passed the sign-in reaches here, so an ETag never stands in for being signed in.
 */
function jsonTagged(req: IncomingMessage, res: ServerResponse, data: unknown): void {
  const text = JSON.stringify(data), etag = `"${createHash("sha1").update(text).digest("base64url")}"`;
  const headers = { etag, "cache-control": "private, no-cache" };
  if (String(req.headers["if-none-match"] ?? "").split(",").some((t) => t.trim() === etag)) { res.writeHead(304, headers); return void res.end(); }
  res.writeHead(200, { "content-type": "application/json", ...headers });
  res.end(text);
}

/** How a task's body begins when it is the user's own words : the one body a page shows. */
const USER_WORDS = /^# (Instruction|Request) from the user\n/;
type Snapshot = ReturnType<Hub["snapshot"]>;

/**
 * The office's state as the pages draw it (GET /api/state): what /app and the Herdr
 * board read, and nothing more. Every task is there, done ones too, but a body only when it is
 * the user's own words; a plan has its stages and, of its items, what the lists show. The rest
 * (an item's body and verify run, a plan's gate run and history) is read on the review page,
 * from /api/review/<id>; what waits on the user, from /api/needs.
 */
export function stateView(s: Snapshot): object {
  // The faces of who left and is still in the conversation: worked out from the id, as when they were hired.
  const here = new Set(s.employees.map((e) => e.id)), faces: Record<string, number> = {};
  for (const t of s.tasks) if (t.assigneeId && t.assigneeRole !== "worker" && !here.has(t.assigneeId)) faces[t.assigneeId] ??= persona(t.assigneeId).seed;
  return {
    faces,
    employees: s.employees,
    tasks: s.tasks.map(({ body, cwd, meetingId, handoff, ...t }) => (USER_WORDS.test(body) ? { ...t, body } : t)),
    questions: s.questions,
    plans: s.plans.map((p) => {
      const { id, title, proposedBy, forTask, officeId, pr, status, landed, inMain, createdAt, updatedAt, stages, stageIndex, waitingFor } = withStages(p);
      const items = p.items.map(({ id, to, title, kind, status, taskId }) => ({ id, to, title, kind, status, taskId }));
      return { id, title, proposedBy, forTask, officeId, pr, status, landed, inMain, createdAt, updatedAt, stages, stageIndex, waitingFor, items };
    }),
    // The Herdr board and /m make their cards of the offices.
    offices: s.offices,
  };
}

/**
 * The launchd job this hub runs as, if it does: ATRIUM_LAUNCHD_LABEL, else what launchd itself
 * puts in XPC_SERVICE_NAME (its Label). A shell gives "0" there, an app it started "application.…":
 * neither is a job that starts the hub again when it ends.
 */
export function launchdLabel(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const own = env.ATRIUM_LAUNCHD_LABEL?.trim();
  if (own) return own;
  const xpc = env.XPC_SERVICE_NAME?.trim();
  return xpc && xpc !== "0" && !xpc.startsWith("application.") ? xpc : undefined;
}

/**
 * Where this computer's browser is sent to sign in with a one-time code. The code comes after
 * "#": a browser never sends that part, so neither the hub nor anything between keeps it in a log.
 */
export function hereUrl(port: number, code: string): string {
  return `http://127.0.0.1:${port}/login#here=${code}`;
}

/**
 * How a one-time code reaches this computer's browser (ATRIUM_LOGIN_OPEN): "open", the default,
 * opens the default browser at its URL; "none" never opens one (sign in with the password);
 * "file:<absolute path>" writes the URL to that file, readable by the user alone (a test hub).
 */
export function hereOpener(setting: string | undefined, run: (file: string, args: string[]) => void = (file, args) => void execFile(file, args, () => {})): ((url: string) => void) | undefined {
  const how = setting?.trim() || "open";
  if (how === "none") return undefined;
  if (how === "open") return (url) => run("/usr/bin/open", [url]);
  const file = how.startsWith("file:") ? how.slice(5) : "";
  if (!file || !isAbsolute(file)) throw new Error(`ATRIUM_LOGIN_OPEN is open, none or file:<absolute path>, not "${how}"`);
  return (url) => {
    writeFileSync(file, `${url}\n`, { mode: 0o600 });
    makePrivate(file);
  };
}

/**
 * When the hub starts and no browser on this computer is signed in: one opened with a code, so
 * that the first thing the user does here is not refused. The log says so, never the code.
 * Whether it was opened.
 */
export function openHereAtStart(login: Login, port: number, open: ((url: string) => void) | undefined, log: (line: string) => void = console.log): boolean {
  if (!open || login.someoneHere) return false;
  open(hereUrl(port, login.newCode()));
  log("no browser on this computer is signed in: one was opened to sign it in (ATRIUM_LOGIN_OPEN)");
  return true;
}

/** This run of the hub: a page that sees another bootId knows the hub was started again. */
export interface Boot { bootId: string; pid: number; startedAt: number }

/** Why the hub may not be restarted from a page: who asks, or how the hub runs. */
export type NoRestart = "not-launchd";

/**
 * Whether a task's end is an answer the user is told of on this Mac: what a request's own holder
 * said, or what a manager said later, once the work it handed on came back. A quiet end (a
 * routine that found nothing new) is kept, never announced.
 */
export function announced(t: Task): boolean {
  const later = t.createdBy === "hub" && t.forTask && t.assigneeRole !== "worker";
  if (t.createdBy !== "user" && t.createdBy !== "routine" && !later) return false;
  return !t.quiet && t.status === "done" && Boolean(t.summary) && !t.summary!.startsWith("(no report");
}

function publicTask(t: Task) {
  return t.attachments?.length ? { ...t, attachments: t.attachments.map(({ id, name, mime, size }) => ({ id, name, mime, size })) } : t;
}

/** Stream chunks of `req` while enforcing an inactivity timeout so stalled uploads return 408 and clean up. */
async function* withIdleTimeout(req: IncomingMessage, idleMs: number): AsyncGenerator<Buffer> {
  const it = req[Symbol.asyncIterator]();
  while (true) {
    let timer: NodeJS.Timeout | undefined;
    const step = it.next();
    step.catch(() => {});
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        req.pause();
        reject(new UploadError(408, "upload timed out"));
      }, idleMs);
    });
    try {
      const next = await Promise.race([step, timeout]);
      clearTimeout(timer);
      if (next.done) return;
      yield Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }
}

function contentDisposition(inline: boolean, safeName: string): string {
  const ascii = safeName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\;]/g, "_") || "file";
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safeName)}`;
}

/** Latest mtimeMs among `.ts` source files loaded by the hub under `dir` (excludes HTML/JS assets read per request). */
export function latestSourceMtime(dir: string): number {
  let latest = 0;
  const walk = (d: string) => {
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "vendor" || entry.name.startsWith(".")) continue;
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".ts")) {
        const st = statSync(full, { throwIfNoEntry: false });
        if (st && st.mtimeMs > latest) latest = st.mtimeMs;
      }
    }
  };
  walk(dir);
  return latest;
}

export interface StaleCheckOptions {
  /** Directory to watch for newer `.ts` source files (default: `<repo>/src`). */
  srcDir?: string;
  /** Minimum milliseconds between filesystem scans (default: 30_000). */
  intervalMs?: number;
  /** Clock used for throttling (injectable for tests). */
  now?: () => number;
  /** Custom mtime reader (injectable for tests without editing real files). */
  latestMtime?: () => number;
}

/**
 * Detect whether `.ts` source files loaded by this hub process have changed on disk since startup.
 * Throttled so frequent `/api/state` polls do not rescan on every request; latches `true` once stale.
 */
export function createStaleChecker(opts?: StaleCheckOptions): () => boolean {
  const srcDir = opts?.srcDir ?? SRC_DIR;
  const intervalMs = opts?.intervalMs ?? STALE_CHECK_EVERY_MS;
  const now = opts?.now ?? Date.now;
  const readLatest = opts?.latestMtime ?? (() => latestSourceMtime(srcDir));
  const startedMtime = readLatest();
  let lastCheckedAt = now();
  let stale = false;
  return () => {
    if (stale) return true;
    const t = now();
    if (t - lastCheckedAt < intervalMs) return false;
    lastCheckedAt = t;
    if (readLatest() > startedMtime) stale = true;
    return stale;
  };
}

export interface HubHttpDeps {
  hub: Hub;
  login: Login;
  /**
   * Nothing but signing in and binding two-step verification until it is bound, on this computer
   * too: the first sign-in goes on to binding it (the office's own hub; a test's hub leaves it off).
   */
  twoStepFirst?: boolean;
  uploads: Uploads;
  hosts: Set<string>;
  hubUrl: string;
  port?: number;
  terminals?: Terminals;
  connections?: Connections;
  /** Market: an official list's entry, a GitHub address or a folder of this Mac, previewed and added as connections and skills. */
  market?: Market;
  /** A skill the office comes with was turned on again: what it runs with is made ready (Webwright's Python). */
  skillOn?: (name: string) => void;
  mcpFile?: () => { everyone: Record<string, unknown>; posts: Record<string, unknown> };
  mcpPath?: string;
  relisten?: () => void;
  isLocal?: (addr: string | undefined) => boolean;
  /**
   * What a request straight from this computer needs to decide something (POST, DELETE, an
   * agent's terminal, an attachment): "session", a session of this computer's browser or of the
   * password (the default); "trust", none, as before there were sessions here (tests of other things).
   */
  localAuth?: "session" | "trust";
  /** Other computers are answered only over HTTPS, through the proxy in front of the hub (the hub as it is run; tests of other things leave it out). */
  httpsOnly?: boolean;
  /** Opens this computer's browser at a URL: how a one-time code reaches it (POST /api/login/here). */
  openHere?: (url: string) => void;
  /** Web Push to the browsers that subscribed; absent, /api/push says it is off. */
  push?: Push;
  /** Where a tunnel or proxy reaches the hub from (ATRIUM_PROXIES): never taken for a device on the network. */
  proxies?: ReadonlySet<string>;
  uploadIdleMs?: number;
  isStale?: () => boolean;
  /** This run of the hub (default: made now). */
  boot?: Boot;
  /**
   * Restarting from a page: the launchd job that starts the hub again once it ends (none: it may
   * not be restarted from a page), and how the hub ends (close what it holds, then exit). The
   * hub never runs the restart script or unloads its own job: an unloaded job would take that with it.
   */
  restart?: { label?: string; stop: () => Promise<void> | void };
  /** Where images a connection answered with are written for agents that cannot be shown them (default: beside the uploads). */
  imageDir?: string;
  /** The models a platform offers (default: asked of its CLI). */
  models?: typeof modelsOf;
  /** Signing a remote OAuth connection in at the hub's own callback (oauth.ts begin and finish). */
  oauth?: Pick<OAuth, "begin" | "finish">;
  /** The hub's own callbacks (callbackUrls): this computer's two names, and the public one through the NAS when there is one. */
  callbacks?: string[];
  /** The clock of the tickets and of sign-ins under way (tests). */
  now?: () => number;
}

/** How long a ticket to /oauth/start may wait, and how many tickets and sign-ins may wait at once. */
const TICKET_MS = 60_000, OAUTH_WAITING_MAX = 50;
/** The cookie that ties the browser that began a sign-in to the one that comes back: on /oauth/callback alone. */
const OAUTH_COOKIE = "atrium_oauth";

export function createHubHttpServer(deps: HubHttpDeps): Server {
  const { hub, login, uploads, hosts, hubUrl } = deps;
  const port = deps.port ?? PORT;
  const terminals = deps.terminals ?? new Terminals();
  const mcpPath = deps.mcpPath ?? join(DATA_DIR, "mcp.json");
  const readMcp = deps.mcpFile ?? (() => ({ everyone: {}, posts: {} }));
  const checkLocal = deps.isLocal ?? isLoopback;
  const proxies = deps.proxies ?? new Set<string>();
  const uploadIdleMs = deps.uploadIdleMs ?? UPLOAD_IDLE_MS;
  const checkStale = deps.isStale ?? createStaleChecker();
  const boot: Boot = deps.boot ?? { bootId: randomUUID(), pid: process.pid, startedAt: Date.now() };
  // The pages listening for changes (GET /api/live): told what changed, never the data itself.
  const live = new Live({ bootId: boot.bootId });
  const unlive = hub.on((e) => live.event(e));
  const localAuth = deps.localAuth ?? "session";
  let restarting = false;
  /** When this computer's browser was last opened with a code: not more often than HERE_EVERY_MS. */
  let openedHere = 0;

  /** The pages' translations, ending with the language now in use. */
  function i18n(res: ServerResponse): void {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
    res.end(`${readFileSync(I18N_SCRIPT, "utf8")}\nI18N.lang = ${JSON.stringify(hub.settings.language)};\n`);
  }

  /** What a screen shows about being reached from elsewhere; the addresses only to this computer. `signedIn`: whether this request's session holds. */
  function loginView(local: boolean, signedIn: boolean, setup = local && signedIn && Boolean(deps.twoStepFirst) && !login.twoStep) {
    const addresses = local ? [`${hostname().replace(/\.local$/, "")}.local`, ...Object.values(networkInterfaces()).flat().filter((n) => n && !n.internal && n.family === "IPv4").map((n) => n!.address)].map((h) => `http://${h}:${port}/`) : [];
    return { remote: !local, hasPassword: login.hasPassword, open: login.open, wanted: login.wanted, twoStep: login.twoStep, addresses, signedIn, setup };
  }
  /** What may be asked before two-step verification is bound, where it must be first: signing in and out, the password, and binding it. */
  const setsUp = (url: URL) => url.pathname === "/api/login" || url.pathname.startsWith("/api/login/");
  /** The pages, which are sent to the sign-in page (to bind two-step verification) while it must come first. */
  const PAGES = new Set(["/", "/app", "/app1", "/app2", "/m"]);

  // ---- signing a remote OAuth connection in at the hub's own callback ----------------------------
  // POST /api/connections/oauth/ticket gives a ticket (once, TICKET_MS) for the session that asks;
  // GET /oauth/start?t= takes it on the origin the callback is on, sets atrium_oauth and sends the
  // browser to the service; GET /oauth/callback takes the answer with that cookie and the state.
  // From another computer only through the NAS, over https, at the public name, while the network
  // is open, and (for the ticket) with a session signed in by two-step verification.
  const now = deps.now ?? Date.now;
  const callbacks = deps.callbacks ?? [];
  const publicCallback = callbacks.find((u) => u.startsWith("https://"));
  const publicHost = publicCallback ? new URL(publicCallback).host : undefined;
  /** A sign-in under way; `back`: the page it began on, where the browser is sent once it is done. */
  type Waiting = { connectionId: string; session: string; away: boolean; origin: string; at: number; back: Back };
  const tickets = new Map<string, Waiting>();
  const signingIn = new Map<string, Waiting>();
  const keep = <T extends { at: number }>(map: Map<string, T>, ms: number, key: string, value: T) => {
    for (const [k, v] of map) if (now() - v.at > ms) map.delete(k);
    while (map.size >= OAUTH_WAITING_MAX) map.delete(map.keys().next().value!);
    map.set(key, value);
  };
  const take = <T extends { at: number }>(map: Map<string, T>, ms: number, key: string): T | undefined => {
    const v = map.get(key);
    map.delete(key);
    return v && now() - v.at <= ms ? v : undefined;
  };
  /** Why a request from another computer may not sign a connection in: undefined when it came through the NAS, over https, at the public name, while the network is open. */
  const notThroughNas = (req: IncomingMessage): string | undefined => {
    if (!publicHost) return "there is no public callback (no name in ATRIUM_HOSTS)";
    if (!proxies.has(plainAddress(req.socket.remoteAddress))) return "not through the NAS (ATRIUM_PROXIES)";
    if (req.headers["x-forwarded-proto"] !== "https") return "not over https (X-Forwarded-Proto)";
    if (String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "").toLowerCase() !== publicHost) return "not at the public name";
    if (!login.open) return "the office is not open to other computers";
    return undefined;
  };
  /** The origin this request's callback is on: this computer's own name for itself, or the public one. Undefined: none of the office's callbacks. */
  const originOf = (req: IncomingMessage, local: boolean): string | undefined => {
    const origin = local ? `http://${String(req.headers.host ?? "").toLowerCase()}` : `https://${publicHost}`;
    return callbacks.includes(`${origin}/oauth/callback`) ? origin : undefined;
  };
  const oauthRefused = (req: IncomingMessage, url: URL, why: string) => console.log(`oauth: refused ${req.method} ${url.pathname} from ${fromHere(req) ? "this computer" : req.socket.remoteAddress}: ${why}`);
  const fromHere = (req: IncomingMessage) => checkLocal(req.socket.remoteAddress);
  /** A page of the sign-in's own: what happened in plain words, and the way back to the page it began on (/app's settings). */
  const oauthPage = (res: ServerResponse, status: number, text: string, headers: Record<string, string | string[]> = {}, back: Back = "/app#set") => {
    res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": PAGE_CSP, ...headers });
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font:16px system-ui;padding:40px">${text} <a href="${back}">Back to Atrium</a></body>`);
  };

  /** POST /api/connections/oauth/ticket {id}: a ticket to /oauth/start for a remote OAuth connection that exists, for the session that asks. */
  function oauthTicket(req: IncomingMessage, res: ServerResponse, url: URL, here: boolean, body: any): void {
    const refuse = (status: number, why: string, error: string) => { oauthRefused(req, url, why); json(res, status, { error, why: status === 401 ? "signin" : "oauth" }); };
    let session: string | undefined;
    if (here) {
      // On this computer: its browser's session or the password's, straight (not through a tunnel: refused before this).
      const token = [cookieOf(req.headers.cookie, hereCookie(req)), cookieOf(req.headers.cookie, SESSION_COOKIE)].find((t) => t && login.holds(sessionKey(t), false));
      if (!token) return refuse(401, "not signed in on this computer", "sign in on this computer first");
      session = sessionKey(token);
    } else {
      const no = notThroughNas(req);
      if (no) return refuse(403, no, "signing in from another computer is done through the office's public address, over https");
      const token = cookieOf(req.headers.cookie, SESSION_COOKIE);
      if (!token || !login.passedTwoStep(token)) return refuse(401, "the session was not signed in with two-step verification", "sign in with the password and the app's code first");
      session = sessionKey(token);
    }
    const id = String(body?.id ?? "");
    const c = deps.connections?.list.find((x) => x.id === id);
    if (!c) return refuse(404, "no such connection", `there is no connection "${id.slice(0, 64)}"`);
    if (c.auth !== "oauth" || !c.remote?.oauth) return refuse(400, `${c.name} does not sign in with OAuth`, `${c.name} does not sign in with OAuth here`);
    if (!here && c.offsite !== "ok") return refuse(403, `${c.name} cannot be signed in from elsewhere now`, typeof c.offsite === "object" ? c.offsite.why : "not from another computer");
    const origin = originOf(req, here);
    if (!origin || !deps.oauth) return refuse(400, "not at one of the office's own callback addresses", "open the office at 127.0.0.1 or localhost, or at its public address, to sign in");
    const ticket = randomBytes(32).toString("base64url");
    // Where the browser comes back to once signed in: /app's settings (one fixed place, never an address sent in).
    const back: Back = "/app#set";
    keep(tickets, TICKET_MS, sessionKey(ticket), { connectionId: c.id, session, away: !here, origin, at: now(), back });
    console.log(`oauth: ticket for ${c.name} (${here ? "this computer" : "through the NAS"})`);
    json(res, 200, { start: `${origin}/oauth/start?t=${encodeURIComponent(ticket)}` });
  }

  /** GET /oauth/start and /oauth/callback, on this computer (`here`) or through the NAS. */
  async function oauthRoute(req: IncomingMessage, res: ServerResponse, url: URL, here: boolean): Promise<void> {
    const secure = here ? "" : "; Secure";
    const refuse = (why: string, text = "This is not a sign-in the office began, or it ran out. Begin it again from the Connect page.") => { oauthRefused(req, url, why); oauthPage(res, 400, text); };
    if (!here) {
      const no = notThroughNas(req);
      if (no) return refuse(no, "Signing in from another computer is done through the office's public address, over https.");
    }
    const origin = originOf(req, here);
    if (!origin || !deps.oauth || !deps.connections) return refuse("not at one of the office's own callback addresses");
    if (url.pathname === "/oauth/start") {
      const t = take(tickets, TICKET_MS, sessionKey(url.searchParams.get("t") ?? ""));
      if (!t) return refuse("no ticket waits with that value, or it ran out");
      if (t.origin !== origin || t.away === here) return refuse("the ticket was given at another address");
      if (!login.holds(t.session, t.away)) return refuse("the session that asked for it no longer holds");
      let target;
      try { target = deps.connections.oauthTarget(t.connectionId); } catch { return refuse("the connection is gone, or does not sign in with OAuth"); }
      if (t.away && deps.connections.list.find((x) => x.id === t.connectionId)?.offsite !== "ok") return refuse("it cannot be signed in from elsewhere now");
      const cookie = randomBytes(32).toString("base64url");
      let page: string;
      try {
        ({ page } = await deps.oauth.begin({ connectionId: target.id, url: target.url, challenge: target.challenge, scopes: target.scopes, provider: target.provider, redirect: `${origin}/oauth/callback`, session: t.session, cookie }));
      } catch (err: any) {
        const macOnly = String(err?.message ?? "").startsWith(MAC_ONLY_SIGN_IN);
        return refuse(`the sign-in could not begin: ${err?.message ?? err}`, macOnly ? "這個服務只能在跑 Atrium 的那台 Mac 上登入：到那台 Mac 打開「連線」頁再登入。 This service signs in on the Mac that runs Atrium alone: open the Connect page on that Mac and sign in there." : "The service's sign-in could not be begun. Look at the Connect page, then try again.");
      }
      keep(signingIn, SIGN_IN_MS, sessionKey(cookie), { connectionId: target.id, session: t.session, away: t.away, origin, at: now(), back: t.back });
      res.writeHead(302, { location: page, "cache-control": "no-store", "set-cookie": `${OAUTH_COOKIE}=${cookie}; Path=/oauth/callback; Max-Age=${SIGN_IN_MS / 1000}; HttpOnly; SameSite=Lax${secure}` });
      return void res.end();
    }
    // The answer: taken once with the cookie of the browser that began it, then the state (oauth.ts finish).
    const clear = `${OAUTH_COOKIE}=; Path=/oauth/callback; Max-Age=0; HttpOnly; SameSite=Lax${secure}`;
    const cookie = cookieOf(req.headers.cookie, OAUTH_COOKIE) ?? "";
    const f = cookie ? take(signingIn, SIGN_IN_MS, sessionKey(cookie)) : undefined;
    if (!f) { oauthRefused(req, url, cookie ? "no sign-in waits for that cookie, or it ran out" : "no atrium_oauth cookie"); return oauthPage(res, 400, "This is not a sign-in the office began, or it ran out. Begin it again from the Connect page.", { "set-cookie": clear }); }
    const no = (why: string) => { oauthRefused(req, url, why); oauthPage(res, 400, "This is not a sign-in the office began, or it ran out. Begin it again from the Connect page.", { "set-cookie": clear }, f.back); };
    if (f.origin !== origin || f.away === here) return no("the answer came back to another address");
    if (!login.holds(f.session, f.away)) return no("the session that began it no longer holds");
    const said = url.searchParams.get("error");
    if (said || !url.searchParams.get("code")) return no(`the service did not sign in${said && /^[\w.-]{1,64}$/.test(said) ? ` (${said})` : ""}`);
    try {
      const done = await deps.oauth.finish({ state: url.searchParams.get("state") ?? "", code: url.searchParams.get("code") ?? "", session: f.session, cookie, redirect: `${origin}/oauth/callback` });
      deps.connections.oauthDone(done.connectionId);
    } catch (err: any) {
      return no(`the answer was not taken: ${err?.message ?? err}`);
    }
    res.writeHead(302, { location: f.back, "cache-control": "no-store", "set-cookie": clear });
    res.end();
  }

  /** The sign-in page, as it is answered to this computer and to others alike. */
  function loginPage(res: ServerResponse): void {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": PAGE_CSP });
    res.end(readFileSync(LOGIN_PAGE));
  }

  /**
   * Binding two-step verification: a secret for the app, then its first code, which gives the backup
   * codes once. The session that binds it stays signed in (from elsewhere, as a full session); everyone
   * else is signed out. True: the request was one of these, and is answered.
   */
  async function twoStepRoute(req: IncomingMessage, res: ServerResponse, url: URL, keep: string | undefined, local: boolean): Promise<boolean> {
    if (req.method !== "POST") return false;
    if (url.pathname === "/api/login/two-step/start") { json(res, 200, login.startTwoStep(hostname().replace(/\.local$/, ""))); return true; }
    if (url.pathname !== "/api/login/two-step/finish") return false;
    const backup = login.finishTwoStep(String((await readJson(req)).code ?? ""), keep);
    if (!backup) { json(res, 400, { error: "that is not the code the app shows now: check the phone's clock, or begin again", why: "code" }); return true; }
    json(res, 200, { backup, ...loginView(local, true) });
    return true;
  }

  /** The cookie of this computer's browser: one per port, since a browser keeps 127.0.0.1's cookies for every port alike (a test hub must not end the office's). */
  const hereCookie = (req: IncomingMessage) => `${HERE_COOKIE}_${req.socket.localPort ?? port}`;
  /**
   * Whether a request from this computer is signed in: by its browser's cookie, straight (not
   * through a tunnel or proxy on it), or by the password's session, however it came.
   */
  const signedHere = (req: IncomingMessage): boolean =>
    // Through a tunnel or proxy on this computer it is not this computer, whatever session it holds:
    // it would otherwise be signed in with the password alone, without two-step verification.
    !viaProxy(req) && (login.signedInHere(cookieOf(req.headers.cookie, hereCookie(req))) || login.signedInHere(cookieOf(req.headers.cookie, SESSION_COOKIE)));
  /**
   * Whether a request from this computer decides something, and so needs a session: every POST
   * and DELETE, an agent's terminal and an attachment. Not the agents' own office tools (they
   * have no browser; B), what only reads, the pages, and signing in.
   */
  const decides = (req: IncomingMessage, url: URL): boolean => {
    const path = url.pathname;
    if (path.startsWith("/api/office/")) return false;
    if (req.method === "POST" && ["/api/login", "/api/login/here", "/api/login/here/use"].includes(path)) return false;
    if (req.method === "GET" || req.method === "HEAD") return path.startsWith("/api/term/") || path.startsWith("/api/uploads/");
    return true;
  };

  /**
   * Whether a request from this computer needs a session: what decides, and what the office knows
   * (its state, memory, reports). Open without one: the pages themselves, which hold nothing of
   * it, and whether one is signed in. No program is an exception, the Herdr panel neither.
   */
  const needsSession = (req: IncomingMessage, url: URL): boolean =>
    decides(req, url) || ((req.method === "GET" || req.method === "HEAD") && url.pathname.startsWith("/api/") && url.pathname !== "/api/login");
  /**
   * Whether what comes from another computer was encrypted on the way: the hub itself speaks plain
   * HTTP, so only what came through the proxy (the one named in ATRIUM_PROXIES, where one is)
   * over HTTPS was. Without this the password and the session would cross the network readable.
   */
  const encrypted = (req: IncomingMessage): boolean =>
    (proxies.size ? proxies.has(plainAddress(req.socket.remoteAddress)) && req.headers["x-forwarded-proto"] !== "http" : req.headers["x-forwarded-proto"] === "https");

  /** What is told to what may only come from this computer itself: the agents' own office tools, and nothing through a tunnel on it. */
  const onlyHere = () => ({ error: "only on the computer the office runs on", why: "local-only" });
  const officeOf = (agentId: string) => hub.snapshot().employees.find((e) => e.id === agentId)?.officeId ?? "main";
  /**
   * Whether a request that reached this computer's loopback came through a tunnel or proxy on it:
   * a forwarding header, or a host other than this computer's own names for itself.
   */
  const viaProxy = (req: IncomingMessage): boolean => {
    const host = String(req.headers.host ?? "").trim().toLowerCase();
    // The port the hub was started on, or the one this request came in on (the same, but for a test's server).
    const ports = new Set([port, req.socket.localPort]);
    return FORWARD_HEADERS.some((name) => req.headers[name] !== undefined) || ![...ports].some((p) => [`127.0.0.1:${p}`, `localhost:${p}`, `[::1]:${p}`].includes(host));
  };
  /** Whether a request from another computer came through the NAS or another proxy: from an address of ATRIUM_PROXIES, or with a forwarding header. */
  const throughProxy = (req: IncomingMessage): boolean =>
    proxies.has(plainAddress(req.socket.remoteAddress)) || FORWARD_HEADERS.some((name) => req.headers[name] !== undefined);
  /** Why the hub cannot be restarted from the page; undefined: it can. Whoever is signed in may, here or from elsewhere. */
  const noRestart = (): NoRestart | undefined => (deps.restart?.label ? undefined : "not-launchd");
  /** What a restart would cut short now; `blocking`: what it would stop that is not taken up again as it was (asked to go on with `force`). */
  const restartImpact = () => {
    const now = hub.inFlight();
    const blocking = [
      ...now.gates.map((g) => `gate: ${g.title}`),
      ...now.verifies.map((v) => `verify: ${v.title} (${v.employee})`),
      ...now.meetings.map((m) => `${m.status === "merging" ? "merging a meeting's proposals" : "meeting"}: ${m.topic}`),
    ];
    return { ...now, signingIn: deps.connections?.signingIn ?? [], terminals: terminals.count, blocking };
  };
  const restartView = () => {
    const why = restarting ? "restarting" : noRestart();
    return {
      can: !why, why: why ?? null, label: deps.restart?.label ?? null,
      computer: hostname().replace(/\.local$/, ""),
      ...boot, impact: restartImpact(),
    };
  };
  /** Every skill name in use: one added from Market takes none of them. */
  const skillsTaken = () => hub.skills.map((k) => k.name);
  /** The memory and the skills, for the skills page (one added from Market says where it came from). */
  const memoryView = () => ({ memory: hub.memory, skills: hub.skills });
  const connectView = (local: boolean) => ({
    // Whether the page is open on this computer: a remote server's OAuth sign-in from elsewhere comes back at the public address (offsite).
    local,
    connections: deps.connections?.list ?? [],
    catalog: deps.connections?.catalog ?? [],
    // The services offered, by what they are for: how each is set up, signed in, and from where (directory.ts).
    directory: deps.connections?.directory ?? [],
    // The Google client uploaded: its id and redirect URIs, never its secret.
    googleClient: deps.connections?.googleClient ?? null,
    // Google clients already on this Mac (Gmail's connector's): offered to be used again, none read out.
    googleFound: local ? foundClients().map(({ path, label, projectId }) => ({ path, label, projectId })) : [],
    // Where this hub answers on the Mac itself: what is signed in on the Mac alone is opened there.
    localUrl: hubUrl,
    // 1Password: whether it is connected and the names of the vaults it sees, never its token.
    onePassword: deps.connections?.onePassword ?? null,
    // Remote MCP servers connected by their https address: the page offers one more (local only).
    remotes: deps.connections?.remotes ?? 0,
    offices: hub.offices.map((o) => ({ id: o.id, name: o.name, standing: Boolean(o.standing), team: Boolean(o.team), group: Boolean(o.group), within: o.within ?? null })),
  });

  /** The settings with what a screen needs to show them: each platform's name, account and whether it can be used at all. */
  function settingsView() {
    const accounts = hub.snapshot().accounts;
    const f = readMcp();
    return {
      settings: hub.settings,
      // The user's own MCP servers that agents are started with, and where they are written down.
      mcp: { file: mcpPath, servers: Object.keys(f.everyone), postServers: Object.keys(f.posts) },
      platforms: ALL_PLATFORMS.map((id) => ({ id, label: PLATFORM_LABEL[id], unsupported: UNSUPPORTED[id], signIn: SIGN_IN[id], account: accounts.find((a) => a.platform === id) })),
      trust: trustView(),
    };
  }

  /** Which offices hand work to each other's leads directly; `why`: why one cannot be ticked, as a code the page words. */
  function trustView() {
    return {
      custom: hub.settings.officeTrust !== undefined, perThread: 6, perHour: 10,
      offices: hub.offices.map((o) => {
        const kind = o.standing ? "post" : o.group ? "group" : hub.trustable(o) ? "team" : "office";
        return { id: o.id, name: o.name, kind, trustable: kind === "team", trusted: hub.trusted(o.id), ...(kind === "team" ? {} : { why: kind }) };
      }),
    };
  }
  /** The offices that would be trusted after `officeTrust` (null: the default) and are not now. */
  const newlyTrusted = (officeTrust: unknown): string[] => {
    const before = hub.offices.filter((o) => hub.trusted(o.id)).map((o) => o.id);
    const after = officeTrust === null ? hub.offices.filter((o) => hub.trustable(o) && DEFAULT_TRUST.includes(o.name.toLowerCase())).map((o) => o.id) : Array.isArray(officeTrust) ? officeTrust.map(String) : [];
    return after.filter((id) => !before.includes(id));
  };

  /** What the panel needs to know besides the needs: the offices, who manages each, and who could be hired as a manager. */
  function officeView() {
    const s = hub.settings.platforms;
    return {
      manager: hub.manager?.name ?? null,
      desk: hub.desk ? { id: hub.desk.id, name: hub.desk.name } : null,
      offices: hub.offices,
      managerPlatforms: ALL_PLATFORMS.filter((id) => !UNSUPPORTED[id] && s[id].enabled && s[id].manager).map((id) => ({ id, label: PLATFORM_LABEL[id] })),
    };
  }

  const noteShut = (agentId: string, connection?: string) => {
    const oid = officeOf(agentId), shut = deps.connections?.shut(oid, connection);
    if (shut !== undefined) hub.refused(agentId, shut, deps.connections?.noTools(oid, connection));
  };

  async function officeTool(tool: string, body: { agentId: string; args: any }): Promise<unknown> {
    const { agentId, args } = body;
    switch (tool) {
      case "list_colleagues": return hub.listColleagues(agentId);
      case "list_projects": return hub.snapshot().employees.find((e) => e.id === agentId)?.role === "desk" ? hub.deskProjects(agentId) : hub.listProjectsFor(agentId);
      case "create_project": return hub.createProject(agentId, String(args.name ?? ""), args.github === true);
      case "give_to_team": return hub.giveToTeam(agentId, String(args.project ?? ""), String(args.request ?? ""));
      case "hand_over": return hub.handOver(agentId, String(args.notes ?? ""));
      case "hire_worker": return hub.hireWorker(agentId, String(args.platform ?? ""), String(args.project ?? ""), args.name ? String(args.name) : undefined, args.reason ? String(args.reason) : undefined);
      case "send_message": return hub.sendMessage(agentId, String(args.to ?? ""), String(args.text ?? ""));
      case "share_doc": return hub.shareDoc(agentId, String(args.path ?? ""), { note: args.note ? String(args.note) : undefined, review: args.review === true });
      case "report_done": {
        // Screenshots first: they go on the task the report closes.
        const shots = args.screenshots ? await hub.keepScreenshots(agentId, args.screenshots) : "";
        const said = hub.reportDone(agentId, String(args.summary ?? ""), args.verdict ? String(args.verdict) : undefined);
        return shots ? `${shots} ${said}` : said;
      }
      case "ask_manager": return hub.askManager(agentId, String(args.question ?? ""), args.options);
      case "assign_task": return hub.assignTask(agentId, String(args.to ?? ""), String(args.title ?? ""), String(args.body ?? ""));
      case "answer_question": return hub.answerQuestion(agentId, String(args.question_id ?? ""), String(args.text ?? ""));
      case "answer_user": return hub.answerUser(agentId, String(args.text ?? ""), args.quiet === true, { summary: args.summary, tags: args.tags, needs: args.needs, undone: args.undone });
      case "remember": return hub.remember(agentId, String(args.text ?? ""), args.scope ? String(args.scope) : undefined, args.replace === true);
      case "read_skill": return hub.readSkill(String(args.name ?? ""), officeOf(agentId), agentId);
      case "save_skill": return hub.saveSkillBy(agentId, String(args.name ?? ""), String(args.description ?? ""), String(args.body ?? ""));
      case "create_post": return hub.createPost(agentId, String(args.name ?? ""), String(args.goal ?? ""), typeof args.office === "string" ? args.office : undefined);
      case "give_to_post": return hub.giveToPost(agentId, String(args.post ?? ""), String(args.request ?? ""));
      case "set_goal": return hub.setGoal(agentId, String(args.office ?? ""), String(args.goal ?? ""));
      case "list_routines": return hub.routinesFor(agentId);
      case "set_routine": return hub.setRoutine(agentId, String(args.office ?? ""), String(args.when ?? ""), String(args.text ?? ""), typeof args.name === "string" ? args.name : undefined);
      case "remove_routine": return hub.dropRoutine(agentId, String(args.id ?? ""));
      case "ask_user": return hub.askManager(agentId, String(args.question ?? ""), args.options);
      case "convene_meeting": return hub.conveneMeeting(agentId, String(args.topic ?? ""), String(args.brief ?? ""));
      case "propose": return hub.propose(agentId, String(args.text ?? ""));
      case "submit_plan": return hub.submitPlan(agentId, String(args.title ?? ""), Array.isArray(args.items) ? args.items : [], args.gate ? String(args.gate) : undefined);
      case "retry_item": return hub.retryItem(agentId, String(args.plan_id ?? ""), String(args.item_id ?? ""), args.note ? String(args.note) : undefined);
      case "cancel_plan": return hub.cancelPlanByManager(agentId, String(args.plan_id ?? ""));
      case "list_offices": return hub.listOffices(agentId);
      case "ask_office": return hub.askOffice(agentId, String(args.office ?? ""), String(args.request ?? ""));
      case "reply_office": return hub.replyOffice(agentId, String(args.request ?? ""), String(args.text ?? ""));
      // What is shut to the office is noted by the hub itself, on the run it happened in: the answer may not say it.
      case "connections": noteShut(agentId); return deps.connections?.describe(officeOf(agentId)) ?? [];
      case "use_connection": noteShut(agentId, String(args.connection ?? "")); return deps.connections ? deps.connections.call(officeOf(agentId), String(args.connection ?? ""), String(args.tool ?? ""), args.args, ({ connection, text }) => hub.connectionFailed(agentId, connection, text), (connection) => hub.connectionUsed(agentId, connection)) : "no connections configured";
      default: return `unknown office tool ${tool}`;
    }
  }

  // The user's documents (hub.docs): found again at most once a minute, unless asked for afresh.
  const docKeys = new DocKeys();
  /** A document's own file, by the key in its address: no session is asked for (a sandboxed page sends none). */
  function docFile(res: ServerResponse, url: URL): boolean {
    const m = /^\/doc\/([\w-]{20,40})\/(.+)$/.exec(url.pathname);
    if (!m) return false;
    const f = docKeys.file(m[1], m[2]);
    if (!f) { json(res, 404, { error: "not found" }); return true; }
    res.writeHead(200, { "content-type": f.type, "content-security-policy": cspOf(f.type), "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "private, max-age=30" });
    createReadStream(f.path).on("error", () => res.destroy()).pipe(res);
    return true;
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", hubUrl);
    // A button pressed and refused leaves a line in the hub's log (never what was sent): what a phone
    // saw as nothing happening can be told from here.
    if (req.method === "POST" && url.pathname.startsWith("/api/")) res.on?.("finish", () => { if (res.statusCode >= 400) console.log(`[api] POST ${url.pathname} answered ${res.statusCode}${checkLocal(req.socket.remoteAddress) ? "" : " (from another computer)"}${(res as any).refused ? `: ${(res as any).refused}` : ""}`); });
    try {
      const local = checkLocal(req.socket.remoteAddress), host = String(req.headers.host ?? "").toLowerCase(), origin = req.headers.origin;
      const session = cookieOf(req.headers.cookie, SESSION_COOKIE);
      // The session travels over HTTPS only: from another computer, whenever it came through the NAS
      // (an address of ATRIUM_PROXIES, or a forwarding header), whatever the headers say of HTTPS;
      // on this computer, when a tunnel says it speaks HTTPS to the browser.
      const secure = (local ? req.headers["x-forwarded-proto"] === "https" : throughProxy(req)) ? "; Secure" : "";
      if (local) {
        if (!hosts.has(host)) return json(res, 403, { error: "this hub does not answer to that host (ATRIUM_HOSTS)" });
        // A document's scripts come from no origin (its sandbox): their requests say "Origin: null".
        if (req.method === "GET" && !viaProxy(req) && docFile(res, url)) return;
        if (origin !== undefined && !hosts.has(origin.replace(/^https?:\/\//i, "").toLowerCase())) return json(res, 403, { error: "requests from other sites' pages are refused" });
        // Through a tunnel or proxy on this computer it is not this computer: nothing is answered, reading
        // and the pages neither. What reaches the hub from outside comes through the NAS, not over loopback.
        if (viaProxy(req)) return json(res, 403, { ...onlyHere(), why: "proxy" });
        if (req.method === "GET" && (url.pathname === "/oauth/start" || url.pathname === "/oauth/callback")) return void await oauthRoute(req, res, url, true);
      } else {
        // Another computer. It is let in only while the network is opened (with a password and
        // two-step verification), a page of another site may not speak for it, and everything but
        // signing in needs a session.
        if (deps.httpsOnly && (login.open || login.waitsForTwoStep) && !encrypted(req)) {
          if (publicHost && req.method === "GET" && !url.pathname.startsWith("/api/")) { res.writeHead(302, { location: `https://${publicHost}${url.pathname}`, "cache-control": "no-store" }); return void res.end(); }
          return json(res, 403, { error: `this office is reached over HTTPS only${publicHost ? `: https://${publicHost}` : ""}`, why: "https" });
        }
        if (!login.open) {
          if (!login.waitsForTwoStep) return json(res, 403, { error: "this office is not open to other computers" });
          // Opened, with a password, but two-step verification is not bound yet: the password alone signs in,
          // and the session it gives may do nothing but bind two-step verification (then it is a full one).
          if (origin !== undefined && origin.replace(/^https?:\/\//i, "").toLowerCase() !== host) return json(res, 403, { error: "requests from other sites' pages are refused" });
          if (req.method === "GET" && url.pathname === "/i18n.js") return void i18n(res);
          if (req.method === "GET" && appFile(url.pathname, res)) return;
          if (req.method === "GET" && url.pathname === "/login") return void loginPage(res);
          if (req.method === "GET" && !url.pathname.startsWith("/api/")) { res.writeHead(302, { location: "/login", "cache-control": "no-store" }); return void res.end(); }
          if (req.method === "GET" && url.pathname === "/api/login") return json(res, 200, loginView(false, false, login.inSetup(session)));
          if (req.method === "POST" && url.pathname === "/api/login") {
            const wait = login.mustWait();
            if (wait) return json(res, 429, { error: `too many wrong passwords: wait ${Math.ceil(wait / 60)} min` });
            const token = login.signIn(String((await readJson(req)).password ?? ""));
            if (!token) return json(res, 401, { error: "wrong password" });
            res.setHeader("set-cookie", `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}${secure}`);
            return json(res, 200, { ok: true, setup: true });
          }
          if (req.method === "POST" && url.pathname === "/api/login/out") {
            login.signOut(session);
            res.setHeader("set-cookie", `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
            return json(res, 200, { ok: true });
          }
          if (!login.inSetup(session)) return json(res, 401, { error: "sign in first", why: "signin" });
          if (await twoStepRoute(req, res, url, session, false)) return;
          return json(res, 403, { error: TWO_STEP_SETUP, why: "two-step-first" });
        }
        if (origin !== undefined && origin.replace(/^https?:\/\//i, "").toLowerCase() !== host) return json(res, 403, { error: "requests from other sites' pages are refused" });
        // Signing in at the hub's own callback: tied to a ticket, a cookie and the state, not to a session cookie (which the service's redirect does not carry).
        if (req.method === "GET" && (url.pathname === "/oauth/start" || url.pathname === "/oauth/callback")) return void await oauthRoute(req, res, url, false);
        if (req.method === "GET" && url.pathname === "/i18n.js") return void i18n(res);
        if (req.method === "GET" && appFile(url.pathname, res)) return;
        if (req.method === "GET" && url.pathname === "/login") return void loginPage(res);
        if (req.method === "POST" && url.pathname === "/api/login") {
          // Counted for the account from other computers, whatever address they come from (all of them the NAS's, from outside).
          const wait = login.mustWait();
          if (wait) return json(res, 429, { error: `too many wrong passwords: wait ${Math.ceil(wait / 60)} min` });
          const body = await readJson(req);
          const token = login.signIn(String(body.password ?? ""), { code: typeof body.code === "string" ? body.code : undefined });
          if (!token) return json(res, 401, { error: "wrong password or code" });
          res.setHeader("set-cookie", `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}${secure}`);
          return json(res, 200, { ok: true });
        }
        if (req.method === "GET" && docFile(res, url)) return;
        if (!login.signedIn(session)) {
          if (req.method === "GET" && !url.pathname.startsWith("/api/")) { res.writeHead(302, { location: "/login", "cache-control": "no-store" }); return void res.end(); }
          return json(res, 401, { error: "sign in first" });
        }
        if (req.method === "POST" && url.pathname === "/api/connections/oauth/ticket") return oauthTicket(req, res, url, false, await readJson(req));
        // What the agents on this computer use to talk to the office, what decides who is let in, and the user's connections:
        // of those, only who uses one may be set from elsewhere, and only from this computer's own network.
        if (url.pathname.startsWith("/api/office/")) return json(res, 403, onlyHere());
      }
      if (local) {
        // Through a tunnel on this computer nothing gets this far (refused as proxy above): connecting, a one-time
        // code, the password and who is let in, what decides and the agents' office tools (they call straight:
        // ATRIUM_HUB_URL, 127.0.0.1, no forwarding header) are this computer's own.
        // On this computer too, what decides is the user's, in a browser signed in: not a program that happens to run here.
        if (localAuth === "session" && needsSession(req, url) && !signedHere(req)) {
          // Logged, so that a press refused here (the Herdr panel has no sign-in) can be found later.
          // Reading is not: a page left open asks every few seconds.
          if (decides(req, url)) console.log(`refused ${req.method} ${url.pathname} from this computer: not signed in (why: here)`);
          return json(res, 401, { error: "sign in on this computer first: open the office here, or sign in with the password", why: "here" });
        }
        if (req.method === "GET" && url.pathname === "/login") return void loginPage(res);
        // Until two-step verification is bound, the first thing done here is binding it: the pages go to the sign-in page, which does it.
        if (deps.twoStepFirst && !login.twoStep) {
          if (req.method === "GET" && (PAGES.has(url.pathname) || url.pathname.startsWith("/review/"))) {
            res.writeHead(302, { location: `/login?next=${encodeURIComponent(url.pathname)}`, "cache-control": "no-store" });
            return void res.end();
          }
          if (decides(req, url) && !setsUp(url)) return json(res, 403, { error: TWO_STEP_SETUP, why: "two-step-first" });
        }
        if (req.method === "POST" && url.pathname === "/api/connections/oauth/ticket") return oauthTicket(req, res, url, true, await readJson(req));
        // This computer's browser opened with a one-time code: what is answered never holds the code.
        if (req.method === "POST" && url.pathname === "/api/login/here") {
          if (!deps.openHere) return json(res, 409, { error: "this hub cannot open a browser: sign in with the password", why: "no-browser" });
          const wait = openedHere + HERE_EVERY_MS - Date.now();
          if (wait > 0) return json(res, 429, { error: `a browser was opened a moment ago: wait ${Math.ceil(wait / 1000)} s`, why: "wait" });
          openedHere = Date.now();
          deps.openHere(hereUrl(req.socket.localPort ?? port, login.newCode()));
          return json(res, 202, { ok: true });
        }
        if (req.method === "POST" && url.pathname === "/api/login/here/use") {
          const token = login.useCode(String((await readJson(req)).code ?? ""));
          if (!token) return json(res, 401, { error: "that code does not sign in now: open the office here again", why: "code" });
          res.setHeader("set-cookie", `${hereCookie(req)}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${HERE_SECONDS}`);
          return json(res, 200, { ok: true });
        }
        // The password signs in here too, whether or not other computers are let in (a browser reaching this computer through an SSH tunnel).
        if (req.method === "POST" && url.pathname === "/api/login") {
          // Counted apart from other computers': guessing from outside never locks this computer out.
          const wait = login.mustWait({ here: true });
          if (wait) return json(res, 429, { error: `too many wrong passwords: wait ${Math.ceil(wait / 60)} min` });
          const token = login.signIn(String((await readJson(req)).password ?? ""), { here: true });
          if (!token) return json(res, 401, { error: login.hasPassword ? "wrong password" : "no password is set" });
          res.setHeader("set-cookie", `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}${secure}`);
          return json(res, 200, { ok: true });
        }
      }
      if (req.method === "GET" && url.pathname === "/api/login") return json(res, 200, loginView(local, local ? signedHere(req) : login.signedIn(session)));
      if (req.method === "POST" && url.pathname === "/api/login/out") {
        login.signOut(session);
        res.setHeader("set-cookie", `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
        if (local) {
          login.signOut(cookieOf(req.headers.cookie, hereCookie(req)));
          res.appendHeader("set-cookie", `${hereCookie(req)}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
        }
        return json(res, 200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/api/login/set") {
        const body = await readJson(req);
        if (typeof body.password === "string" && body.password) login.setPassword(body.password);
        if (typeof body.open === "boolean") login.setOpen(body.open);
        json(res, 200, loginView(true, true));
        return void deps.relisten?.();
      }
      if (await twoStepRoute(req, res, url, local ? cookieOf(req.headers.cookie, SESSION_COOKIE) : session, local)) return;
      if (req.method === "POST" && url.pathname === "/api/login/two-step/drop") {
        login.dropTwoStep();
        return json(res, 200, loginView(true, true));
      }
      // Uploaded attachments: raw-byte streaming upload, safe retrieval, and unattached deletion.
      // Placed after authentication and before readJson so binary bodies stream without buffering JSON.
      if (req.method === "POST" && url.pathname === "/api/uploads") {
        const rawHeader = req.headers["x-filename"];
        if (typeof rawHeader !== "string") return json(res, 400, { error: "missing X-Filename header" });
        let filename: string;
        try { filename = decodeURIComponent(rawHeader); } catch { return json(res, 400, { error: "invalid X-Filename encoding" }); }
        const contentLength = req.headers["content-length"] !== undefined ? Number(req.headers["content-length"]) : undefined;
        const rec = await uploads.saveStream(withIdleTimeout(req, uploadIdleMs), filename, { contentLength });
        return json(res, 200, { id: rec.id, name: rec.name, mime: rec.mime, size: rec.size });
      }
      if (req.method === "GET" && url.pathname.startsWith("/api/uploads/")) {
        const uploadId = url.pathname.slice("/api/uploads/".length);
        if (!uploadId || uploadId.includes("/")) return json(res, 404, { error: "attachment not found" });
        const hit = uploads.resolve(uploadId);
        if (!hit) return json(res, 404, { error: "attachment not found" });
        res.writeHead(200, {
          "content-type": hit.record.mime,
          "content-length": String(hit.record.size),
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; sandbox",
          "content-disposition": contentDisposition(INLINE_IMAGE_MIMES.has(hit.record.mime), hit.record.safeName),
          "cache-control": "private, no-store",
        });
        const stream = createReadStream(hit.path);
        stream.on("error", () => {
          if (!res.headersSent) json(res, 404, { error: "attachment not found" });
          else res.destroy();
        });
        stream.pipe(res);
        return;
      }
      if (req.method === "DELETE" && url.pathname.startsWith("/api/uploads/")) {
        const uploadId = url.pathname.slice("/api/uploads/".length);
        if (!uploadId || uploadId.includes("/")) return json(res, 404, { error: "attachment not found" });
        const removed = uploads.removeUnattached(uploadId);
        return removed ? json(res, 200, { ok: true }) : json(res, 404, { error: "attachment not found" });
      }
      // The office in a browser is /app, for every width; the old pages lead there.
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(302, { location: "/app", "cache-control": "no-store" });
        return void res.end();
      }
      // A plan's review (the address the cards and the Herdr app give): /app opens it.
      if (req.method === "GET" && url.pathname.startsWith("/review/")) {
        const id = url.pathname.slice(8);
        res.writeHead(302, { location: id && !id.includes("/") ? `/app#plan/${id}` : "/app#plan", "cache-control": "no-store" });
        return void res.end();
      }
      if (req.method === "GET" && url.pathname === "/i18n.js") return void i18n(res);
      if (req.method === "GET" && appFile(url.pathname, res)) return;
      if (req.method === "GET" && url.pathname.startsWith("/vendor/")) {
        // What the pages draw with: the terminal emulator (vendor/xterm) and the avatars (vendor/dicebear), a file by its plain name.
        // (The QR codes, vendor/qrcode, are one of the files the sign-in page needs: served before signing in, with the icons.)
        // And React, for /app2 (vendor/react): its three files and nothing else of that folder.
        const name = /^\/vendor\/(xterm|dicebear|react)\/([a-z-]+\.(js|css))$/.exec(url.pathname);
        const file = name && (name[1] !== "react" || REACT_FILES.includes(name[2])) && join(VENDOR, name[1], name[2]);
        if (!file || !statSync(file, { throwIfNoEntry: false })?.isFile()) return json(res, 404, { error: "not found" });
        // Asked for by its version (?v=, as /app2's import map does): what is at that address never changes.
        const forGood = name![1] === "react" && /^[0-9a-f]{10}$/.test(url.searchParams.get("v") ?? "");
        res.writeHead(200, { "content-type": VENDOR_TYPES[name![3]], "cache-control": forGood ? "max-age=31536000, immutable" : "max-age=86400" });
        return void res.end(readFileSync(file));
      }
      if (req.method === "GET" && url.pathname.startsWith("/api/term/")) {
        // An agent's terminal, live: what it prints as events, each a chunk in base64. The
        // first event names the stream, for the keys and sizes that are posted back.
        const how = hub.attachOf(decodeURIComponent(url.pathname.slice(10)));
        if (!how) return json(res, 404, { error: "this agent has no terminal to show" });
        const env = { ...process.env, ...how.env };
        delete env.HC_TERMINAL_ID;
        // Opened before anything is sent: when no more terminals may be open, that is still an answer.
        let id: string;
        try {
          id = terminals.open(how.argv, env, url.searchParams.get("cols"), url.searchParams.get("rows"),
            (chunk) => res.write(`data: ${chunk.toString("base64")}\n\n`),
            () => { res.write("event: end\ndata: \n\n"); res.end(); });
        } catch (err) {
          return json(res, 429, { error: (err as Error).message });
        }
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
        res.write(`event: stream\ndata: ${id}\n\n`);
        req.on("close", () => terminals.close(id));
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/live") {
        if (!live.add(res, (fn) => req.on("close", fn))) return json(res, 429, { error: "too many pages are listening; this one asks every few seconds instead" });
        return;
      }
      // Where a message is, by the number the office gave it (the line before it, a tool's answer): whose conversation, which item.
      // Before the addresses of one person: "talk" is nobody's id. The number is 8 of 0-9a-f, looked at by its length first.
      if (req.method === "GET" && url.pathname === "/api/person/talk/find") {
        const ref = url.searchParams.get("ref") ?? "";
        if (ref.length !== 8 || !/^[0-9a-f]{8}$/.test(ref)) return json(res, 400, { error: "ref is the 8 characters (0-9, a-f) a message is known by" });
        const found = await hub.findMessage(ref);
        return found ? json(res, 200, found) : json(res, 404, { error: "no message with that number is in anyone's conversation here" });
      }
      // Their whole conversation, read from their CLI's own record of it, and one part of it in full: for whoever may read /api/person/<id>.
      const talk = req.method === "GET" ? /^\/api\/person\/([^/]+)\/talk(\/part)?$/.exec(url.pathname) : null;
      if (talk) {
        const id = decodeURIComponent(talk[1]);
        if (!hub.snapshot().employees.some((e) => e.id === id)) return json(res, 404, { error: "they are not in the office any more" });
        // ?before=: the page before a place in it (what a reading gave as `before`), and no reading of what is new.
        const before = talk[2] ? null : url.searchParams.get("before");
        if (before) {
          const older = await hub.talkOlder(id, before);
          return older ? json(res, 200, { older: true, ...older }) : json(res, 409, { error: "that place is not in the conversation as it is now" });
        }
        if (!talk[2]) return json(res, 200, await hub.talk(id, url.searchParams.get("after") || undefined));
        const what = url.searchParams.get("what") ?? "";
        if (what !== "text" && what !== "note" && what !== "result") return json(res, 400, { error: "what is one of text, note, result" });
        const part = await hub.talkPart(id, url.searchParams.get("item") ?? "", what);
        return part ? json(res, 200, part) : json(res, 404, { error: "that part is not in the conversation any more" });
      }
      if (req.method === "GET" && url.pathname.startsWith("/api/person/")) {
        const id = decodeURIComponent(url.pathname.slice(12)), s = hub.snapshot();
        if (!s.employees.some((e) => e.id === id)) return json(res, 404, { error: "they are not in the office any more" });
        return jsonTagged(req, res, turnsWith(s, id, keepOf(url.searchParams.get("turns"))));
      }
      if (req.method === "GET" && url.pathname.startsWith("/api/screen/")) return json(res, 200, await hub.screenOf(decodeURIComponent(url.pathname.slice(12))));
      // The user's accounts and services: what is connected, who may use it, and which of its tools are open.
      // Who would lose a connection: its offices and their routines, with when each last read through it. Names and times, never what signs it in.
      if (req.method === "GET" && url.pathname === "/api/connections/impact") {
        const ref = url.searchParams.get("id") ?? "", c = deps.connections?.list.find((x) => x.id === ref || x.name === ref);
        if (!c) return json(res, 404, { error: `there is no connection "${ref}"` });
        return json(res, 200, impactOf(c, hub.offices, hub.routines, hub.snapshot().tasks));
      }
      if (req.method === "GET" && url.pathname === "/api/connections") {
        // What the checks before a sign-in say (the last 3 digits of LINE's phone number): for this computer's page only.
        if (local) await deps.connections?.refreshHints();
        return json(res, 200, connectView(local));
      }
      // The office as one page, for every width; /m was its phone half and now leads there.
      // It is the page the settings say (appPage), read at each request: changed over, and back, with no restart.
      if (req.method === "GET" && url.pathname === "/app") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": PAGE_CSP });
        return void res.end(hub.settings.appPage === "new" ? app2Page() : appPage());
      }
      // /app1 is always the page as it was and /app2 always the one written again, whatever the settings say.
      if (req.method === "GET" && (url.pathname === "/app1" || url.pathname === "/app2")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": PAGE_CSP });
        return void res.end(url.pathname === "/app2" ? app2Page() : appPage());
      }
      // /app2's own modules and styles: any file of src/hub/web/, read from the disk each time (a change is live at once).
      if (req.method === "GET" && url.pathname.startsWith("/web/")) {
        const name = WEB_FILE.exec(url.pathname.slice(5));
        const file = name && join(WEB_DIR, name[0]);
        if (!file || !statSync(file, { throwIfNoEntry: false })?.isFile()) return json(res, 404, { error: "not found" });
        // Kept by the browser but asked about each time (no-cache): unchanged, it is not sent again; changed, it is new at once.
        // Smaller on the way when the browser takes gzip. The two forms have each their own ETag.
        const body = readFileSync(file), gzip = /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""));
        const etag = `"${createHash("sha1").update(body).digest("base64url")}${gzip ? ".gz" : ""}"`;
        const headers = { etag, "cache-control": "no-cache", vary: "accept-encoding" };
        if (String(req.headers["if-none-match"] ?? "").split(",").some((t) => t.trim() === etag)) { res.writeHead(304, headers); return void res.end(); }
        res.writeHead(200, { "content-type": WEB_TYPES[name![1]], ...headers, ...(gzip ? { "content-encoding": "gzip" } : {}) });
        return void res.end(gzip ? gzipSync(body) : body);
      }
      // The service worker that shows pushes; at the root so that it may serve every page of the office.
      if (req.method === "GET" && url.pathname === "/sw.js") {
        res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", "service-worker-allowed": "/", "content-security-policy": "default-src 'none'" });
        return void res.end(readFileSync(SW_FILE));
      }
      if (req.method === "GET" && url.pathname === "/api/push") return json(res, 200, deps.push ? { on: true, publicKey: deps.push.publicKey, subscriptions: deps.push.list } : { on: false });
      if (req.method === "GET" && url.pathname === "/m") {
        res.writeHead(302, { location: "/app", "cache-control": "no-store" });
        return void res.end();
      }
      if (req.method === "GET" && UI_PAGES[url.pathname]) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": PAGE_CSP });
        return void res.end(readFileSync(UI_PAGES[url.pathname]));
      }
      if (req.method === "GET" && url.pathname.startsWith("/ui/")) {
        const name = /^\/ui\/([a-z0-9-]+)\.(js|css)$/.exec(url.pathname);
        const file = name && (name[1] === "board-model" && name[2] === "js" ? BOARD_MODEL : join(UI_DIR, `${name[1]}.${name[2]}`));
        if (!file || !statSync(file, { throwIfNoEntry: false })?.isFile()) return json(res, 404, { error: "not found" });
        res.writeHead(200, { "content-type": UI_TYPES[name![2]], "cache-control": "no-store" });
        return void res.end(readFileSync(file));
      }
      if (req.method === "GET" && url.pathname === "/m/board-model.js") {
        res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" });
        return void res.end(readFileSync(BOARD_MODEL));
      }
      if (req.method === "GET" && url.pathname.startsWith("/api/review/")) {
        const s = hub.snapshot(), plan = s.plans.find((p) => p.id === url.pathname.slice(12));
        const resv = plan ? hub.resolvingPlanOf(plan.id) : null;
        return plan ? json(res, 200, { ...reviewOf(plan, s.employees, hub.offices.length > 1 ? hub.officeName(plan) : undefined, { resolving: resv ? { by: resv.by, taskId: resv.task.id } : null, zh: hub.settings.language === "zh-TW" }), canPr: !hub.cannotPr(plan) }) : json(res, 404, { error: "no such plan" });
      }
      if (req.method === "GET" && url.pathname === "/api/needs") return json(res, 200, { needs: needs(hub), office: officeView(), pending: pendingView(hub), reminders: hub.settings.reminders });
      if (req.method === "GET" && url.pathname === "/api/settings") return json(res, 200, settingsView());
      if (req.method === "GET" && url.pathname === "/api/record") return json(res, 200, { record: hub.record() });
      if (req.method === "GET" && url.pathname === "/api/routines") return json(res, 200, { routines: hub.routines });
      if (req.method === "GET" && url.pathname === "/api/read") return json(res, 200, { read: hub.read, before: hub.readBefore });
      // The reports column of /app: what the leads, posts and the front desk said to the user, newest first, with tags.
      if (req.method === "GET" && url.pathname === "/api/reports") {
        const s = hub.snapshot(), before = Number(url.searchParams.get("before"));
        return json(res, 200, reportsOf({ ...s, read: hub.read, readBefore: hub.readBefore }, { before: Number.isFinite(before) && before > 0 ? before : undefined, limit: Number(url.searchParams.get("limit")) || undefined }));
      }
      if (req.method === "GET" && url.pathname === "/api/handoffs") {
        const before = Number(url.searchParams.get("before"));
        return json(res, 200, hub.handoffsView({ office: url.searchParams.get("office") || undefined, before: Number.isFinite(before) && before > 0 ? before : undefined, limit: Number(url.searchParams.get("limit")) || 30 }));
      }
      if (req.method === "GET" && url.pathname === "/api/memory") return json(res, 200, memoryView());
      if (req.method === "GET" && url.pathname === "/api/state") {
        return jsonTagged(req, res, {
          ...stateView(hub.snapshot()),
          hub: {
            stale: checkStale(),
            ...boot,
            uploads: {
              enabled: true,
              maxFileBytes: uploads.limits.maxFileBytes,
              maxPerMessage: uploads.limits.maxPerMessage,
              extensions: [...ALLOWED_EXTENSIONS].sort(),
            },
          },
        });
      }
      // Restarting the hub from a page: it ends, and launchd starts it again (KeepAlive).
      if (req.method === "GET" && url.pathname === "/api/hub/restart") return json(res, 200, restartView());
      if (req.method === "POST" && url.pathname === "/api/hub/restart") {
        const body = await readJson(req);
        const why = noRestart();
        if (why) return json(res, 409, { error: "this hub was not started by launchd, so nothing would start it again: restart it in a terminal", why });
        if (restarting) return json(res, 409, { error: "the hub is restarting already", why: "restarting" });
        const impact = restartImpact();
        if (impact.blocking.length && body.force !== true) return json(res, 409, { error: "work is under way that a restart would stop", why: "busy", blocking: impact.blocking, impact });
        restarting = true;
        console.log(`restart asked from ${local ? "this computer" : req.socket.remoteAddress}${impact.blocking.length ? `, stopping: ${impact.blocking.join("; ")}` : ""}`);
        // Said first, and only then ended: the page waits for another bootId.
        res.writeHead(202, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, ...boot, impact }), () => {
          Promise.resolve().then(() => deps.restart!.stop()).catch((err) => { restarting = false; console.error(`restart: ${err?.message ?? err}`); });
        });
        return;
      }
      // Asked of the CLIs themselves, a platform at a time: one that is slow or missing leaves only its own list empty.
      if (req.method === "GET" && url.pathname === "/api/models") return json(res, 200, Object.fromEntries(await Promise.all(ALL_PLATFORMS.filter((p) => !UNSUPPORTED[p]).map(async (p) => [p, await (deps.models ?? modelsOf)(p)]))));
      if (req.method === "GET" && url.pathname === "/api/docs") { const list = hub.docs.list(url.searchParams.has("fresh")); return json(res, 200, { docs: list, at: hub.docs.at, own: hub.docs.ownDir ?? null }); }
      // Opening one gives an address for it (a key to its folder for a day), what was said about it, and counts as looked at.
      if (req.method === "GET" && url.pathname === "/api/docs/open") {
        const root = url.searchParams.get("root") ?? "", path = url.searchParams.get("path") ?? "", folder = hub.docs.folderOf(root, path);
        if (!folder) return json(res, 404, { error: "no such document: look again" });
        hub.docs.seen(root, path);
        return json(res, 200, { url: `/doc/${docKeys.open(folder)}/${path.split("/").map(encodeURIComponent).join("/")}`, comments: hub.docs.comments(root, path), share: hub.docs.shareOf(root, path) ?? null });
      }
      // The projects, and whether GitHub can be used from here (gh asked at most once a minute).
      if (req.method === "GET" && url.pathname === "/api/projects") return json(res, 200, { root: hub.projectsRoot, projects: hub.listProjects(), github: await hub.githubStatus() });
      // The user's repositories on GitHub, each with the project here that holds it; or why GitHub cannot be used (its status).
      if (req.method === "GET" && url.pathname === "/api/projects/github") return json(res, 200, await hub.githubRepos());
      if (req.method !== "POST") return json(res, 404, { error: "not found" });
      const body = await readJson(req);
      const [, api, name, id] = url.pathname.split("/");
      if (api !== "api") return json(res, 404, { error: "not found" });

      if (name === "docs" && id === "tags") return json(res, 200, { tags: hub.docs.setTags(String(body.root ?? ""), String(body.path ?? ""), body.tags) });
      if (name === "docs" && id === "comment") {
        const root = String(body.root ?? ""), path = String(body.path ?? "");
        const t = hub.commentDoc(root, path, String(body.text ?? ""), body.quote ? String(body.quote) : undefined);
        return json(res, 200, { task: t.id, comments: hub.docs.comments(root, path) });
      }

      if (name === "push") {
        const push = deps.push;
        if (!push) return json(res, 503, { error: "push is off on this hub" });
        if (id === "subscribe") {
          const s = checkSubscription(body.subscription, String(req.headers["user-agent"] ?? "").slice(0, 120));
          if (typeof s === "string") return json(res, 400, { error: s });
          push.subscribe(s);
          return json(res, 200, { ok: true, subscriptions: push.list });
        }
        if (id === "unsubscribe") { push.unsubscribe(String(body.endpoint ?? body.id ?? "")); return json(res, 200, { ok: true, subscriptions: push.list }); }
        if (id === "test") {
          const only = String(body.endpoint ?? body.id ?? "");
          if (!only || !push.has(only) && !push.list.some((x) => x.id === only)) return json(res, 404, { error: "this browser has not subscribed" });
          const zh = hub.settings.language === "zh-TW";
          return json(res, 200, await push.send({ title: "Atrium", body: zh ? "推播開好了：有事等你時，會這樣通知。" : "Push works: this is how you will hear that something waits on you.", tag: "test", url: "/app#needs" }, { only }));
        }
        return json(res, 404, { error: "not found" });
      }
      if (name === "term" && id === "in") { terminals.write(String(body.stream ?? ""), Buffer.from(String(body.data ?? ""), "base64")); return json(res, 200, { ok: true }); }
      if (name === "term" && id === "size") { terminals.resize(String(body.stream ?? ""), body.cols, body.rows); return json(res, 200, { ok: true }); }
      // What went wrong in a page (its JavaScript), told by the page itself: into the hub's log, cut short.
      if (name === "page-error") { console.log(`[page] ${String(body.where ?? "").slice(0, 60)}: ${String(body.message ?? "").slice(0, 300)}${body.stack ? ` | ${String(body.stack).split("\n").slice(0, 4).join(" | ").slice(0, 600)}` : ""}`); return json(res, 200, { ok: true }); }
      if (name === "needs" && id === "answer") { await answerNeed(hub, String(body.id ?? ""), String(body.text ?? "")); return json(res, 200, { ok: true }); }
      if (name === "needs" && id === "dismiss") { hub.dismiss(String(body.id ?? "")); return json(res, 200, { ok: true }); }
      if (name === "settings") {
        hub.updateSettings(body);
        // Pi's "signed in" depends on its model's provider: ask again when that may have changed.
        if (body?.platforms) void hub.refreshAccounts(Object.keys(body.platforms).filter((p): p is Platform => ALL_PLATFORMS.includes(p as Platform)));
        return json(res, 200, settingsView());
      }
      // Routines: an instruction a manager is given every day at a time.
      if (name === "read" && id === "undo") return json(res, 200, { read: hub.markUndone(body.ids), before: hub.readBefore });
      if (name === "read") return json(res, 200, { read: hub.markRead(body.ids), before: hub.readBefore });
      if (name === "routines" && id === "run") { hub.runRoutines(new Date(), String(body.id ?? "")); return json(res, 200, { routines: hub.routines }); }
      if (name === "memory") { hub.setMemory(String(body.scope ?? ""), String(body.text ?? "")); return json(res, 200, memoryView()); }
      if (name === "skills" && id === "off") { hub.setSkillOff(String(body.name ?? ""), body.off === true); if (body.off !== true) deps.skillOn?.(String(body.name ?? "")); return json(res, 200, memoryView()); }
      if (name === "skills" && id === "remove") { hub.removeSkill(String(body.name ?? "")); return json(res, 200, memoryView()); }
      if (name === "skills") { hub.saveSkill({ name: body.name, description: body.description, body: body.body }); return json(res, 200, memoryView()); }
      if (name === "routines" && id === "remove") { hub.removeRoutine(String(body.id ?? "")); return json(res, 200, { routines: hub.routines }); }
      if (name === "routines") { hub.saveRoutine({ id: body.id || undefined, name: typeof body.name === "string" ? body.name : undefined, text: body.text, at: body.at, office: typeof body.office === "string" ? body.office : undefined, enabled: body.enabled, reminded: body.reminded === true }); return json(res, 200, { routines: hub.routines }); }
      // Offices: make or change one (no id: a new one), or close one.
      // Market: a folder of this Mac or a GitHub address, previewed: what it would add, what it leaves out and why.
      // With a preview, the skill names already in use (`taken`): a skill of it is renamed before it is ticked.
      // Adding makes what was ticked: connections (open to no office, every tool closed) and skills; nothing of the entry is kept.
      if (name === "market" && id === "preview") { const preview = previewFolder(String(body.path ?? "")); return json(res, 200, { preview, digest: digestOf(preview), taken: skillsTaken() }); }
      if (name === "market" && ["github-preview", "add"].includes(id)) {
        if (!deps.market) return json(res, 400, { error: "no market configured" });
        if (id === "github-preview") {
          const got = await deps.market.githubPreview(String(body.url ?? ""));
          return json(res, 200, "preview" in got ? { ...got, taken: skillsTaken() } : got);
        }
        const added = await deps.market.add({ from: body.from, digest: body.digest, servers: body.servers, skills: body.skills, fields: body.fields, taken: skillsTaken() });
        for (const k of added.skills) hub.saveSkill({ name: k.name, description: k.description, body: k.body, by: k.from.name, from: k.from });
        return json(res, 200, { added: { connections: added.connections, skills: added.skills.map((k) => k.name) }, ...connectView(local), ...memoryView() });
      }
      if (name === "connections") {
        if (!deps.connections) return json(res, 400, { error: "no connections configured" });
        const rejectGroup = (offices: unknown, existing: readonly string[] = []) => {
          if (!Array.isArray(offices)) return;
          const kept = new Set(existing);
          const groups = new Set(hub.offices.filter((o) => o.group).map((o) => o.id));
          if (offices.some((o) => { const oid = String(o); return !kept.has(oid) && groups.has(oid); })) throw new Error("群組不能直接授權，請勾選底下的崗位");
        };
        // Deleting one signed in with OAuth revokes its sign-in first; revoking keeps the connection, signed out.
        if (id === "remove") await deps.connections.remove(String(body.id ?? ""));
        else if (id === "revoke") await deps.connections.revoke(String(body.id ?? ""));
        else if (id === "test") await deps.connections.test(String(body.id ?? ""));
        // Restarted by force: what runs for it stopped and started again; one disconnected or turned off is refused (400).
        else if (id === "restart") await deps.connections.restart(String(body.id ?? ""));
        else if (id === "signin") {
          // Refused before it starts (one under way, nothing to sign in to): said on the page and in the log alike.
          try { deps.connections.signIn(body); } catch (err: any) { console.error(`[sign-in] refused: ${err?.message ?? err}`); throw err; }
        }
        else if (id === "signin-cancel") deps.connections.cancelSignIn(body);
        // The Google Cloud client JSON, uploaded on this computer alone (like every POST here): kept 0600, its secret never answered.
        else if (id === "google-client") body.from ? deps.connections.useFoundGoogleClient(String(body.from)) : deps.connections.setGoogleClient(body.json);
        else if (id === "onepassword" || id === "onepassword-forget") {
          if (id === "onepassword") await deps.connections.connectOnePassword(body.token); else deps.connections.forgetOnePassword();
        }
        else if (id === "signin-renew") await deps.connections.renewSignIn(body);
        else if (id === "update") {
          const ref = String(body.id ?? ""), slug = ref.trim().toLowerCase().replace(/[\s_]+/g, "-");
          const cur = deps.connections.list.find((c) => c.id === ref || c.name === slug);
          rejectGroup(body.offices, cur?.offices ?? []);
          deps.connections.update(ref, body);
        }
        else if (id === "disconnect") deps.connections.disconnect(String(body.id ?? ""));
        else if (id === "reconnect") {
          deps.connections.reconnect(String(body.id ?? ""));
        }
        else { rejectGroup(body.offices); await deps.connections.add(body); }
        return json(res, 200, connectView(local));
      }
      // A project cloned from GitHub or made new, right under the projects root: decided only by a signed-in browser (decides), never an agent's tool.
      if (name === "projects" && id === "clone") return json(res, 200, await hub.cloneProject({ repo: body.repo, dirName: body.dirName, officeId: body.officeId }));
      if (name === "projects" && id === "create") return json(res, 200, await hub.makeProject({ name: body.name, github: body.github, officeId: body.officeId }));
      if (name === "offices" && id === "remove") {
        // Closed first: an office the hub refuses to close keeps its connections.
        hub.removeOffice(String(body.id ?? "")); deps.connections?.forget(String(body.id ?? "")); return json(res, 200, officeView());
      }
      if (name === "offices") { hub.saveOffice({ id: body.id || undefined, name: body.name, projects: body.projects, maxConcurrent: body.maxConcurrent, goal: body.goal, standing: body.standing === true, allow: body.allow, chrome: body.chrome, sandbox: body.sandbox, sandboxDomains: body.sandboxDomains, servers: body.servers, group: body.group === true, within: body.within === undefined ? undefined : body.within ? String(body.within) : null, lead: body.lead, staff: body.staff }); return json(res, 200, officeView()); }
      if (name === "accounts") return json(res, 200, { accounts: await hub.refreshAccounts() });
      if (name === "office") {
        // Whose call it is, by the key that agent was started with: an id alone is known to all of them.
        if (localAuth === "session" && !(hub.snapshot().employees.some((e) => e.id === body.agentId) && hub.keys.isAgent(String(body.agentId), keyOf(req.headers.authorization)))) {
          console.log(`refused office tool ${id} for ${String(body.agentId).slice(0, 8)}: not with that agent's key`);
          return json(res, 401, { error: "Refused: the hub could not tell which agent this is. An agent started before agents had keys has none: say so to the user in your terminal; they let you go and hire again.", why: "key" });
        }
        hub.heardSession(String(body.agentId), body.session);
        const result = await officeTool(id, body);
        if (!isImageAnswer(result)) return json(res, 200, { result });
        // Images a connection answered with: as MCP image blocks to an agent that is shown them, as files (0600, under data/) to one that is not.
        const platform = hub.snapshot().employees.find((e) => e.id === body.agentId)?.platform;
        return json(res, 200, platform && SEES_IMAGES.includes(platform) ? { content: result.content } : { result: imagesAsFiles(result, deps.imageDir ?? join(dirname(uploads.dir), "connection-images")) });
      }
      if (name === "model") { hub.setModel(String(body.id ?? ""), body.model, body.now === true); return json(res, 200, { ok: true }); }
      if (name === "hire") return json(res, 200, await hub.hire({ platform: body.platform, cwd: typeof body.cwd === "string" ? body.cwd : undefined, model: body.model || undefined, name: body.name, role: body.role, office: typeof body.office === "string" ? body.office : undefined }));
      // Taking back what was said and still waits its turn: 409 with why when it cannot be (read already, ended, not the user's, not there).
      if (name === "instruct" && id === "withdraw") {
        const taken = hub.withdraw(typeof body.task === "string" ? body.task : "");
        return json(res, taken.ok ? 200 : 409, taken);
      }
      if (name === "instruct") {
        if (body.attachmentIds !== undefined && (!Array.isArray(body.attachmentIds) || !body.attachmentIds.every((x: unknown) => typeof x === "string"))) {
          return json(res, 400, { error: "attachmentIds must be an array of upload ids" });
        }
        const text = typeof body.text === "string" ? body.text : "", office = typeof body.office === "string" ? body.office : undefined;
        // A reply names the message it answers: the hub works out from it who gets the reply.
        // `fresh: true` (nothing else counts) says the words are a new request and answer nothing: never together with what they would answer.
        if (body.fresh === true && body.replyTo !== undefined) return json(res, 400, { error: "fresh says the words answer nothing: it cannot come with replyTo" });
        if (body.replyTo !== undefined) {
          const r = body.replyTo;
          const ok = r && typeof r === "object" && (typeof r.task === "string" ? r.question === undefined && (r.part === undefined || typeof r.part === "number") : typeof r.question === "string" && r.task === undefined && r.part === undefined);
          if (!ok) return json(res, 400, { error: "replyTo is {task, part?} or {question}" });
          return json(res, 200, publicTask(await hub.instructReply(text, { task: r.task, part: r.part, question: r.question }, office, body.attachmentIds)));
        }
        return json(res, 200, publicTask(hub.instruct(text, office, false, body.attachmentIds, undefined, body.fresh === true)));
      }
      if (name === "fire") return json(res, 200, await hub.fire(body.id));
      if (name === "assign") return json(res, 200, hub.assign({ assigneeId: body.assigneeId, title: body.title, body: body.body }));
      if (name === "say") return json(res, 200, await hub.say(body.employeeId, body.text));
      if (name === "interrupt") return json(res, 200, await hub.interrupt(body.employeeId));
      if (name === "reply") return json(res, 200, await hub.reply(body.questionId, body.text, "user"));
      if (name === "plan") return json(res, 200, hub.resolvePlan(body.planId, Boolean(body.approved), body.note, typeof body.gate === "string" ? body.gate : undefined));
      if (name === "gate") return json(res, 200, hub.rerunGate(body.planId, typeof body.gate === "string" ? body.gate : undefined));
      if (name === "cancel_plan") return json(res, 200, hub.cancelPlan(body.planId));
      // Send an item back even from a stuck plan: reviseItem takes both.
      if (name === "revise") return json(res, 200, hub.reviseItem(String(body.planId ?? ""), String(body.itemId ?? ""), String(body.note ?? "")));
      if (name === "pr" && id === "merge") return json(res, 200, hub.mergePr(String(body.planId ?? "")));
      if (name === "pr") return json(res, 200, hub.openPr(String(body.planId ?? "")));
      if (name === "resolve") return json(res, 200, { ok: true, task: hub.resolvePlanConflict(String(body.planId ?? "")).id });
      if (name === "land") return json(res, 200, body.planId ? hub.landPlan(body.planId) : hub.landDesk(body.employeeId));
      return json(res, 404, { error: "unknown command" });
    } catch (e: any) {
      if (!res.headersSent) {
        const status = e instanceof UploadError || e instanceof ProjectError ? e.status : 400;
        if (status === 408 || status === 413) res.setHeader("connection", "close");
        (res as ServerResponse & { refused?: string }).refused = String(e.message).slice(0, 300);
        json(res, status, { error: e.message, ...(e instanceof ProjectError || e instanceof RuleError ? { why: e.why } : {}) });
      }
    }
  });
  server.on("close", () => { live.close(); unlive(); });
  return server;
}

function startMain(): void {
  // The log gets times, repeats counted, Node's SQLite warning left out (log.ts): only for the hub itself, not tests.
  installLog();
  // The hub's folder holds what signs the user in everywhere: theirs alone (0700), and its database and MCP file 0600.
  privateDataDir(DATA_DIR, (line) => console.log(line));
  // Gmail's sign-in files in the home folder, whether or not a connection of them is started this run.
  privateGmail(homedir(), (line) => console.log(line));
  const hubUrl = `http://127.0.0.1:${PORT}`;
  // The names this hub answers to. A page in a browser can be made to call any address, so a
  // request that names another host, or comes from another site's page, is refused. To read the
  // review page from another device, put a private tunnel in front and name its host here.
  const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, ...(process.env.ATRIUM_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean)]);
  const login = new Login(join(DATA_DIR, "login.json"));
  /** Where the hub listens: every address once other computers are let in, else this computer alone. */
  // Also while two-step verification is not bound yet: other computers are then told why, and nothing more.
  const listenOn = () => (login.open || login.waitsForTwoStep ? "::" : "127.0.0.1");
  let listening = listenOn();
  const terminals = new Terminals();

  let unlock: () => void;
  try {
    unlock = takeLock(join(DATA_DIR, "hub.lock"), hubUrl);
  } catch (e: any) {
    console.error(e.message);
    process.exit(1);
  }

  /**
   * MCP servers of the user's own (an issue tracker, a design tool): data/mcp.json, in the format
   * Claude Code reads ("mcpServers", and "postServers" for posts). No agent is started with them:
   * each is a connection, started by the hub and used through the office, tool by tool as the
   * Connect page opens them. Read when the page asks, so a change needs no restart.
   */
  const MCP_FILE = join(DATA_DIR, "mcp.json");
  function mcpFile(): { everyone: Record<string, unknown>; posts: Record<string, unknown> } {
    return readMcpFile(MCP_FILE);
  }
  const store = new Store(join(DATA_DIR, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(DATA_DIR, "uploads"), store, limits: uploadLimitsFromEnv() });
  // The user's accounts and services: started here, used by agents through the office.
  // A remote server signed in with OAuth: its token, kept 0600 under data/connections, as its Authorization.
  // The hub's own callback: this computer's two names, and the public one from ATRIUM_HOSTS (no setting of its own).
  const CALLBACKS = callbackUrls(PORT, process.env.ATRIUM_HOSTS);
  const secrets = new Secrets(DATA_DIR);
  const onePassword = new OnePassword({ secrets });
  const oauth = new OAuth({ secrets, log: (line) => console.log(line), redirects: CALLBACKS });
  const google = new Google({ secrets, callbacks: CALLBACKS, fetch: safeFetch, oauth: { headers: (id, url) => oauth.headers(id, url), renew: (id, used) => oauth.renew(id, used) } });
  const PROXIES = proxiesOf(process.env.ATRIUM_PROXIES);
  const connections = new Connections({ store, kinds: [...kinds(DATA_DIR), playwrightKind(DATA_DIR)], oauth, google, onePassword, offsiteOAuth: () => offsiteOAuth({ open: login.open, proxies: PROXIES.size > 0, publicCallback: CALLBACKS.some((u) => u.startsWith("https://")) }), file: () => { const f = mcpFile(); return { ...f.everyone, ...f.posts } as Record<string, Launch>; }, isGroup: (id) => Boolean(hub.offices.find((o) => o.id === id)?.group) });

  // Why installing Webwright's Python failed, while it has not been installed since.
  let webwrightError: string | undefined;
  for (const d of [playwrightOut(DATA_DIR), webwrightRuns(DATA_DIR)]) mkdirSync(d, { recursive: true });
  const hub = new Hub({
    store,
    uploads,
    connections: (officeId) => connections.briefing(officeId),
    // The browser skill the office comes with: turned off on the skills page, never removed.
    builtinSkills: () => [webwrightSkill(DATA_DIR, { ready: webwrightReady(DATA_DIR), error: webwrightError })],
    // What the office's browser tools write, for agents to read: the Playwright connection's snapshots, Webwright's runs.
    readDirs: [playwrightOut(DATA_DIR), webwrightRuns(DATA_DIR)],
    reach: (officeId) => connections.for(officeId).map((c) => c.name),
    authErrors: () => connections.authErrors,
    hubUrl,
    officeScript: OFFICE_SCRIPT,
    // ATRIUM_HC_SESSION names an hc session of its own, apart from the user's core.
    createAdapter: (platform: Platform) => new HcAdapter(platform, { session: process.env.ATRIUM_HC_SESSION || undefined, dir: join(DATA_DIR, "hc") }),
    worktreeRoot: process.env.ATRIUM_WORKTREES === "0" ? undefined : join(DATA_DIR, "worktrees"),
    // Work done outside plans is checked by the hub and, when big, reviewed, before it is landed (verify.ts).
    verifyBranches: process.env.ATRIUM_VERIFY !== "0",
    // Seconds a gate or verify command may run before it is killed and counts as failed.
    gateTimeoutMs: Number(process.env.ATRIUM_GATE_TIMEOUT) > 0 ? Number(process.env.ATRIUM_GATE_TIMEOUT) * 1000 : undefined,
    projectsRoot: PROJECTS,
    postsRoot: join(DATA_DIR, "posts"),
    // The user's own documents, committed nowhere: ATRIUM_DOCS, else ~/Atrium/docs.
    docsRoot: process.env.ATRIUM_DOCS ? resolve(process.env.ATRIUM_DOCS.replace(/^~(?=\/|$)/, homedir())) : join(homedir(), "Atrium", "docs"),
    // API prices for the vendors that report tokens but no money; a file of your own overrides the built-in list.
    prices: loadPrices(process.env.ATRIUM_PRICES ? resolve(process.env.ATRIUM_PRICES.replace(/^~(?=\/|$)/, homedir())) : undefined),
    // The manager hires by itself; this is how large it may let the office grow.
    maxWorkers: Number(process.env.ATRIUM_MAX_WORKERS) > 0 ? Number(process.env.ATRIUM_MAX_WORKERS) : undefined,
    // How many of its own commands (verify, gate, branch check) the hub runs at once: one, unless told otherwise.
    commandConcurrency: Number(process.env.ATRIUM_COMMAND_CONCURRENCY) > 0 ? Number(process.env.ATRIUM_COMMAND_CONCURRENCY) : undefined,
    checkAccount: ACCOUNTS ? checkAccount : undefined,
    skipSpent: SKIP_SPENT,
    // Agents live in terminals that are the user's to watch and answer, and that outlive the hub.
    briefManager: true,
    turnsSurviveRestart: true,
    unsupported: UNSUPPORTED,
  });

  // The browser tools the office comes with, made ready in the background: the Playwright
  // connection is made once (then the user's, to turn off), Webwright's Python installed unless
  // its skill is turned off. Neither holds up the hub, and either is tried again at the next start.
  void connections.ensureBuiltin(PLAYWRIGHT_SOURCE, PLAYWRIGHT_CLOSED).catch((err) => console.log(`[playwright] not set up: ${err?.message ?? err}`));
  const readyWebwright = () => void ensureWebwright(DATA_DIR, { log: (line) => console.log(line) }).then(() => { webwrightError = undefined; }, (err) => { webwrightError = String(err?.message ?? err).slice(0, 300); console.log(`[webwright] not installed: ${webwrightError}`); });
  if (!hub.skills.find((k) => k.name === WEBWRIGHT)?.off) readyWebwright();

  /** Letting other computers in, or no longer: listen where that now calls for, without stopping the office. */
  function relisten(): void {
    if (listenOn() === listening) return;
    listening = listenOn();
    server.close(() => server.listen(PORT, listening, () => console.log(`Atrium hub now listening on ${listening === "::" ? "every address (other computers sign in)" : "this computer only"}`)));
    server.closeAllConnections();
  }

  // ATRIUM_PROXIES: the addresses a tunnel or reverse proxy reaches the hub from. What comes from them is never a device of this network.
  /** End the hub: what it holds is closed and let go (agents stay in their terminals), and launchd, when it runs the hub, starts it again. */
  async function stop(): Promise<void> {
    terminals.closeAll();
    connections.close();
    await hub.shutdown();
    server.close();
    unlock();
    process.exit(0);
  }
  // What agents used to be started with from data/mcp.json, made connections once: open to whom it was, every tool closed.
  try {
    const { moved, backup } = connections.migrateFile({ path: MCP_FILE, posts: hub.offices.filter((o) => o.standing).map((o) => ({ id: o.id, servers: o.servers })) });
    if (moved.length) console.log(`moved from ${MCP_FILE} to connections, every tool closed: ${moved.join(", ")} (copy kept at ${backup})`);
  } catch (err: any) { console.error(err?.message ?? err); }

  const market = new Market({ connections });
  // Plugins were once kept as a whole (their record, their skills): their skills become the user's,
  // marked a third party's; their connections stay as they are. The record goes.
  const oldPlugins = store.get("plugins");
  if (Array.isArray(oldPlugins)) {
    for (const k of oldPluginSkills(oldPlugins)) {
      if (hub.skills.some((x) => x.name === k.name)) { console.error(`[market] skill ${k.name} of ${k.from.name} not kept: the name is taken`); continue; }
      try { hub.saveSkill({ ...k, by: k.from.name }); } catch (err: any) { console.error(`[market] skill ${k.name} of ${k.from.name} not kept: ${err?.message ?? err}`); }
    }
    store.set("plugins", null);
    console.error(`[market] ${oldPlugins.length} plugin record(s) turned into connections and skills`);
  }
  const openHere = hereOpener(process.env.ATRIUM_LOGIN_OPEN);
  // Web Push: its key and the browsers that subscribed are kept in the store. ATRIUM_PUSH_SUBJECT: the
  // mailto: or https: the push services may write to about the hub's requests (a generic one if unset).
  const push = new Push({ store, subject: process.env.ATRIUM_PUSH_SUBJECT || undefined });
  const server = createHubHttpServer({ hub, login, twoStepFirst: true, httpsOnly: true, uploads, hosts: HOSTS, hubUrl, port: PORT, terminals, connections, market, skillOn: (name) => { if (name === WEBWRIGHT) readyWebwright(); }, mcpFile, mcpPath: MCP_FILE, relisten, proxies: PROXIES, oauth, callbacks: CALLBACKS, restart: { label: launchdLabel(), stop }, push,
    // A one-time code reaches this computer's browser only: in the URL it is opened at.
    openHere });

  server.on("error", (e: any) => {
    console.error(e?.code === "EADDRINUSE" ? `Port ${PORT} is taken (another hub, or another program): stop it, or set ATRIUM_PORT.` : `The hub could not listen: ${e?.message ?? e}`);
    unlock();
    process.exit(1);
  });

  /**
   * Say on this Mac that something waits on the user, or that someone answered them: once per
   * thing, and nothing for what already waited when the hub started.
   */
  function watchNeeds(): void {
    if (process.platform !== "darwin") return;
    const told = new Set(needs(hub).map((n) => n.id));
    for (const t of hub.snapshot().tasks) told.add(`answer:${t.id}`);
    const say = (title: string, text: string) => {
      if (!hub.settings.notify) return;
      const q = (s: string) => `"${s.replace(/[\\"]/g, "\\$&").replace(/\s+/g, " ").slice(0, 180)}"`;
      execFile("/usr/bin/osascript", ["-e", `display notification ${q(text)} with title "Atrium" subtitle ${q(title)}`], () => {});
    };
    // How much waits, when the settings call for a reminder of it: only said, never holding work back.
    const reminders = new Reminders();
    let timer: NodeJS.Timeout | undefined;
    const look = () => {
      timer = undefined;
      const list = needs(hub);
      for (const n of list) {
        if (told.has(n.id)) continue;
        told.add(n.id);
        say(n.title, n.text);
      }
      const r = hub.settings.reminders, p = pending(list);
      const rem = r.mac && hub.settings.notify ? reminders.next(p, r) : undefined;
      if (rem) say(hub.settings.language === "zh-TW" ? "待你處理" : "Waiting on you", reminderText(p, rem, hub.settings.language === "zh-TW"));
      const s = hub.snapshot();
      for (const t of s.tasks) {
        if (!announced(t) || told.has(`answer:${t.id}`)) continue;
        told.add(`answer:${t.id}`);
        say(`${t.assigneeName ?? s.employees.find((e) => e.id === t.assigneeId)?.name ?? "Someone"}${t.createdBy === "routine" ? ` (${hub.officeName(t)})` : hub.settings.language === "zh-TW" ? " 回覆了" : " answered"}`, (t.report?.needs ?? t.report?.summary ?? t.summary).replace(/[#*`|]/g, ""));
      }
    };
    hub.on(() => { timer ??= setTimeout(look, 1500); });
    setInterval(look, 30_000).unref();
  }

  /** Push to the subscribed browsers what newly waits on the user and is theirs to decide (push.ts PUSHED, waiting.ts decides): once per thing, nothing old at start. */
  function watchPush(): void {
    const told = new Set(needs(hub).filter(theirsToDecide).map((n) => n.id));
    let timer: NodeJS.Timeout | undefined, busy = false;
    const look = async () => {
      timer = undefined;
      if (busy) { timer = setTimeout(look, 1500); return; }
      busy = true;
      try { await pushNew(push, needs(hub), told, hub.settings.language === "zh-TW"); } catch (err: any) { console.error(`push: ${err?.message ?? err}`); }
      busy = false;
    };
    hub.on(() => { timer ??= setTimeout(look, 1500); });
    setInterval(() => void look(), 30_000).unref();
  }

  server.listen(PORT, listening, async () => {
    console.log(`Atrium hub listening on ${hubUrl}${login.open ? " and to other computers, which sign in" : login.waitsForTwoStep ? " and to other computers, told to wait for two-step verification to be set up on this computer" : ""} (data: ${DATA_DIR}, projects: ${PROJECTS})`);
    try { openHereAtStart(login, PORT, openHere); } catch (err: any) { console.error(`a browser on this computer could not be opened to sign in: ${err?.message ?? err}`); }
    void hub.refreshAccounts();
    setInterval(() => void hub.refreshAccounts(), ACCOUNTS_EVERY_MS).unref();
    await hub.restore();
    watchNeeds();
    watchPush();
    setInterval(() => { try { hub.sweep(); } catch (e: any) { console.error(`sweep: ${e?.message ?? e}`); } }, SWEEP_EVERY_MS).unref();
  });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => void stop());
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startMain();
