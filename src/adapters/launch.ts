// How a vendor's own interactive CLI is started in a terminal: its name there, and the
// arguments that give it the office tools and, for the manager, read-only mode.
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Platform, StartOptions } from "../core/types.ts";
import { RULE_SPECIAL } from "../hub/docs.ts";
import { writeKey } from "../hub/keys.ts";
import { DOCS_HOOK_TOOLS } from "./docs-hook.ts";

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

/** The tools a read-only agent (manager, front desk) is not given: sub-agents, a question in its terminal, plan mode, and every file tool that writes. */
export const READ_ONLY_TOOLS_OFF = ["Agent", "Task", "AskUserQuestion", "EnterPlanMode", "ExitPlanMode", "Edit", "Write", "NotebookEdit"];
/** Refused to a read-only agent in its settings too: the file tools that write, and the commands that change files or git. */
export const READ_ONLY_DENY = ["Edit", "Write", "NotebookEdit", ...["rm", "mv", "cp", "tee", "touch", "mkdir", "git add", "git commit", "git push", "git checkout", "git switch", "git reset", "git restore", "git merge", "git rebase", "git stash", "git branch -d", "git branch -D"].map((c) => `Bash(${c}:*)`)];
/**
 * The file tools a read-only agent keeps when it has folders of its own to write in (its office's
 * documents, StartOptions.writeDirs). No permission rule names those folders: a hook (docs-hook.ts)
 * decides every Edit and Write by where the file really lands, and lets through only what lands in
 * one of them (measured on Claude Code 2.1: in dontAsk its allow is enough, and its deny holds).
 */
const WRITE_TOOLS = new Set(["Edit", "Write"]);
/**
 * Whether a rule the user allowed gives a file tool that writes everywhere: its bare name, or
 * every path. An agent with folders of its own to write in (writeDirs) is started without such
 * a rule: the hook lets it write there, and should the hook ever say nothing, no rule is left
 * that lets a write through anywhere else. One with a path (Edit(//folder/**)) is kept as it is.
 */
export const unscopedWrite = (rule: string) => /^(Edit|Write|MultiEdit|NotebookEdit)(\(\*{0,2}\))?$/.test(rule.trim());
/**
 * Whether a name is a plain host name (news.example.com), as the sandbox's list of hosts takes
 * one: labels of letters, digits and hyphens with dots between, the last no number. No pattern
 * (*.example.com), no address, no port or path, nothing with a space or a control character.
 */
export const plainHost = (name: string) => /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name);
/** A folder as the file system names it, for the sandbox's lists; none when it is not there or its path holds what a pattern is made of. */
function sandboxPath(dir: string): string | undefined {
  try { const real = realpathSync.native(dir); return RULE_SPECIAL.test(real) ? undefined : real; } catch { return undefined; }
}
/**
 * Claude Code's sandbox for an agent's commands (StartOptions.sandbox), as its settings take it
 * (measured on 2.1.351). They write in its own folders only: the folder it works in is writable
 * by the sandbox's default, so it is refused by name when it is none of them; the sandbox's temp
 * folder stays. They reach only the hosts given. allowUnsandboxedCommands false: the model's own
 * way out (dangerouslyDisableSandbox) is ignored. failIfUnavailable: no sandbox, no start.
 */
function sandboxOf(cwd: string, writeDirs: string[], domains: string[]) {
  const allowWrite = [...new Set(writeDirs.flatMap((d) => sandboxPath(d) ?? []))], at = sandboxPath(cwd) ?? resolve(cwd);
  const inside = allowWrite.some((d) => at === d || at.startsWith(d + sep));
  return {
    enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: false,
    filesystem: { allowWrite, ...(inside ? {} : { denyWrite: [at] }) },
    network: { allowedDomains: [...new Set(domains.filter(plainHost))] },
  };
}
/** The hook that decides where an agent's file tools may write. */
const DOCS_HOOK = fileURLToPath(new URL("./docs-hook.ts", import.meta.url));
/** A word for a POSIX shell, in single quotes. */
const shellWord = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

/** Who the office bridge is and where its hub is. Its key is named by its file, never given here: command lines are readable by every account. */
function bridgeEnv(dir: string, { office }: StartOptions): Record<string, string> {
  return { ATRIUM_HUB_URL: office.hubUrl, ATRIUM_AGENT_ID: office.agentId, ATRIUM_ROLE: office.role, ...(office.key ? { ATRIUM_KEY_FILE: join(dir, "office.key") } : {}) };
}

export function vendorArgs(platform: Platform, dir: string, opts: StartOptions): string[] {
  // These two are told the conversation's id; the other two choose one and tell the bridge with every call.
  // A new conversation of Claude Code's takes the id the hub chose for it (opts.session), when it chose one.
  const session = platform === "claude" || platform === "pi" ? opts.resume ?? (platform === "claude" ? opts.session : undefined) ?? randomUUID() : undefined;
  const env = { ...bridgeEnv(dir, opts), ...(session ? { ATRIUM_SESSION: session } : {}) };
  const canonical = (d: string) => { try { return realpathSync(d); } catch { return resolve(d); } };
  const readDirs = [...new Set((opts.readDirs ?? []).filter(Boolean).map(canonical))];
  const writeDirs = [...new Set((opts.writeDirs ?? []).filter(Boolean).map((d) => resolve(d)))];
  mkdirSync(dir, { recursive: true });
  if (opts.office.key) writeKey(join(dir, "office.key"), opts.office.key);
  if (platform === "claude") {
    const mcp = join(dir, "mcp.json"), settings = join(dir, "settings.json");
    // Absolute path rules in Claude Code use a double leading slash: Read(//path/**).
    // Granted read-only across every role (worker, read-only desk/manager, and dontAsk post); never Edit/Write.
    // Whoever holds a post reads the folders it writes in with its commands too (ls, grep): without
    // a rule, in dontAsk a command that only reads is refused for a folder that is not the one it
    // works in, and the post's own documents were out of its reach (measured on 2.1.352, its
    // sandbox on or off: the rule is enough). Those folders only, as the file system names them:
    // never one above them, and none whose path holds what a rule takes as a pattern.
    const own = canonical(opts.cwd), ownDirs = opts.allow ? writeDirs.map(canonical).filter((d) => d !== own && !RULE_SPECIAL.test(d)) : [];
    const readRules = [...new Set([...readDirs, ...ownDirs])].map((d) => `Read(/${d}/**)`);
    // The only folders it writes in (its office's documents): told to the hook in a file beside
    // these settings, which the agent cannot write; the hook decides each write by them.
    const hookConfig = join(dir, "docs-hook.json");
    if (writeDirs.length) writeFileSync(hookConfig, JSON.stringify({ dirs: writeDirs }));
    const keep = (t: string) => !(writeDirs.length && WRITE_TOOLS.has(t));
    // The office's bridge only: the user's own MCP servers (data/mcp.json) are connections, used
    // through the office tool by tool as the Connect page opens them, never handed to an agent.
    writeFileSync(mcp, JSON.stringify({ mcpServers: { office: { command: process.execPath, args: [opts.office.script], env } } }));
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
      // The office tools are the office's own: never a question for the user.
      // Besides them, read-only attachment folders and what the user allowed whoever holds this post (StartOptions.allow).
      // Read-only (manager, front desk): every file tool that writes is refused, and so is every
      // command that changes files or git, whatever the permission mode would have made of it;
      // Edit and Write only where the hook lets them (writeDirs), which refuses everywhere else.
      // With folders of its own, what the user allowed it is left without the rules that write everywhere (unscopedWrite).
      permissions: { allow: ["mcp__office", "mcp__office__*", ...(opts.chrome ? CHROME_READS : []), ...readRules, ...(opts.allow ?? []).filter((r) => !(writeDirs.length && unscopedWrite(r)))], ...(opts.readOnly ? { deny: READ_ONLY_DENY.filter(keep) } : {}) },
      // onFailure "block": a hook that did not answer (it timed out, could not be started, ended
      // with an error of its own) refuses the write. Without it Claude Code goes on to the
      // permission rules, and a post allowed Write everywhere wrote anywhere (measured on 2.1.351).
      ...(writeDirs.length ? { hooks: { PreToolUse: [{ matcher: DOCS_HOOK_TOOLS, hooks: [{ type: "command", command: [process.execPath, DOCS_HOOK, hookConfig].map(shellWord).join(" "), timeout: 10, onFailure: "block" }] }] } } : {}),
      // Its commands in Claude Code's sandbox, when the user turned that on for its post: what the hook cannot see (python3 writing a file) is held there.
      ...(opts.sandbox ? { sandbox: sandboxOf(opts.cwd, writeDirs, opts.sandbox.domains) } : {}),
    }));
    const args = ["--mcp-config", mcp, "--strict-mcp-config", "--setting-sources", "project", "--settings", settings, "--allowedTools", ["mcp__office", ...(opts.chrome ? CHROME_READS : []), ...readRules].join(",")];
    // The user's plugins stay off; the browser is Claude Code's own and comes with this alone.
    args.push(opts.chrome ? "--chrome" : "--no-chrome");
    // A manager's work goes through the office: no sub-agents of its own, which the office would neither see nor record.
    // Nor the tools that stop its turn at a question in its terminal, where nobody looks: what it
    // plans and asks goes through the office (submit_plan, ask_user). Not plan mode either: there
    // Claude Code tells it to only write a plan file, and its turn ended with that file and no
    // answer to anyone. Read-only is the refusals instead: no tool that writes (READ_ONLY_DENY),
    // and in dontAsk whatever would be a question (a command that writes, `>` included) is refused.
    if (opts.readOnly) args.push("--permission-mode", "dontAsk", "--disallowedTools", READ_ONLY_TOOLS_OFF.filter(keep).join(","));
    // Whoever holds a post reads what strangers wrote (mail, messages, pages): what the user did
    // not allow it is refused, never left to the CLI's own judgement of what is safe. Refused and
    // not asked: it works while nobody is there, and a question would only hold it up.
    else if (opts.allow) args.push("--permission-mode", "dontAsk", "--disallowedTools", "Agent,Task");
    if (opts.model) args.push("--model", opts.model);
    return [opts.resume ? "--resume" : "--session-id", session!, ...args];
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
      // The hub made this folder (a worktree) or the user chose it: no trust question for it.
      // Codex asks about the repository a folder belongs to, which for a worktree is the project itself.
      ...[...new Set([opts.cwd, repositoryOf(opts.cwd)])].flatMap((d) => ["-c", `projects.${JSON.stringify(d)}.trust_level="trusted"`]),
      "-c", "check_for_update_on_startup=false",
      "-s", opts.readOnly ? "read-only" : "workspace-write",
    ];
    if (opts.model) args.push("-m", opts.model);
    return opts.resume ? ["resume", ...args, opts.resume] : args;
  }
  if (platform === "pi") {
    // Pi reads MCP servers from files in the project or the home folder; an extension loaded for
    // this run adds the office's without writing into either. "direct": the tools are declared
    // to the model like its own. Pi asks no permission questions and has no read-only mode, so
    // the manager is simply given no tool that writes. Pi's read tool reads any local path directly,
    // so readDirs needs no extra flag.
    const ext = join(dir, "office.ts");
    writeFileSync(ext, `export default function (pi) {\n  pi.registerMcpServer("office", ${JSON.stringify({ command: process.execPath, args: [opts.office.script], env, exposure: "direct", description: "The Atrium office: colleagues, tasks, reports." })});\n}\n`);
    const args = ["-e", ext];
    if (opts.readOnly) args.push("--tools", "read,grep,find,ls,mcp__office__*");
    if (opts.model) args.push("--model", opts.model);
    args.push("--session-id", session!); // gone on with when there is one of that id
    return args;
  }
  // Antigravity takes MCP servers only from its global configuration: the office bridge is
  // registered there once (herdr-app/install.mjs --agy) and learns who it is from the
  // environment (launchEnv). The rest holds for this run only and is never saved: the office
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
  if (opts.resume) args.push("--conversation", opts.resume);
  return args;
}

/**
 * What must be in the vendor CLI's own environment, for a CLI that cannot be told about the
 * office in its arguments. A terminal does not inherit the hub's environment, so these are
 * set on its command line.
 */
/**
 * Claude Code's own record of a conversation, when it has one: the file `<session>.jsonl` in the folder it
 * keeps for the directory it was started in (`~/.claude/projects/<the path, every other character a ->`,
 * as src/hub/refused.ts reads it), else in any folder there (the id is one of a kind). A conversation
 * that was never spoken in has none, and cannot be gone on with (--resume). `home`: another home folder (tests).
 */
export function claudeRecord(cwd: string, session: string, home?: string): string | undefined {
  if (!/^[A-Za-z0-9][\w-]{7,79}$/.test(session)) return undefined;
  // Claude Code's own folder: ~/.claude, or where CLAUDE_CONFIG_DIR says (the agents are started with the hub's environment).
  const projects = join(home ? join(home, ".claude") : process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects"), name = `${session}.jsonl`;
  const isFile = (path: string) => { try { return statSync(path).isFile(); } catch { return false; } };
  const own = join(projects, cwd.replace(/[^A-Za-z0-9]/g, "-"), name);
  if (isFile(own)) return own;
  let dirs: string[] = [];
  try { dirs = readdirSync(projects); } catch { return undefined; }
  return dirs.map((d) => join(projects, d, name)).find(isFile);
}

export function launchEnv(platform: Platform, dir: string, opts: StartOptions): Record<string, string> {
  return platform === "agy" ? bridgeEnv(dir, opts) : {};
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
