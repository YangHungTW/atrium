// The user's documents: flows, wireframes, prototypes, research, as pages, Markdown, PDFs and
// pictures, written into the projects (and the posts' folders) or into the user's own documents
// folder (~/Atrium/docs), which is committed nowhere. Found by looking, sorted by project and by kind, and
// shown each in a sandbox: such a page runs scripts of its own, so it is served from no origin
// that holds the user's session, and it reaches no file outside its own project.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, join, relative, sep } from "node:path";

export type DocKind = "flow" | "wireframe" | "prototype" | "report" | "design" | "other";
/** What a file is shown as: a page (in its sandbox), Markdown (drawn by the office), a PDF (the browser's reader), a picture. */
export type DocType = "html" | "md" | "pdf" | "image";
export interface Doc {
  /** Where it is: the project's name, or "~" and the name for the user's own folder of that project. */
  root: string;
  project: string; path: string; title: string; kind: DocKind; type: DocType; size: number; at: number;
  /** The tags the file gives itself: <meta name="keywords">, or `tags:` at the top of a Markdown file. */
  tags: string[];
  /** In the user's own documents folder (~/Atrium/docs), not in a project: committed nowhere. */
  own?: boolean;
}
/** A place to look: a project (`own` absent), or the user's own documents folder, whose folders are projects of their own. */
export interface DocRoot { name: string; path: string; own?: boolean; /** Only the files lying loose in it, not in its folders. */ loose?: boolean }

/** Where apps keep pages of their own, which are no documents: built, vendored, served, templated. */
const NOT_DOCS = new Set(["node_modules", "dist", "build", "out", "public", "static", "vendor", "templates", "coverage", "site-packages", "src", "target", "venv", "__pycache__"]);
/** In a project, Markdown, PDFs and pictures are documents only in a folder for them; elsewhere they are a READMEs and an app's assets. */
const DOC_FOLDER = /^(docs?|design|designs|specs?|wireframes?|prototypes?|diagrams?|flows?|research|reports?|notes|文件|設計|規格)$/i;
/** Pictures of an app kept beside its documents (icons, screenshots for a README) are none either. */
const NOT_PICTURES = new Set(["assets", "images", "img", "icons", "screenshots", "media"]);
/** What a project keeps of its own in Markdown, which is no document: its README, its changelog, its notes for agents. */
const NOT_MD = /^(readme|changelog|license|licence|contributing|code_of_conduct|security|claude|agents|gemini|todo)\.md$/i;
const TYPES: Record<string, DocType> = { ".html": "html", ".htm": "html", ".md": "md", ".markdown": "md", ".pdf": "pdf", ".png": "image", ".jpg": "image", ".jpeg": "image", ".gif": "image", ".webp": "image", ".svg": "image" };
const GLOBS = Object.keys(TYPES).map((x) => `*${x}`);
const MAX_PER_ROOT = 300, MAX_DEPTH = 7;

export const typeOf = (path: string): DocType | undefined => TYPES[extname(path).toLowerCase()];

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

/**
 * Whether a path may be a document: a page, Markdown, a PDF or a picture in no folder of an app's
 * own files. In a project (not `own`), all but pages only in a folder for documents.
 */
export function mayBeDoc(rel: string, own = false): boolean {
  const parts = rel.split(/[\\/]/), name = parts.at(-1)!.toLowerCase(), type = typeOf(name);
  if (!type || parts.some((p) => p.startsWith(".") || NOT_DOCS.has(p.toLowerCase()))) return false;
  if (own || type === "html") return true;
  const dirs = parts.slice(0, -1);
  if (!dirs.some((d) => DOC_FOLDER.test(d))) return false;
  if (type === "md") return !NOT_MD.test(name);
  if (type === "image") return !dirs.some((d) => NOT_PICTURES.has(d.toLowerCase()));
  return true;
}

/** The files a project has: git's list (what it keeps and what it does not ignore), or a walk of the folder. */
function filesOf(root: string, depth = 0): string[] {
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 10_000, maxBuffer: 16 << 20, stdio: ["ignore", "pipe", "ignore"] }).split("\0").filter(Boolean);
  try {
    const own = git("ls-files", "-co", "--exclude-standard", "-z", "--", ...GLOBS);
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
      else if (d.isFile() && typeOf(d.name)) found.push(relative(root, join(dir, d.name)));
    }
  };
  walk(root, 0);
  return found;
}

/** An app's own entry page (index.html beside its package.json or vite config) is none. */
const appEntry = (root: string, rel: string) => /(^|[\\/])index\.html?$/i.test(rel) && ["package.json", "vite.config.ts", "vite.config.js"].some((f) => statSync(join(root, rel, "..", f), { throwIfNoEntry: false }));

const unescape = (t: string) => t.replace(/\s+/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').trim();
const tagList = (v: string) => [...new Set(v.replace(/^\[|\]$/g, "").split(/[,，、]/).map((x) => x.trim().replace(/^["']|["']$/g, "").slice(0, 24)).filter(Boolean))].slice(0, 8);

/** What a page or a Markdown file says of itself at its start: its title, its tags, its kind. */
export function headOf(text: string, type: DocType): { title: string; tags: string[]; kind?: DocKind } {
  const kinds = new Set<string>(["flow", "wireframe", "prototype", "report", "design", "other"]);
  if (type === "html") {
    const meta = (name: string) => new RegExp(`<meta\\s+[^>]*name=["']${name}["'][^>]*content=["']([^"']*)["']`, "i").exec(text)?.[1] ?? new RegExp(`<meta\\s+[^>]*content=["']([^"']*)["'][^>]*name=["']${name}["']`, "i").exec(text)?.[1];
    const kind = meta("atrium:kind")?.trim().toLowerCase();
    return { title: unescape(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1] ?? "").slice(0, 120), tags: tagList(unescape(meta("atrium:tags") ?? meta("keywords") ?? "")), kind: kind && kinds.has(kind) ? (kind as DocKind) : undefined };
  }
  if (type === "md") {
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
    const field = (k: string) => new RegExp(`^${k}:\\s*(.+)$`, "im").exec(front)?.[1].trim();
    const kind = field("kind")?.toLowerCase();
    const title = (field("title") ?? /^#\s+(.+)$/m.exec(text.slice(front ? front.length + 8 : 0))?.[1] ?? "").replace(/^["']|["']$/g, "").trim().slice(0, 120);
    return { title, tags: tagList(field("tags") ?? ""), kind: kind && kinds.has(kind) ? (kind as DocKind) : undefined };
  }
  return { title: "", tags: [] };
}

function readHead(file: string): string {
  const buf = Buffer.alloc(8192);
  let fd: number | undefined;
  try { fd = openSync(file, "r"); return buf.toString("utf8", 0, readSync(fd, buf, 0, buf.length, 0)); }
  catch { return ""; } finally { if (fd !== undefined) closeSync(fd); }
}

/** How a place to look is named in a document's address: a project by its name, the user's own folder of it with "~" before. */
export const rootKey = (r: DocRoot) => (r.own ? `~${r.name}` : r.name);

export function findDocs(roots: DocRoot[]): Doc[] {
  const docs: Doc[] = [];
  for (const r of roots) {
    let n = 0;
    for (const rel of filesOf(r.path)) {
      if ((r.loose && /[\\/]/.test(rel)) || !mayBeDoc(rel, r.own) || appEntry(r.path, rel)) continue;
      const st = statSync(join(r.path, rel), { throwIfNoEntry: false });
      if (!st?.isFile()) continue;
      const path = rel.split(sep).join("/"), type = typeOf(path)!;
      const head = type === "html" || type === "md" ? headOf(readHead(join(r.path, rel)), type) : { title: "", tags: [] as string[], kind: undefined };
      docs.push({ root: rootKey(r), project: r.name, path, title: head.title, kind: head.kind ?? kindOf(path, head.title), type, size: st.size, at: st.mtimeMs, tags: head.tags, ...(r.own ? { own: true } : {}) });
      if (++n >= MAX_PER_ROOT) break;
    }
  }
  return docs.sort((a, b) => b.at - a.at);
}

/** The user's own documents folder: each folder in it is a project's (by its name); what lies loose in it, of none. */
export function ownRoots(dir: string): DocRoot[] {
  let all: import("node:fs").Dirent[] = [];
  try { all = readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const roots: DocRoot[] = all.filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => ({ name: d.name, path: join(dir, d.name), own: true }));
  return all.some((d) => d.isFile() && typeOf(d.name)) ? [...roots, { name: "（未分類）", path: dir, own: true, loose: true }] : roots;
}

/**
 * What an office's own folder may not hold in its path: what a Claude Code file rule (Edit(//path/**),
 * a gitignore pattern) would take as a pattern. * ? and [ ] match other names, ! (negation) and #
 * (a comment) change a rule they start, \ escapes, and { } ( ) are taken as patterns or as the
 * rule's own brackets by other matchers; control characters too. No rule names such a folder now
 * (a hook decides where an agent writes, docs-hook.ts): this stays as a guard behind it, should a
 * folder's path ever go into a rule again.
 */
export const RULE_SPECIAL = /[*?[\]{}!#\\()]|\p{Cc}/u;

/**
 * An office's own folder in the user's documents folder: <root>/<the office's name> (as `root` names
 * it), where share_doc and 文件 find it (ownRoots), made when it is missing. It is what an agent of that office may
 * write in, so it is none (undefined) for a name that is no plain folder name (a / or \, a leading
 * dot, .., a character a rule takes as a pattern: RULE_SPECIAL), for a documents folder whose own
 * path holds such a character, and when the folder is a link or leads out of the documents folder otherwise.
 */
export function ownFolder(root: string, name: string): string | undefined {
  const n = name.normalize("NFC").trim();
  if (!n || /[\\/\0]/.test(n) || n.startsWith(".") || RULE_SPECIAL.test(n) || RULE_SPECIAL.test(root)) return undefined;
  try {
    mkdirSync(join(root, n), { recursive: true });
    const st = lstatSync(join(root, n)), real = realpathSync(join(root, n));
    return st.isDirectory() && !st.isSymbolicLink() && dirname(real) === realpathSync(root) && !RULE_SPECIAL.test(real) ? join(root, n) : undefined;
  } catch {
    return undefined;
  }
}

/** What a document may load from its own project, and as what. Nothing else is served: no source, no secrets. */
export const DOC_FILES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".mp4": "video/mp4",
  // Read by the office and drawn by it, as text: never shown by the browser as a page.
  ".md": "text/plain; charset=utf-8", ".markdown": "text/plain; charset=utf-8",
  ".pdf": "application/pdf",
};
/**
 * How a document is shown: in a sandbox (no origin of its own, so not the hub's, and no cookie
 * of the user's goes with what it loads), with its scripts and styles, things from the web, and
 * links that open outside it; it posts no form, and talks to nothing but its own address.
 */
export const DOC_CSP = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals; default-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'self'; form-action 'none'; base-uri 'self'; frame-ancestors 'self'";

/**
 * A PDF is drawn by the browser's own reader, which a sandbox turns away: it comes with no
 * sandbox, as a file to show in the office's frame only, and loads nothing else.
 */
export const PDF_CSP = "default-src 'none'; frame-ancestors 'self'";
export const cspOf = (type: string) => (type === "application/pdf" ? PDF_CSP : DOC_CSP);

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

/** Who shared a document with the user (share_doc), so that what is said about it goes to them. */
export interface DocShare { by: string; byName: string; officeId: string; at: number; note?: string; taskId?: string; review?: boolean; seen?: boolean }
/** One thing the user said about a document, and the task that took it to the one who wrote it. */
export interface DocComment { at: number; text: string; quote?: string; taskId?: string; to?: string }
interface Kept { get<T>(key: string): T | undefined; set(key: string, value: unknown): void }

const keyOf = (root: string, path: string) => `${root}\n${path}`;

/**
 * The documents the office knows: where they are looked for, the tags the user gave them, who
 * shared which, and what the user said about each. Kept in the hub's store.
 */
export class DocShelf {
  #store: Kept;
  #roots: () => DocRoot[];
  #cache?: { at: number; list: Doc[]; roots: Map<string, DocRoot> };
  #tags: Record<string, string[]>;
  #shares: Record<string, DocShare>;
  #threads: Record<string, DocComment[]>;
  readonly ownDir: string | undefined;

  constructor(opts: { store: Kept; roots: () => DocRoot[]; ownDir?: string }) {
    this.#store = opts.store;
    this.ownDir = opts.ownDir;
    this.#roots = () => [...opts.roots(), ...(opts.ownDir ? ownRoots(opts.ownDir) : [])];
    this.#tags = opts.store.get("docTags") ?? {};
    this.#shares = opts.store.get("docShares") ?? {};
    this.#threads = opts.store.get("docThreads") ?? {};
  }

  /** Every document, looked for again at most once a minute (or now, `fresh`), with the user's tags and who shared it. */
  list(fresh = false): (Doc & { userTags: string[]; share?: DocShare; comments: number })[] {
    if (!this.#cache || fresh || Date.now() - this.#cache.at > 60_000) {
      const roots = this.#roots();
      this.#cache = { at: Date.now(), roots: new Map(roots.map((r) => [rootKey(r), r])), list: findDocs(roots) };
    }
    return this.#cache.list.map((d) => {
      const k = keyOf(d.root, d.path);
      return { ...d, userTags: this.#tags[k] ?? [], ...(this.#shares[k] ? { share: this.#shares[k] } : {}), comments: this.#threads[k]?.length ?? 0 };
    });
  }
  get at(): number { return this.#cache?.at ?? 0; }

  /** The folder a document's root names, when the document is one of the list. */
  folderOf(root: string, path: string): string | undefined {
    this.list();
    const r = this.#cache!.roots.get(root);
    return r && this.#cache!.list.some((d) => d.root === root && d.path === path) ? r.path : undefined;
  }

  /** A file on disk as a document's root and path, when it lies in a place looked in (the deepest that holds it). */
  locate(file: string): { root: string; path: string } | undefined {
    // `file` is a real path: so are the places it is looked for in (a documents folder reached through a link, /tmp on a Mac).
    const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
    const roots = this.#roots().map((r) => ({ r, at: real(r.path) })).filter(({ r, at }) => file.startsWith(at + sep) && !(r.loose && relative(at, file).includes(sep))).sort((a, b) => b.at.length - a.at.length);
    const found = roots[0];
    return found ? { root: rootKey(found.r), path: relative(found.at, file).split(sep).join("/") } : undefined;
  }

  setTags(root: string, path: string, tags: unknown): string[] {
    if (!this.folderOf(root, path)) throw new Error("no such document: look again");
    const list = (Array.isArray(tags) ? tags : []).map((t) => String(t).replace(/\s+/g, " ").trim().slice(0, 24)).filter(Boolean);
    const k = keyOf(root, path), clean = [...new Set(list)].slice(0, 12);
    if (clean.length) this.#tags[k] = clean; else delete this.#tags[k];
    this.#store.set("docTags", this.#tags);
    return clean;
  }

  share(root: string, path: string, s: DocShare): void {
    this.#shares[keyOf(root, path)] = s;
    this.#store.set("docShares", this.#shares);
    this.#cache = undefined; // a new file is looked for at once
  }
  shareOf(root: string, path: string): DocShare | undefined { return this.#shares[keyOf(root, path)]; }
  /** The documents shared for the user to look at and not looked at yet. */
  get toReview(): { root: string; path: string; share: DocShare }[] {
    return Object.entries(this.#shares).filter(([, s]) => s.review && !s.seen).map(([k, share]) => { const [root, path] = k.split("\n"); return { root, path, share }; });
  }
  seen(root: string, path: string): void {
    const s = this.#shares[keyOf(root, path)];
    if (!s?.review || s.seen) return;
    s.seen = true;
    this.#store.set("docShares", this.#shares);
  }

  comments(root: string, path: string): DocComment[] { return this.#threads[keyOf(root, path)] ?? []; }
  comment(root: string, path: string, c: DocComment): void {
    const k = keyOf(root, path);
    this.#threads[k] = [...(this.#threads[k] ?? []), c].slice(-100);
    this.#store.set("docThreads", this.#threads);
  }
}
