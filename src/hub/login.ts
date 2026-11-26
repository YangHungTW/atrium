// Who may use the hub from another computer. The hub was made for one computer: whatever
// reaches it over loopback (a browser here, an agent's office tools, an SSH tunnel) is the
// user. Opened to the network it asks everyone else for a password first, since whoever
// reaches it can have agents run commands on this computer.
//
// Kept in one file beside the data, readable by the user alone: the password as a salted
// scrypt hash, whether the network is let in, and the sessions (hashed, so that the file
// does not hold anything that signs in).
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";

export const MIN_PASSWORD = 10;
const SESSION_MS = 30 * 24 * 3600_000;
/** Wrong passwords one address may send in a while before it must wait. */
const TRIES = 5, TRIES_MS = 5 * 60_000;

interface Kept { salt?: string; hash?: string; lan?: boolean; sessions?: Record<string, number> }

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export class Login {
  #file: string;
  #kept: Kept = {};
  #tries = new Map<string, number[]>();
  #now: () => number;

  constructor(file: string, now: () => number = Date.now) {
    this.#file = file;
    this.#now = now;
    if (existsSync(file)) try { this.#kept = JSON.parse(readFileSync(file, "utf8")); } catch { this.#kept = {}; }
  }

  get hasPassword(): boolean { return Boolean(this.#kept.salt && this.#kept.hash); }
  /** Whether other computers are let in: asked for, and there is a password to ask them for. */
  get open(): boolean { return Boolean(this.#kept.lan) && this.hasPassword; }
  get wanted(): boolean { return Boolean(this.#kept.lan); }

  /** A new password signs everyone out. */
  setPassword(password: string): void {
    if (typeof password !== "string" || password.length < MIN_PASSWORD) throw new Error(`the password must have at least ${MIN_PASSWORD} characters`);
    if (password.length > 1024) throw new Error("the password is too long");
    const salt = randomBytes(16);
    this.#kept.salt = salt.toString("hex");
    this.#kept.hash = scryptSync(password, salt, 32).toString("hex");
    this.#kept.sessions = {};
    this.#save();
  }

  setOpen(on: boolean): void {
    if (on && !this.hasPassword) throw new Error("set a password first");
    this.#kept.lan = on;
    if (!on) this.#kept.sessions = {};
    this.#save();
  }

  /** Seconds this address must wait before it may try a password again; 0: it may. */
  mustWait(address: string): number {
    const now = this.#now(), recent = (this.#tries.get(address) ?? []).filter((t) => now - t < TRIES_MS);
    this.#tries.set(address, recent);
    return recent.length >= TRIES ? Math.ceil((recent[0] + TRIES_MS - now) / 1000) : 0;
  }

  /** The session of whoever sent the right password, to keep in a cookie; undefined: it was wrong. */
  signIn(password: string, address: string): string | undefined {
    if (!this.open || this.mustWait(address)) return undefined;
    const right = Buffer.from(this.#kept.hash!, "hex"), given = scryptSync(String(password), Buffer.from(this.#kept.salt!, "hex"), 32);
    if (!timingSafeEqual(right, given)) { this.#tries.get(address)!.push(this.#now()); return undefined; }
    this.#tries.delete(address);
    const token = randomBytes(32).toString("base64url"), now = this.#now();
    const sessions = Object.fromEntries(Object.entries(this.#kept.sessions ?? {}).filter(([, until]) => until > now));
    sessions[sha(token)] = now + SESSION_MS;
    this.#kept.sessions = sessions;
    this.#save();
    return token;
  }

  signedIn(token: string | undefined): boolean {
    if (!token || !this.open) return false;
    return (this.#kept.sessions?.[sha(token)] ?? 0) > this.#now();
  }

  signOut(token: string | undefined): void {
    if (!token || !this.#kept.sessions?.[sha(token)]) return;
    delete this.#kept.sessions[sha(token)];
    this.#save();
  }

  #save(): void {
    writeFileSync(this.#file, JSON.stringify(this.#kept, null, 2), { mode: 0o600 });
    chmodSync(this.#file, 0o600);
  }
}

/** Whether a connection comes from this computer itself. */
export function isLoopback(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

export const SESSION_COOKIE = "openplan_session";
export const SESSION_SECONDS = SESSION_MS / 1000;

export function cookieOf(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}
