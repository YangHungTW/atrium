// Plugins in Cursor's and Claude Code's format, read without running anything: what of a plugin
// the office could use (its remote MCP servers), what it leaves out and why, and what each server
// would be given. A pure function of the plugin's files: no network, no process, no environment.
// Formats: https://github.com/cursor/plugins/blob/main/schemas/plugin.schema.json (with mcp.json
// beside it) and https://code.claude.com/docs/en/plugins-reference (with .mcp.json).
import { isIPv4, isIPv6 } from "node:net";

/** What a plugin is read from: its files' paths (relative, "/" between folders) and their text. */
export interface PluginFiles {
  paths: string[];
  /** A file's text; undefined when it cannot be read. */
  read(path: string): string | undefined;
  /** Paths that are links (symlinks, submodules): never read, only said to be left out. */
  links?: string[];
  /** A file's size in bytes where it is known before reading (a listing gives it): one too large is not read. */
  size?(path: string): number | undefined;
}

/** Something the user fills in before a server is connected: `${name}` in its url or headers. */
export interface PluginVariable {
  name: string;
  label?: string;
  description?: string;
  /** What signs in (a key, a token): typed into a password field, never shown again. */
  secret: boolean;
  default?: string;
}

/**
 * A remote MCP server the plugin describes. Its url and headers hold `${name}` for each of its
 * variables, as written (`${env:X}` and `${X:-d}` become `${X}`, the default going to the variable).
 */
export interface RemotePlan {
  name: string;
  transport: "http" | "sse";
  url: string;
  headers: Record<string, string>;
  variables: PluginVariable[];
  /** It signs in with OAuth; the plugin's own client id (registered to another app) is not kept. */
  oauth?: { scopes?: string[] };
}

export interface PluginSkip {
  /** What kind of part: mcp, manifest, rules, hooks, scripts, skills, agents, commands, link, … */
  part: string;
  name: string;
  reason: string;
  fix?: string;
}

/** What one server would be given and asks for, for the page to list before anything is added. */
export interface PluginPermission {
  server: string;
  /** Where it connects (as written: it may be a variable the user fills in). */
  host: string;
  /** The names of the headers sent to it (never their values). */
  headers: string[];
  /** The variables the user fills in. */
  fill: string[];
  signIn: "none" | "key" | "oauth";
  scopes: string[];
}

/**
 * A skill of the plugin, read from skills/<dir>/SKILL.md and nothing else: its name and
 * description (from the frontmatter, or the folder's name and the first paragraph), and its text.
 * A third party's words: data to show and to choose, never followed here.
 */
export interface PluginSkill {
  /** Its folder under skills/. */
  dir: string;
  /** skills/<dir>/SKILL.md */
  path: string;
  name: string;
  description: string;
  /** The text after the frontmatter; "" when it cannot be used. */
  body: string;
  /** How long the text is, in characters (as the hub counts a skill). */
  chars: number;
  usable: boolean;
  /** Why it cannot be used. */
  why?: string;
  /** A name the hub takes, when its own is not one (lowercase, digits and dashes, at most 40). */
  suggested?: string;
}

export interface PluginPreview {
  format: "cursor" | "claude" | "agent-plugins";
  name: string;
  displayName: string;
  version: string;
  description: string;
  homepage?: string;
  servers: RemotePlan[];
  skills: PluginSkill[];
  skipped: PluginSkip[];
  /** Fields that would change what the plugin does elsewhere, and that the office does not follow. */
  ignoredFields: string[];
  permissions: PluginPermission[];
}

/** A plugin that cannot be read at all: why, in the user's words. */
export class PluginRefused extends Error {}

export const MAX_FILE_BYTES = 100_000;
export const MAX_PATHS = 5000;
export const MAX_DEPTH = 32;
/** At most this many SKILL.md are read for one plugin; the rest are said to be left out. */
export const MAX_SKILL_FILES = 40;
/** The most a skill holds, in characters: the hub's own limit. */
export const SKILL_MAX = 20_000;
/** A skill's name in the hub. */
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The only file of a skill that is read. */
export const SKILL_FILE = /^skills\/([^/]+)\/SKILL\.md$/;

const MANIFESTS = [
  [".cursor-plugin/plugin.json", "cursor"],
  [".claude-plugin/plugin.json", "claude"],
  ["plugin.json", "agent-plugins"],
] as const;
const NO_LOCAL = "Atrium 一律不執行 plugin 帶來的本機程式";
/** Fields that only describe the plugin (shown in a listing, or not at all): not reported as ignored. */
const DESCRIBING = new Set(["$schema", "name", "displayName", "version", "description", "homepage", "author", "publisher", "repository", "license", "logo", "icon", "keywords", "category", "tags", "metadata", "documentationUrl", "supportUrl", "privacyPolicyUrl", "termsOfServiceUrl", "variables", "userConfig", "mcpServers"]);
/** The parts that are not remote MCP: where each is by default, the manifest fields that move it, and why it is left out. */
const PARTS: { part: string; at: string[]; fields: string[]; reason: string; fix?: string }[] = [
  { part: "rules", at: ["rules/"], fields: ["rules"], reason: "Cursor 的規則只在 Cursor 編輯器裡作用，Atrium 不會套用" },
  { part: "hooks", at: ["hooks/"], fields: ["hooks"], reason: `hooks 會在本機執行 plugin 的程式；${NO_LOCAL}` },
  { part: "scripts", at: ["scripts/", "bin/"], fields: [], reason: `這是 plugin 附的程式檔；${NO_LOCAL}` },
  { part: "agents", at: ["agents/"], fields: ["agents"], reason: "這一版只接 plugin 的遠端 MCP；agent 不安裝，也不會加進同事的說明" },
  { part: "commands", at: ["commands/"], fields: ["commands"], reason: "這一版只接 plugin 的遠端 MCP；command 不安裝，也不會加進同事的說明" },
  { part: "lsp", at: [".lsp.json"], fields: ["lspServers"], reason: `語言伺服器要在本機執行；${NO_LOCAL}` },
  { part: "editor", at: ["output-styles/", "workflows/", "themes/", "monitors/"], fields: ["outputStyles", "workflows", "experimental"], reason: "這是 Claude Code 編輯器自己的元件，Atrium 不使用" },
];

/** `${X}`, `${X:-default}`, `${env:X}`, `${user_config.X}`. */
const PLACEHOLDER = /\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*)(?::-([^}]*))?\}/g;
/** Variables that are folders on the computer a plugin runs on: they mean a local program, not a remote server. */
const LOCAL_VARS = /^(CLAUDE_PLUGIN_ROOT|CLAUDE_PLUGIN_DATA|CLAUDE_PROJECT_DIR|CURSOR_[A-Z_]*|PWD|HOME_DIR)$/;
const SECRET_NAME = /key|token|secret|passw|pwd|credential|cookie|auth/i;
const SECRET_HEADER = /authorization|cookie|key|token|secret|auth/i;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** Headers the office's own HTTP client sets: a plugin does not choose them. */
const OWN_HEADERS = new Set(["host", "content-length", "transfer-encoding", "connection", "upgrade", "te", "trailer", "keep-alive", "proxy-authorization", "mcp-session-id", "mcp-protocol-version"]);

/** A name or a line of text from a plugin, without what could make it look like something else on a screen or a terminal. */
export function clean(text: unknown, max = 200): string {
  if (typeof text !== "string") return "";
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/[؜‎‏‪-‮⁦-⁩]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** How deep a JSON text nests, read without parsing it (a deep one is refused before JSON.parse sees it). */
function depthOf(text: string): number {
  let depth = 0, most = 0, inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{" || c === "[") most = Math.max(most, ++depth);
    else if (c === "}" || c === "]") depth--;
  }
  return most;
}

/** A file's JSON, or why it cannot be used. */
function readJson(files: PluginFiles, path: string, links: Set<string>): { doc: unknown } | { why: string } {
  if (links.has(path)) return { why: "這是符號連結或子模組，不跟隨也不讀" };
  const known = files.size?.(path);
  if (known !== undefined && known > MAX_FILE_BYTES) return { why: `檔案太大（${Math.ceil(known / 1000)} KB，上限 100 KB）` };
  const text = files.read(path);
  if (text === undefined) return { why: "找不到這個檔案，或讀不到" };
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_FILE_BYTES) return { why: `檔案太大（${Math.ceil(bytes / 1000)} KB，上限 100 KB）` };
  if (depthOf(text) > MAX_DEPTH) return { why: `JSON 巢狀太深（上限 ${MAX_DEPTH} 層）` };
  try { return { doc: JSON.parse(text) }; } catch { return { why: "不是正確的 JSON" }; }
}

const isRecord = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x);

/** Why a path in the plugin is not one to read: absolute, out of the plugin's folder, or odd. */
function pathProblem(path: string): string | undefined {
  if (/^([A-Za-z]:)?[\\/]/.test(path) || path.startsWith("~")) return "不能用絕對路徑";
  if (path.split(/[\\/]/).includes("..")) return "路徑不能含 ..（不能跑到 plugin 資料夾外面）";
  if (/[\u0000-\u001f\\]/.test(path)) return "路徑含有控制字元或反斜線";
  return undefined;
}

function ipv4Private(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19));
}

/** An IPv6 address as its 8 groups. */
function groups6(ip: string): number[] {
  let text = ip;
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4[1].split(".").map(Number);
    text = text.slice(0, -v4[1].length) + ((a << 8) | b).toString(16) + ":" + ((c << 8) | d).toString(16);
  }
  const [head, tail] = text.split("::");
  const h = head ? head.split(":") : [], t = tail !== undefined && tail ? tail.split(":") : [];
  const fill = tail === undefined ? [] : Array(8 - h.length - t.length).fill("0");
  return [...h, ...fill, ...t].map((g) => parseInt(g, 16));
}

function ipv6Private(ip: string): boolean {
  const g = groups6(ip);
  const v4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  if (g.slice(0, 7).every((x) => x === 0)) return true; // ::, ::1
  if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00) return true;
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return ipv4Private(v4(g[6], g[7])); // mapped, compatible
  if (g[0] === 0x64 && g[1] === 0xff9b) return ipv4Private(v4(g[6], g[7])); // NAT64
  if (g[0] === 0x2002) return ipv4Private(v4(g[1], g[2])); // 6to4
  return false;
}

/** Why a host may not be connected to: on this computer or the local network. */
function hostProblem(hostname: string): string | undefined {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const bare = host.replace(/^\[|\]$/g, "");
  if (isIPv4(bare)) return ipv4Private(bare) ? `${bare} 是本機或內網位址` : undefined;
  if (isIPv6(bare)) return ipv6Private(bare) ? `${bare} 是本機或內網位址` : undefined;
  if (!host.includes(".")) return `「${host}」不是公開的網域名稱`;
  if (/(^|\.)(localhost|local|internal|lan|intranet|home\.arpa|corp)$/.test(host)) return `「${host}」是本機或內網的名稱`;
  return undefined;
}

/** Query parameters that look like what signs in: a plugin's url must not carry one. */
const SECRET_QUERY = /token|key|secret|sig|passw|auth|session|credential/i;

function urlProblemOf(url: string, hostLater: boolean): string | undefined {
  if (!/^https:\/\//i.test(url)) return "只接受 https:// 開頭的網址";
  let u: URL;
  try { u = new URL(url); } catch { return "網址格式不對"; }
  if (u.username || u.password) return "網址裡不能帶帳號密碼";
  for (const key of u.searchParams.keys()) if (SECRET_QUERY.test(key)) return `網址的查詢參數「${clean(key, 40)}」看起來是金鑰；金鑰不能寫在網址裡`;
  return hostLater ? undefined : hostProblem(u.hostname);
}

/**
 * Why a url may not be connected to, by what it says (undefined: it may). Only a public https
 * address, with no account or key in it. Where a name actually points is not looked up here:
 * that is checked when connecting.
 */
export function staticUrlProblem(url: string): string | undefined {
  return urlProblemOf(String(url), false);
}

interface Placeholders { text: string; found: { name: string; default?: string }[]; odd: boolean }

/** A url or header with each `${…}` written as `${name}`, and the names found. Nothing is expanded. */
function placeholders(text: string): Placeholders {
  const found: Placeholders["found"] = [];
  const out = text.replace(PLACEHOLDER, (_, name: string, d: string | undefined) => {
    found.push({ name, default: d });
    return "${" + name + "}";
  });
  return { text: out, found, odd: out.replace(/\$\{[A-Za-z_][A-Za-z0-9_.]*\}/g, "").includes("${") };
}

interface Context {
  /** What the manifest says of its variables (Cursor `variables`, Claude Code `userConfig`). */
  declared: (name: string) => { label?: string; description?: string; secret?: boolean; default?: string };
  skipped: PluginSkip[];
  ignored: string[];
}

/** What a skill folder's other files are, said once per skill: none of them is fetched. */
const SKILL_EXTRAS = "只讀 SKILL.md 的文字；附帶的腳本和其他檔案不抓也不執行，skill 提到它們時可能不完整";

/**
 * Text of a plugin kept as it is written (lines, indents, Markdown), without what could make it
 * look like something else: no terminal escapes, no control characters but line breaks and tabs,
 * no marks that show text in another order than it is read.
 */
function cleanText(text: string): string {
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/[؜‎‏‪-‮⁦-⁩]/g, "");
}

const KEY_LINE = /^([A-Za-z_][A-Za-z0-9_-]*)[ \t]*:(?:[ \t]+(.*))?$/;
const indented = (line: string) => /^[ \t]/.test(line);
const blank = (line: string) => !line.trim();

/** A quoted scalar from where it opens, over the lines it takes: its value and the line after it, or why not. */
function quoted(first: string, rest: string[], at: number): { value: string; next: number } | { why: string } {
  const q = first[0];
  let text = first.slice(1), next = at;
  for (;;) {
    let out = "", i = 0;
    for (; i < text.length; i++) {
      const c = text[i];
      if (q === "'" && c === "'") { if (text[i + 1] === "'") { out += "'"; i++; continue; } break; }
      if (q === '"' && c === '"') break;
      if (q === '"' && c === "\\") {
        const e = text[++i];
        const hex = e === "u" ? text.slice(i + 1, i + 5) : e === "x" ? text.slice(i + 1, i + 3) : "";
        if (hex && /^[0-9a-fA-F]+$/.test(hex) && hex.length === (e === "u" ? 4 : 2)) { out += String.fromCharCode(parseInt(hex, 16)); i += hex.length; continue; }
        out += ({ n: "\n", t: "\t", "\\": "\\", '"': '"', "/": "/", " ": " " } as Record<string, string>)[e] ?? e ?? "";
        continue;
      }
      out += c;
    }
    if (i < text.length) {
      if (!/^\s*(#.*)?$/.test(text.slice(i + 1))) return { why: `第 ${at + 1} 行引號後面還有字` };
      return { value: out, next: next + 1 };
    }
    // Not closed on this line: a quoted scalar goes on over the lines indented under it.
    const line = rest[next + 1];
    if (line === undefined || !(indented(line) || blank(line))) return { why: `第 ${at + 1} 行的引號沒有結束` };
    next++;
    text = `${out} ${line.trim()}`.replace(/^ /, "");
    if (blank(line)) text = `${out}\n`;
  }
}

/**
 * A frontmatter's fields, read as the small part of YAML a skill uses: `key: value`, quoted
 * strings, `|` and `>` blocks, and a value on the lines indented under its key (a list or a map:
 * kept as null, not text). Anything else is said not to be understood, with its line.
 */
export function frontmatter(lines: string[]): { fields: Map<string, string | null> } | { why: string } {
  const fields = new Map<string, string | null>();
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (blank(line) || /^\s*#/.test(line)) { i++; continue; }
    const m = KEY_LINE.exec(line.trimEnd());
    if (!m || indented(line)) return { why: `第 ${i + 1} 行看不懂` };
    const key = m[1], raw = (m[2] ?? "").trim();
    if (fields.has(key)) return { why: `「${clean(key, 40)}」寫了兩次` };
    // The lines under it: indented, or a list's "- " (blank lines between them belong to it).
    const under = (from: number, list: boolean) => {
      let j = from;
      while (j < lines.length && (indented(lines[j]) || blank(lines[j]) || (list && /^- /.test(lines[j])))) j++;
      while (j > from && blank(lines[j - 1])) j--;
      return j;
    };
    if (!raw || raw.startsWith("#")) {
      const end = under(i + 1, true);
      fields.set(key, end > i + 1 ? null : "");
      i = end;
      continue;
    }
    const block = /^([|>])[+-]?[1-9]?[+-]?\s*(#.*)?$/.exec(raw);
    if (block) {
      const end = under(i + 1, false), body = lines.slice(i + 1, end);
      const indent = Math.min(...body.filter((l) => !blank(l)).map((l) => /^[ \t]*/.exec(l)![0].length));
      const text = body.map((l) => l.slice(Number.isFinite(indent) ? indent : 0));
      fields.set(key, block[1] === "|" ? text.join("\n") : text.join("\n").replace(/([^\n])\n(?=[^\n])/g, "$1 "));
      i = end;
      continue;
    }
    if (raw[0] === '"' || raw[0] === "'") {
      const q = quoted(raw, lines, i);
      if ("why" in q) return q;
      fields.set(key, q.value);
      i = q.next;
      continue;
    }
    // A plain value, to a comment; the lines indented under it go on with it.
    const end = under(i + 1, false);
    fields.set(key, [raw.replace(/\s+#.*$/, ""), ...lines.slice(i + 1, end).map((l) => l.trim())].filter(Boolean).join(" "));
    i = end;
  }
  return { fields };
}

/** The first paragraph of Markdown that is not a heading or code. */
function firstParagraph(body: string): string {
  for (const para of body.split(/\n\s*\n/)) {
    if (/^\s*(```|~~~)/.test(para)) continue;
    const text = para.split("\n").filter((l) => !/^\s*#/.test(l)).join(" ");
    if (text.trim()) return clean(text, 1000);
  }
  return "";
}

const slugOf = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "");

/** A name the hub takes for one that is not: lowercase, digits and dashes, at most 40. */
function suggestion(name: string, dir: string): { suggested?: string } {
  return SKILL_NAME.test(name) ? {} : { suggested: slugOf(name) || slugOf(dir) || "skill" };
}

/**
 * A skill from its SKILL.md: frontmatter (name, description) and text. With no frontmatter, the
 * folder's name and the first paragraph. One that cannot be used (a frontmatter not understood,
 * too large, too long, no text) says why, and is never cut to fit.
 */
export function parseSkillMd(text: string, dir: string): PluginSkill {
  const base = { dir, path: `skills/${dir}/SKILL.md`, name: clean(dir, 80), description: "", body: "", chars: 0 };
  const off = (why: string, more: Partial<PluginSkill> = {}): PluginSkill => {
    const s = { ...base, ...more, body: "" };
    return { ...s, usable: false, why, ...suggestion(s.name, dir) };
  };
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_FILE_BYTES) return off(`檔案太大（${Math.ceil(bytes / 1000)} KB，上限 100 KB）`);
  const lines = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  let fields = new Map<string, string | null>(), start = 0;
  if (lines[0].trimEnd() === "---") {
    const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l));
    if (end < 0) return off("frontmatter 沒有結尾的 ---");
    const front = frontmatter(lines.slice(1, end));
    if ("why" in front) return off(`frontmatter 看不懂：${front.why}`);
    fields = front.fields;
    start = end + 1;
  }
  for (const key of ["name", "description"]) if (fields.get(key) === null) return off(`frontmatter 的 ${key} 不是一段文字`);
  const body = cleanText(lines.slice(start).join("\n")).trim();
  const name = clean(fields.get("name") ?? "", 80) || base.name;
  const description = clean(fields.get("description") ?? "", 1000) || firstParagraph(body);
  const found = { name, description, chars: body.length };
  if (!body) return off("SKILL.md 沒有內文", found);
  if (body.length > SKILL_MAX) return off(`超過 ${SKILL_MAX} 字（${body.length} 字）`, found);
  if (!description) return off("沒有說明：frontmatter 沒有 description，內文也沒有可用的第一段", found);
  return { ...base, ...found, body, usable: true, ...suggestion(name, dir) };
}

/** The skill in skills/<dir>/: its SKILL.md read, unless it is listed as too large (then not read at all). */
function skillAt(files: PluginFiles, dir: string): PluginSkill {
  const path = `skills/${dir}/SKILL.md`, known = files.size?.(path);
  const unread = (why: string): PluginSkill => ({ ...parseSkillMd("", dir), why });
  if (known !== undefined && known > MAX_FILE_BYTES) return unread(`檔案太大（${Math.ceil(known / 1000)} KB，上限 100 KB）`);
  const text = files.read(path);
  return text === undefined ? unread("找不到這個檔案，或讀不到") : parseSkillMd(text, dir);
}

/** One server of an MCP config, as a remote plan, or left out (said in `skipped`). */
function serverOf(name: string, entry: unknown, cx: Context): RemotePlan | undefined {
  const skip = (reason: string, fix?: string) => void cx.skipped.push({ part: "mcp", name, reason, ...(fix ? { fix } : {}) });
  if (!isRecord(entry)) return skip("伺服器的設定不是物件");
  const type = typeof entry.type === "string" ? entry.type.toLowerCase() : undefined;
  if (entry.command !== undefined || type === "stdio" || (type === undefined && entry.url === undefined)) {
    return skip(`這是要在本機執行的程式（${clean(entry.command, 60) || "stdio"}）；${NO_LOCAL}`, "如果這個服務有遠端（https）版本，改用遠端版本");
  }
  if (entry.headersHelper !== undefined) return skip(`headersHelper 要在本機執行指令產生標頭；${NO_LOCAL}`);
  const transport = type === undefined || type === "http" || type === "streamable-http" ? "http" : type === "sse" ? "sse" : undefined;
  if (!transport) return skip(`不支援的傳輸方式「${clean(type, 30)}」`, "請服務改提供 http 或 sse 的網址");
  if (typeof entry.url !== "string" || !entry.url) return skip("沒有網址");

  const url = placeholders(entry.url);
  const headers: Record<string, string> = {}, secretVars = new Set<string>(), found = [...url.found];
  if (entry.headers !== undefined && !isRecord(entry.headers)) return skip("headers 不是物件");
  const seen = new Set<string>();
  for (const [key, value] of Object.entries(entry.headers ?? {})) {
    if (!HEADER_NAME.test(key) || typeof value !== "string" || /[\r\n\u0000]/.test(value)) return skip(`標頭「${clean(key, 40)}」的名稱或值不合規定`);
    if (seen.has(key.toLowerCase())) return skip(`標頭「${clean(key, 40)}」重複了`);
    if (OWN_HEADERS.has(key.toLowerCase())) return skip(`標頭「${clean(key, 40)}」由 Atrium 自己決定，plugin 不能指定`);
    seen.add(key.toLowerCase());
    const v = placeholders(value);
    if (v.odd) return skip(`標頭「${clean(key, 40)}」裡有看不懂的 \${…} 寫法`);
    headers[key] = v.text;
    found.push(...v.found);
    if (SECRET_HEADER.test(key)) for (const f of v.found) secretVars.add(f.name);
  }
  if (url.odd) return skip("網址裡有看不懂的 ${…} 寫法");
  const local = found.find((f) => LOCAL_VARS.test(f.name));
  if (local) return skip(`用到這台電腦上的資料夾（${local.name}），遠端服務用不到；這應該是本機程式的設定`);

  const whole = /^\$\{[^}]+\}$/.test(url.text);
  const hostPart = url.text.replace(/^https:\/\//i, "").split(/[/?#]/)[0];
  const problem = whole ? undefined : urlProblemOf(url.text.replace(/\$\{[^}]+\}/g, "x"), hostPart.includes("${"));
  if (problem) return skip(problem, "改用公開的 https 網址");
  if (!whole && !hostPart.includes("${") && /(^|\.)api\.cursor\.com$/i.test(new URL(url.text.replace(/\$\{[^}]+\}/g, "x")).hostname)) {
    return skip("這個服務走 Cursor 自家的轉接，只在 Cursor 裡能用", "改用服務商自己的 MCP 網址");
  }

  const variables: PluginVariable[] = [];
  for (const f of found) {
    if (variables.some((v) => v.name === f.name)) continue;
    const d = cx.declared(f.name);
    variables.push({
      name: f.name,
      ...(d.label ? { label: d.label } : {}),
      ...(d.description ? { description: d.description } : {}),
      secret: Boolean(d.secret) || secretVars.has(f.name) || SECRET_NAME.test(f.name),
      ...(f.default !== undefined ? { default: f.default } : d.default !== undefined ? { default: d.default } : {}),
    });
  }
  // Cursor's `auth`, Claude Code's `oauth`: it signs in with OAuth. The client id and secret are another app's.
  const auth = isRecord(entry.auth) ? entry.auth : isRecord(entry.oauth) ? entry.oauth : undefined;
  const scopes = auth ? (Array.isArray(auth.scopes) ? auth.scopes : typeof auth.scopes === "string" ? auth.scopes.split(/\s+/) : []).map((s) => clean(s, 100)).filter(Boolean) : [];
  for (const key of Object.keys(entry)) if (!["type", "url", "headers", "auth", "oauth"].includes(key)) cx.ignored.push(`mcpServers.${name}.${clean(key, 40)}`);
  return { name, transport, url: url.text, headers, variables, ...(auth ? { oauth: scopes.length ? { scopes } : {} } : {}) };
}

/** The servers of one place the manifest names (a file, an inline map), in order. */
function serversFrom(source: unknown, where: string, files: PluginFiles, links: Set<string>, cx: Context, out: Map<string, RemotePlan>): void {
  const skip = (name: string, reason: string, fix?: string) => void cx.skipped.push({ part: "mcp", name, reason, ...(fix ? { fix } : {}) });
  let doc: unknown = source;
  if (typeof source === "string") {
    const ref = source.trim();
    if (/^[a-z]+:\/\//i.test(ref) || /\.(mcpb|dxt)$/i.test(ref)) return skip(clean(ref, 120), `MCP bundle 是要在本機執行的程式；${NO_LOCAL}`);
    const bad = pathProblem(ref);
    if (bad) return skip(clean(ref, 120), bad, "把檔案放在 plugin 資料夾裡，用 ./ 開頭的相對路徑");
    const path = ref.replace(/^(\.\/)+/, "");
    const read = readJson(files, path, links);
    if ("why" in read) return skip(path, read.why);
    doc = read.doc;
    where = path;
  }
  // A file holds { mcpServers: {...} }; some list their servers without the wrapper.
  const servers = isRecord(doc) ? (isRecord(doc.mcpServers) ? doc.mcpServers : doc) : undefined;
  if (!servers) return skip(where, "MCP 設定不是物件");
  for (const [raw, entry] of Object.entries(servers)) {
    if (raw === "$schema") continue;
    const name = clean(raw, 64);
    if (!name) { skip(where, "有一個伺服器沒有名稱"); continue; }
    const plan = serverOf(name, entry, cx);
    out.delete(name); // a server named again replaces the one before (as Claude Code reads them)
    if (plan) out.set(name, plan);
  }
}

/**
 * Read a plugin: its manifest (.cursor-plugin/plugin.json, .claude-plugin/plugin.json or
 * plugin.json, the first found), its remote MCP servers, and what of it is left out and why.
 * Throws PluginRefused (why, in the user's words) when it cannot be read at all.
 */
export function parsePlugin(files: PluginFiles): PluginPreview {
  const all = [...files.paths, ...(files.links ?? [])];
  if (all.length > MAX_PATHS) throw new PluginRefused(`plugin 的檔案太多（${all.length} 個，上限 ${MAX_PATHS} 個）`);
  for (const p of all) {
    const bad = pathProblem(p);
    if (bad) throw new PluginRefused(`plugin 裡的路徑「${clean(p, 120)}」${bad}`);
  }
  const links = new Set(files.links ?? []), present = new Set(files.paths.filter((p) => !links.has(p)));
  const skipped: PluginSkip[] = [], ignored: string[] = [];

  const found = MANIFESTS.find(([path]) => present.has(path) || links.has(path));
  if (!found) throw new PluginRefused("找不到 plugin 的 manifest（.cursor-plugin/plugin.json、.claude-plugin/plugin.json 或 plugin.json）");
  const [manifestPath, format] = found;
  const read = readJson(files, manifestPath, links);
  if ("why" in read) throw new PluginRefused(`${manifestPath}：${read.why}`);
  if (!isRecord(read.doc)) throw new PluginRefused(`${manifestPath} 不是 JSON 物件`);
  const m = read.doc;
  const name = clean(m.name, 64);
  if (!name) throw new PluginRefused(`${manifestPath} 沒有 name`);
  if (!/^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/.test(name)) throw new PluginRefused(`plugin 名稱「${name}」只能用小寫英文、數字、- . _`);

  const vars = isRecord(m.variables) && isRecord(m.variables.properties) ? m.variables.properties : {};
  const userConfig = isRecord(m.userConfig) ? m.userConfig : {};
  const cx: Context = {
    skipped, ignored,
    declared: (v) => {
      const d = v.startsWith("user_config.") ? userConfig[v.slice("user_config.".length)] : vars[v];
      if (!isRecord(d)) return {};
      return {
        label: clean(d.title, 80) || undefined,
        description: clean(d.description, 500) || undefined,
        secret: d.sensitive === true || d.writeOnly === true || d.format === "password",
        default: typeof d.default === "string" ? clean(d.default, 200) : undefined,
      };
    },
  };

  // Where its servers are: Claude Code reads .mcp.json first, then what the manifest names; otherwise
  // what the manifest names, or mcp.json and .mcp.json when it names nothing.
  const servers = new Map<string, RemotePlan>();
  const declared = m.mcpServers === undefined ? [] : Array.isArray(m.mcpServers) ? m.mcpServers : [m.mcpServers];
  const sources: { source: unknown; where: string }[] = [];
  if (format === "claude" && (present.has(".mcp.json") || links.has(".mcp.json"))) sources.push({ source: ".mcp.json", where: ".mcp.json" });
  for (const d of declared) {
    if (typeof d === "string" || isRecord(d)) sources.push({ source: d, where: `${manifestPath} 的 mcpServers` });
    else skipped.push({ part: "mcp", name: `${manifestPath} 的 mcpServers`, reason: "mcpServers 的寫法看不懂（要是路徑、物件或陣列）" });
  }
  if (!declared.length) for (const p of ["mcp.json", ".mcp.json"]) if ((present.has(p) || links.has(p)) && !sources.some((s) => s.source === p)) sources.push({ source: p, where: p });
  for (const s of sources) serversFrom(s.source, s.where, files, links, cx, servers);

  for (const part of PARTS) {
    const at = part.at.filter((a) => (a.endsWith("/") ? [...present].some((p) => p.startsWith(a)) : present.has(a)));
    for (const f of part.fields) {
      const v = m[f];
      if (v === undefined) continue;
      for (const x of Array.isArray(v) ? v : [v]) {
        const where = typeof x === "string" ? clean(x, 120).replace(/^(\.\/)+/, "") || "./" : `${manifestPath} 的 ${f}`;
        // A path in a folder already listed is that folder.
        if (!at.some((a) => a === where || (a.endsWith("/") && `${where}/`.startsWith(a)))) at.push(where);
      }
    }
    if (at.length) skipped.push({ part: part.part, name: at.join("、"), reason: part.reason, ...(part.fix ? { fix: part.fix } : {}) });
  }
  // Skills: skills/<dir>/SKILL.md, read as text, at most MAX_SKILL_FILES of them; nothing else of their folders.
  const skills: PluginSkill[] = [];
  const dirs = [...new Set([...present].map((p) => SKILL_FILE.exec(p)?.[1]).filter((d): d is string => Boolean(d)))].sort();
  for (const [i, dir] of dirs.entries()) {
    const path = `skills/${dir}/SKILL.md`;
    if (i >= MAX_SKILL_FILES) { skipped.push({ part: "skills", name: path, reason: `超過 ${MAX_SKILL_FILES} 個 skill 的上限，沒有讀` }); continue; }
    skills.push(skillAt(files, dir));
    const others = [...present].filter((p) => p.startsWith(`skills/${dir}/`) && p !== path).length;
    if (others) skipped.push({ part: "skills", name: `skills/${dir}/（${others} 個其他檔案）`, reason: SKILL_EXTRAS });
  }
  const loose = [...present].filter((p) => p.startsWith("skills/") && !dirs.some((d) => p.startsWith(`skills/${d}/`)));
  if (loose.length) skipped.push({ part: "skills", name: loose.length === 1 ? clean(loose[0], 120) : `skills/（${loose.length} 個不在 skill 資料夾裡的檔案）`, reason: "只有 skills/<名稱>/SKILL.md 是 skill；這些不抓也不讀" });
  for (const x of m.skills === undefined ? [] : Array.isArray(m.skills) ? m.skills : [m.skills]) {
    const where = typeof x === "string" ? clean(x, 120).replace(/^(\.\/)+/, "").replace(/\/+$/, "") : "";
    if (/^skills(\/[^/]+(\/SKILL\.md)?)?$/.test(where)) continue;
    skipped.push({ part: "skills", name: where || `${manifestPath} 的 skills`, reason: "manifest 指到 skills/ 以外的地方；只讀 skills/<名稱>/SKILL.md，這裡不讀" });
  }
  for (const l of files.links ?? []) skipped.push({ part: "link", name: clean(l, 120), reason: "這是符號連結或子模組，不跟隨也不讀" });
  for (const key of Object.keys(m)) if (!DESCRIBING.has(key) && key !== "skills" && !PARTS.some((p) => p.fields.includes(key))) ignored.push(clean(key, 40));

  const plans = [...servers.values()];
  const homepage = typeof m.homepage === "string" && /^https?:\/\//i.test(m.homepage) ? clean(m.homepage, 300) : undefined;
  return {
    format,
    name,
    displayName: clean(m.displayName, 80) || name,
    version: clean(m.version, 40),
    description: clean(m.description, 1000),
    ...(homepage ? { homepage } : {}),
    servers: plans,
    skills,
    skipped,
    ignoredFields: [...new Set(ignored)],
    permissions: plans.map((p) => {
      const host = /^\$\{[^}]+\}$/.test(p.url) ? p.url : p.url.replace(/^https:\/\//i, "").split(/[/?#]/)[0];
      const scopes = p.oauth?.scopes ?? [];
      return { server: p.name, host, headers: Object.keys(p.headers), fill: p.variables.map((v) => v.name), signIn: p.oauth ? "oauth" : p.variables.some((v) => v.secret) ? "key" : "none", scopes };
    }),
  };
}
