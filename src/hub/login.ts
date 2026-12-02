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

/** One address this computer has on a network, as the system reports it (os.networkInterfaces). */
export interface OwnAddress { address: string; netmask: string; family: string | number; internal: boolean }

/** What a request carries once something stood between the browser and the hub: a tunnel, a reverse proxy. */
export const FORWARD_HEADERS = ["x-forwarded-for", "x-forwarded-proto", "x-forwarded-host", "forwarded", "cf-connecting-ip", "cf-ray"];

/** An IPv4 address as it is written, also when it came in over a socket that speaks both (::ffff:10.0.1.9). */
export function plainAddress(address: string | undefined): string {
  return String(address ?? "").trim().toLowerCase().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, "");
}

function v4(address: string): number | undefined {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (!m || m.slice(1).some((n) => Number(n) > 255)) return undefined;
  return m.slice(1).reduce((sum, n) => sum * 256 + Number(n), 0);
}

const lanOf = (own: OwnAddress[]) => own.filter((n) => !n.internal && (n.family === "IPv4" || n.family === 4) && v4(n.address) !== undefined);

/** Whether an address is on a network this computer is on itself: the same subnet as one of its own addresses. IPv4 only. */
export function onOwnNetwork(address: string | undefined, own: OwnAddress[]): boolean {
  const from = v4(plainAddress(address));
  if (from === undefined) return false;
  return lanOf(own).some((n) => {
    const mask = v4(n.netmask), mine = v4(n.address)!;
    // A mask of nothing would make every address a neighbour.
    return mask !== undefined && mask !== 0 && ((from & mask) >>> 0) === ((mine & mask) >>> 0);
  });
}

/** The names this computer is reached by on its own networks: each of its addresses, with the hub's port. */
export function ownHosts(own: OwnAddress[], port: number): string[] {
  return lanOf(own).map((n) => `${n.address}:${port}`);
}

/** Why a request from another computer may not change who uses a connection. */
export type NoUpdate = "signin" | "proxy" | "network";

/**
 * Whether a request that is not from this computer may change who uses a connection, and if
 * not, why. It may only when all of this holds: it is signed in; it came straight to one of
 * this computer's own addresses (no tunnel or proxy in between, by its headers, by the host it
 * names, and by the addresses the user listed as proxies); and it comes from a network this
 * computer is on itself. A tunnel reaches the hub from the same network, so where a request
 * comes from is never enough alone.
 */
export function noUpdateFromNetwork(q: { signedIn: boolean; address: string | undefined; host: string | undefined; headers: Record<string, unknown>; port: number; own: OwnAddress[]; proxies: ReadonlySet<string> }): NoUpdate | undefined {
  if (!q.signedIn) return "signin";
  if (FORWARD_HEADERS.some((name) => q.headers[name] !== undefined)) return "proxy";
  if (q.proxies.has(plainAddress(q.address))) return "proxy";
  if (!ownHosts(q.own, q.port).includes(String(q.host ?? "").trim().toLowerCase())) return "proxy";
  if (!onOwnNetwork(q.address, q.own)) return "network";
  return undefined;
}

/** The addresses named in ATRIUM_PROXIES (separated by commas): where a tunnel or proxy reaches the hub from. */
export function proxiesOf(text: string | undefined): Set<string> {
  return new Set(String(text ?? "").split(",").map(plainAddress).filter(Boolean));
}

export const SESSION_COOKIE = "atrium_session";
export const SESSION_SECONDS = SESSION_MS / 1000;

export function cookieOf(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}
