// Is each vendor's CLI signed in, and how much of the account's usage windows is used?
// The hub asks the CLIs themselves and reads nothing from their credential stores:
//   Claude Code  `claude auth status`            → JSON; exit code 1 when signed out
//   Codex        `codex app-server`              → account/read, account/rateLimits/read
//   agy          `agy models`                    → lists models, or "Please sign in…" and exit 1
// Checked against Claude Code 2.1.319, codex-cli 0.167.0 and agy 1.5.3, signed in and (with
// an empty config folder) signed out. Only Codex answers a question about limits; Claude
// Code mentions its limits while an agent runs (claudeLimit in the adapter), agy never does.
// Nothing here signs anyone in or out.
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import type { Account, Limit, Platform } from "../core/types.ts";
import { JsonRpcProcess, resolveCommand } from "../adapters/jsonrpc.ts";

/**
 * What to type in a terminal to sign in. The office never signs anyone in itself. The UI has
 * the same three lines (src/ui/accounts.js); a test keeps them equal.
 */
export const SIGN_IN: Record<Platform, string> = { claude: "claude auth login", codex: "codex login", agy: "agy", pi: "pi auth login <provider>" };

/** How long a CLI may take to say whether it is signed in: ATRIUM_ACCOUNT_TIMEOUT seconds, default 20. */
const timeoutMs = () => (Number(process.env.ATRIUM_ACCOUNT_TIMEOUT) > 0 ? Number(process.env.ATRIUM_ACCOUNT_TIMEOUT) * 1000 : 20_000);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The last line a CLI printed: where it says what went wrong. */
const lastLine = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean).pop()?.slice(0, 200);

/**
 * `model` matters for Pi only: it has no account of its own, it signs in to model providers,
 * so "signed in" is asked about the provider of the model its agents would run on.
 */
export async function checkAccount(platform: Platform, model?: string): Promise<Account> {
  const at = Date.now();
  const found = (a: Omit<Account, "platform" | "checkedAt">): Account => ({ platform, checkedAt: at, ...a });
  try {
    if (platform === "claude") {
      const env = { ...process.env };
      delete env.CLAUDECODE;
      delete env.CLAUDE_CODE_ENTRYPOINT;
      return found(claudeAccount((await run("claude", ["auth", "status"], env)).stdout));
    }
    if (platform === "pi") {
      if (!model) return found({ state: "unknown", detail: "set Pi's model (provider/id) in the settings to check its provider", limits: [] });
      const r = await run("pi", ["auth", "check", "--model", model, "--json", "--no-refresh"], process.env);
      return found(piAccount(r.stdout, model));
    }
    if (platform === "agy") {
      const r = await run("agy", ["models"], process.env);
      return found(agyAccount(r.code, r.stdout + r.stderr));
    }
    return found(await askCodex());
  } catch (e: any) {
    if (e?.code === "ENOENT" || /ENOENT/.test(String(e?.message))) return found({ state: "missing", limits: [] });
    return found({ state: "unknown", detail: String(e?.message ?? e).slice(0, 200), limits: [] });
  }
}

/** Run a CLI to its end. A non-zero exit is an answer here, not an error; not finding the CLI is. */
export function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const ms = timeoutMs();
    execFile(resolveCommand(command), args, { env, cwd: tmpdir(), timeout: ms, maxBuffer: 8 << 20 }, (err: any, stdout, stderr) => {
      if (err && typeof err.code !== "number") return reject(err.killed ? new Error(`${command} ${args.join(" ")} did not answer in ${ms / 1000}s`) : err);
      resolve({ code: err ? err.code : 0, stdout, stderr });
    });
  });
}

async function askCodex(): Promise<Omit<Account, "platform" | "checkedAt">> {
  let failed: ((e: Error) => void) | undefined;
  const gone = new Promise<never>((_, reject) => (failed = reject));
  const rpc = new JsonRpcProcess("codex", ["app-server"], tmpdir(), process.env, {
    header: false,
    onNotification: () => {},
    onRequest: (_m, _p, _reply, fail) => fail("not supported by the account check"),
    onExit: () => failed?.(new Error("codex app-server exited before it answered")),
  });
  // spawn reports a missing binary through the pending request, which then rejects with ENOENT in its message
  const ms = timeoutMs();
  const timer = setTimeout(() => failed?.(new Error(`codex app-server did not answer in ${ms / 1000}s`)), ms);
  try {
    const ask = (method: string, params: unknown) => Promise.race([rpc.request(method, params), gone]);
    await ask("initialize", { clientInfo: { name: "atrium", version: "0.0.1" } });
    rpc.notify("initialized");
    const read = await ask("account/read", { refreshToken: false });
    // Signed out, this is refused; so is it for an API key, which has no such windows.
    const limits = read?.account ? await ask("account/rateLimits/read", null).catch(() => undefined) : undefined;
    return codexAccount(read, limits);
  } finally {
    clearTimeout(timer);
    failed = undefined;
    rpc.kill();
  }
}

// ---- what the CLIs answer, made into one shape --------------------------------------------

/** The JSON `claude auth status` prints. Its e-mail and organisation fields are not kept. */
export function claudeAccount(stdout: string): Omit<Account, "platform" | "checkedAt"> {
  let s: any;
  try { s = JSON.parse(stdout); } catch { return { state: "unknown", detail: lastLine(stdout) ?? "claude auth status printed nothing", limits: [] }; }
  if (typeof s?.loggedIn !== "boolean") return { state: "unknown", detail: "claude auth status did not say whether it is signed in", limits: [] };
  if (!s.loggedIn) return { state: "out", limits: [] };
  const plan = typeof s.subscriptionType === "string" && s.subscriptionType ? `Claude ${cap(s.subscriptionType)}`
    : typeof s.authMethod === "string" && s.authMethod && s.authMethod !== "none" ? s.authMethod : undefined;
  return { state: "in", plan, limits: [] };
}

/** The answers to Codex's `account/read` and, when signed in, `account/rateLimits/read`. */
export function codexAccount(read: any, limits?: any): Omit<Account, "platform" | "checkedAt"> {
  const a = read?.account;
  if (!a) {
    // With a model provider of the user's own, Codex needs no OpenAI sign-in at all.
    return read?.requiresOpenaiAuth === false ? { state: "in", plan: "no sign-in needed", limits: [] } : { state: "out", limits: [] };
  }
  const plan = a.type === "chatgpt" ? `ChatGPT${a.planType ? ` ${cap(String(a.planType))}` : ""}` : a.type === "apiKey" ? "API key" : String(a.type ?? "") || undefined;
  return { state: "in", plan, limits: codexLimits(limits?.rateLimits) };
}

/** How `agy models` ended: it lists the models when signed in and asks to sign in otherwise. */
export function agyAccount(code: number | null, output: string): Omit<Account, "platform" | "checkedAt"> {
  if (code === 0) return { state: "in", limits: [] };
  if (/sign in|log ?in|authenticat/i.test(output)) return { state: "out", limits: [] };
  return { state: "unknown", detail: lastLine(output) ?? `agy models exited with ${code}`, limits: [] };
}

/** The JSON `pi auth check --json` prints: ready, not_ready or invalid for one provider. */
export function piAccount(stdout: string, model: string): Omit<Account, "platform" | "checkedAt"> {
  let j: any;
  try { j = JSON.parse(stdout); } catch { return { state: "unknown", detail: lastLine(stdout) ?? "pi auth check printed nothing", limits: [] }; }
  if (j.status === "ready") return { state: "in", plan: String(j.provider ?? model.split("/")[0]), limits: [] };
  if (j.status === "not_ready") return { state: "out", detail: `not signed in to ${j.provider ?? "the provider of " + model}: pi auth login ${j.provider ?? "<provider>"}`, limits: [] };
  return { state: "unknown", detail: String(j.reason ?? j.status ?? "unknown answer").slice(0, 200), limits: [] };
}

const WARN_AT = 80;

/** Codex's `RateLimitSnapshot`: a primary and a secondary window, each with a share used. */
export function codexLimits(snapshot: any): Limit[] {
  const out: Limit[] = [];
  for (const w of [snapshot?.primary, snapshot?.secondary]) {
    if (!w || typeof w.usedPercent !== "number") continue;
    out.push({
      windowMins: typeof w.windowDurationMins === "number" ? w.windowDurationMins : undefined,
      usedPercent: w.usedPercent,
      state: w.usedPercent >= 100 ? "reached" : w.usedPercent >= WARN_AT ? "warning" : "ok",
      resetsAt: typeof w.resetsAt === "number" ? w.resetsAt * 1000 : undefined,
    });
  }
  return out;
}
