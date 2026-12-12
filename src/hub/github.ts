// A plugin read from a public GitHub repository, pinned to one commit: the commit a branch or
// tag points to now is looked up once, and every file is then read at that commit's SHA, so
// what is previewed is what is added. Only GitHub's own hosts are asked, through safeFetch
// (public addresses only, redirects checked); no token, no git, nothing run.
import { MAX_FILE_BYTES, MAX_SKILL_FILES, PluginRefused, SKILL_FILE, clean, parsePlugin, type PluginPreview } from "./plugin.ts";
import { SafeNetError, safeFetch, type SafeFetch, type SafeResponse } from "./safe-net.ts";

/** The only hosts asked, also after a redirect. */
export const GITHUB_HOSTS = ["github.com", "api.github.com", "raw.githubusercontent.com"];
/** A repository listed with more than this many entries is not read. */
export const MAX_TREE_ENTRIES = 20000;
/** At most this many files are read from the repository for one plugin, its skills' SKILL.md apart (MAX_SKILL_FILES). */
const MAX_FETCHED = 20;
const MAX_MARKETPLACE_PLUGINS = 500;
/** A marketplace file alone may be this large: Claude's official list is near 200 KB. */
const MAX_MARKETPLACE_BYTES = 1024 * 1024;
export const SHA = /^[0-9a-f]{40}$/;
const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const RATE_LIMITED = "GitHub 匿名額度用完，約一小時後再試";
const MANIFEST_FILES = [".cursor-plugin/plugin.json", ".claude-plugin/plugin.json", "plugin.json"];
const MARKETPLACES = [".cursor-plugin/marketplace.json", ".claude-plugin/marketplace.json"];

/** Where a GitHub URL points: a repository, a commit-ish (none: its default branch) and a folder in it. */
export interface GithubPlace {
  owner: string;
  repo: string;
  ref?: string;
  subdir: string;
}

export interface GithubPlugin {
  owner: string;
  repo: string;
  /** As given (a branch, a tag, a SHA), or HEAD for the default branch. */
  ref: string;
  subdir: string;
  /** The commit everything was read at. */
  sha: string;
  preview: PluginPreview;
}

/** A plugin of a marketplace, to be chosen: `url` reads it at the same commit. */
export interface MarketplaceEntry {
  name: string;
  description: string;
  subdir: string;
  url: string;
  /**
   * What its folder holds, read off the file list alone (nothing fetched): "mcp" (an mcp.json or
   * .mcp.json) and "skills", which the office may be able to use, and the parts it leaves out
   * ("agents", "commands", "rules", "hooks"). A guess to sort a long list by: the preview decides.
   */
  parts: string[];
  /** In another repository ("owner/repo"), which is not read until the plugin is previewed: `parts` is not known. */
  repo?: string;
  /** What the list files it under, as it says. */
  category?: string;
}

/** The office's own address for Cursor's official plugins, offered on the page. */
export const CURSOR_PLUGINS = "https://github.com/cursor/plugins";

/** What a plugin folder holds, from the paths under it. */
export function partsOf(paths: string[], subdir: string): string[] {
  const head = subdir ? `${subdir}/` : "";
  const mine = new Set(paths.filter((p) => p.startsWith(head)).map((p) => p.slice(head.length)));
  const parts: string[] = [];
  if (mine.has("mcp.json") || mine.has(".mcp.json")) parts.push("mcp");
  for (const part of ["skills", "agents", "commands", "rules", "hooks"]) {
    if ([...mine].some((p) => p.startsWith(`${part}/`) || p === `${part}.json`)) parts.push(part);
  }
  return parts;
}

/** A folder that is a marketplace (a list of plugins), not a plugin: the user picks one. */
export interface GithubMarketplace {
  owner: string;
  repo: string;
  ref: string;
  subdir: string;
  sha: string;
  marketplace: { name: string; plugins: MarketplaceEntry[]; skipped: { name: string; reason: string }[] };
}

/** A folder path in a repository, as given in a URL or a marketplace: relative, inside it, without "." parts. */
function folder(path: string): string | undefined {
  const parts = path.split("/").filter((p) => p && p !== ".");
  if (/^([A-Za-z]:)?[\\/]/.test(path) || parts.some((p) => p === ".." || /[\u0000-\u001f\\]/.test(p))) return undefined;
  return parts.join("/");
}

/**
 * Where a GitHub URL points: https://github.com/o/r, …/tree/<ref>/<folder>, or
 * …/blob/<ref>/<folder>/.cursor-plugin/plugin.json (a manifest, or a marketplace file). The
 * ref is one part of the path: a branch with "/" in its name is given by its commit's SHA.
 */
export function githubPlace(raw: string): GithubPlace {
  // ".." is refused as written: the URL parser would quietly resolve it (even as %2e%2e) into another path.
  if (/(^|\/)(\.|%2e){2}(\/|$|[?#])/i.test(String(raw).trim().replace(/^[a-z]+:\/\/[^/]*/i, ""))) throw new PluginRefused("網址裡的資料夾路徑不能含 ..");
  let url: URL;
  try { url = new URL(String(raw).trim()); } catch { throw new PluginRefused("這不是網址；請貼 https://github.com/… 的網址"); }
  if (url.protocol !== "https:" || !["github.com", "www.github.com"].includes(url.hostname.toLowerCase()) || url.port || url.username || url.password) {
    throw new PluginRefused("只接受 https://github.com/ 上的公開 repo 網址");
  }
  let parts: string[];
  try { parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent); } catch { throw new PluginRefused("網址的路徑看不懂"); }
  const [owner, rawRepo, kind, ref, ...rest] = parts;
  const repo = rawRepo?.replace(/\.git$/, "");
  if (!owner || !repo || !NAME.test(owner) || !NAME.test(repo) || repo === "." || repo === "..") throw new PluginRefused("網址要是 https://github.com/擁有者/repo 的樣子");
  if (kind === undefined) return { owner, repo, subdir: "" };
  if ((kind !== "tree" && kind !== "blob") || !ref) throw new PluginRefused("只接受 repo、/tree/… 或 /blob/… 的網址");
  if (/[\u0000- ~^:?*[\\]/.test(ref) || ref.includes("..")) throw new PluginRefused(`「${clean(ref, 60)}」不是分支、tag 或 commit SHA`);
  let path = rest.join("/");
  if (kind === "blob") {
    const file = [...MANIFEST_FILES, ...MARKETPLACES].find((f) => path === f || path.endsWith(`/${f}`));
    if (!file) throw new PluginRefused("檔案網址要指向 plugin.json 或 marketplace.json");
    path = path.slice(0, path.length - file.length);
  }
  const subdir = folder(path);
  if (subdir === undefined) throw new PluginRefused("網址裡的資料夾路徑不能含 ..");
  return { owner, repo, ref, subdir };
}

/** One answer from GitHub, or why not in the user's words. */
async function ask(fetch: SafeFetch, url: string, accept: string, maxBytes: number): Promise<SafeResponse> {
  let res: SafeResponse;
  try {
    // No token: only what anyone may read. GitHub's API refuses a request without a user agent.
    res = await fetch(url, { headers: { accept, "user-agent": "atrium-plugin-reader" }, allowHosts: GITHUB_HOSTS, maxBytes, timeoutMs: 30_000 });
  } catch (err) {
    if (err instanceof SafeNetError) {
      if (err.kind === "blocked" || err.kind === "redirect") throw new PluginRefused("GitHub 把請求轉到 GitHub 以外的地方，已拒絕");
      if (err.kind === "too-large") throw new PluginRefused("GitHub 回的資料太大，已停止讀取");
      if (err.kind === "timeout") throw new PluginRefused("GitHub 太久沒有回應，請稍後再試");
    }
    throw new PluginRefused("連不到 GitHub，請確認這台 Mac 有連上網路");
  }
  if (res.status === 429 || (res.status === 403 && String(res.headers["x-ratelimit-remaining"]) === "0")) throw new PluginRefused(RATE_LIMITED);
  return res;
}

const json = (res: SafeResponse): any => { try { return JSON.parse(res.body.toString("utf8")); } catch { throw new PluginRefused("GitHub 回的資料看不懂"); } };

interface TreeEntry { path: string; mode: string; type: string; size?: number }

/** The commit a ref points to now, and every path at it. */
async function pin(fetch: SafeFetch, place: GithubPlace): Promise<{ sha: string; tree: TreeEntry[] }> {
  const { owner, repo, ref } = place;
  const api = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const commit = await ask(fetch, `${api}/commits/${encodeURIComponent(ref ?? "HEAD")}`, "application/vnd.github.sha", 1000);
  if (commit.status === 404 || commit.status === 422) {
    throw new PluginRefused(ref ? `找不到 ${owner}/${repo} 或其中的「${clean(ref, 60)}」（repo 要是公開的；分支名稱含 / 時，請改用 commit SHA 的網址）` : `找不到 ${owner}/${repo}（repo 要是公開的）`);
  }
  if (commit.status !== 200) throw new PluginRefused(`GitHub 回了 ${commit.status}，讀不到這個 repo`);
  const sha = commit.body.toString("utf8").trim().toLowerCase();
  if (!SHA.test(sha)) throw new PluginRefused("GitHub 沒有給出 commit SHA");
  if (ref && SHA.test(ref.toLowerCase()) && ref.toLowerCase() !== sha) throw new PluginRefused("GitHub 給的 commit 和網址裡的 SHA 不一樣");

  const listed = await ask(fetch, `${api}/git/trees/${sha}?recursive=1`, "application/vnd.github+json", 4 * 1024 * 1024);
  if (listed.status !== 200) throw new PluginRefused(`GitHub 回了 ${listed.status}，列不出這個 repo 的檔案`);
  const body = json(listed);
  if (!Array.isArray(body?.tree)) throw new PluginRefused("GitHub 回的檔案清單看不懂");
  if (body.truncated || body.tree.length > MAX_TREE_ENTRIES) throw new PluginRefused(`這個 repo 的檔案太多（上限 ${MAX_TREE_ENTRIES} 個），讀不完整`);
  return { sha, tree: body.tree.filter((e: any) => e && typeof e.path === "string" && typeof e.type === "string") };
}

/** A file at the pinned commit, from raw.githubusercontent.com: its text, or undefined (not there, too large). */
async function rawFile(fetch: SafeFetch, place: GithubPlace, sha: string, path: string, max = MAX_FILE_BYTES): Promise<string | undefined> {
  const url = `https://raw.githubusercontent.com/${encodeURIComponent(place.owner)}/${encodeURIComponent(place.repo)}/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`;
  let res: SafeResponse;
  try { res = await ask(fetch, url, "*/*", max); } catch (err) {
    if (err instanceof PluginRefused && err.message === "GitHub 回的資料太大，已停止讀取") return undefined;
    throw err;
  }
  return res.status === 200 ? res.body.toString("utf8") : undefined;
}

/** The URL that reads a folder of a repository at a commit (or a ref, or its default branch). */
const treeUrl = (repo: string, at: string | undefined, subdir: string) =>
  `https://github.com/${repo}${at ? `/tree/${encodeURIComponent(at)}${subdir ? `/${subdir.split("/").map(encodeURIComponent).join("/")}` : ""}` : ""}`;

/** Where a plugin kept in another GitHub repository is (`url`, `git-subdir` and `github` sources), at the commit the list names; undefined for anything else. */
function elsewhere(source: unknown): { repo: string; at?: string; subdir: string } | undefined {
  const s = (source && typeof source === "object" ? source : {}) as Record<string, unknown>;
  const raw = s.source === "github" ? `https://github.com/${s.repo}` : s.source === "url" || s.source === "git-subdir" ? String(s.url ?? "") : "";
  const at = [s.sha, s.ref].find((x): x is string => typeof x === "string" && x !== "");
  const subdir = folder(typeof s.path === "string" ? s.path : "");
  if (!raw || subdir === undefined || (subdir && !at)) return undefined;
  try {
    const { owner, repo, ref, subdir: within } = githubPlace(raw);
    if (ref || within) return undefined;
    githubPlace(treeUrl(`${owner}/${repo}`, at, subdir));
    return { repo: `${owner}/${repo}`, at, subdir };
  } catch { return undefined; }
}

/**
 * A marketplace's plugins, each with a URL that reads it: those in the same repository at the same
 * commit, those in another one at the commit the list names. One that is only a list of skills
 * (no manifest of its own) is given as those skills, each to be chosen by itself.
 */
function marketplaceOf(doc: unknown, place: GithubPlace, sha: string, tree: TreeEntry[]): GithubMarketplace["marketplace"] {
  const m = (doc && typeof doc === "object" ? doc : {}) as Record<string, any>;
  const plugins: MarketplaceEntry[] = [], skipped: { name: string; reason: string }[] = [];
  const paths = tree.filter((e) => e.type === "blob").map((e) => e.path);
  const root = typeof m.metadata?.pluginRoot === "string" ? m.metadata.pluginRoot : "";
  for (const p of (Array.isArray(m.plugins) ? m.plugins : []).slice(0, MAX_MARKETPLACE_PLUGINS)) {
    const name = clean(p?.name, 64) || "（沒有名稱）", description = clean(p?.description, 500);
    const category = typeof p?.category === "string" ? { category: clean(p.category, 40) } : {};
    const skillDirs: string[] = (Array.isArray(p?.skills) ? p.skills : []).filter((x: unknown) => typeof x === "string").map(folder).filter(Boolean);
    const far = elsewhere(p?.source);
    if (far) {
      const all = p.strict === false && far.at && skillDirs.length ? skillDirs : undefined;
      if (!all) plugins.push({ name, description, subdir: far.subdir, url: treeUrl(far.repo, far.at, far.subdir), parts: [], repo: far.repo, ...category });
      for (const dir of all ?? []) {
        const at = [far.subdir, dir].filter(Boolean).join("/");
        plugins.push({ name: clean(dir.split("/").at(-1), 64), description, subdir: at, url: treeUrl(far.repo, far.at, at), parts: ["skills"], repo: far.repo, ...category });
      }
      continue;
    }
    if (typeof p?.source !== "string" || /^[a-z][a-z0-9+.-]*:/i.test(p.source)) { skipped.push({ name, reason: "只支援 GitHub 上公開的 repo；這個 plugin 放在別的地方" }); continue; }
    const rel = folder(/^\.?\//.test(p.source) || !root ? p.source : `${root}/${p.source}`);
    const subdir = rel === undefined ? undefined : folder([place.subdir, rel].filter(Boolean).join("/"));
    if (subdir === undefined) { skipped.push({ name, reason: "路徑不能含 ..，也不能用絕對路徑" }); continue; }
    if (!tree.some((e) => e.path.startsWith(subdir ? `${subdir}/` : ""))) { skipped.push({ name, reason: "repo 裡找不到這個資料夾" }); continue; }
    const here = `${place.owner}/${place.repo}`, inIt = (d: string, f: string) => paths.includes(d ? `${d}/${f}` : f);
    if (!MANIFEST_FILES.some((f) => inIt(subdir, f))) {
      const dirs = skillDirs.map((d) => [subdir, d].filter(Boolean).join("/")).filter((d) => inIt(d, "SKILL.md"));
      for (const d of dirs) plugins.push({ name: clean(d.split("/").at(-1), 64), description, subdir: d, url: treeUrl(here, sha, d), parts: ["skills"], ...category });
      if (dirs.length) continue;
      // Its folder is the list's own: reading it would give this list again.
      if (subdir === place.subdir) { skipped.push({ name, reason: "它就是這份清單自己的資料夾，沒有 manifest 也沒有列出 skill" }); continue; }
    }
    plugins.push({ name, description, subdir, url: treeUrl(here, sha, subdir), parts: partsOf(paths, subdir), ...category });
  }
  return { name: clean(m.name, 80), plugins, skipped };
}

/**
 * Read a plugin from a GitHub URL, at the commit its ref points to now. A folder that holds a
 * marketplace instead gives its plugins to choose from, each with a URL pinned to that commit.
 * Throws PluginRefused with why, in the user's words.
 */
export async function readGithubPlugin(raw: string, opts: { fetch?: SafeFetch } = {}): Promise<GithubPlugin | GithubMarketplace> {
  const fetch = opts.fetch ?? safeFetch;
  const place = githubPlace(raw);
  const { sha, tree } = await pin(fetch, place);
  const head = place.subdir ? `${place.subdir}/` : "";
  const mine = tree.filter((e) => e.path.startsWith(head)).map((e) => ({ ...e, path: e.path.slice(head.length) }));
  if (place.subdir && !mine.length) throw new PluginRefused(`這個 commit 裡沒有「${clean(place.subdir, 120)}」這個資料夾`);
  const base = { owner: place.owner, repo: place.repo, ref: place.ref ?? "HEAD", subdir: place.subdir, sha };

  // Files are blobs; a link (mode 120000) or a submodule (a commit) is never followed.
  const blobs = new Map(mine.filter((e) => e.type === "blob" && e.mode !== "120000").map((e) => [e.path, e.size]));
  const links = mine.filter((e) => e.mode === "120000" || e.type === "commit").map((e) => e.path);

  if (!MANIFEST_FILES.some((f) => blobs.has(f))) {
    const market = MARKETPLACES.find((f) => blobs.has(f));
    if (market) {
      const size = blobs.get(market);
      const text = size !== undefined && size > MAX_MARKETPLACE_BYTES ? undefined : await rawFile(fetch, place, sha, `${head}${market}`, MAX_MARKETPLACE_BYTES);
      if (text === undefined) throw new PluginRefused(`${market} 讀不到或太大（上限 1 MB）`);
      let doc: unknown;
      try { doc = JSON.parse(text); } catch { throw new PluginRefused(`${market} 不是正確的 JSON`); }
      return { ...base, marketplace: marketplaceOf(doc, place, sha, tree) };
    }
  }

  // A folder that is one skill (a SKILL.md and no manifest, as skill collections have them) is read
  // as a plugin of that skill alone: its files are put where a plugin has them, its SKILL.md alone read.
  const lone = blobs.has("SKILL.md") && !MANIFEST_FILES.some((f) => blobs.has(f));
  const dir = `skills/${place.subdir.split("/").at(-1) || place.repo}/`, manifest = MANIFEST_FILES[1];
  const files = lone ? new Map<string, number | undefined>([[manifest, 0], ...[...blobs].map(([p, n]): [string, number | undefined] => [dir + p, n])]) : blobs;
  const real = (p: string) => (lone ? p.slice(dir.length) : p);

  // Read what the parser asks for, and only that: each pass fetches the files the one before
  // wanted, until it wants none it does not have.
  const got = new Map<string, string | undefined>(lone ? [[manifest, JSON.stringify({ name: place.subdir.split("/").at(-1) || place.repo })]] : []);
  let fetched = 0, skillFiles = 0;
  for (;;) {
    const wanted = new Set<string>();
    let preview: PluginPreview | undefined, failed: unknown;
    try {
      preview = parsePlugin({
        paths: [...files.keys()],
        links: lone ? links.map((p) => dir + p) : links,
        size: (p) => files.get(p),
        read: (p) => {
          if (got.has(p)) return got.get(p);
          if (files.has(p)) wanted.add(p);
          return undefined;
        },
      });
    } catch (err) { failed = err; }
    if (!wanted.size) {
      if (failed) throw failed;
      return { ...base, preview: preview! };
    }
    const skills = [...wanted].filter((p) => SKILL_FILE.test(p)).length;
    if ((fetched += wanted.size - skills) > MAX_FETCHED) throw new PluginRefused(`這個 plugin 要讀的檔案太多（上限 ${MAX_FETCHED} 個）`);
    if ((skillFiles += skills) > MAX_SKILL_FILES) throw new PluginRefused(`這個 plugin 要讀的 SKILL.md 太多（上限 ${MAX_SKILL_FILES} 個）`);
    for (const p of wanted) got.set(p, await rawFile(fetch, place, sha, `${head}${real(p)}`));
  }
}
