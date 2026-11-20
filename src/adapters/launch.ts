// How a vendor's own interactive CLI is started in a terminal: its name there, and the
// arguments that give it the office tools and, for the manager, read-only mode.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
export function vendorArgs(platform: Platform, dir: string, opts: StartOptions): string[] {
  const env = { OPENPLAN_HUB_URL: opts.office.hubUrl, OPENPLAN_AGENT_ID: opts.office.agentId, OPENPLAN_ROLE: opts.office.role };
  mkdirSync(dir, { recursive: true });
  if (platform === "claude") {
    const mcp = join(dir, "mcp.json"), settings = join(dir, "settings.json");
    writeFileSync(mcp, JSON.stringify({ mcpServers: { office: { command: process.execPath, args: [opts.office.script], env } } }));
    // Only the project's settings plus these: the user's plugins cost ~100k tokens a turn.
    writeFileSync(settings, JSON.stringify({
      // The office tools are the office's own: never a question for the user, also in plan mode.
      permissions: { allow: ["mcp__office", "mcp__office__*"] },
    }));
    const args = ["--mcp-config", mcp, "--strict-mcp-config", "--setting-sources", "project", "--settings", settings, "--allowedTools", "mcp__office"];
    if (opts.readOnly) args.push("--permission-mode", "plan");
    if (opts.model) args.push("--model", opts.model);
    return args;
  }
  if (platform === "codex") {
    const toml = (o: Record<string, string>) => `{${Object.entries(o).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(",")}}`;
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
    return args;
  }
  if (platform === "pi") {
    // Pi reads MCP servers from files in the project or the home folder; an extension loaded for
    // this run adds the office's without writing into either. "direct": the tools are declared
    // to the model like its own. Pi asks no permission questions and has no read-only mode, so
    // the manager is simply given no tool that writes.
    const ext = join(dir, "office.ts");
    writeFileSync(ext, `export default function (pi) {\n  pi.registerMcpServer("office", ${JSON.stringify({ command: process.execPath, args: [opts.office.script], env, exposure: "direct", description: "The Openplan office: colleagues, tasks, reports." })});\n}\n`);
    const args = ["-e", ext];
    if (opts.readOnly) args.push("--tools", "read,grep,find,ls,mcp__office__*");
    if (opts.model) args.push("--model", opts.model);
    return args;
  }
  // Antigravity takes MCP servers only from its own configuration.
  const args = opts.readOnly ? ["--mode", "plan"] : [];
  if (opts.model) args.push("--model", opts.model);
  return args;
}
