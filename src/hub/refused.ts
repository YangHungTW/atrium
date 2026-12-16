// What the holder of a post tried and was refused. A post runs with "refuse what was not
// allowed, never ask" (see launch.ts), so a refusal is silent: the holder works around it or
// goes without. Here it is read back from Claude Code's own record of the session, so that the
// user can see it afterwards and allow it for the next time. Nothing is allowed here.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";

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

/**
 * The rules that would let a refused call through, as Claude Code writes them, and what to show
 * the user of it. For a shell command: one rule per program that does more than read, each
 * allowing that program with any arguments (measured on Claude Code 2: a chain or a pipe runs
 * when every part of it is allowed). `shaped`: the command is a loop or the like, which stays
 * refused under such rules; only the plain commands in it would run, one at a time.
 */
export function rulesFor(r: Pick<Refused, "tool" | "input">): { rules: string[]; shaped: boolean; show: string } {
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
  return { rules: [...programs].map((p) => `Bash(${p} *)`), shaped: SHAPED.test(single), show: command };
}

/** Whether a refused shell command only looked at files in `folder`: the holder's file tools read those without asking, so there is nothing for the user to allow. */
export function ownReading(r: Pick<Refused, "tool" | "input">, folder: string): boolean {
  if (r.tool !== "Bash" || rulesFor(r).rules.length) return false;
  const command = String(r.input.command ?? "");
  // Writing, a command inside a command, a variable or a way up: not judged here, the user sees it.
  if (/[<>`$~]|\.\.|\b(cd|which)\b/.test(command.replace(/\s2>(&1|\/dev\/null)/g, ""))) return false;
  // Every absolute path in it, in quotes or not, is in the folder.
  const root = folder.replace(/\/+$/, "");
  return [...command.matchAll(/(?:^|[\s"'=:,(|;&])(\/[^\s"';|&)]*)/g)].every(([, p]) => p === root || p.startsWith(`${root}/`));
}
