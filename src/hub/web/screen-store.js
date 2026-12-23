// One person's terminal as the office reads its screen (GET /api/screen/<id>: { text } or { none: why }), asked for
// every 2.5 s while it is open and the page is in sight. A screen that reads the same as the one held is not put in
// its place: what is held stays the very same object, so nothing on the page is drawn again. Not signed in (401): said,
// and not asked again until retry(). Nothing is drawn here; a test gives it a window of its own.
import { useEffect, useMemo, useSyncExternalStore } from "./lib.js";

export const EVERY = 2500;
/**
 * Before the office has answered. `read`: it answered once at least. `text`: the screen, as it is. `none`: there is no
 * screen, and why, in the user's words. `error`: it could not be read this time, and why (what was read before stays).
 * `signIn`: this browser is not signed in.
 */
export const NO_SCREEN = Object.freeze({ read: false, text: null, none: null, error: null, signIn: false });
export const NOT_READ = "讀不到終端機", NO_TERMINAL = "這個人沒有終端機可以看", GONE = "這個人已經不在辦公室了", NOT_SIGNED = "這個瀏覽器還沒有登入，讀不到終端機。";

/** Why there is no screen, in the user's words: the office's own sentence (hub.ts screenOf) said in Chinese, any other as it is after 讀不到終端機. */
export function noneWhy(none) {
  const why = typeof none === "string" ? none.trim() : "";
  if (why === "this agent has no terminal to show") return NO_TERMINAL;
  return why ? `${NOT_READ}：${why}` : NOT_READ;
}

export class ScreenStore {
  #win; #id; #now = NO_SCREEN; #heard = new Set(); #asking = null; #timer = null; #open = false;
  /** `win`: fetch, timers, the document (the browser's window, or a test's). `id`: the person. */
  constructor(win, id) { this.#win = win; this.#id = id; }
  subscribe = (fn) => { this.#heard.add(fn); return () => this.#heard.delete(fn); };
  snapshot = () => this.#now;
  get now() { return this.#now; }
  /** Put in only where something differs: the same screen again changes nothing and tells nobody. */
  #set(patch) {
    const next = { ...this.#now, ...patch };
    if (Object.keys(next).every((k) => next[k] === this.#now[k])) return;
    this.#now = Object.freeze(next);
    for (const fn of this.#heard) fn();
  }

  /** Reads the screen. One at a time: asked again meanwhile, it is the same reading. An answer that comes after it was closed is dropped. */
  load() {
    return (this.#asking ??= (async () => {
      const said = (patch) => { if (this.#open) this.#set(patch); };
      try {
        const r = await this.#win.fetch(`/api/screen/${encodeURIComponent(this.#id)}`);
        if (r.status === 401) return said({ signIn: true });
        if (r.status === 404) return said({ read: true, text: null, none: GONE, error: null, signIn: false });
        if (!r.ok) return said({ error: `${NOT_READ}：Atrium 回了 ${r.status}`, signIn: false });
        const s = await r.json();
        if (typeof s?.text === "string") said({ read: true, text: s.text, none: null, error: null, signIn: false });
        else said({ read: true, text: null, none: noneWhy(s?.none), error: null, signIn: false });
      } catch { said({ error: `${NOT_READ}：連不到辦公室`, signIn: false }); }
    })().finally(() => { this.#asking = null; }));
  }

  /** Open: read now, then every EVERY while the page is in sight and signed in. What it gives back closes it: nothing is asked after. */
  start() {
    const win = this.#win, doc = win.document;
    this.#open = true;
    this.load();
    this.#timer = win.setInterval(() => { if (this.#open && !doc.hidden && !this.#now.signIn) this.load(); }, EVERY);
    return () => { this.#open = false; win.clearInterval(this.#timer); this.#timer = null; };
  }
  /** After signing in: asks once more, and goes on if that was answered. */
  retry() { this.#set({ signIn: false }); return this.load(); }
}

/** The screen of the person with this id, read while the component that asks is on the page; not read at all while `on` is false (nothing is then known of it). */
export function useScreen(id, on = true) {
  const store = useMemo(() => new ScreenStore(globalThis, id), [id]);
  useEffect(() => (on ? store.start() : undefined), [store, on]);
  const snap = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  return [on ? snap : NO_SCREEN, store];
}
