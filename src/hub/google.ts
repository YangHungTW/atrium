// Google Calendar and Drive, read-only, built into the hub: no program is run for it. The user's
// own OAuth client (a "web application" client's JSON, uploaded on this computer) signs in at the
// hub's own callback with the two read-only scopes alone; the hub then answers three tools itself,
// reaching only Google's three hosts through safeFetch. What a file or an event says is the
// service's words, handed to agents as data (connect.ts marks it so).
import type { Discovery } from "./oauth.ts";
import { DEFAULT_MAX_BYTES, type SafeFetch, type SafeFetchOptions, type SafeResponse } from "./safe-net.ts";
import type { Secrets } from "./secrets.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where Google's sign-in and API are: written here, never read from anything. */
export const GOOGLE = {
  issuer: "https://accounts.google.com",
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  api: "https://www.googleapis.com",
} as const;
/** The only hosts the hub reaches for Google, also after a redirect. */
export const GOOGLE_HOSTS = ["accounts.google.com", "oauth2.googleapis.com", "www.googleapis.com"];
/** What is asked for, and all that is taken: reading the calendars and the files, nothing else. */
export const GOOGLE_SCOPES = ["https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/drive.readonly"];
/** read_file gives at most this much. */
export const READ_MAX = 1024 * 1024;
/** list_events looks at most this far, and gives at most this many. */
const EVENTS_SPAN_MS = 92 * 24 * 3600_000, EVENTS_MAX = 100, FILES_MAX = 50;
const GOOGLE_DOC = "application/vnd.google-apps.document";

/** The user's own client, as kept (0600, Secrets): its secret never leaves the hub. */
export interface GoogleClient {
  clientId: string; clientSecret: string; redirects: string[];
  /** A desktop ("installed") client: Google lets it come back to this Mac alone (127.0.0.1), so it is signed in on the Mac. */
  desktop?: boolean;
}

/** Scopes asked for: exactly the two read-only ones, one more or one fewer is refused. */
export function checkScopes(scopes: readonly string[]): void {
  const asked = new Set(scopes);
  if (asked.size !== scopes.length || asked.size !== GOOGLE_SCOPES.length || !GOOGLE_SCOPES.every((s) => asked.has(s))) {
    throw new Error("Google is asked for reading calendars and files alone (calendar.readonly and drive.readonly): not more, not fewer");
  }
}

/**
 * The client JSON downloaded from Google Cloud: a "web application" client alone (a desktop one,
 * "installed", is refused), whose redirect URIs hold one of the office's own callbacks
 * (127.0.0.1:<port> or the public one). What it is kept as; the page is never given the secret.
 */
export function parseClient(json: unknown, callbacks: readonly string[]): GoogleClient {
  let raw: any = json;
  if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { throw new Error("That is not a JSON file."); } }
  // A desktop client (as Gmail's connector has one) comes back to any port of 127.0.0.1: signed in on this Mac alone.
  if (raw?.installed && typeof raw.installed === "object") {
    const clientId = String(raw.installed.client_id ?? ""), clientSecret = String(raw.installed.client_secret ?? "");
    if (!/^[\w.-]{8,200}\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error("The client JSON has no client_id of Google's.");
    if (!/^[\x21-\x7e]{8,200}$/.test(clientSecret)) throw new Error("The client JSON has no client_secret.");
    const redirects = callbacks.filter((u) => u.startsWith("http://127.0.0.1:"));
    if (!redirects.length) throw new Error("The office has no callback on this Mac (127.0.0.1) for a desktop client.");
    return { clientId, clientSecret, redirects, desktop: true };
  }
  const web = raw?.web;
  if (!web || typeof web !== "object") throw new Error("That is not a Google OAuth client's JSON of the type \"Web application\" ({\"web\": …}).");
  const clientId = String(web.client_id ?? ""), clientSecret = String(web.client_secret ?? "");
  if (!/^[\w.-]{8,200}\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error("The client JSON has no client_id of Google's.");
  if (!/^[\x21-\x7e]{8,200}$/.test(clientSecret)) throw new Error("The client JSON has no client_secret.");
  if (!Array.isArray(web.redirect_uris) || !web.redirect_uris.length) throw new Error("The client JSON has no redirect_uris: add the office's callback as an authorized redirect URI in Google Cloud, then download it again.");
  const ours = callbacks.filter((u) => !u.startsWith("http://localhost:"));
  const redirects = web.redirect_uris.map(String).filter((u: string) => ours.includes(u));
  if (!redirects.length) throw new Error(`None of its redirect URIs is the office's callback. Add ${ours.join(" or ")} in Google Cloud, then download the JSON again.`);
  return { clientId, clientSecret, redirects };
}

/** A Google client already on this Mac: the one Gmail's connector signs in with (credentials.json in each ~/.gmail-mcp folder). */
export interface FoundClient { path: string; label: string; projectId?: string; clientId: string }

/** The Google clients Gmail's connector keeps on this Mac, each once (two accounts often share one client). */
export function foundClients(home = homedir()): FoundClient[] {
  const seen = new Set<string>(), out: FoundClient[] = [];
  let dirs: string[] = [];
  try { dirs = readdirSync(home).filter((d) => /^\.gmail-mcp(-[\w.-]+)?$/.test(d)).sort(); } catch { return []; }
  for (const d of dirs) {
    const path = join(home, d, "credentials.json");
    if (!existsSync(path)) continue;
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")), c = raw?.installed ?? raw?.web;
      const clientId = String(c?.client_id ?? "");
      if (!clientId.endsWith(".apps.googleusercontent.com") || seen.has(clientId)) continue;
      seen.add(clientId);
      out.push({ path, label: d, ...(typeof c.project_id === "string" ? { projectId: c.project_id } : {}), clientId });
    } catch { continue; }
  }
  return out;
}

/** How the hub signs in to Google: what oauth.ts begin() is given instead of finding it out. */
export interface GoogleProvider {
  found: Discovery;
  client: { id: string; secret: string };
  /** Asked for besides: a refresh token, and the consent page each time (so that it is given one). */
  params: Record<string, string>;
  /** The token's scope must be exactly these; anything else is revoked at once. */
  exactScopes: string[];
}

export function googleProvider(client: GoogleClient): GoogleProvider {
  checkScopes(GOOGLE_SCOPES);
  return {
    found: { resource: GOOGLE.api, issuer: GOOGLE.issuer, authorizationEndpoint: GOOGLE.authorize, tokenEndpoint: GOOGLE.token, revocationEndpoint: GOOGLE.revoke, scopes: [...GOOGLE_SCOPES], sendsResource: false },
    client: { id: client.clientId, secret: client.clientSecret },
    params: { access_type: "offline", prompt: "consent" },
    exactScopes: [...GOOGLE_SCOPES],
  };
}

/** A request to Google alone: any other host (or one a redirect leads to) is refused before anything is sent. */
export function googleFetch(fetch: SafeFetch): (url: string, opts?: SafeFetchOptions) => Promise<SafeResponse> {
  return (url, opts = {}) => {
    let u: URL;
    try { u = new URL(url); } catch { return Promise.reject(new Error("not a URL")); }
    if (u.protocol !== "https:" || !GOOGLE_HOSTS.includes(u.hostname) || u.port) return Promise.reject(new Error(`${u.protocol}//${u.host} is not one of Google's hosts the office reaches (${GOOGLE_HOSTS.join(", ")})`));
    return fetch(url, { ...opts, allowHosts: GOOGLE_HOSTS });
  };
}

/** A search's words inside a Drive query's quotes: a backslash and a quote escaped, controls dropped. */
export function driveQuoted(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

type Json = any;
const TOOLS = [
  {
    name: "list_events",
    description: "List the events of a Google calendar between two times (at most 92 days apart; the next 7 days when not given). Reads only.",
    inputSchema: { type: "object", properties: { timeMin: { type: "string", description: "RFC 3339, e.g. 2026-12-01T00:00:00Z" }, timeMax: { type: "string" }, calendarId: { type: "string", description: "primary by default" }, maxResults: { type: "integer", maximum: EVENTS_MAX } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "search_files",
    description: "Search Google Drive for files whose name or text holds the words given. Reads only.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, maxResults: { type: "integer", maximum: FILES_MAX } }, required: ["query"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "read_file",
    description: "Read a Google Drive file as text: a Google Doc as plain text, or a text file (text/*), up to 1 MB. Reads only.",
    inputSchema: { type: "object", properties: { fileId: { type: "string" } }, required: ["fileId"] },
    annotations: { readOnlyHint: true },
  },
];

/** What a connection's server needs of the hub: Google alone, the connection's token (OAuth.headers, renewed by OAuth.renew), and the clock. */
export interface GoogleServerDeps {
  connectionId: string;
  fetch: ReturnType<typeof googleFetch>;
  headers: (connectionId: string, url: string) => Promise<Record<string, string>>;
  renew: (connectionId: string, used?: string) => Promise<unknown>;
  now: () => number;
}

/** A tool's input or Google's answer refused: said to the agent as the tool's error. */
class ToolError extends Error {}

/**
 * The hub's own server for one Google connection, spoken to as a connection's server is
 * (request, notify, kill): initialize, tools/list and tools/call, answered here.
 */
export class GoogleServer {
  #exited = false;
  #deps: GoogleServerDeps;

  constructor(deps: GoogleServerDeps) {
    this.#deps = deps;
  }

  get exited(): boolean {
    return this.#exited;
  }

  /** What it is told without an answer (notifications/initialized): nothing to do. */
  notify(_method?: string, _params?: Json): void {}

  kill(): void {
    this.#exited = true;
  }

  async request(method: string, params: Json): Promise<Json> {
    if (this.#exited) throw new Error("it was stopped");
    if (method === "initialize") return { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "atrium-google", version: "1" } };
    if (method === "tools/list") return { tools: TOOLS };
    if (method !== "tools/call") throw new Error(`${method} is not answered`);
    const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
    try {
      const text = params?.name === "list_events" ? await this.#events(args)
        : params?.name === "search_files" ? await this.#search(args)
        : params?.name === "read_file" ? await this.#read(args)
        : (() => { throw new ToolError(`there is no tool "${String(params?.name).slice(0, 64)}"`); })();
      return { content: [{ type: "text", text }] };
    } catch (err: any) {
      if (err instanceof ToolError) return { content: [{ type: "text", text: err.message }], isError: true };
      throw err;
    }
  }

  /** A GET to Google's API with the connection's token (renewed once on a 401); past `max`, refused. */
  async #get(path: string, max = DEFAULT_MAX_BYTES): Promise<SafeResponse> {
    const url = `${GOOGLE.api}${path}`;
    const send = async () => {
      const headers = await this.#deps.headers(this.#deps.connectionId, url);
      return { headers, r: await this.#deps.fetch(url, { headers: { ...headers, accept: "application/json, text/*" }, maxBytes: max, timeoutMs: 30_000 }) };
    };
    let { headers, r } = await send();
    if (r.status === 401) {
      await this.#deps.renew(this.#deps.connectionId, /^Bearer (.+)$/.exec(headers.authorization ?? "")?.[1]);
      ({ r } = await send());
    }
    if (r.status !== 200) {
      let why = "";
      try { why = String(JSON.parse(r.body.toString("utf8"))?.error?.message ?? ""); } catch { /* not JSON */ }
      throw new ToolError(`Google said ${r.status}${why ? `: ${why.slice(0, 200)}` : ""}`);
    }
    return r;
  }

  async #json(path: string): Promise<Json> {
    return JSON.parse((await this.#get(path)).body.toString("utf8"));
  }

  async #events(args: Json): Promise<string> {
    const now = this.#deps.now();
    const time = (v: unknown, fallback: number, name: string) => {
      if (v === undefined || v === "") return fallback;
      const t = Date.parse(String(v));
      if (!Number.isFinite(t)) throw new ToolError(`${name} is not a time (RFC 3339, e.g. 2026-12-01T00:00:00Z)`);
      return t;
    };
    const from = time(args.timeMin, now, "timeMin"), to = time(args.timeMax, from + 7 * 24 * 3600_000, "timeMax");
    if (to <= from) throw new ToolError("timeMax is to be after timeMin");
    if (to - from > EVENTS_SPAN_MS) throw new ToolError("at most 92 days are listed at once: ask for a shorter span");
    const max = Math.min(Math.max(Number.parseInt(String(args.maxResults ?? 50), 10) || 50, 1), EVENTS_MAX);
    const calendar = String(args.calendarId ?? "primary").slice(0, 200) || "primary";
    const q = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: String(max) });
    const body = await this.#json(`/calendar/v3/calendars/${encodeURIComponent(calendar)}/events?${q}`);
    const items: Json[] = Array.isArray(body?.items) ? body.items.slice(0, max) : [];
    if (!items.length) return "No events.";
    return items.map((e) => [e.start?.dateTime ?? e.start?.date ?? "?", "–", e.end?.dateTime ?? e.end?.date ?? "?", String(e.summary ?? "(no title)"), e.location ? `@ ${e.location}` : "", `(id ${e.id})`].filter(Boolean).join(" ")).join("\n");
  }

  async #search(args: Json): Promise<string> {
    const words = String(args.query ?? "").trim().slice(0, 200);
    if (!words) throw new ToolError("query is what to search for");
    const max = Math.min(Math.max(Number.parseInt(String(args.maxResults ?? 20), 10) || 20, 1), FILES_MAX);
    const quoted = driveQuoted(words);
    const q = new URLSearchParams({ q: `(name contains '${quoted}' or fullText contains '${quoted}') and trashed = false`, pageSize: String(max), fields: "files(id,name,mimeType,modifiedTime,size)" });
    const body = await this.#json(`/drive/v3/files?${q}`);
    const files: Json[] = Array.isArray(body?.files) ? body.files.slice(0, max) : [];
    if (!files.length) return "No files.";
    return files.map((f) => `${String(f.name ?? "?")} · ${String(f.mimeType ?? "?")} · ${String(f.modifiedTime ?? "")} (id ${f.id})`).join("\n");
  }

  async #read(args: Json): Promise<string> {
    const id = String(args.fileId ?? "");
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(id)) throw new ToolError("fileId is a Drive file's id, as search_files gives it");
    const meta = await this.#json(`/drive/v3/files/${id}?${new URLSearchParams({ fields: "id,name,mimeType,size" })}`);
    const type = String(meta?.mimeType ?? "");
    const too = () => new ToolError("the file is larger than 1 MB: not read");
    const fetchText = async (path: string) => {
      try { return (await this.#get(path, READ_MAX)).body.toString("utf8"); } catch (err: any) { if (err?.kind === "too-large") throw too(); throw err; }
    };
    if (type === GOOGLE_DOC) return fetchText(`/drive/v3/files/${id}/export?${new URLSearchParams({ mimeType: "text/plain" })}`);
    if (!type.startsWith("text/")) throw new ToolError(`only Google Docs and text files (text/*) are read, not ${type.slice(0, 100) || "this file"}`);
    if (Number(meta?.size) > READ_MAX) throw too();
    return fetchText(`/drive/v3/files/${id}?${new URLSearchParams({ alt: "media" })}`);
  }
}

export interface GoogleDeps {
  secrets: Secrets;
  /** The office's callbacks (callbackUrls): a client's redirect URIs must hold one. */
  callbacks: string[];
  fetch: SafeFetch;
  oauth: Pick<GoogleServerDeps, "headers" | "renew">;
  now?: () => number;
}

/** Google for the hub: the user's client (kept 0600), how it signs in, and each connection's server. */
export class Google {
  #deps: GoogleDeps;

  constructor(deps: GoogleDeps) {
    this.#deps = deps;
  }

  /** Keep the client JSON uploaded on this computer: what the page is told of it, never its secret. */
  setClient(json: unknown): { clientId: string; redirects: string[]; desktop?: boolean } {
    const client = parseClient(json, this.#deps.callbacks);
    this.#deps.secrets.writeUserClient("google", client);
    return { clientId: client.clientId, redirects: client.redirects, ...(client.desktop ? { desktop: true } : {}) };
  }

  /** Keep a client already on this Mac (foundClients), by its file: only one of those is read. */
  useFound(path: string, home = homedir()): { clientId: string; redirects: string[]; desktop?: boolean } {
    const f = foundClients(home).find((x) => x.path === path);
    if (!f) throw new Error("That is not a Google client found on this Mac.");
    return this.setClient(readFileSync(f.path, "utf8"));
  }

  /** What the page is told of the client kept: none, or its id and redirect URIs. */
  get view(): { clientId: string; redirects: string[]; desktop?: boolean } | null {
    const c = this.#client();
    return c ? { clientId: c.clientId, redirects: c.redirects, ...(c.desktop ? { desktop: true } : {}) } : null;
  }

  #client(): GoogleClient | undefined {
    const c = this.#deps.secrets.readUserClient("google") as GoogleClient | undefined;
    return c && typeof c.clientId === "string" && typeof c.clientSecret === "string" && Array.isArray(c.redirects) ? c : undefined;
  }

  /** How begin() signs in to Google: throws while no client is kept. */
  provider(): GoogleProvider {
    const c = this.#client();
    if (!c) throw new Error("Upload the Google Cloud client JSON on the Connect page of this Mac first.");
    return googleProvider(c);
  }

  server(connectionId: string): GoogleServer {
    return new GoogleServer({ connectionId, fetch: googleFetch(this.#deps.fetch), headers: this.#deps.oauth.headers, renew: this.#deps.oauth.renew, now: this.#deps.now ?? Date.now });
  }
}
