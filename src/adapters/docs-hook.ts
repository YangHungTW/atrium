// Claude Code's PreToolUse hook for the file tools that write (Edit, Write, MultiEdit) of an agent
// with folders of its own to write in: its office's documents folder (StartOptions.writeDirs). It
// lets that agent Read there too (a file is read before it is edited); a read anywhere else it
// leaves to the agent's permissions as they are.
// Which folders those are is decided here, by the path the file really lands at, never by a
// permission rule: a folder's name is no pattern then, whatever it holds (**, 市*, [x]).
//
// Run by Claude Code as `node docs-hook.ts <config.json>`: the hook's input on stdin, the folders
// in the config the hub wrote beside the agent's settings, where the agent cannot write. Whatever
// is not plainly inside one of them is refused, and so is anything that goes wrong here.
import { readFileSync, realpathSync } from "node:fs";

// The system's realpath(3): it resolves a .. after a link where the link leads. Node's own
// realpathSync takes the .. away from the string first, so "own/out/../x" (out a link to elsewhere)
// would seem to be in "own".
const real = (p: string) => realpathSync.native(p);
import { basename, dirname, isAbsolute, join, sep } from "node:path";

export interface Decision { allow: boolean; reason: string }

/** The tools this hook decides for: the file tools that write, and Read in the agent's own folders. */
export const DOCS_HOOK_TOOLS = "Edit|Write|MultiEdit|Read";

const deny = (reason: string): Decision => ({ allow: false, reason });

/**
 * Where a path really is, as the file system will resolve it when the file is written: the file's
 * own real path when it is there, else its nearest folder that is there, made real, with the
 * names below it that do not exist yet (none of them . or ..). Undefined when that cannot be said.
 */
export function landing(file: string): string | undefined {
  try { return real(file); } catch {}
  const rest: string[] = [];
  let at = file;
  for (;;) {
    const name = basename(at), up = dirname(at);
    if (!name || name === "." || name === ".." || up === at) return undefined;
    rest.unshift(name);
    try { return join(real(up), ...rest); } catch {}
    at = up;
  }
}

/**
 * Whether the hook lets a write through: only to a file inside one of `dirs`, by where it really
 * lands. A Read there is let through too; one elsewhere gets no word from here (undefined).
 */
export function docsDecision(input: unknown, dirs: string[]): Decision | undefined {
  const i = input as { tool_name?: unknown; tool_input?: { file_path?: unknown }; cwd?: unknown } | null;
  if (!i || typeof i !== "object") return deny("讀不到這次寫入的內容，所以不寫。");
  const file = i.tool_input?.file_path, cwd = i.cwd;
  if (typeof file !== "string" || !file.trim() || file.includes("\0")) return deny("這次寫入沒有給檔案路徑，所以不寫。");
  // Joined, never normalized: a .. after a link is the file system's to resolve, not this string's.
  const path = isAbsolute(file) ? file : typeof cwd === "string" && isAbsolute(cwd) ? `${cwd}/${file}` : undefined;
  if (!path) return deny(`看不出 ${file} 在哪裡，所以不寫。`);
  const lands = landing(path);
  if (!lands) return deny(`${file} 不是可以寫的檔案路徑。`);
  const own = dirs.flatMap((d) => { try { return [real(d)]; } catch { return []; } });
  const inside = own.some((d) => lands.startsWith(d + sep));
  if (i.tool_name === "Read") return inside ? { allow: true, reason: "讀自己 office 的文件資料夾裡的檔案。" } : undefined;
  if (inside) return { allow: true, reason: "寫在自己 office 的文件資料夾裡。" };
  return deny(`只能寫在自己 office 的文件資料夾（${dirs.join("、") || "沒有"}）裡；${file} 不在裡面。`);
}

/** What Claude Code reads from a PreToolUse hook. */
export const hookOutput = (d: Decision) => JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: d.allow ? "allow" : "deny", permissionDecisionReason: d.reason } });

if (import.meta.main) {
  // Anything thrown, anywhere: exit code 2, which Claude Code takes as a refusal, its reason on stderr.
  const fail = (why: string) => { process.stderr.write(`檢查寫入位置時出錯（${why}），所以不寫。\n`); process.exit(2); };
  process.on("uncaughtException", (e) => fail(String(e?.message ?? e)));
  try {
    const dirs = JSON.parse(readFileSync(process.argv[2], "utf8")).dirs;
    if (!Array.isArray(dirs) || !dirs.every((d) => typeof d === "string" && isAbsolute(d))) throw new Error("沒有可寫的資料夾設定");
    let input: unknown;
    try { input = JSON.parse(readFileSync(0, "utf8")); } catch { input = undefined; }
    const d = docsDecision(input, dirs);
    if (d) process.stdout.write(hookOutput(d));
    process.exit(0);
  } catch (e: any) {
    fail(String(e?.message ?? e));
  }
}
