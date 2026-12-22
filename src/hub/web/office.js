// The office as the hub tells it, kept up to date: the same answers the page as it was reads
// (/api/state, /api/needs, /api/reports) and the same line of changes (/api/live). One for the page;
// components read it with useOffice() and are drawn again when it changes. Nothing is drawn here.
import { useSyncExternalStore } from "./lib.js";

const EVERY = 3000, REPORTS = 30;
const ASK = { state: "/api/state", needs: "/api/needs", reports: `/api/reports?limit=${REPORTS}` };
/** What is known before the hub has answered. */
export const NOTHING = Object.freeze({ state: null, needs: [], pending: undefined, reminders: undefined, reports: [], unread: 0, more: false, error: null, signIn: false, lastOk: 0, live: false });

/**
 * `win`: what it asks with (fetch, EventSource, the document, timers): the browser's window, or a test's.
 * load(parts) fetches the parts that changed (all by default), coalesced so slow answers never stack.
 */
export class Office {
  #win; #now = NOTHING; #heard = new Set(); #loading = null; #queued = null; #next = null; #boot = null; #asked = 0; #stops = []; #line = null; #started = false;
  constructor(win) { this.#win = win; }
  get now() { return this.#now; }
  subscribe = (fn) => { this.#heard.add(fn); return () => this.#heard.delete(fn); };
  snapshot = () => this.#now;
  #set(patch) { this.#now = Object.freeze({ ...this.#now, ...patch }); for (const fn of this.#heard) fn(); }

  load(parts = ["state", "needs", "reports"]) {
    if (this.#loading) {
      this.#queued ??= new Set();
      for (const k of parts) this.#queued.add(k);
      return (this.#next ??= this.#loading.then(() => { const next = this.#queued; this.#queued = null; this.#next = null; return next ? this.load([...next]) : undefined; }));
    }
    const want = new Set(parts);
    const run = (async () => {
      const patch = {};
      try {
        const got = await Promise.all([...want].map(async (k) => [k, await this.#win.fetch(ASK[k])]));
        // Signed out: said, and nothing is asked again by itself (no line, no asking every few seconds) until the page is come back to or 再試一次 is pressed.
        if (got.some(([, r]) => r.status === 401)) { this.#hangUp(); return this.#set({ signIn: true, live: false }); }
        if (got.some(([, r]) => !r.ok)) throw new Error();
        for (const [k, r] of got) {
          const j = await r.json();
          if (k === "state") patch.state = j;
          else if (k === "needs") Object.assign(patch, { needs: j.needs ?? [], pending: j.pending, reminders: j.reminders });
          else Object.assign(patch, { reports: j.reports ?? [], unread: j.unread ?? 0, more: !!j.more });
        }
        Object.assign(patch, { error: null, signIn: false, lastOk: Date.now() });
        if (this.#now.signIn) this.#listen(); // signed in again: the line of changes is taken up again
      } catch { patch.error = "連不到 Atrium"; }
      this.#set(patch);
    })().finally(() => { if (this.#loading === run) this.#loading = null; });
    this.#loading = run;
    return run;
  }

  /** The line of changes (/api/live): told what changed, only that is fetched. One at a time, and only once started. */
  #listen() {
    const win = this.#win, doc = win.document;
    if (!this.#started || this.#line || !win.EventSource) return;
    const es = this.#line = new win.EventSource("/api/live");
    es.addEventListener("hello", (e) => {
      const { bootId } = JSON.parse(e.data || "{}"), again = this.#boot !== null;
      this.#boot = bootId;
      this.#set({ live: true });
      if (again || (!this.#now.lastOk && !this.#loading)) this.load(); // catch up after the line came back, or a first reading that failed
    });
    let want = new Set(), timer = null;
    es.addEventListener("changed", (e) => {
      for (const k of JSON.parse(e.data || "[]")) if (ASK[k]) want.add(k);
      timer ??= win.setTimeout(() => { const parts = [...want]; want = new Set(); timer = null; if (!doc.hidden && parts.length) this.load(parts); }, 50);
    });
    es.onerror = () => { if (this.#now.live) this.#set({ live: false }); };
  }
  #hangUp() { this.#line?.close(); this.#line = null; }
  /** After signing in (再試一次, or the page come back to): everything is asked once; answered, the page goes on as before. */
  retry() { return this.load(); }

  /** Reads everything, then listens: told of changes as they happen, it fetches only what changed; it asks on its own every 30 s (3 s without the line). Returns how to stop. */
  start() {
    const win = this.#win, doc = win.document;
    this.#started = true;
    this.load();
    this.#listen();
    this.#stops.push(() => { this.#started = false; this.#hangUp(); });
    this.#asked = Date.now();
    const poll = win.setInterval(() => {
      if (doc.hidden || this.#loading || this.#now.signIn || Date.now() - this.#asked < (this.#now.live ? 30_000 : EVERY)) return;
      this.#asked = Date.now(); this.load();
    }, 1000);
    const seen = () => { if (!doc.hidden) this.load(); };
    doc.addEventListener("visibilitychange", seen);
    // Come back to from the sign-in page (another tab, or back): asked once, which is how it goes on by itself.
    const back = () => { if (this.#now.signIn) this.load(); };
    win.addEventListener?.("focus", back);
    win.addEventListener?.("pageshow", back);
    this.#stops.push(() => win.clearInterval(poll), () => doc.removeEventListener("visibilitychange", seen), () => { win.removeEventListener?.("focus", back); win.removeEventListener?.("pageshow", back); });
    return () => { for (const stop of this.#stops.splice(0)) stop(); };
  }
}

/** The office as it is now, for a component: drawn again when it changes. */
export const useOffice = (office) => useSyncExternalStore(office.subscribe, office.snapshot, office.snapshot);
