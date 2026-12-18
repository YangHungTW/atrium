// What the holder of a post tried and was refused. A post runs with "refuse what was not
// allowed, never ask" (see launch.ts), so a refusal is silent: the holder works around it or
// goes without. Here it is read back from Claude Code's own record of the session, so that the
// user can see it afterwards and allow it for the next time. Nothing is allowed here.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { RULE_SPECIAL } from "./docs.ts";

export interface Refused {
  tool: string;
  /** The tool's input as the agent gave it (for Bash: `command`). */
  input: Record<string, unknown>;
  at: number;
}

const DENIED = "has been denied because Claude Code is running in don't ask mode";

/** The refusals in the sessions Claude Code ran in `cwd` since `since`. Unreadable or absent records: none. */
export function refusedIn(cwd: string, since: number, home = homedir()): Refused[] {
  const dir = join(home, ".claude", "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  const out: Refused[] = [];
  let files: string[] = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith(".jsonl")); } catch { return out; }
  for (const f of files) {
    const path = join(dir, f);
    let lines: string[];
    try {
      if (statSync(path).mtimeMs < since) continue;
      lines = readFileSync(path, "utf8").split("\n");
    } catch { continue; }
    const uses = new Map<string, { name: string; input: Record<string, unknown> }>(), seen = new Set<string>();
    for (const line of lines) {
      if (!line.includes('"tool_use') && !line.includes('"tool_result"')) continue;
      let m: any;
      try { m = JSON.parse(line); } catch { continue; }
      const parts = m?.message?.content;
      if (!Array.isArray(parts)) continue;
      for (const b of parts) {
        if (b?.type === "tool_use" && typeof b.id === "string") uses.set(b.id, { name: String(b.name), input: b.input && typeof b.input === "object" ? b.input : {} });
        if (b?.type !== "tool_result" || !b.is_error || seen.has(b.tool_use_id)) continue;
        const text = typeof b.content === "string" ? b.content : Array.isArray(b.content) ? b.content.map((x: any) => x?.text ?? "").join(" ") : "";
        const use = uses.get(b.tool_use_id), at = Date.parse(m.timestamp ?? "");
        if (!use || !text.includes(DENIED) || !(at >= since)) continue;
        seen.add(b.tool_use_id);
        out.push({ tool: use.name, input: use.input, at });
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The file tools that write. */
const FILE_WRITES = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** Programs Claude Code runs without a rule when they stand alone or in a chain: they only read. */
const READS = new Set(["ls", "cat", "head", "tail", "echo", "pwd", "date", "wc", "grep", "rg", "cd", "true", "test", "[", "sort", "uniq", "cut", "basename", "dirname", "stat", "file", "which"]);
/** A loop, a branch or a command inside a command: refused as a whole, whatever its programs are allowed. */
const SHAPED = /(^|[;&|\n(]\s*)(for|while|until|if|case|function|select)\b|\$\(|`|<\(|\{\s/;

/** Of READS, the programs whose arguments name files: the others (echo, date) take words that only look like paths. */
const READS_FILES = new Set(["ls", "cat", "head", "tail", "wc", "grep", "rg", "cd", "test", "[", "sort", "uniq", "cut", "stat", "file"]);

/**
 * Why a command that only reads has no rule to offer for a folder it read outside its own:
 * `wide`, the folder is the root, one right under it, the user's home or above it, or above the
 * holder's own folder (a rule for it would open far more than was asked); `pattern`, its path
 * holds what a rule takes as a pattern; `unresolved`, the path is not written out (~, a variable,
 * a way up from where it stands).
 */
export type NoRule = "wide" | "pattern" | "unresolved";

/** Where a command ran: the holder's own folder, which it reads without a rule, and the user's home. */
export interface Where { cwd: string; home?: string }

/** A shell command as its simple commands, each a list of words with their quotes taken off. Redirections are left out. */
function simpleCommands(command: string): string[][] {
  const out: string[][] = [];
  let words: string[] = [], word = "", has = false, quote = "", target = false;
  // `> file`, `2>/dev/null`, `2>&1`: the sign and the file after it are no words of the command.
  const endWord = () => {
    if (has && /^\d*[<>]+&?$/.test(word)) target = true;
    else if (has && !target && !/^\d*[<>]/.test(word)) words.push(word);
    else if (has) target = false;
    word = ""; has = false;
  };
  const endCommand = () => { endWord(); target = false; if (words.length) out.push(words); words = []; };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === '"' && i + 1 < command.length) word += command[++i];
      else word += c;
    } else if (c === "'" || c === '"') { quote = c; has = true; }
    else if (c === "\\" && i + 1 < command.length) { word += command[++i]; has = true; }
    else if (c === ";" || c === "\n" || c === "|" || c === "&" && command[i + 1] === "&") { endCommand(); if (command[i + 1] === c) i++; }
    else if (/\s/.test(c)) endWord();
    else { word += c; has = true; }
  }
  endCommand();
  return out;
}

/** The folders a command's reading programs looked in outside `cwd`, or why one of them can be given no rule. */
function readFolders(command: string, { cwd, home = homedir() }: Where): { folders: string[]; noRule?: NoRule } {
  const own = normalize(cwd).replace(/\/+$/, "") || "/", mine = normalize(home).replace(/\/+$/, "") || "/";
  const above = (of: string, d: string) => d === "/" || of === d || of.startsWith(`${d}/`);
  const folders = new Set<string>();
  let noRule: NoRule | undefined;
  for (const words of simpleCommands(command)) {
    const at = words.findIndex((w) => !/^[A-Za-z_]\w*=/.test(w) && !/^(do|then|else|elif|time|!)$/.test(w));
    if (at < 0 || !READS_FILES.has(words[at])) continue;
    for (const w of words.slice(at + 1)) {
      // An option that names a file (--file=/etc/passwd) is read as that file; any other option is no path.
      const arg = /^--?[\w-]+=(.+)$/.exec(w)?.[1] ?? (w.startsWith("-") ? "" : w);
      if (!arg || arg === "]") continue;
      if (/^~|[$`]/.test(arg) || !isAbsolute(arg) && /(^|\/)\.\.(\/|$)/.test(arg)) { if (arg.includes("/") || arg.startsWith("~") || arg.startsWith("..")) noRule ??= "unresolved"; continue; }
      if (!isAbsolute(arg)) continue; // in its own folder, or a word that is no path (what grep looks for)
      const path = normalize(arg).replace(/\/+$/, "") || "/";
      if (path === own || path.startsWith(`${own}/`)) continue;
      if (RULE_SPECIAL.test(path)) { noRule ??= "pattern"; continue; }
      let folder = path;
      try { if (!statSync(path).isDirectory()) folder = dirname(path); } catch { if (/\.[^/.]+$/.test(path)) folder = dirname(path); }
      if (folder.split("/").filter(Boolean).length < 2 || above(mine, folder) || above(own, folder)) { noRule ??= "wide"; continue; }
      folders.add(folder);
    }
  }
  return { folders: noRule ? [] : [...folders], ...(noRule ? { noRule } : {}) };
}

/**
 * The rules that would let a refused call through, as Claude Code writes them, and what to show
 * the user of it. For a shell command: one rule per program that does more than read, each
 * allowing that program with any arguments (measured on Claude Code 2: a chain or a pipe runs
 * when every part of it is allowed). `shaped`: the command is a loop or the like, which stays
 * refused under such rules; only the plain commands in it would run, one at a time.
 *
 * With `where` (the folder the command ran in): a program that only reads is refused when it
 * reads outside that folder, and runs once a rule lets every such folder be read (measured on
 * Claude Code 2.1.352, its sandbox on or off: ls, grep -rl, a pipe; one folder without a rule
 * and the whole command is refused). So one Read rule per folder, after the programs' rules;
 * when one of the folders can be given none, no Read rule at all and `noRule` says why.
 */
export function rulesFor(r: Pick<Refused, "tool" | "input">, where?: Where): { rules: string[]; shaped: boolean; show: string; noRule?: NoRule } {
  // A file tool that writes: the folder it wrote in, never the tool everywhere. Claude Code matches
  // Edit(path) for every file tool that writes (Write included), not Write(path).
  const file = typeof r.input.file_path === "string" ? r.input.file_path : typeof r.input.notebook_path === "string" ? r.input.notebook_path : "";
  if (FILE_WRITES.has(r.tool) && isAbsolute(file)) {
    const dir = dirname(normalize(file));
    return { rules: [`Edit(/${dir}/**)`], shaped: false, show: `${r.tool} ${file}` };
  }
  if (r.tool !== "Bash") return { rules: [r.tool], shaped: false, show: r.tool };
  const command = String(r.input.command ?? "").trim();
  const programs = new Set<string>();
  // What stands in quotes is an argument (a script given to python3, a URL), not a command of its own.
  const single = command.replace(/'[^']*'/g, "''"), bare = single.replace(/"(?:\\.|[^"\\])*"/g, '""');
  for (const part of bare.split(/&&|\|\||[;|\n]/)) {
    const words = part.trim().replace(/^(do|then|else|elif|time|!|\()\s+/, "").split(/\s+/).filter((w) => !/^[A-Za-z_]\w*=/.test(w));
    const p = words[0];
    if (!p || /^(for|while|until|if|fi|done|esac|case|function|select|in|\}|\{|\))$/.test(p) || !/^[\w./~-]+$/.test(p) || READS.has(p)) continue;
    programs.add(p);
  }
  const read = where ? readFolders(command, where) : { folders: [] };
  return { rules: [...[...programs].map((p) => `Bash(${p} *)`), ...read.folders.map((d) => `Read(/${d}/**)`)], shaped: SHAPED.test(single), show: command, ...(read.noRule ? { noRule: read.noRule } : {}) };
}

/** Whether a refused shell command only looked at files in the holder's own folders (`folder`: one, or several): its file tools read those without asking, so there is nothing for the user to allow. */
export function ownReading(r: Pick<Refused, "tool" | "input">, folder: string | string[]): boolean {
  if (r.tool !== "Bash" || rulesFor(r).rules.length) return false;
  const command = String(r.input.command ?? "");
  // Writing, a command inside a command, a variable or a way up: not judged here, the user sees it.
  if (/[<>`$~]|\.\.|\b(cd|which)\b/.test(command.replace(/\s2>(&1|\/dev\/null)/g, ""))) return false;
  // Every absolute path in it, in quotes or not, is in one of the folders.
  const roots = [folder].flat().map((f) => f.replace(/\/+$/, ""));
  return [...command.matchAll(/(?:^|[\s"'=:,(|;&])(\/[^\s"';|&)]*)/g)].every(([, p]) => roots.some((root) => p === root || p.startsWith(`${root}/`)));
}

/** A rule the hub does not take, or none to take: said with a `why` the page can tell apart (`no-rule`: there is none to allow; `not-a-rule`: what was written is no rule). */
export class RuleError extends Error {
  readonly why: "no-rule" | "not-a-rule";
  constructor(why: RuleError["why"], message: string) {
    super(message);
    this.why = why;
  }
}

/** The tools Claude Code names (2.1.352 lists them when it starts), and the ones earlier versions had: what a rule may be by its bare name. */
const TOOLS = new Set([
  "Bash", "Read", "Edit", "Write", "MultiEdit", "NotebookEdit", "Glob", "Grep", "LS", "WebFetch", "WebSearch", "Agent", "Task", "Skill", "ToolSearch", "TodoWrite",
  "AskUserQuestion", "EnterPlanMode", "ExitPlanMode", "EnterWorktree", "ExitWorktree", "BashOutput", "KillShell", "TaskStop", "Monitor", "SlashCommand", "Workflow",
  "CronCreate", "CronDelete", "CronList", "ListAgents", "McpTaskCheck", "PushNotification", "RemoteTrigger", "ReportFindings", "ScheduleWakeup", "SendMessage",
]);

/**
 * Whether a line is a rule as Claude Code writes one, for a post's "may use without asking": a
 * tool with what it may be used on (Bash(curl *), Edit(//folder/**): the folder's name in any
 * script), a tool of an MCP server (mcp__server, mcp__server__tool), or a tool's bare name. A
 * bare name is one Claude Code has, or one of `named` (what the post was refused, what it was
 * allowed before): any other word (an answer written into the box, "Retry") is no rule, and kept
 * as one it would allow nothing while looking as if it did. The other CLIs are given none of
 * these (launch.ts), so there is no other way of writing one to take.
 */
export function isRule(line: string, named: ReadonlySet<string> = new Set()): boolean {
  if (line.length > 200 || !/^[A-Za-z_][\p{L}\p{M}\p{N}\w .:*()/~=,@-]*$/u.test(line)) return false;
  return /^mcp__[\w-]+(__[\w*-]+)?$/.test(line) || /^[A-Za-z_]\w*\(.+\)$/u.test(line) || TOOLS.has(line) || named.has(line);
}
