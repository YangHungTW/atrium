// Plugins added to the office: where each came from (a GitHub repository pinned to a commit, or a
// folder on this Mac), and the remote connections it made. Adding reads the plugin again at the
// same commit and refuses what is not what the user previewed; each server ticked becomes a
// remote connection (addRemote), open to no office with every tool closed. What the user types
// for a server's variables goes into that connection (its headers are kept with what signs it
// in); the plugin's own record keeps no value the user typed.
//
// A newer version is only looked for (check) and said how it differs; nothing changes until the
// user updates on this Mac. Updating closes every tool of a connection whose address, headers or
// sign-in changed and asks for its values or sign-in again; a server the plugin no longer has is
// disconnected, not removed. A plugin added at a commit SHA (not a branch or tag) is locked.
//
// Each skill ticked is kept in the plugin's record (its SKILL.md text, the commit it was read at,
// its path), under a name no other skill has: a skill is never replaced. An office is given a
// plugin's skills when the plugin's connection is open to it (a plugin of skills alone: when the
// office is ticked on its card); agents are told they are a third party's text. An update takes a
// changed skill only when ticked; removing a plugin takes its skills and its connections with it.
import { referenceIn } from "./onepassword.ts";
import { createHash, randomBytes } from "node:crypto";
import { SHA, readGithubPlugin, githubPlace } from "./github.ts";
import { PluginRefused, SKILL_NAME, clean, type PluginPreview, type PluginSkill, type PluginVariable, type RemotePlan } from "./plugin.ts";
import { previewFolder } from "./plugin-folder.ts";
import type { SafeFetch } from "./safe-net.ts";

export type PluginSource =
  | { kind: "github"; owner: string; repo: string; ref: string; subdir: string }
  | { kind: "folder"; path: string };

/** What a server of the plugin was, as the plugin wrote it (variables as `${name}`, never a value typed). */
export interface ServerPlan {
  url: string;
  transport: "http" | "sse";
  headers: Record<string, string>;
  variables: string[];
  oauth?: { scopes?: string[] };
}

export interface InstalledServer {
  name: string;
  connectionId: string;
  plan?: ServerPlan;
  /** When an update found the plugin no longer has it: its connection was disconnected. */
  removed?: number;
}

/** A skill added from a plugin: its text as it was at `sha`, under the name it has in the office. */
export interface InstalledSkill {
  /** Its name in the office: the plugin's own, or the one the user gave it instead. */
  name: string;
  /** What the plugin calls it. */
  origName: string;
  /** skills/<dir>/SKILL.md in the plugin. */
  path: string;
  /** The commit (or a folder's digest) its text was read at: an update not taken for it keeps the old. */
  sha: string;
  description: string;
  body: string;
  addedAt: number;
}

/** A plugin's skill as agents and the skills page are given it: a third party's text, and where it came from. */
export interface PluginSkillView {
  name: string;
  description: string;
  body: string;
  from: { plugin: string; pluginName: string; sha: string; path: string; url: string };
}

export interface InstalledPlugin {
  id: string;
  source: PluginSource;
  /** The commit it was read at (GitHub), or the digest of what was read (a folder). */
  sha: string;
  name: string;
  displayName: string;
  servers: InstalledServer[];
  /** Every remote server the plugin had at `sha`, ticked or not: what an update adds is told from it. */
  offered?: string[];
  /** The skills added from it. */
  skills?: InstalledSkill[];
  /** Every skill the plugin had at `sha` (its path), ticked or not. */
  offeredSkills?: string[];
  /**
   * Who may use its skills when it has no connection (a plugin of skills alone): these offices,
   * as ticked on its card; none at first. A plugin with connections goes by them instead.
   */
  offices?: string[];
  addedAt: number;
  checkedAt?: number;
  latestSha?: string;
}

/** How a newer version differs from the one added. Header values are not shown: only their names. */
export interface PluginDiff {
  /** Servers it has now and did not have. Not added by an update: added from the plugin's preview. */
  added: string[];
  /** Servers it no longer has: an update disconnects their connections. */
  removed: string[];
  changed: {
    server: string;
    url?: { from: string; to: string };
    transport?: { from: string; to: string };
    headers?: { added: string[]; removed: string[]; changed: string[] };
    /** OAuth scopes asked for now and not before. */
    scopes?: string[];
    signIn?: "oauth-added" | "oauth-removed";
    /** Values to fill in now and not before. */
    variables?: string[];
  }[];
  /**
   * Its skills: new to it (`added`, by path), gone from it (`removed`, by name in the office) and
   * changed (`changed`, by name). Only when there is one of them.
   */
  skills?: { added: string[]; removed: string[]; changed: string[] };
}

export interface PluginCheck {
  id: string;
  sha: string;
  /** Added at a commit SHA: it stays there, nothing is looked for. */
  locked: boolean;
  upToDate: boolean;
  latestSha: string;
  checkedAt: number;
  diff?: PluginDiff;
  /** What each changed server asks to be filled in when updating: the values it had are not carried to what changed. */
  fill?: { server: string; variables: PluginVariable[] }[];
  /** The newer text of each skill added or changed, for the user to read before taking it. */
  skills?: PluginSkill[];
}

/** What a plugin is added from: a GitHub URL with the commit its preview was read at, or a folder on this Mac. */
export type PluginFrom = { github: string; sha: string } | { folder: string };

/** What adding and updating need of the connections. */
export interface RemoteMaker {
  addRemote(input: { name: string; url: string; transport: "http" | "sse"; headers?: Record<string, string>; oauth?: { scopes?: string[] }; plugin?: { id: string; server: string } }): Promise<string>;
  replan(id: string, input: { url: string; transport: "http" | "sse"; headers?: Record<string, string>; oauth?: { scopes?: string[] } }): Promise<unknown>;
  disconnect(id: string): unknown;
  remove(ref: string): unknown;
  /** The connections open to an office now (enabled, a tool open): whose plugin's skills it is given. */
  for?(officeId: string): { remote?: { plugin?: { id: string } } }[];
}

interface Store {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

/** A preview's fingerprint: the page sends it back, and adding refuses what reads otherwise now. */
export function digestOf(preview: PluginPreview): string {
  return createHash("sha256").update(JSON.stringify(preview)).digest("hex");
}

/** Added from GitHub at a commit SHA (not a branch or tag): locked there. */
const lockedAt = (p: InstalledPlugin) => p.source.kind === "github" && SHA.test(p.source.ref.toLowerCase());

/** A connection's name for a server of a plugin: lowercase, digits and dashes, at most 40. */
function connectionName(plugin: string, server: string, taken: (n: string) => boolean): string {
  const base = `${plugin}-${server}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/, "") || "plugin";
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

const planOf = (s: RemotePlan): ServerPlan => ({ url: s.url, transport: s.transport, headers: { ...s.headers }, variables: s.variables.map((v) => v.name), ...(s.oauth ? { oauth: s.oauth } : {}) });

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

/** How a server changed from `was` to `now`, or undefined when it did not. */
function changeOf(server: string, was: ServerPlan, now: ServerPlan): PluginDiff["changed"][number] | undefined {
  const c: PluginDiff["changed"][number] = { server };
  if (was.url !== now.url) c.url = { from: was.url, to: now.url };
  if (was.transport !== now.transport) c.transport = { from: was.transport, to: now.transport };
  const names = (h: Record<string, string>) => new Map(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
  const a = names(was.headers), b = names(now.headers);
  const headers = { added: [...b.keys()].filter((k) => !a.has(k)), removed: [...a.keys()].filter((k) => !b.has(k)), changed: [...b.keys()].filter((k) => a.has(k) && a.get(k) !== b.get(k)) };
  if (headers.added.length || headers.removed.length || headers.changed.length) c.headers = headers;
  if (!was.oauth && now.oauth) c.signIn = "oauth-added";
  if (was.oauth && !now.oauth) c.signIn = "oauth-removed";
  const scopes = (now.oauth?.scopes ?? []).filter((x) => !(was.oauth?.scopes ?? []).includes(x));
  if (now.oauth && scopes.length) c.scopes = scopes;
  const variables = now.variables.filter((v) => !was.variables.includes(v));
  if (variables.length) c.variables = variables;
  return Object.keys(c).length > 1 ? c : undefined;
}

/** The skills ticked to add, as the page sends them: each by its path in the plugin and the name it is to have. */
function skillPicks(given: unknown): { path: string; name: string }[] {
  if (given === undefined) return [];
  if (!Array.isArray(given)) throw new PluginRefused("skills 要是勾選的清單");
  return given.map((x) => ({ path: String(x?.path ?? ""), name: String(x?.name ?? "").trim() }));
}

/** Where a skill's SKILL.md is, for the user to open: on GitHub at its commit, or in the folder. */
function skillUrl(p: InstalledPlugin, s: InstalledSkill): string {
  if (p.source.kind === "folder") return `${p.source.path.replace(/\/+$/, "")}/${s.path}`;
  const { owner, repo, subdir } = p.source;
  return `https://github.com/${owner}/${repo}/blob/${s.sha}/${[subdir, s.path].filter(Boolean).map((x) => x.split("/").map(encodeURIComponent).join("/")).join("/")}`;
}

/** It has a connection still (a server not removed by an update): its skills go where those go. */
const connected = (p: InstalledPlugin) => p.servers.some((s) => !s.removed);

export class Plugins {
  #store: Store;
  #connections: RemoteMaker;
  #fetch?: SafeFetch;
  #taken: (name: string) => boolean;
  #log: (line: string) => void;
  #signOut?: (connectionId: string) => Promise<unknown>;

  /** `log`: the hub's log (never given a value the user typed). `signOut`: a connection's OAuth sign-in forgotten, for it to be signed in to again. */
  constructor(opts: { store: Store; connections: RemoteMaker & { list: { name: string }[] }; fetch?: SafeFetch; log?: (line: string) => void; signOut?: (connectionId: string) => Promise<unknown> }) {
    this.#store = opts.store;
    this.#connections = opts.connections;
    this.#fetch = opts.fetch;
    this.#log = opts.log ?? console.error;
    this.#signOut = opts.signOut;
    this.#taken = (name) => opts.connections.list.some((c) => c.name === name);
  }

  get list(): InstalledPlugin[] {
    const kept = this.#store.get("plugins");
    return Array.isArray(kept) ? (kept as InstalledPlugin[]) : [];
  }

  #find(id: string): InstalledPlugin {
    const p = this.list.find((x) => x.id === String(id ?? ""));
    if (!p) throw new PluginRefused("找不到這個 plugin");
    return p;
  }

  #keep(p: InstalledPlugin): void {
    this.#store.set("plugins", this.list.map((x) => (x.id === p.id ? p : x)));
  }

  /** A GitHub URL read for its preview at the commit its ref points to now, with the fingerprint adding checks. */
  async githubPreview(url: string) {
    const got = await readGithubPlugin(url, { fetch: this.#fetch });
    return "preview" in got ? { ...got, digest: digestOf(got.preview) } : got;
  }

  /** A GitHub plugin read at a commit: the one given, and nothing else. */
  async #readAt(source: Extract<PluginSource, { kind: "github" }>, sha: string): Promise<PluginPreview> {
    const pinned = `https://github.com/${source.owner}/${source.repo}/tree/${sha}${source.subdir ? `/${source.subdir}` : ""}`;
    const got = await readGithubPlugin(pinned, { fetch: this.#fetch });
    if (!("preview" in got)) throw new PluginRefused("這個資料夾是 plugin 清單（marketplace），請先挑一個 plugin");
    if (got.sha !== sha) throw new PluginRefused("GitHub 給的 commit 和預覽時的不一樣，請重新預覽");
    return got.preview;
  }

  /** The plugin read again where it was previewed: the same commit, or the same folder. */
  async #readAgain(from: PluginFrom): Promise<{ preview: PluginPreview; source: PluginSource; sha: string }> {
    if ("folder" in from) {
      const preview = previewFolder(String(from.folder ?? ""));
      return { preview, source: { kind: "folder", path: String(from.folder) }, sha: digestOf(preview) };
    }
    const sha = String(from.sha ?? "").toLowerCase();
    if (!SHA.test(sha)) throw new PluginRefused("缺少預覽時的 commit SHA，請重新預覽");
    const place = githubPlace(String(from.github ?? ""));
    const source = { kind: "github" as const, owner: place.owner, repo: place.repo, ref: place.ref ?? "HEAD", subdir: place.subdir };
    return { preview: await this.#readAt(source, sha), source, sha };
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
    // A plugin may not ask for what is in the user's 1Password: only a reference the user typed, whole, is one.
    for (const [k, v] of Object.entries(headers)) {
      if (/op:\/\//i.test(v) && !Object.values(typed).includes(referenceIn(v)?.ref ?? "") && !Object.values(typed).includes(v)) throw new PluginRefused(`「${s.name}」的 header ${clean(k, 64)} 自己寫了 1Password 的位置，不是你填的，Atrium 不接受`);
    }
    return { url: fill(s.url, values), headers };
  }

  /**
   * Add a plugin as previewed: read again (the same commit), refused if it reads otherwise than
   * the preview (`digest`); each server named becomes a remote connection with what the user
   * typed for its variables. All or nothing: a server that cannot be added takes back the others.
   */
  async add(input: { from?: PluginFrom; digest?: string; servers?: unknown; skills?: unknown; fields?: Record<string, unknown>; taken?: string[] }): Promise<InstalledPlugin> {
    if (!input.from || typeof input.from !== "object") throw new PluginRefused("要說明從哪裡加入（GitHub 網址或資料夾）");
    const { preview, source, sha } = await this.#readAgain(input.from);
    if (digestOf(preview) !== String(input.digest ?? "")) throw new PluginRefused("預覽之後這個 plugin 的內容變了，請重新預覽再加入");
    const same = (s: PluginSource) => JSON.stringify(s.kind === "github" ? [s.owner, s.repo, s.subdir] : [s.path]);
    if (this.list.some((p) => same(p.source) === same(source))) throw new PluginRefused(`「${preview.displayName}」已經加入過了`);

    const names = Array.isArray(input.servers) ? [...new Set(input.servers.map(String))] : [];
    const picks = skillPicks(input.skills);
    if (!names.length && !picks.length) throw new PluginRefused("請至少勾選一個要加入的遠端 MCP 或 skill");
    const chosen: RemotePlan[] = names.map((n) => preview.servers.find((s) => s.name === n) ?? (() => { throw new PluginRefused(`這個 plugin 沒有「${clean(n, 64)}」這個遠端 MCP`); })());
    const typed = typedOf(input.fields);
    const plans = chosen.map((s) => ({ server: s, ...this.#filled(s, typed) }));
    const skills = this.#skillsTaken(preview, picks, sha, input.taken ?? []);

    const id = randomBytes(4).toString("hex");
    const made: InstalledServer[] = [];
    try {
      for (const p of plans) {
        const connectionId = await this.#connections.addRemote({
          name: connectionName(preview.name, p.server.name, this.#taken),
          url: p.url, transport: p.server.transport, headers: p.headers,
          ...(p.server.oauth ? { oauth: p.server.oauth } : {}),
          plugin: { id, server: p.server.name },
        });
        made.push({ name: p.server.name, connectionId, plan: planOf(p.server) });
      }
    } catch (err) {
      for (const m of made) { try { this.#connections.remove(m.connectionId); } catch {} }
      throw err;
    }
    const record: InstalledPlugin = {
      id, source, sha, name: preview.name, displayName: preview.displayName, servers: made, offered: preview.servers.map((s) => s.name),
      ...(skills.length ? { skills } : {}), offeredSkills: preview.skills.map((s) => s.path), addedAt: Date.now(),
    };
    this.#store.set("plugins", [...this.list, record]);
    this.#log(`[plugin ${preview.name}] added at ${sha.slice(0, 12)}: ${[...made.map((m) => `${m.name} (connection ${m.connectionId})`), ...skills.map((k) => `skill ${k.name}`)].join(", ")}`);
    return record;
  }

  /** Every skill name a plugin added has in the office. */
  get skillNames(): string[] {
    return this.list.flatMap((p) => (p.skills ?? []).map((k) => k.name));
  }

  /**
   * The skills ticked, as they will be kept: each one the preview has and can use, under a name
   * the office takes and nobody has (`taken`: the hub's own skills; those of every plugin too).
   * Refused as a whole, before anything is made: a skill is never replaced.
   */
  #skillsTaken(preview: PluginPreview, picks: { path: string; name: string }[], sha: string, taken: string[], also: string[] = this.skillNames): InstalledSkill[] {
    const used = new Set([...taken, ...also]), at = Date.now(), out: InstalledSkill[] = [];
    for (const pick of picks) {
      const s = preview.skills.find((x) => x.path === pick.path);
      if (!s) throw new PluginRefused(`這個 plugin 沒有「${clean(pick.path, 120)}」這個 skill`);
      if (!s.usable) throw new PluginRefused(`skill「${s.name}」不能加入：${s.why ?? ""}`);
      if (!SKILL_NAME.test(pick.name)) throw new PluginRefused(`skill 名稱「${clean(pick.name, 60)}」只能用小寫英文、數字和 -，最多 40 字`);
      if (used.has(pick.name)) throw new PluginRefused(`已經有叫「${pick.name}」的 skill，請改名再加入（不會覆蓋原本的）`);
      used.add(pick.name);
      out.push({ name: pick.name, origName: s.name, path: s.path, sha, description: s.description, body: s.body, addedAt: at });
    }
    return out;
  }

  /** The skills of the plugins `officeId` may use (all of them, with none given): a third party's text, with where it came from. */
  skills(officeId?: string): PluginSkillView[] {
    const open = officeId === undefined ? undefined : new Set((this.#connections.for?.(officeId) ?? []).map((c) => c.remote?.plugin?.id).filter(Boolean));
    return this.list.flatMap((p) => {
      if (open && !(connected(p) ? open.has(p.id) : (p.offices ?? []).includes(officeId!))) return [];
      return (p.skills ?? []).map((k) => ({ name: k.name, description: k.description, body: k.body, from: { plugin: p.id, pluginName: p.displayName || p.name, sha: k.sha, path: k.path, url: skillUrl(p, k) } }));
    });
  }

  /** The offices a plugin of skills alone opens them to, as ticked on its card. One with connections goes by them. */
  setOffices(id: string, offices: unknown): InstalledPlugin {
    const p = this.#find(id);
    if (connected(p)) throw new PluginRefused("這個 plugin 有連線：它的 skill 開放給能用那些連線的 office，請在連線上設定");
    if (!Array.isArray(offices)) throw new PluginRefused("offices 要是 office 的清單");
    const plugin = { ...p, offices: [...new Set(offices.map(String))] };
    this.#keep(plugin);
    return plugin;
  }

  /** Take a plugin away: its record, its skills, and the connections it made (an OAuth sign-in revoked with each). */
  async remove(id: string): Promise<InstalledPlugin> {
    const p = this.#find(id);
    for (const s of p.servers) {
      try { await this.#connections.remove(s.connectionId); } catch (err: any) { this.#log(`[plugin ${p.name}] connection ${s.connectionId}: ${String(err?.message ?? err).slice(0, 200)}`); }
    }
    this.#store.set("plugins", this.list.filter((x) => x.id !== p.id));
    this.#log(`[plugin ${p.name}] removed, with ${p.servers.length} connection(s) and ${(p.skills ?? []).length} skill(s)`);
    return p;
  }

  /** What each server of the plugin was at its commit: kept when it was added, read again at that commit otherwise. */
  async #plansOf(p: InstalledPlugin): Promise<{ plans: Map<string, ServerPlan>; offered: string[] }> {
    const kept = p.servers.filter((s) => !s.removed);
    if (kept.every((s) => s.plan) && p.offered) return { plans: new Map(kept.map((s) => [s.name, s.plan!])), offered: p.offered };
    if (p.source.kind !== "github") throw new PluginRefused("這個 plugin 加入時沒有記下它的內容，無法比較；請移除後重新加入");
    const was = await this.#readAt(p.source, p.sha);
    return { plans: new Map(was.servers.map((s) => [s.name, planOf(s)])), offered: was.servers.map((s) => s.name) };
  }

  /** How `now` differs from what the plugin was when it was added (or last updated). */
  async #diff(p: InstalledPlugin, now: PluginPreview): Promise<PluginDiff> {
    const { plans, offered } = await this.#plansOf(p);
    const kept = p.servers.filter((s) => !s.removed);
    const has = new Set(now.servers.map((s) => s.name));
    const skills = this.#skillDiff(p, now);
    return {
      ...(skills ? { skills } : {}),
      added: now.servers.map((s) => s.name).filter((n) => !offered.includes(n) && !kept.some((s) => s.name === n)),
      removed: kept.map((s) => s.name).filter((n) => !has.has(n)),
      changed: kept.flatMap((s) => {
        const was = plans.get(s.name), is = now.servers.find((x) => x.name === s.name);
        const c = was && is ? changeOf(s.name, was, planOf(is)) : undefined;
        return c ? [c] : [];
      }),
    };
  }

  /**
   * How its skills differ: one the plugin did not have (by path), one it has no more (by name), and
   * one whose text or description changed (by name). One it has now and cannot be used is left as it was.
   */
  #skillDiff(p: InstalledPlugin, now: PluginPreview): PluginDiff["skills"] {
    const mine = p.skills ?? [], had = new Set([...(p.offeredSkills ?? []), ...mine.map((k) => k.path)]);
    const at = (path: string) => now.skills.find((s) => s.path === path);
    const d = {
      added: now.skills.filter((s) => s.usable && !had.has(s.path)).map((s) => s.path),
      removed: mine.filter((k) => !at(k.path)).map((k) => k.name),
      changed: mine.filter((k) => { const s = at(k.path); return s?.usable && (s.body !== k.body || s.description !== k.description); }).map((k) => k.name),
    };
    return d.added.length || d.removed.length || d.changed.length ? d : undefined;
  }

  /** Where the plugin is now: the commit its ref points to (GitHub), or what the folder reads. */
  async #latest(p: InstalledPlugin): Promise<{ sha: string; preview: PluginPreview }> {
    if (p.source.kind === "folder") {
      const preview = previewFolder(p.source.path);
      return { sha: digestOf(preview), preview };
    }
    const s = p.source;
    const at = s.ref === "HEAD" && !s.subdir ? "" : `/tree/${s.ref}${s.subdir ? `/${s.subdir}` : ""}`;
    const got = await readGithubPlugin(`https://github.com/${s.owner}/${s.repo}${at}`, { fetch: this.#fetch });
    if (!("preview" in got)) throw new PluginRefused("這個位置現在是 plugin 清單（marketplace），不是單一 plugin");
    return { sha: got.sha, preview: got.preview };
  }

  /**
   * Look for a newer version and say how it differs. Nothing changes but when it was looked
   * (checkedAt) and what was found (latestSha): the plugin stays at its commit until updated.
   */
  async check(id: string): Promise<PluginCheck> {
    const p = this.#find(id);
    const checkedAt = Date.now();
    if (lockedAt(p)) {
      this.#keep({ ...p, checkedAt, latestSha: p.sha });
      return { id: p.id, sha: p.sha, locked: true, upToDate: true, latestSha: p.sha, checkedAt };
    }
    const latest = await this.#latest(p);
    this.#keep({ ...this.#find(id), checkedAt, latestSha: latest.sha });
    if (latest.sha === p.sha) return { id: p.id, sha: p.sha, locked: false, upToDate: true, latestSha: latest.sha, checkedAt };
    const diff = await this.#diff(p, latest.preview);
    const fill = diff.changed.map((c) => ({ server: c.server, variables: latest.preview.servers.find((s) => s.name === c.server)?.variables ?? [] })).filter((f) => f.variables.length);
    const paths = new Set([...(diff.skills?.added ?? []), ...(p.skills ?? []).filter((k) => diff.skills?.changed.includes(k.name)).map((k) => k.path)]);
    const skills = latest.preview.skills.filter((s) => paths.has(s.path));
    return { id: p.id, sha: p.sha, locked: false, upToDate: false, latestSha: latest.sha, checkedAt, diff, fill, ...(skills.length ? { skills } : {}) };
  }

  /**
   * Update to `sha` (what check found), as the user pressed on this Mac. A connection whose
   * address, headers or sign-in changed has every tool closed again and is given only the values
   * typed now (`fields`): what is not given, it asks for again; one signed in with OAuth signs in
   * again. A server the plugin no longer has is disconnected, not removed; one new to the plugin
   * is not added here.
   */
  async update(input: { id?: unknown; sha?: unknown; fields?: Record<string, unknown>; skills?: { accept?: unknown; add?: unknown }; taken?: string[] }): Promise<{ plugin: InstalledPlugin; diff: PluginDiff; again: { server: string; connectionId: string; fill: string[]; signIn: boolean }[] }> {
    const p = this.#find(String(input.id ?? ""));
    const sha = String(input.sha ?? "").toLowerCase();
    if (lockedAt(p)) throw new PluginRefused("這個 plugin 已鎖定在一個 commit，不會更新");
    if (!sha) throw new PluginRefused("缺少要更新到的版本，請先檢查新版本");
    if (sha === p.sha) throw new PluginRefused("已經是這個版本了");
    let now: PluginPreview;
    if (p.source.kind === "github") {
      if (!SHA.test(sha)) throw new PluginRefused("要更新到的版本不是 commit SHA，請重新檢查");
      now = await this.#readAt(p.source, sha);
    } else {
      now = previewFolder(p.source.path);
      if (digestOf(now) !== sha) throw new PluginRefused("檢查之後資料夾的內容又變了，請重新檢查");
    }
    const diff = await this.#diff(p, now);
    const typed = typedOf(input.fields);
    // Skills: a changed one taken only when ticked (the old text and commit stay otherwise), one
    // new to the plugin added only when ticked, one gone from it removed with the update.
    const accept = new Set(Array.isArray(input.skills?.accept) ? input.skills.accept.map(String) : []);
    for (const name of accept) if (!diff.skills?.changed.includes(name)) throw new PluginRefused(`skill「${clean(name, 60)}」這次沒有變動，不能更新`);
    const picks = skillPicks(input.skills?.add);
    for (const x of picks) if (!diff.skills?.added.includes(x.path)) throw new PluginRefused(`「${clean(x.path, 120)}」不是這次新增的 skill`);
    const others = this.list.filter((x) => x.id !== p.id).flatMap((x) => (x.skills ?? []).map((k) => k.name));
    const kept = (p.skills ?? []).filter((k) => !diff.skills?.removed.includes(k.name));
    const added = this.#skillsTaken(now, picks, sha, input.taken ?? [], [...others, ...kept.map((k) => k.name)]);
    // Everything is checked before anything is changed.
    const plans = diff.changed.map((c) => {
      const server = now.servers.find((s) => s.name === c.server)!;
      const entry = p.servers.find((s) => s.name === c.server && !s.removed)!;
      return { server, entry, ...this.#filled(server, typed, new Set(varsIn(server.url))) };
    });
    const again: { server: string; connectionId: string; fill: string[]; signIn: boolean }[] = [];
    for (const x of plans) {
      await this.#connections.replan(x.entry.connectionId, { url: x.url, transport: x.server.transport, headers: x.headers, ...(x.server.oauth ? { oauth: x.server.oauth } : {}) });
      const signIn = Boolean(x.server.oauth);
      if (signIn) await this.#signOut?.(x.entry.connectionId).catch(() => {});
      const missing = Object.entries(x.server.headers).filter(([k]) => !(k in x.headers)).flatMap(([, v]) => varsIn(v));
      again.push({ server: x.server.name, connectionId: x.entry.connectionId, fill: [...new Set(missing)], signIn });
    }
    const at = Date.now();
    for (const name of diff.removed) this.#connections.disconnect(p.servers.find((s) => s.name === name && !s.removed)!.connectionId);
    const servers = p.servers.map((s) => {
      if (s.removed) return s;
      if (diff.removed.includes(s.name)) return { ...s, removed: at };
      const is = now.servers.find((x) => x.name === s.name);
      return is ? { ...s, plan: planOf(is) } : s;
    });
    const skills = [
      ...kept.map((k) => {
        const s = accept.has(k.name) ? now.skills.find((x) => x.path === k.path) : undefined;
        return s ? { ...k, sha, description: s.description, body: s.body } : k;
      }),
      ...added,
    ];
    const plugin: InstalledPlugin = { ...this.#find(p.id), sha, servers, offered: now.servers.map((s) => s.name), skills, offeredSkills: now.skills.map((s) => s.path), displayName: now.displayName, latestSha: sha, checkedAt: at };
    this.#keep(plugin);
    this.#log(`[plugin ${p.name}] updated from ${p.sha.slice(0, 12)} to ${sha.slice(0, 12)}: ${diff.changed.length} changed (tools closed), ${diff.removed.length} disconnected` +
      (diff.skills ? `; skills: ${accept.size} taken, ${added.length} added, ${diff.skills.removed.length} removed` : ""));
    return { plugin, diff, again };
  }
}
