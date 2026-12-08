// Plugins added to the office: where each came from (a GitHub repository pinned to a commit, or a
// folder on this Mac), and the remote connections it made. Adding reads the plugin again at the
// same commit and refuses what is not what the user previewed; each server ticked becomes a
// remote connection (addRemote), open to no office with every tool closed. What the user types
// for a server's variables goes into that connection (its headers are kept with what signs it
// in); the plugin's own record keeps no value the user typed.
import { createHash, randomBytes } from "node:crypto";
import { readGithubPlugin, githubPlace } from "./github.ts";
import { PluginRefused, clean, type PluginPreview, type RemotePlan } from "./plugin.ts";
import { previewFolder } from "./plugin-folder.ts";
import type { SafeFetch } from "./safe-net.ts";

export type PluginSource =
  | { kind: "github"; owner: string; repo: string; ref: string; subdir: string }
  | { kind: "folder"; path: string };

export interface InstalledPlugin {
  id: string;
  source: PluginSource;
  /** The commit it was read at (GitHub), or the digest of what was read (a folder). */
  sha: string;
  name: string;
  displayName: string;
  servers: { name: string; connectionId: string }[];
  addedAt: number;
  checkedAt?: number;
  latestSha?: string;
}

/** What a plugin is added from: a GitHub URL with the commit its preview was read at, or a folder on this Mac. */
export type PluginFrom = { github: string; sha: string } | { folder: string };

/** What adding needs of the connections: a remote one made, and one taken away again. */
export interface RemoteMaker {
  addRemote(input: { name: string; url: string; transport: "http" | "sse"; headers?: Record<string, string>; oauth?: { scopes?: string[] }; plugin?: { id: string; server: string } }): Promise<string>;
  remove(ref: string): void;
}

interface Store {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

/** A preview's fingerprint: the page sends it back, and adding refuses what reads otherwise now. */
export function digestOf(preview: PluginPreview): string {
  return createHash("sha256").update(JSON.stringify(preview)).digest("hex");
}

const SHA = /^[0-9a-f]{40}$/;

/** A connection's name for a server of a plugin: lowercase, digits and dashes, at most 40. */
function connectionName(plugin: string, server: string, taken: (n: string) => boolean): string {
  const base = `${plugin}-${server}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/, "") || "plugin";
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}-${i}`;
    if (!taken(name)) return name;
  }
}

/** `${name}` in a url or header, with what the user typed (or the default): none left unfilled. */
function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\$\{([^}]+)\}/g, (_, name: string) => values[name]);
}

export class Plugins {
  #store: Store;
  #connections: RemoteMaker;
  #fetch?: SafeFetch;
  #taken: (name: string) => boolean;
  #log: (line: string) => void;

  /** `log`: the hub's log (never given a value the user typed). */
  constructor(opts: { store: Store; connections: RemoteMaker & { list: { name: string }[] }; fetch?: SafeFetch; log?: (line: string) => void }) {
    this.#store = opts.store;
    this.#connections = opts.connections;
    this.#fetch = opts.fetch;
    this.#log = opts.log ?? console.error;
    this.#taken = (name) => opts.connections.list.some((c) => c.name === name);
  }

  get list(): InstalledPlugin[] {
    const kept = this.#store.get("plugins");
    return Array.isArray(kept) ? (kept as InstalledPlugin[]) : [];
  }

  /** A GitHub URL read for its preview at the commit its ref points to now, with the fingerprint adding checks. */
  async githubPreview(url: string) {
    const got = await readGithubPlugin(url, { fetch: this.#fetch });
    return "preview" in got ? { ...got, digest: digestOf(got.preview) } : got;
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
    const pinned = `https://github.com/${place.owner}/${place.repo}/tree/${sha}${place.subdir ? `/${place.subdir}` : ""}`;
    const got = await readGithubPlugin(pinned, { fetch: this.#fetch });
    if (!("preview" in got)) throw new PluginRefused("這個資料夾是 plugin 清單（marketplace），請先挑一個 plugin");
    if (got.sha !== sha) throw new PluginRefused("GitHub 給的 commit 和預覽時的不一樣，請重新預覽");
    return { preview: got.preview, source: { kind: "github", owner: place.owner, repo: place.repo, ref: place.ref ?? "HEAD", subdir: place.subdir }, sha };
  }

  /**
   * Add a plugin as previewed: read again (the same commit), refused if it reads otherwise than
   * the preview (`digest`); each server named becomes a remote connection with what the user
   * typed for its variables. All or nothing: a server that cannot be added takes back the others.
   */
  async add(input: { from?: PluginFrom; digest?: string; servers?: unknown; fields?: Record<string, unknown> }): Promise<InstalledPlugin> {
    if (!input.from || typeof input.from !== "object") throw new PluginRefused("要說明從哪裡加入（GitHub 網址或資料夾）");
    const { preview, source, sha } = await this.#readAgain(input.from);
    if (digestOf(preview) !== String(input.digest ?? "")) throw new PluginRefused("預覽之後這個 plugin 的內容變了，請重新預覽再加入");
    const same = (s: PluginSource) => JSON.stringify(s.kind === "github" ? [s.owner, s.repo, s.subdir] : [s.path]);
    if (this.list.some((p) => same(p.source) === same(source))) throw new PluginRefused(`「${preview.displayName}」已經加入過了`);

    const names = Array.isArray(input.servers) ? [...new Set(input.servers.map(String))] : [];
    if (!names.length) throw new PluginRefused("請至少勾選一個要加入的遠端 MCP");
    const chosen: RemotePlan[] = names.map((n) => preview.servers.find((s) => s.name === n) ?? (() => { throw new PluginRefused(`這個 plugin 沒有「${clean(n, 64)}」這個遠端 MCP`); })());

    // What the user typed, by variable: a value is one line, never a placeholder of its own.
    const typed: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.fields ?? {})) {
      const value = String(v ?? "").trim();
      if (/[\r\n\0]/.test(value) || value.includes("${")) throw new PluginRefused(`「${clean(k, 64)}」的值不能有換行或 \${`);
      if (value) typed[k] = value;
    }
    const plans = chosen.map((s) => {
      const values: Record<string, string> = {};
      for (const v of s.variables) {
        const value = typed[v.name] ?? v.default;
        if (!value) throw new PluginRefused(`「${s.name}」需要填：${v.label || v.name}`);
        // A secret in the address would be shown wherever the connection is (its URL is not hidden).
        if (v.secret && s.url.includes("${" + v.name + "}")) throw new PluginRefused(`「${s.name}」把機密的值放在網址裡，Atrium 不接受`);
        values[v.name] = value;
      }
      return { server: s, url: fill(s.url, values), headers: Object.fromEntries(Object.entries(s.headers).map(([k, v]) => [k, fill(v, values)])) };
    });

    const id = randomBytes(4).toString("hex");
    const made: { name: string; connectionId: string }[] = [];
    try {
      for (const p of plans) {
        const connectionId = await this.#connections.addRemote({
          name: connectionName(preview.name, p.server.name, this.#taken),
          url: p.url, transport: p.server.transport, headers: p.headers,
          ...(p.server.oauth ? { oauth: p.server.oauth } : {}),
          plugin: { id, server: p.server.name },
        });
        made.push({ name: p.server.name, connectionId });
      }
    } catch (err) {
      for (const m of made) { try { this.#connections.remove(m.connectionId); } catch {} }
      throw err;
    }
    const record: InstalledPlugin = { id, source, sha, name: preview.name, displayName: preview.displayName, servers: made, addedAt: Date.now() };
    this.#store.set("plugins", [...this.list, record]);
    this.#log(`[plugin ${preview.name}] added at ${sha.slice(0, 12)}: ${made.map((m) => `${m.name} (connection ${m.connectionId})`).join(", ")}`);
    return record;
  }
}
