// Web Push: what waits on the user reaches their phone (or a browser) while no page of the office is
// open. A browser that subscribed gives an endpoint at its vendor's push service and two keys; the hub
// encrypts each message for that browser (RFC 8291, aes128gcm of RFC 8188) and signs its request with
// its own key (VAPID, RFC 8292). The push service carries bytes it cannot read.
//
// Nothing is added to the hub for it: node:crypto does the ECDH, HKDF, AES-GCM and ES256.
// Only the vendors' push services are ever sent to (pushHost): a subscription is a URL the hub will
// POST to, so it is no way to make the hub reach anything else.

import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign, createHash } from "node:crypto";
import { decides } from "./waiting.ts";
import type { Need } from "./needs.ts";

const b64u = (b: Buffer | Uint8Array) => Buffer.from(b).toString("base64url");
const unb64u = (s: string) => Buffer.from(s, "base64url");

/** The push services of the browsers people use: Chrome and Edge (FCM), Firefox, Safari and iOS, Windows. */
const PUSH_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];
const PUSH_SUFFIXES = [".push.apple.com", ".notify.windows.com", ".push.services.mozilla.com"];

/** Whether `endpoint` is a push service's URL the hub may send to: https, default port, a known host. */
export function pushHost(endpoint: string): boolean {
  let u: URL;
  try { u = new URL(endpoint); } catch { return false; }
  if (u.protocol !== "https:" || u.port || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  return PUSH_HOSTS.includes(host) || PUSH_SUFFIXES.some((s) => host.endsWith(s));
}

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** When it was given, and a word of which browser, to tell several apart in the settings. */
  at: number;
  agent?: string;
}

/** A subscription as a browser posts it (PushSubscription.toJSON()), checked; a string says what is wrong. */
export function checkSubscription(v: unknown, agent?: string, now = Date.now()): Subscription | string {
  const s = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  if (!s || typeof s !== "object") return "a subscription is {endpoint, keys: {p256dh, auth}}";
  if (typeof s.endpoint !== "string" || s.endpoint.length > 2048 || !pushHost(s.endpoint)) return "the endpoint is not a known push service";
  const p = s.keys?.p256dh, a = s.keys?.auth;
  if (typeof p !== "string" || typeof a !== "string" || !/^[\w-]+$/.test(p) || !/^[\w-]+$/.test(a)) return "the keys are not base64url";
  const pub = unb64u(p), auth = unb64u(a);
  if (pub.length !== 65 || pub[0] !== 4) return "p256dh is not an uncompressed P-256 key";
  if (auth.length !== 16) return "auth is not 16 bytes";
  return { endpoint: s.endpoint, keys: { p256dh: p, auth: a }, at: now, ...(agent ? { agent: agent.slice(0, 120) } : {}) };
}

export interface Vapid {
  /** The uncompressed P-256 public key, base64url: what a browser subscribes with (applicationServerKey). */
  publicKey: string;
  /** The private key as a JWK `d`, base64url. */
  privateKey: string;
}

/** A new key pair for the hub to sign its push requests with. */
export function newVapid(): Vapid {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" });
  const pub = publicKey.export({ format: "jwk" });
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(pub.x!), unb64u(pub.y!)])), privateKey: jwk.d! };
}

function vapidKey(v: Vapid) {
  const raw = unb64u(v.publicKey);
  return createPrivateKey({ key: { kty: "EC", crv: "P-256", d: v.privateKey, x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33, 65)) }, format: "jwk" });
}

/** The Authorization header for a request to `endpoint` (RFC 8292): a JWT for its origin, signed ES256. */
export function vapidAuth(endpoint: string, v: Vapid, subject: string, now = Date.now()): string {
  const head = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const sig = sign("sha256", Buffer.from(`${head}.${claims}`), { key: vapidKey(v), dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${v.publicKey}`;
}

const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, len: number) => Buffer.from(hkdfSync("sha256", ikm, salt, info, len));

/**
 * `plain` encrypted for the browser of `keys` (RFC 8291): one aes128gcm record. `as` and `salt` are
 * the server's one-time ECDH key and the salt; given only by a test, to repeat a known answer.
 */
export function encrypt(plain: Buffer, keys: { p256dh: string; auth: string }, as?: { privateKey: Buffer }, salt = randomBytes(16)): Buffer {
  const ua = unb64u(keys.p256dh), auth = unb64u(keys.auth);
  const ecdh = createECDH("prime256v1");
  if (as) ecdh.setPrivateKey(as.privateKey); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(ua);
  const ikm = hkdf(auth, secret, Buffer.concat([Buffer.from("WebPush: info\0"), ua, asPublic]), 32);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plain, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/** What a notification says, as the service worker shows it. Short: it is what a locked phone shows. */
export interface PushMessage {
  title: string;
  body: string;
  /** One notification per thing: a later one with the same tag replaces it. */
  tag: string;
  /** Where pressing it opens. */
  url: string;
}

export type Send = (url: string, init: { method: string; headers: Record<string, string>; body: Buffer }) => Promise<{ status: number }>;

export interface PushStore {
  get<T>(key: string): T | undefined;
  set(key: string, value: unknown): void;
}

/** The hub's subscriptions and key, kept in its store; sending to every browser that subscribed. */
export class Push {
  readonly #store: PushStore;
  readonly #send: Send;
  readonly #subject: string;
  #vapid: Vapid;
  #subs: Subscription[];

  constructor(opts: { store: PushStore; send?: Send; subject?: string }) {
    this.#store = opts.store;
    this.#send = opts.send ?? ((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }));
    // Who to tell when the push services have trouble with these requests. A generic address by
    // default: the user's own is never sent out unless they set ATRIUM_PUSH_SUBJECT.
    this.#subject = opts.subject ?? "mailto:atrium@example.com";
    this.#vapid = this.#store.get<Vapid>("pushVapid") ?? newVapid();
    this.#store.set("pushVapid", this.#vapid);
    this.#subs = this.#store.get<Subscription[]>("pushSubscriptions") ?? [];
  }

  get publicKey(): string {
    return this.#vapid.publicKey;
  }

  /** The subscriptions, without their keys: for the settings. */
  get list(): { id: string; at: number; agent?: string; service: string }[] {
    return this.#subs.map((s) => ({ id: idOf(s.endpoint), at: s.at, ...(s.agent ? { agent: s.agent } : {}), service: new URL(s.endpoint).hostname }));
  }

  has(endpoint: string): boolean {
    return this.#subs.some((s) => s.endpoint === endpoint);
  }

  subscribe(s: Subscription): void {
    this.#subs = [...this.#subs.filter((x) => x.endpoint !== s.endpoint), s].slice(-20);
    this.#save();
  }

  /** By endpoint, or by the id `list` gives. */
  unsubscribe(ref: string): boolean {
    const before = this.#subs.length;
    this.#subs = this.#subs.filter((s) => s.endpoint !== ref && idOf(s.endpoint) !== ref);
    this.#save();
    return this.#subs.length < before;
  }

  /** Send `m` to every subscription; one the push service says is gone (404, 410) is dropped. */
  async send(m: PushMessage, opts: { urgent?: boolean; only?: string } = {}): Promise<{ sent: number; dropped: number; failed: number }> {
    const body = Buffer.from(JSON.stringify(m));
    let sent = 0, dropped = 0, failed = 0;
    for (const s of [...this.#subs]) {
      if (opts.only && s.endpoint !== opts.only && idOf(s.endpoint) !== opts.only) continue;
      try {
        const r = await this.#send(s.endpoint, {
          method: "POST",
          headers: {
            authorization: vapidAuth(s.endpoint, this.#vapid, this.#subject),
            "content-encoding": "aes128gcm", "content-type": "application/octet-stream",
            ttl: "86400", urgency: opts.urgent ? "high" : "normal",
            // the same thing told again replaces the one not yet delivered
            topic: createHash("sha256").update(m.tag).digest("base64url").slice(0, 32),
          },
          body: encrypt(body, s.keys),
        });
        if (r.status === 404 || r.status === 410) { this.unsubscribe(s.endpoint); dropped++; }
        else if (r.status >= 200 && r.status < 300) sent++;
        else { failed++; console.error(`push to ${new URL(s.endpoint).hostname} answered ${r.status}`); }
      } catch (err) {
        failed++; console.error(`push to ${new URL(s.endpoint).hostname} failed: ${(err as Error).message}`);
      }
    }
    return { sent, dropped, failed };
  }

  #save(): void {
    this.#store.set("pushSubscriptions", this.#subs);
  }
}

/** A short id for a subscription, to name it without showing its endpoint. */
export const idOf = (endpoint: string) => createHash("sha256").update(endpoint).digest("base64url").slice(0, 12);

/** The kinds of what waits that are pushed: someone waits on an answer, or work waits on a decision. */
export const PUSHED = new Set(["question", "waiting", "stuck", "plan", "land", "referral"]);

const KIND_ZH: Record<string, string> = { question: "提問", waiting: "等你", stuck: "卡住", plan: "計畫要核准", land: "可以合併", referral: "轉交要你同意" };
const KIND_EN: Record<string, string> = { question: "Question", waiting: "Waiting for you", stuck: "Stuck", plan: "Plan to approve", land: "Ready to land", referral: "Referral to allow" };

/** The notification for something that waits; undefined for kinds that are not pushed. */
export function messageOf(n: { id: string; kind: string; title: string; office?: string }, zh: boolean): PushMessage | undefined {
  if (!PUSHED.has(n.kind)) return undefined;
  const kind = (zh ? KIND_ZH : KIND_EN)[n.kind];
  const title = n.office ? `${kind} · ${n.office}` : kind;
  const body = n.title.replace(/^(Approve|Land) plan: /, "").replace(/\s+/g, " ").trim();
  return { title, body: body.length > 140 ? `${body.slice(0, 139)}…` : body, tag: n.id, url: "/app#needs" };
}


/**
 * Push what waits on the user and was not there at the last look; `told` remembers what was looked
 * at (filled with what already waited when the hub started, so a restart pushes nothing old).
 * Only what is the user's to decide (waiting.ts decides): a card that only tells them (a team resolving conflicts, a stuck
 * plan its manager is putting right) is not pushed, and not remembered either, so it is pushed once it becomes theirs.
 */
export async function pushNew(push: Pick<Push, "send" | "list">, list: Pick<Need, "id" | "kind" | "title" | "options" | "office">[], told: Set<string>, zh: boolean): Promise<number> {
  let n = 0;
  for (const need of list) {
    if (told.has(need.id) || !decides(need as Need)) continue;
    told.add(need.id);
    const m = messageOf(need, zh);
    if (!m || !push.list.length) continue;
    await push.send(m, { urgent: true });
    n++;
  }
  return n;
}
