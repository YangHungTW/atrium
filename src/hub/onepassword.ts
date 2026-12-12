// What signs a connection in, kept in 1Password instead of on this computer: the connection holds
// a reference (op://vault/item/field) and the hub reads the value with 1Password's own program
// (`op`) each time the connection starts. The hub signs in as a service account, which sees only
// the vaults the user gave it. Its token is kept like the other sign-ins (Secrets, 0600), given to
// `op` in its environment alone, and is never answered, logged or given to an agent; nor is a value.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import type { Secrets } from "./secrets.ts";

const SERVICE = "onepassword";
const PROGRAMS = ["/opt/homebrew/bin/op", "/usr/local/bin/op"];
/** A reference, alone or after "Bearer " (or another scheme's name), as a header has it. */
const REFERENCE = /^((?:[A-Za-z][\w-]{0,30} )?)(op:\/\/[^\u0000-\u001f"]{3,400})$/;

/** The reference in a value, and what stands before it; undefined: an ordinary value. */
export function referenceIn(value: string): { before: string; ref: string } | undefined {
  const m = REFERENCE.exec(value.trim());
  return m ? { before: m[1], ref: m[2] } : undefined;
}

/** Runs `op`: what it printed, or a rejection with what it said. */
export type RunOp = (args: string[], env: Record<string, string>) => Promise<string>;

const runOp: RunOp = (args, env) => new Promise((done, fail) => {
  const program = PROGRAMS.find((p) => existsSync(p));
  if (!program) return fail(new Error("1Password's command line program (op) is not installed on this Mac."));
  execFile(program, args, { env, timeout: 20_000, maxBuffer: 1024 * 1024 }, (err, out, said) => (err ? fail(new Error(String(said || "").trim() || "1Password did not answer.")) : done(out)));
});

export interface OnePasswordView { installed: boolean; connected: boolean; vaults: string[] }

export class OnePassword {
  #secrets: Secrets;
  #run: RunOp;
  #installed: () => boolean;

  constructor(opts: { secrets: Secrets; run?: RunOp }) {
    this.#secrets = opts.secrets;
    this.#run = opts.run ?? runOp;
    this.#installed = opts.run ? () => true : () => PROGRAMS.some((p) => existsSync(p));
  }

  #kept(): { token: string; vaults: string[] } | undefined {
    const k = this.#secrets.readUserClient(SERVICE);
    return k && typeof k.token === "string" ? { token: k.token, vaults: Array.isArray(k.vaults) ? k.vaults.map(String) : [] } : undefined;
  }

  /** What the page is told: never the token. */
  get view(): OnePasswordView {
    const k = this.#kept();
    return { installed: this.#installed(), connected: Boolean(k), vaults: k?.vaults ?? [] };
  }

  /** `op` as the service account alone: nothing of the hub's environment, and never the desktop app (which would ask on the screen). */
  async #op(token: string, args: string[]): Promise<string> {
    const env = { PATH: "/usr/bin:/bin", HOME: process.env.HOME ?? "", OP_SERVICE_ACCOUNT_TOKEN: token, OP_BIOMETRIC_UNLOCK_ENABLED: "false", OP_LOAD_DESKTOP_APP_SETTINGS: "false" };
    try { return await this.#run(args, env); } catch (err: any) {
      const said = String(err?.message ?? err).split("\n")[0].replace(/^\[ERROR\] [\d/]+ [\d:]+ /, "").replaceAll(token, "…").slice(0, 200);
      throw new Error(`1Password: ${said}`);
    }
  }

  /** Keep a service account's token, once 1Password says it is good: which vaults it sees is kept with it, for the page. */
  async connect(given: unknown): Promise<OnePasswordView> {
    const token = String(given ?? "").trim();
    if (!/^ops_[A-Za-z0-9_=-]{20,4000}$/.test(token)) throw new Error("That is not a 1Password service account token: those start with ops_.");
    let vaults: string[];
    const out = await this.#op(token, ["vault", "list", "--format", "json"]);
    try { vaults = JSON.parse(out).map((v: any) => String(v.name).slice(0, 80)); } catch { throw new Error("1Password's answer could not be read."); }
    if (!vaults.length) throw new Error("This service account sees no vault: give it one in 1Password, then try again.");
    this.#secrets.writeUserClient(SERVICE, { token, vaults });
    return this.view;
  }

  /** Forget the token. The connections that hold a reference stop working the next time they start. */
  forget(): void {
    this.#secrets.removeUserClient(SERVICE);
  }

  /** A value as it is sent: a reference is read from 1Password now, anything else is given back as it is. */
  async resolve(value: string): Promise<string> {
    const found = referenceIn(value);
    if (!found) return value;
    const k = this.#kept();
    if (!k) throw new Error("This value is in 1Password, which is not connected: connect it in Settings.");
    const read = (await this.#op(k.token, ["read", "--no-newline", found.ref])).trim();
    if (!read || /[\r\n\0]/.test(read) || read.length > 4096) throw new Error("1Password: that field is empty, or is not one line of text.");
    return found.before + read;
  }
}
