// How a vendor's own interactive CLI is started in a terminal: its name there, and the
// arguments that give it the office tools and, for the manager, read-only mode.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import type { Platform, StartOptions } from "../core/types.ts";

/** Terminal names are `[a-z][a-z0-9_-]{0,31}`: the employee's name plus a piece of its id keeps them unique. */
export function terminalName(name: string, id: string): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9-]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 20) || "agent";
  return `${base}-${id.replace(/[^a-z0-9]/gi, "").slice(0, 6).toLowerCase()}`;
}

/** The main checkout of the repository `dir` is in (a worktree's project), or `dir` itself outside git. */
function repositoryOf(dir: string): string {
  try {
    return dirname(execFileSync("git", ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
  } catch {
    return dir;
  }
}

/**
 * The vendor CLI's arguments: the office MCP bridge, and read-only for the manager. `dir` holds
 * the agent's launch files.
 */
/**
 * What of Claude Code's Chrome extension an agent may use without asking: finding and reading
 * tabs, and opening a page to read. It is the user's own browser, signed in as they are, so
 * whatever acts on a page (clicking, typing, running script, uploading) stays a question in
 * the agent's terminal every time.
 */
export const CHROME_READS = ["tabs_context_mcp", "list_connected_browsers", "select_browser", "tabs_create_mcp", "navigate", "read_page", "get_page_text", "find"].map((t) => `mcp__claude-in-chrome__${t}`);

export function vendorArgs(platform: Platform, dir: string, opts: StartOptions): string[] {
  const env = { ATRIUM_HUB_URL: opts.office.hubUrl, ATRIUM_AGENT_ID: opts.office.agentId, ATRIUM_ROLE: opts.office.role };
  const canonical = (d: string) => { try { return realpathSync(d); } catch { return resolve(d); } };
  const readDirs = [...new Set((opts.readDirs ?? []).filter(Boolean).map(canonical))];
  mkdirSync(dir, { recursive: true });
  if (platform === "claude") {
    const mcp = join(dir, "mcp.json"), settings = join(dir, "settings.json");
    // Absolute path rules in Claude Code use a double leading slash: Read(//path/**).
    // Granted read-only across every role (worker, read-only desk/manager, and dontAsk post); never Edit/Write.
    const readRules = readDirs.map((d) => `Read(/${d}/**)`);
    writeFileSync(mcp, JSON.stringify({ mcpServers: { ...opts.mcp, office: { command: process.execPath, args: [opts.office.script], env } } }));
    // Only the project's settings plus these: the user's plugins cost ~100k tokens a turn.
    writeFileSync(settings, JSON.stringify({
      // No suggested next prompt in the input box: the hub's Enter after a paste that did not
      // land would send the suggestion (a slash command, a dialog) instead of the task.
      promptSuggestionEnabled: false,
      // No "Teach auto mode about your environment?" offer: Claude Code shows it once auto mode
      // has blocked a few actions (a count kept for all sessions on this computer) and the
      // session sees no autoMode.environment. An agent reads no user settings, so it never sees
      // what /auto-mode-setup wrote there, and the offer came back in its terminal, holding up
      // its turn until the user answered. This turns off only the offer and the command; the
      // permission mode and what auto mode blocks stay as they were.
      skillOverrides: { "auto-mode-setup": "off" },
      // The office tools are the office's own: never a question for the user, also in plan mode.
      // Besides them, read-only attachment folders and what the user allowed whoever holds this post (StartOptions.allow).
      permissions: { allow: ["mcp__office", "mcp__office__*", ...(opts.chrome ? CHROME_READS : []), ...readRules, ...(opts.allow ?? [])] },
    }));
    const args = ["--mcp-config", mcp, "--strict-mcp-config", "--setting-sources", "project", "--settings", settings, "--allowedTools", ["mcp__office", ...(opts.chrome ? CHROME_READS : []), ...readRules].join(",")];
    // The user's plugins stay off; the browser is Claude Code's own and comes with this alone.
    args.push(opts.chrome ? "--chrome" : "--no-chrome");
    // A manager's work goes through the office: no sub-agents of its own, which the office would neither see nor record.
    if (opts.readOnly) args.push("--permission-mode", "plan", "--disallowedTools", "Agent,Task");
    // Whoever holds a post reads what strangers wrote (mail, messages, pages): what the user did
    // not allow it is refused, never left to the CLI's own judgement of what is safe. Refused and
    // not asked: it works while nobody is there, and a question would only hold it up.
    else if (opts.allow) args.push("--permission-mode", "dontAsk", "--disallowedTools", "Agent,Task");
    if (opts.model) args.push("--model", opts.model);
    return args;
  }
  if (platform === "codex") {
    const toml = (o: Record<string, string>) => `{${Object.entries(o).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(",")}}`;
    // Codex's read-only and workspace-write sandboxes already allow reading local files;
    // do NOT pass --add-dir for readDirs because --add-dir grants writable access.
    const args = [
      // A shared Codex daemon would run its commands outside herdr-core's terminal.
      "--no-daemon",
      "-c", `mcp_servers.office.command=${JSON.stringify(process.execPath)}`,
      "-c", `mcp_servers.office.args=${JSON.stringify([opts.office.script])}`,
      "-c", `mcp_servers.office.env=${toml(env)}`,
      "-c", "mcp_servers.office.default_tools_approval_mode=\"approve\"",
      // The user's own servers (data/mcp.json): their tools are asked about as Codex asks about any.
      ...codexServers(opts.mcp),
      // The hub made this folder (a worktree) or the user chose it: no trust question for it.
      // Codex asks about the repository a folder belongs to, which for a worktree is the project itself.
      ...[...new Set([opts.cwd, repositoryOf(opts.cwd)])].flatMap((d) => ["-c", `projects.${JSON.stringify(d)}.trust_level="trusted"`]),
      "-c", "check_for_update_on_startup=false",
      "-s", opts.readOnly ? "read-only" : "workspace-write",
    ];
    if (opts.model) args.push("-m", opts.model);
    return args;
  }
  if (platform === "pi") {
    // Pi reads MCP servers from files in the project or the home folder; an extension loaded for
    // this run adds the office's without writing into either. "direct": the tools are declared
    // to the model like its own. Pi asks no permission questions and has no read-only mode, so
    // the manager is simply given no tool that writes. Pi's read tool reads any local path directly,
    // so readDirs needs no extra flag.
    const ext = join(dir, "office.ts");
    // The user's own servers (data/mcp.json) are registered the same way, "direct" too: a server
    // left to pi's default (codemode) is listed only in a section of the system prompt that an
    // extension replacing the prompt can drop, and the agent would not know it has them.
    const extra = Object.entries(opts.mcp ?? {}).filter(([name, c]) => name !== "office" && c && typeof c === "object")
      .map(([name, c]) => `  pi.registerMcpServer(${JSON.stringify(name)}, ${JSON.stringify({ ...(c as object), exposure: "direct" })});\n`).join("");
    writeFileSync(ext, `export default function (pi) {\n  pi.registerMcpServer("office", ${JSON.stringify({ command: process.execPath, args: [opts.office.script], env, exposure: "direct", description: "The Atrium office: colleagues, tasks, reports." })});\n${extra}}\n`);
    const args = ["-e", ext];
    if (opts.readOnly) args.push("--tools", "read,grep,find,ls,mcp__office__*");
    if (opts.model) args.push("--model", opts.model);
    return args;
  }
  // Antigravity takes MCP servers only from its global configuration: the office bridge is
  // registered there once (herdr-app/install.mjs --agy) and learns who it is from the
  // environment (launchEnv). The user's own servers (opts.mcp) are not given to it, since the
  // office does not write into that configuration; its briefing says so. The rest holds for this run only and is never saved: the office
  // tools need no question, the folder the hub chose is trusted, and the manager, whose plan
  // mode would hold back the office tools too, is instead refused every write and command.
  // Extra readDirs (uploads) use Antigravity's exact directory-path rules (no globs):
  // read_file(<dir>) grants recursive read access (and sandbox read-only allowlist) without
  // making the folder a trusted workspace, while write_file(<dir>) denies both write_file and edit_file.
  const allow = ["mcp(office/*)", ...readDirs.map((d) => `read_file(${d})`)];
  const deny = opts.readOnly
    ? ["write_file(*)", "command(*)"]
    : readDirs.map((d) => `write_file(${d})`);
  const settings = {
    permissions: { allow, ...(deny.length ? { deny } : {}) },
    trustedWorkspaces: [...new Set([opts.cwd, repositoryOf(opts.cwd)])],
  };
  const args = ["--settings", JSON.stringify(settings)];
  if (!opts.readOnly) args.push("--mode", "auto");
  if (opts.model) args.push("--model", opts.model);
  return args;
}

/** A key inside one of Codex's inline tables (env, headers): bare when it may be, quoted otherwise. */
const tomlKey = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k));
const tomlTable = (o: Record<string, unknown>) => `{${Object.entries(o).map(([k, v]) => `${tomlKey(k)}=${JSON.stringify(String(v))}`).join(",")}}`;
/**
 * A server name Codex can take in `-c mcp_servers.<name>.…`. Codex splits that key at every dot
 * and does not read TOML quotes there: a name with a dot or a quote stops every Codex agent from
 * starting, and one with a space is kept with its quotes. Any other name is left out.
 */
const CODEX_NAME = /^[A-Za-z0-9_-]+$/;

/** One of the user's servers as Codex's `-c` arguments, or nothing when Codex cannot be given it. */
function codexServer(name: string, raw: unknown): string[] {
  if (name === "office" || !CODEX_NAME.test(name) || !raw || typeof raw !== "object") return [];
  const c = raw as { command?: unknown; args?: unknown; env?: unknown; url?: unknown; headers?: unknown; type?: unknown };
  const key = `mcp_servers.${name}`, out: string[] = [];
  if (typeof c.command === "string") {
    out.push("-c", `${key}.command=${JSON.stringify(c.command)}`);
    if (Array.isArray(c.args)) out.push("-c", `${key}.args=${JSON.stringify(c.args.map(String))}`);
    if (c.env && typeof c.env === "object") out.push("-c", `${key}.env=${tomlTable(c.env as Record<string, unknown>)}`);
  } else if (typeof c.url === "string" && c.type !== "sse") {
    out.push("-c", `${key}.url=${JSON.stringify(c.url)}`);
    if (c.headers && typeof c.headers === "object") out.push("-c", `${key}.http_headers=${tomlTable(c.headers as Record<string, unknown>)}`);
  }
  return out;
}

/**
 * The user's own MCP servers as Codex's `-c mcp_servers.<name>.*` arguments, from the format
 * Claude Code reads: a command (args, env) or an HTTP url (headers). What Codex cannot start (an
 * SSE server) or cannot be given by name (see CODEX_NAME) is left out.
 */
export function codexServers(mcp: Record<string, unknown> | undefined): string[] {
  return Object.entries(mcp ?? {}).flatMap(([name, raw]) => codexServer(name, raw));
}

/** Which of the user's own servers (`mcp`) a platform's agent is actually started with, by name: what its briefing may say it has. */
export function givenServers(platform: Platform, mcp: Record<string, unknown> | undefined): string[] {
  const all = Object.entries(mcp ?? {}).filter(([name]) => name !== "office");
  if (platform === "claude") return all.map(([name]) => name);
  if (platform === "pi") return all.filter(([, c]) => c && typeof c === "object").map(([name]) => name);
  if (platform === "codex") return all.filter(([name, c]) => codexServer(name, c).length > 0).map(([name]) => name);
  return [];
}

/**
 * What must be in the vendor CLI's own environment, for a CLI that cannot be told about the
 * office in its arguments. A terminal does not inherit the hub's environment, so these are
 * set on its command line.
 */
export function launchEnv(platform: Platform, opts: StartOptions): Record<string, string> {
  return platform === "agy" ? { ATRIUM_HUB_URL: opts.office.hubUrl, ATRIUM_AGENT_ID: opts.office.agentId, ATRIUM_ROLE: opts.office.role } : {};
}

/** Where Antigravity keeps the MCP servers of every agy on this computer. */
export const AGY_MCP_CONFIG = join(homedir(), ".gemini", "config", "mcp_config.json");

/** Whether Antigravity's global configuration starts this office bridge under the name "office". */
export function agyHasOffice(script: string, file = AGY_MCP_CONFIG): boolean {
  try {
    const office = JSON.parse(readFileSync(file, "utf8"))?.mcpServers?.office;
    return Boolean(office) && office.disabled !== true && Array.isArray(office.args) && office.args.includes(script);
  } catch {
    return false;
  }
}
