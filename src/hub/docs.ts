// The user's own documents in HTML: flows, wireframes, prototypes, research written into the
// projects (and into the posts' folders). Found by looking, sorted by project and by kind, and
// shown each in a sandbox: such a page runs scripts of its own, so it is served from no origin
// that holds the user's session, and it reaches no file outside its own project.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";

export type DocKind = "flow" | "wireframe" | "prototype" | "report" | "design" | "other";
export interface Doc { project: string; path: string; title: string; kind: DocKind; size: number; at: number }
export interface DocRoot { name: string; path: string }

/** Where apps keep pages of their own, which are no documents: built, vendored, served, templated. */
const NOT_DOCS = new Set(["node_modules", "dist", "build", "out", "public", "static", "vendor", "templates", "coverage", "site-packages", "src", "target", "venv", "__pycache__"]);
const MAX_PER_ROOT = 300, MAX_DEPTH = 7;

/** A document's kind, by the words of its path and title; the first that fits. */
export function kindOf(path: string, title = ""): DocKind {
  const s = `${path} ${title}`.toLowerCase();
  if (/wire-?frame|線框/.test(s)) return "wireframe";
  if (/proto-?type|mock-?up|\bmock\b|原型/.test(s)) return "prototype";
  if (/work-?flow|flow|process|sequence|journey|diagram|流程|架構|architecture/.test(s)) return "flow";
  if (/research|report|analysis|review|研究|報告|分析/.test(s)) return "report";
  if (/design|spec|style|\bui\b|設計|規格/.test(s)) return "design";
  return "other";
}

/** Whether a path inside a project may be a document: an .html file in no folder of an app's own pages. */
export function mayBeDoc(rel: string): boolean {
  const parts = rel.split(/[\\/]/), name = parts.at(-1)!.toLowerCase();
  if (!/\.html?$/.test(name) || parts.some((p) => p.startsWith(".") || NOT_DOCS.has(p.toLowerCase()))) return false;
  return true;
}

/** The files a project has: git's list (what it keeps and what it does not ignore), or a walk of the folder. */
function filesOf(root: string, depth = 0): string[] {
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 10_000, maxBuffer: 16 << 20, stdio: ["ignore", "pipe", "ignore"] }).split("\0").filter(Boolean);
  try {
    const own = git("ls-files", "-co", "--exclude-standard", "-z", "--", "*.html", "*.htm");
    // A submodule is a project of its own inside this one: git lists it as one entry, so its files are asked of it.
    const subs = depth < 2 ? git("ls-files", "-s", "-z").filter((l) => l.startsWith("160000 ")).map((l) => l.split("\t")[1]) : [];
    return [...own, ...subs.flatMap((sub) => statSync(join(root, sub, ".git"), { throwIfNoEntry: false }) ? filesOf(join(root, sub), depth + 1).map((f) => `${sub}/${f}`) : [])];
  } catch {}
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > MAX_DEPTH || found.length > MAX_PER_ROOT * 4) return;
    let all: import("node:fs").Dirent[] = [];
    try { all = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of all) {
      if (d.name.startsWith(".") || NOT_DOCS.has(d.name.toLowerCase())) continue;
      if (d.isDirectory()) walk(join(dir, d.name), depth + 1);
      else if (d.isFile() && /\.html?$/i.test(d.name)) found.push(relative(root, join(dir, d.name)));
    }
  };
  walk(root, 0);
  return found;
}

/** An app's own entry page (index.html beside its package.json or vite config) is none. */
const appEntry = (root: string, rel: string) => /(^|[\\/])index\.html?$/i.test(rel) && ["package.json", "vite.config.ts", "vite.config.js"].some((f) => statSync(join(root, rel, "..", f), { throwIfNoEntry: false }));

/** What a page calls itself: its <title>, read from its start. */
function titleOf(file: string): string {
  const buf = Buffer.alloc(8192);
  let fd: number | undefined;
  try { fd = openSync(file, "r"); const n = readSync(fd, buf, 0, buf.length, 0); const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(buf.toString("utf8", 0, n)); return m ? m[1].replace(/\s+/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim().slice(0, 120) : ""; }
  catch { return ""; } finally { if (fd !== undefined) closeSync(fd); }
}

export function findDocs(roots: DocRoot[]): Doc[] {
  const docs: Doc[] = [];
  for (const r of roots) {
    let n = 0;
    for (const rel of filesOf(r.path)) {
      if (!mayBeDoc(rel) || appEntry(r.path, rel)) continue;
      const st = statSync(join(r.path, rel), { throwIfNoEntry: false });
      if (!st?.isFile()) continue;
      const path = rel.split(sep).join("/"), title = titleOf(join(r.path, rel));
      docs.push({ project: r.name, path, title, kind: kindOf(path, title), size: st.size, at: st.mtimeMs });
      if (++n >= MAX_PER_ROOT) break;
    }
  }
  return docs.sort((a, b) => b.at - a.at);
}

/** What a document may load from its own project, and as what. Nothing else is served: no source, no secrets. */
export const DOC_FILES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".mp4": "video/mp4",
};
/**
 * How a document is shown: in a sandbox (no origin of its own, so not the hub's, and no cookie
 * of the user's goes with what it loads), with its scripts and styles, things from the web, and
 * links that open outside it; it posts no form, and talks to nothing but its own address.
 */
export const DOC_CSP = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals; default-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self'; form-action 'none'; base-uri 'self'; frame-ancestors 'self'";

/**
 * Addresses for one project's documents, for a while: /doc/<key>/<path>. A sandboxed page's
 * requests carry no session, so the key in its address is what lets it load its own files; it
 * opens that one project only, and lasts a day.
 */
export class DocKeys {
  #keys = new Map<string, { root: string; until: number }>();
  readonly ms: number;
  constructor(ms = 24 * 3600_000) { this.ms = ms; }
  open(root: string, now = Date.now()): string {
    for (const [k, v] of this.#keys) if (v.until < now) this.#keys.delete(k);
    const have = [...this.#keys].find(([, v]) => v.root === root && v.until - now > this.ms / 2);
    if (have) return have[0];
    const key = randomBytes(18).toString("base64url");
    this.#keys.set(key, { root, until: now + this.ms });
    return key;
  }
  /** The file a key and a path name, when it is one a document may load; undefined otherwise. */
  file(key: string, rel: string, now = Date.now()): { path: string; type: string } | undefined {
    const k = this.#keys.get(key);
    if (!k || k.until < now) return undefined;
    let p: string;
    try { p = decodeURIComponent(rel); } catch { return undefined; }
    const type = DOC_FILES[extname(p).toLowerCase()];
    if (!type || !p || p.split("/").some((x) => !x || x === ".." || x.startsWith("."))) return undefined;
    try {
      const real = realpathSync(join(k.root, p)), root = realpathSync(k.root);
      if (!real.startsWith(root + sep) || !statSync(real).isFile()) return undefined;
      return { path: real, type };
    } catch { return undefined; }
  }
}
