// Market: what the official lists (and any GitHub address or folder of this Mac) offer, added as
// the office's own things. A list's entry is read without running anything (plugin.ts) and
// previewed; what the user ticks becomes ordinary pieces: each remote MCP server a remote
// connection (open to no office, every tool closed), each skill a skill of the user's marked as
// a third party's text with where it came from. Nothing of the entry itself is kept: there is no
// bundle to update or remove, only the connections and skills it made.
//
// Adding reads the entry again at the commit previewed and refuses what reads otherwise. What the
// user types for a server's variables goes into that connection alone.
import { referenceIn } from "./onepassword.ts";
import { createHash } from "node:crypto";
import { SHA, readGithubPlugin, githubPlace } from "./github.ts";
import { PluginRefused, SKILL_NAME, clean, type PluginPreview, type RemotePlan } from "./plugin.ts";
import { previewFolder } from "./plugin-folder.ts";
import type { SafeFetch } from "./safe-net.ts";

/** Where an entry is read from: a GitHub address with the commit its preview was read at, or a folder on this Mac. */
export type MarketFrom = { github: string; sha: string } | { folder: string };

/** A skill as Market adds it: the user's skill, marked a third party's text, with where it came from. */
export interface MarketSkill {
  name: string;
  description: string;
  body: string;
  from: { name: string; sha: string; path: string; url: string };
}

/** What adding needs of the connections. */
export interface RemoteMaker {
  addRemote(input: { name: string; url: string; transport: "http" | "sse"; headers?: Record<string, string>; oauth?: { scopes?: string[] } }): Promise<string>;
  remove(ref: string): unknown;
  list: { name: string }[];
}

/** A preview's fingerprint: the page sends it back, and adding refuses what reads otherwise now. */
export function digestOf(preview: PluginPreview): string {
  return createHash("sha256").update(JSON.stringify(preview)).digest("hex");
}

/** A connection's name for a server of an entry: lowercase, digits and dashes, at most 40. */
function connectionName(plugin: string, server: string, taken: (n: string) => boolean): string {
  const base = `${plugin}-${server}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/, "") || "remote";
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}-${i}`;
    if (!taken(name)) return name;
  }
}

/** `${name}` in a url or header, with what the user typed (or the default). */
function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\$\{([^}]+)\}/g, (_, name: string) => values[name]);
}

const varsIn = (text: string) => [...text.matchAll(/\$\{([^}]+)\}/g)].map((m) => m[1]);


/** What the user typed, by variable: a value is one line, never a placeholder of its own. */
function typedOf(fields: Record<string, unknown> | undefined): Record<string, string> {
  const typed: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields ?? {})) {
    const value = String(v ?? "").trim();
    if (/[\r\n\0]/.test(value) || value.includes("${")) throw new PluginRefused(`「${clean(k, 64)}」的值不能有換行或 \${`);
    if (value) typed[k] = value;
  }
  return typed;
}

/** The skills ticked to add, as the page sends them: each by its path in the entry and the name it is to have. */
function skillPicks(given: unknown): { path: string; name: string }[] {
  if (given === undefined) return [];
  if (!Array.isArray(given)) throw new PluginRefused("skills 要是勾選的清單");
  return given.map((x) => ({ path: String(x?.path ?? ""), name: String(x?.name ?? "").trim() }));
}

/** Where a skill's SKILL.md is, for the user to open: on GitHub at its commit, or in the folder. */
function skillUrl(from: MarketFrom, sha: string, path: string): string {
  if ("folder" in from) return `${String(from.folder).replace(/\/+$/, "")}/${path}`;
  const { owner, repo, subdir } = githubPlace(String(from.github));
  return `https://github.com/${owner}/${repo}/blob/${sha}/${[subdir, path].filter(Boolean).map((x) => x.split("/").map(encodeURIComponent).join("/")).join("/")}`;
}

/**
 * The skills of plugins kept as a whole by an older hub (its "plugins" record), as Market adds
 * them now: the user's, marked a third party's text. Their connections stay as they are.
 */
export function oldPluginSkills(kept: unknown): MarketSkill[] {
  if (!Array.isArray(kept)) return [];
  return kept.flatMap((p: any) => (Array.isArray(p?.skills) ? p.skills : []).map((k: any) => ({
    name: String(k?.name ?? ""), description: String(k?.description ?? ""), body: String(k?.body ?? ""),
    from: { name: String(p.displayName || p.name || "plugin"), sha: String(k?.sha ?? ""), path: String(k?.path ?? ""), url: "" },
  })));
}

export class Market {
  #connections: RemoteMaker;
  #fetch?: SafeFetch;
  #log: (line: string) => void;

  /** `log`: the hub's log (never given a value the user typed). */
  constructor(opts: { connections: RemoteMaker; fetch?: SafeFetch; log?: (line: string) => void }) {
    this.#connections = opts.connections;
    this.#fetch = opts.fetch;
    this.#log = opts.log ?? console.error;
  }

  /** A GitHub URL read for its preview at the commit its ref points to now, with the fingerprint adding checks. */
  async githubPreview(url: string) {
    const got = await readGithubPlugin(url, { fetch: this.#fetch });
    return "preview" in got ? { ...got, digest: digestOf(got.preview) } : got;
  }

  /** The entry read again where it was previewed: the same commit, or the same folder. */
  async #readAgain(from: MarketFrom): Promise<{ preview: PluginPreview; sha: string }> {
    if ("folder" in from) {
      const preview = previewFolder(String(from.folder ?? ""));
      return { preview, sha: digestOf(preview) };
    }
    const sha = String(from.sha ?? "").toLowerCase();
    if (!SHA.test(sha)) throw new PluginRefused("缺少預覽時的 commit SHA，請重新預覽");
    const place = githubPlace(String(from.github ?? ""));
    const got = await readGithubPlugin(`https://github.com/${place.owner}/${place.repo}/tree/${sha}${place.subdir ? `/${place.subdir}` : ""}`, { fetch: this.#fetch });
    if (!("preview" in got)) throw new PluginRefused("這是一份清單，請先挑其中一項");
    if (got.sha !== sha) throw new PluginRefused("GitHub 給的 commit 和預覽時的不一樣，請重新預覽");
    return { preview: got.preview, sha };
  }

  /**
   * The url and headers of a server with the values filled in. A value the url needs and was not
   * given is refused; a header whose value was not all given is left out (`required` names the
   * variables that must be given: all of them when adding).
   */
  #filled(s: RemotePlan, typed: Record<string, string>, required?: Set<string>): { url: string; headers: Record<string, string> } {
    const values: Record<string, string> = {};
    for (const v of s.variables) {
      const value = typed[v.name] ?? v.default;
      if (!value && (!required || required.has(v.name))) throw new PluginRefused(`「${s.name}」需要填：${v.label || v.name}`);
      // A secret in the address would be shown wherever the connection is (its URL is not hidden).
      if (v.secret && s.url.includes("${" + v.name + "}")) throw new PluginRefused(`「${s.name}」把機密的值放在網址裡，Atrium 不接受`);
      if (value) values[v.name] = value;
    }
    for (const name of varsIn(s.url)) if (!values[name]) throw new PluginRefused(`「${s.name}」需要填：${name}`);
    const headers = Object.fromEntries(Object.entries(s.headers).filter(([, v]) => varsIn(v).every((n) => values[n])).map(([k, v]) => [k, fill(v, values)]));
    // An entry may not ask for what is in the user's 1Password: only a reference the user typed, whole, is one.
    for (const [k, v] of Object.entries(headers)) {
      if (/op:\/\//i.test(v) && !Object.values(typed).includes(referenceIn(v)?.ref ?? "") && !Object.values(typed).includes(v)) throw new PluginRefused(`「${s.name}」的 header ${clean(k, 64)} 自己寫了 1Password 的位置，不是你填的，Atrium 不接受`);
    }
    return { url: fill(s.url, values), headers };
  }

  /**
   * Add what was ticked of an entry as previewed: read again (the same commit), refused if it reads
   * otherwise than the preview (`digest`). Each server named becomes a remote connection with what
   * the user typed for its variables; each skill ticked is given back for the hub to keep as the
   * user's (a name no skill has: `taken`). All or nothing: refused before anything is made, and a
   * server that cannot be added takes back the others.
   */
  async add(input: { from?: MarketFrom; digest?: string; servers?: unknown; skills?: unknown; fields?: Record<string, unknown>; taken?: string[] }): Promise<{ connections: string[]; skills: MarketSkill[] }> {
    if (!input.from || typeof input.from !== "object") throw new PluginRefused("要說明從哪裡加入（GitHub 網址或資料夾）");
    const { preview, sha } = await this.#readAgain(input.from);
    if (digestOf(preview) !== String(input.digest ?? "")) throw new PluginRefused("預覽之後內容變了，請重新預覽再加入");
    const names = Array.isArray(input.servers) ? [...new Set(input.servers.map(String))] : [];
    const picks = skillPicks(input.skills);
    if (!names.length && !picks.length) throw new PluginRefused("請至少勾選一個要加入的遠端 MCP 或 skill");
    const chosen: RemotePlan[] = names.map((n) => preview.servers.find((s) => s.name === n) ?? (() => { throw new PluginRefused(`這裡沒有「${clean(n, 64)}」這個遠端 MCP`); })());
    const typed = typedOf(input.fields);
    const plans = chosen.map((s) => ({ server: s, ...this.#filled(s, typed) }));

    const used = new Set(input.taken ?? []), skills: MarketSkill[] = [];
    for (const pick of picks) {
      const s = preview.skills.find((x) => x.path === pick.path);
      if (!s) throw new PluginRefused(`這裡沒有「${clean(pick.path, 120)}」這個 skill`);
      if (!s.usable) throw new PluginRefused(`skill「${s.name}」不能加入：${s.why ?? ""}`);
      if (!SKILL_NAME.test(pick.name)) throw new PluginRefused(`skill 名稱「${clean(pick.name, 60)}」只能用小寫英文、數字和 -，最多 40 字`);
      if (used.has(pick.name)) throw new PluginRefused(`已經有叫「${pick.name}」的 skill，請改名再加入（不會覆蓋原本的）`);
      used.add(pick.name);
      skills.push({ name: pick.name, description: s.description, body: s.body, from: { name: preview.displayName || preview.name, sha, path: s.path, url: skillUrl(input.from, sha, s.path) } });
    }

    const made: string[] = [];
    const taken = (n: string) => this.#connections.list.some((c) => c.name === n);
    try {
      for (const p of plans) {
        made.push(await this.#connections.addRemote({
          name: connectionName(preview.name, p.server.name, taken),
          url: p.url, transport: p.server.transport, headers: p.headers,
          ...(p.server.oauth ? { oauth: p.server.oauth } : {}),
        }));
      }
    } catch (err) {
      for (const id of made) { try { this.#connections.remove(id); } catch {} }
      throw err;
    }
    this.#log(`[market ${preview.name}] added at ${sha.slice(0, 12)}: ${[...made.map((id) => `connection ${id}`), ...skills.map((k) => `skill ${k.name}`)].join(", ")}`);
    return { connections: made, skills };
  }
}
