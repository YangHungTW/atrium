// What signs a connection in to a service by OAuth (its access and refresh tokens, and the
// client it was registered as), kept apart from everything else the hub keeps: one file per
// connection, <data>/connections/<connectionId>/oauth.json, that only the user's own account may
// read (file 0600 in a folder 0700). Never in Connection.fields, the store or atrium.sqlite, so
// that neither a page nor a copy of the database shows it. The clients the hub registered as at
// authorization servers are kept the same way, in <data>/connections/.clients/. Not in the Keychain: asking it would
// put a system dialog on the user's screen.
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeSync } from "node:fs";
import { basename, join } from "node:path";
import { makePrivate } from "./perms.ts";

/** The tokens of one connection, and what is needed to renew them. */
export interface OAuthSecret {
  accessToken: string;
  refreshToken?: string;
  tokenType?: string;
  /** When the access token runs out (ms since the epoch). */
  expiresAt?: number;
  scope?: string;
  /** The client the hub signed in as (registered for it, or typed in by the user). */
  clientId?: string;
  clientSecret?: string;
  /** Anything else the sign-in needs again (the authorization server, its token endpoint). */
  [key: string]: unknown;
}

/** A client the hub registered as at an authorization server, for one redirect URI: used again for it. */
export interface RegisteredClient { issuer: string; redirect: string; clientId: string; clientSecret?: string }

const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** The folder of registered clients, beside the connections' (a name no connection id can have). */
const CLIENTS = ".clients";

export class Secrets {
  #dir: string;

  /** `dataDir`: the hub's own folder (ATRIUM_DATA). */
  constructor(dataDir: string) {
    this.#dir = join(dataDir, "connections");
  }

  /** Where a connection's tokens are kept. */
  path(connectionId: string): string {
    if (!ID.test(connectionId)) throw new Error(`"${connectionId}" is not a connection's id`);
    return join(this.#dir, connectionId, "oauth.json");
  }

  /** A connection's folder: made 0700, or made so again. A link in its place is refused. */
  #folder(connectionId: string): string {
    const dir = join(this.#dir, connectionId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = lstatSync(dir);
    if (!st.isDirectory()) throw new Error(`${dir} is not a folder`);
    if ((st.mode & 0o777) !== 0o700) chmodSync(dir, 0o700);
    return dir;
  }

  /** The tokens kept for a connection; undefined when there are none. One others could read is made 0600 first. */
  read(connectionId: string): OAuthSecret | undefined {
    const file = this.path(connectionId);
    if (!existsSync(file)) return undefined;
    const st = lstatSync(file);
    if (!st.isFile()) throw new Error(`${file} is not a file`);
    makePrivate(file);
    const value = JSON.parse(readFileSync(file, "utf8"));
    if (!value || typeof value.accessToken !== "string") throw new Error(`${file} holds no access token`);
    return value as OAuthSecret;
  }

  /**
   * Keep a connection's tokens: written to a file of its own made 0600 from the start, then put
   * in place by rename, so that the file is never seen half written or readable by others.
   */
  write(connectionId: string, secret: OAuthSecret): void {
    if (!secret || typeof secret.accessToken !== "string" || !secret.accessToken) throw new Error("an OAuth secret needs its access token");
    this.#writeFile(this.#folder(connectionId), this.path(connectionId), secret);
  }

  /** Where the client registered at an authorization server for a redirect URI is kept: by the hash of both, in a folder of its own. */
  #clientPath(issuer: string, redirect: string): string {
    return join(this.#dir, CLIENTS, `${createHash("sha256").update(`${issuer}\n${redirect}`).digest("hex")}.json`);
  }

  /** The client the hub registered as at `issuer` for `redirect` (RFC 7591); undefined: none yet. */
  readClient(issuer: string, redirect: string): RegisteredClient | undefined {
    const file = this.#clientPath(issuer, redirect);
    if (!existsSync(file)) return undefined;
    if (!lstatSync(file).isFile()) throw new Error(`${file} is not a file`);
    makePrivate(file);
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value.clientId === "string" && value.issuer === issuer && value.redirect === redirect ? value as RegisteredClient : undefined;
  }

  /** Keep a registered client (its secret too, when it was given one), 0600 like the tokens. */
  writeClient(client: RegisteredClient): void {
    this.#writeFile(this.#folder(CLIENTS), this.#clientPath(client.issuer, client.redirect), client);
  }

  /** Where a client the user brought for a service (its JSON from Google Cloud, say) is kept: beside the registered ones, by the service's name. */
  #userClientPath(service: string): string {
    if (!/^[a-z]{1,32}$/.test(service)) throw new Error(`"${service}" is not a service's name`);
    return join(this.#dir, CLIENTS, `${service}.user.json`);
  }

  /** The client the user brought for `service`; undefined: none yet. One others could read is made 0600 first. */
  readUserClient(service: string): Record<string, unknown> | undefined {
    const file = this.#userClientPath(service);
    if (!existsSync(file)) return undefined;
    if (!lstatSync(file).isFile()) throw new Error(`${file} is not a file`);
    makePrivate(file);
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" ? value : undefined;
  }

  /** Keep the client the user brought for `service` (its secret too), 0600 like the tokens. */
  writeUserClient(service: string, client: Record<string, unknown>): void {
    this.#writeFile(this.#folder(CLIENTS), this.#userClientPath(service), client);
  }

  /** Forget the client the user brought for `service`. */
  removeUserClient(service: string): void {
    rmSync(this.#userClientPath(service), { force: true });
  }

  /** The file a client the user brought is kept in (tests: its mode). */
  userClientPath(service: string): string {
    return this.#userClientPath(service);
  }

  /** A file written 0600 from the start and put in place by rename. */
  #writeFile(dir: string, file: string, value: unknown): void {
    const temp = join(dir, `.${basename(file)}.${randomBytes(6).toString("hex")}.tmp`);
    let fd: number | undefined;
    try {
      // "wx": made new here, never an existing file (or a link) written through.
      fd = openSync(temp, "wx", 0o600);
      // The mode given to open is narrowed by the umask, never widened: set exactly.
      chmodSync(temp, 0o600);
      writeSync(fd, JSON.stringify(value));
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
      renameSync(temp, file);
    } catch (err) {
      if (fd !== undefined) closeSync(fd);
      rmSync(temp, { force: true });
      throw err;
    }
  }

  /** Forget a connection's tokens (signed out, revoked, removed). Its folder goes too once nothing else is in it. */
  remove(connectionId: string): void {
    const file = this.path(connectionId);
    rmSync(file, { force: true });
    const dir = join(this.#dir, connectionId);
    try { if (!readdirSync(dir).length) rmdirSync(dir); } catch { /* no folder: nothing to tidy */ }
  }
}
