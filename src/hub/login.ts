// Who may use the hub. The hub was made for one computer, and opened to the network it asks
// everyone else for a password first, since whoever reaches it can have agents run commands on
// this computer.
//
// On this computer too, what decides (approving, landing, the settings, a terminal) is for the
// user, not for a program that happens to run here (an agent's shell): a browser on it is
// signed in by a one-time code the hub hands it in the URL it opens it at, or by the password
// where there is one (a browser through an SSH tunnel). The agents' office tools need neither.
//
// Kept in one file beside the data, readable by the user alone: the password as a salted
// scrypt hash, whether the network is let in, the sessions (hashed, so that the file does not
// hold anything that signs in) and the wrong passwords. A one-time code is never written down.
//
// Wrong passwords are counted for the account, not for an address: every request from outside
// comes through the NAS with the same address, so counting by address let anyone out there lock
// the user out, and a restart forgot it all. Other computers and this one are counted apart, so
// that guessing from outside never locks this computer out.
//
// Other computers sign in with the password and a second step: a 6-digit code of an
// authenticator app (TOTP, RFC 6238), or one of ten backup codes. It is bound on this computer
// alone, and until it is, other computers are not let in at all.
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { makePrivate } from "./perms.ts";

export const MIN_PASSWORD = 10;
/**
 * How long a session holds. One signed in by the password is also what another computer holds
 * (through the NAS, from outside), so it holds a week; this computer's browser, signed in by a
 * one-time code that only this computer is handed, 30 days.
 */
const AWAY_MS = 7 * 24 * 3600_000, HERE_MS = 30 * 24 * 3600_000;
/** Wrong passwords in a row before the account must wait, from one side. */
const TRIES = 5;
/** How long the first wait is; each one after it twice the one before, up to LOCK_MAX_MS. */
const LOCK_MS = 5 * 60_000, LOCK_MAX_MS = 60 * 60_000;
/** A day without a wrong password forgets the ones before it and how long the waits had grown. */
const FORGET_MS = 24 * 3600_000;
/** The one account there is. */
const ACCOUNT = "owner";
/** How long a one-time code for this computer's browser may wait to be used. */
export const CODE_MS = 60_000;
/** A code of the authenticator app: one each 30 seconds, of 6 digits; the one before and the one after are taken too (a clock a little off). */
const STEP_MS = 30_000, DIGITS = 6, DRIFT = 1;
/** How many backup codes are given when two-step verification is bound, and how long a binding begun may wait for its first code. */
export const BACKUP_CODES = 10;
const BIND_MS = 10 * 60_000;

/** Where a password was sent from: another computer, or this one over loopback. Each is counted apart. */
type Side = "away" | "here";
/** One side's wrong passwords: how many in a row, how many waits so far, until when it waits now, and when the last one came. */
interface Tries { wrong: number; locks: number; until: number; last: number }

/**
 * How a session was signed in: from another computer by the password and two-step verification, on
 * this computer by the password alone, or this computer's browser by a one-time code. Only "two-step"
 * lets another computer in.
 */
export type SessionVia = "two-step" | "here-password" | "here-code";
/** A session as kept: until when it holds, and how it was signed in. */
interface Session { until: number; via: SessionVia }

/**
 * `sessions`: signed in by the password (from another computer with two-step verification, or on
 * this one); `here`: this computer's browser, signed in by a one-time code; `tries`: the wrong
 * passwords, by account and then by side.
 */
interface Kept { salt?: string; hash?: string; lan?: boolean; sessions?: Record<string, Session>; here?: Record<string, Session>; tries?: Record<string, Partial<Record<Side, Tries>>>; twoStep?: TwoStep }

/**
 * Sessions as read from the file. One written before sessions said how they were signed in (only
 * until when) is taken for the weakest it may have been in its table: the password alone on this
 * computer, or a one-time code. Neither lets another computer in.
 */
function sessionsOf(kept: unknown, via: SessionVia): Record<string, Session> {
  if (!kept || typeof kept !== "object") return {};
  const out: Record<string, Session> = {};
  for (const [key, v] of Object.entries(kept)) {
    if (typeof v === "number") out[key] = { until: v, via };
    else if (v && typeof v === "object" && typeof v.until === "number" && ["two-step", "here-password", "here-code"].includes(v.via)) out[key] = { until: v.until, via: v.via };
  }
  return out;
}
/**
 * Two-step verification once bound: the authenticator app's secret (base32), the steps whose code
 * was used (those that could still be taken, so that a code signs in once), and the hashes of the
 * backup codes not used yet.
 */
interface TwoStep { secret: string; used: number[]; backup: string[] }

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
/** What a session is kept by: the hash of its cookie, never the cookie. */
export const sessionKey = (token: string) => sha(token);

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** Bytes as base32 (RFC 4648), without padding: how an authenticator app is given a secret. */
export function base32(bytes: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += BASE32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return bits ? out + BASE32[(value << (5 - bits)) & 31] : out;
}

/** Base32 (RFC 4648) back to bytes: a secret as an authenticator app is given it. */
export function unbase32(text: string): Buffer {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of text.toUpperCase().replace(/=+$/, "")) {
    const i = BASE32.indexOf(ch);
    if (i < 0) throw new Error("not base32");
    value = ((value << 5) | i) & 0xffff;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** The code of a counter (HOTP, RFC 4226): the HMAC of it, cut down to `digits` digits. */
function hotp(key: Buffer, counter: number, digits = DIGITS, algorithm = "sha1"): string {
  const moving = Buffer.alloc(8);
  moving.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac(algorithm, key).update(moving).digest();
  const at = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}

/** The code an authenticator app shows at a time (TOTP, RFC 6238): of the 30-second step it falls in. */
export function totp(key: Buffer, at: number, opts: { digits?: number; algorithm?: "sha1" | "sha256" | "sha512" } = {}): string {
  return hotp(key, Math.floor(at / STEP_MS), opts.digits, opts.algorithm);
}

/** A backup code as it is written (`xxxx-xxxx`), and as it is compared: lower case, without spaces or dashes. */
const plainCode = (code: string) => String(code).replace(/[\s-]/g, "").toLowerCase();
const sameText = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class Login {
  #file: string;
  #kept: Kept = {};
  #now: () => number;
  /** The one code that may sign this computer's browser in now: its hash, and until when. */
  #code?: { hash: string; until: number };
  /** Two-step verification being bound: the secret shown, until when its first code is waited for. Never written down before it is confirmed. */
  #binding?: { secret: Buffer; until: number };

  constructor(file: string, now: () => number = Date.now) {
    this.#file = file;
    this.#now = now;
    if (existsSync(file)) try { this.#kept = JSON.parse(readFileSync(file, "utf8")); } catch { this.#kept = {}; }
    const old = JSON.stringify([this.#kept.sessions ?? {}, this.#kept.here ?? {}]);
    this.#kept.sessions = sessionsOf(this.#kept.sessions, "here-password");
    this.#kept.here = sessionsOf(this.#kept.here, "here-code");
    // Sessions given when the password's held 30 days hold a week from now at most; written down, so that restarting never lengthens them.
    const cap = now() + AWAY_MS;
    for (const s of Object.values(this.#kept.sessions)) s.until = Math.min(s.until, cap);
    if (JSON.stringify([this.#kept.sessions, this.#kept.here]) !== old) this.#save();
  }

  get hasPassword(): boolean { return Boolean(this.#kept.salt && this.#kept.hash); }
  /** Whether two-step verification is bound: what other computers sign in with besides the password. */
  get twoStep(): boolean { return Boolean(this.#kept.twoStep); }
  /** Whether other computers are let in: asked for, with a password and two-step verification to ask them for. */
  get open(): boolean { return Boolean(this.#kept.lan) && this.hasPassword && this.twoStep; }
  get wanted(): boolean { return Boolean(this.#kept.lan); }
  /** Asked for with a password, but not let in until two-step verification is bound: other computers are only told why. */
  get waitsForTwoStep(): boolean { return Boolean(this.#kept.lan) && this.hasPassword && !this.twoStep; }

  /**
   * Begin binding two-step verification (on this computer): a new secret, for the authenticator
   * app as base32 and as an otpauth URI. It is bound once a code of it is confirmed (finishTwoStep).
   */
  startTwoStep(label = "office"): { secret: string; uri: string } {
    const secret = randomBytes(20);
    this.#binding = { secret, until: this.#now() + BIND_MS };
    const text = base32(secret), name = `Atrium:${label}`;
    return { secret: text, uri: `otpauth://totp/${encodeURIComponent(name)}?${new URLSearchParams({ secret: text, issuer: "Atrium", algorithm: "SHA1", digits: String(DIGITS), period: String(STEP_MS / 1000) })}` };
  }

  /**
   * Confirm the binding begun with a code of the app: bound then, with BACKUP_CODES backup codes
   * returned (this once; only their hashes are kept). Everyone signed in from elsewhere is signed
   * out: they signed in without it. Undefined: no binding under way, or not its code.
   */
  finishTwoStep(code: string): string[] | undefined {
    const binding = this.#binding, now = this.#now();
    if (!binding || binding.until <= now) return undefined;
    const step = this.#taken(binding.secret, plainCode(code), []);
    if (step === undefined) return undefined;
    this.#binding = undefined;
    const backup = Array.from({ length: BACKUP_CODES }, () => base32(randomBytes(5)).toLowerCase().replace(/^(.{4})/, "$1-"));
    this.#kept.twoStep = { secret: base32(binding.secret), used: [step], backup: backup.map((c) => sha(plainCode(c))) };
    this.#kept.sessions = {};
    this.#save();
    return backup;
  }

  /** Unbind two-step verification (on this computer): other computers are not let in until it is bound again, and are signed out. */
  dropTwoStep(): void {
    this.#binding = undefined;
    delete this.#kept.twoStep;
    this.#kept.sessions = {};
    this.#save();
  }

  /** The step of the window around now whose code this is and that was not used yet; undefined: none. */
  #taken(secret: Buffer, code: string, used: number[]): number | undefined {
    if (!new RegExp(`^\\d{${DIGITS}}$`).test(code)) return undefined;
    const now = Math.floor(this.#now() / STEP_MS);
    for (let step = now - DRIFT; step <= now + DRIFT; step++) if (!used.includes(step) && sameText(hotp(secret, step), code)) return step;
    return undefined;
  }

  /** Whether this is the second step: a code of the app not used before, or a backup code not used before. Either is then used up. */
  #second(code: string | undefined): boolean {
    const kept = this.#kept.twoStep;
    if (!kept || !code) return false;
    const given = plainCode(code), step = this.#taken(unbase32(kept.secret), given, kept.used);
    if (step !== undefined) {
      const now = Math.floor(this.#now() / STEP_MS);
      kept.used = [...kept.used.filter((s) => s >= now - DRIFT), step];
      return true;
    }
    const hash = sha(given), at = kept.backup.findIndex((h) => sameText(h, hash));
    if (at < 0) return false;
    kept.backup.splice(at, 1);
    return true;
  }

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

  /** Seconds a password from this side must wait before it is tried; 0: it may be. `here`: over loopback. */
  mustWait(opts: { here?: boolean } = {}): number {
    const t = this.#triesOf(opts.here ? "here" : "away"), now = this.#now();
    return t && t.until > now ? Math.ceil((t.until - now) / 1000) : 0;
  }

  /**
   * The session of whoever sent the right password, to keep in a cookie; undefined: it was wrong,
   * or this side waits (then even the right one is refused, so that waiting tells nothing of it).
   * `here`: it came over loopback, where the password signs in whether or not the network is open.
   * From another computer the `code` of two-step verification is asked too: a wrong or missing one
   * counts as a wrong password, and which of the two was wrong is not told.
   */
  signIn(password: string, opts: { here?: boolean; code?: string } = {}): string | undefined {
    const side: Side = opts.here ? "here" : "away";
    if (!(opts.here ? this.hasPassword : this.open) || this.mustWait(opts)) return undefined;
    const right = Buffer.from(this.#kept.hash!, "hex"), given = scryptSync(String(password), Buffer.from(this.#kept.salt!, "hex"), 32);
    if (!timingSafeEqual(right, given) || (!opts.here && !this.#second(opts.code))) { this.#wrong(side); return undefined; }
    if (this.#kept.tries?.[ACCOUNT]?.[side]) delete this.#kept.tries[ACCOUNT][side];
    return this.#issue("sessions", opts.here ? "here-password" : "two-step");
  }

  /** This side's wrong passwords as kept, unless a day went by without one (and it waits no more). */
  #triesOf(side: Side): Tries | undefined {
    const t = this.#kept.tries?.[ACCOUNT]?.[side], now = this.#now();
    return t && (t.until > now || now - t.last < FORGET_MS) ? t : undefined;
  }

  /** One more wrong password from this side, written down: the TRIES-th in a row makes it wait, each wait twice the last. */
  #wrong(side: Side): void {
    const now = this.#now(), t = this.#triesOf(side) ?? { wrong: 0, locks: 0, until: 0, last: 0 };
    t.wrong += 1;
    t.last = now;
    if (t.wrong >= TRIES) {
      t.until = now + Math.min(LOCK_MS * 2 ** t.locks, LOCK_MAX_MS);
      t.locks += 1;
      t.wrong = 0;
    }
    ((this.#kept.tries ??= {})[ACCOUNT] ??= {})[side] = t;
    this.#save();
  }

  /**
   * Signed in from another computer: by the password and two-step verification, while the network
   * is open. A session of this computer (the password alone, or a one-time code) is none there.
   */
  signedIn(token: string | undefined): boolean {
    if (!this.open) return false;
    return this.passedTwoStep(token);
  }

  /**
   * Whether the session of this hash (sessionKey) still holds: with two-step verification
   * (`twoStep`, what another computer needs), or any of this computer's. What a sign-in begun by a
   * session keeps instead of its cookie.
   */
  holds(key: string, twoStep: boolean): boolean {
    const now = this.#now(), s = this.#kept.sessions?.[key];
    if (twoStep) return this.open && s?.via === "two-step" && s.until > now;
    return (this.#kept.here?.[key]?.until ?? 0) > now || (this.hasPassword && (s?.until ?? 0) > now);
  }

  /** Whether the session still holds and was signed in with two-step verification: what acting from another computer needs. */
  passedTwoStep(token: string | undefined): boolean {
    if (!token) return false;
    const s = this.#kept.sessions?.[sha(token)];
    return s?.via === "two-step" && s.until > this.#now();
  }

  /**
   * A new one-time code for this computer's browser (256 bits): it signs in once, within
   * CODE_MS, and only while it is the latest; the one before it no longer does.
   */
  newCode(): string {
    const code = randomBytes(32).toString("base64url");
    this.#code = { hash: sha(code), until: this.#now() + CODE_MS };
    return code;
  }

  /** The session a one-time code is exchanged for, to keep in a cookie; undefined: no such code now. A wrong code leaves the right one as it is. */
  useCode(code: string | undefined): string | undefined {
    const kept = this.#code;
    if (!code || !kept || kept.until <= this.#now()) return undefined;
    if (!timingSafeEqual(Buffer.from(sha(String(code)), "hex"), Buffer.from(kept.hash, "hex"))) return undefined;
    this.#code = undefined;
    return this.#issue("here", "here-code");
  }

  /** Signed in on this computer: by a one-time code, or by the password (which here needs no open network). */
  signedInHere(token: string | undefined): boolean {
    if (!token) return false;
    const key = sha(token), now = this.#now();
    return (this.#kept.here?.[key]?.until ?? 0) > now || (this.hasPassword && (this.#kept.sessions?.[key]?.until ?? 0) > now);
  }

  /** Whether this computer's browser holds a session that still holds: if not, the hub hands it a code when it starts. */
  get someoneHere(): boolean {
    const now = this.#now();
    return Object.values(this.#kept.here ?? {}).some((s) => s.until > now);
  }

  /** Ends a session, of either kind. */
  signOut(token: string | undefined): void {
    if (!token) return;
    const key = sha(token), kinds = (["sessions", "here"] as const).filter((k) => this.#kept[k]?.[key]);
    if (!kinds.length) return;
    for (const k of kinds) delete this.#kept[k]![key];
    this.#save();
  }

  /** A new session of a kind, and how it was signed in: only its hash is kept, beside those that still hold. */
  #issue(kind: "sessions" | "here", via: SessionVia): string {
    const token = randomBytes(32).toString("base64url"), now = this.#now();
    const kept = Object.fromEntries(Object.entries(this.#kept[kind] ?? {}).filter(([, s]) => s.until > now));
    kept[sha(token)] = { until: now + (kind === "here" ? HERE_MS : AWAY_MS), via };
    this.#kept[kind] = kept;
    this.#save();
    return token;
  }

  #save(): void {
    writeFileSync(this.#file, JSON.stringify(this.#kept, null, 2), { mode: 0o600 });
    makePrivate(this.#file);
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
/** The cookie of this computer's browser, signed in by a one-time code; its name ends with the hub's port (`atrium_here_4800`). */
export const HERE_COOKIE = "atrium_here";
/** The cookies' Max-Age: of a session signed in by the password (a week), and of this computer's browser's (30 days). */
export const SESSION_SECONDS = AWAY_MS / 1000, HERE_SECONDS = HERE_MS / 1000;

export function cookieOf(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}
