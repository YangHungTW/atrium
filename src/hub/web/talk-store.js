// One person's whole conversation as the hub reads it (GET /api/person/<id>/talk), kept up to date
// while their panel is open: every 2 s only what is new since (the cursor), put into what is held so
// that an item that did not change stays the very same object (and so the very same nodes on the page).
// The parts that are asked for one by one (a tool's result, the office's note, a long text in full)
// are fetched when pressed and kept. Nothing is drawn here; a test gives it a window of its own.
import { useEffect, useMemo, useSyncExternalStore } from "./lib.js";

export const EVERY = 2000;
/**
 * Before the hub has answered. `source`: null (not read yet), "claude" (read), "none" (no record: `why`). `gaps`: the ids of the items before which some of the conversation is not held (joined).
 * Of the conversation's earlier pages (older()). `before`: where the first item held is in the record, as the office gave it (null:
 * it gave none, as an office not yet restarted does, so no earlier page can be asked for). `older`: { loading } while one is read,
 * { error } when it could not be, with why and what to do. `whole`: read back to the conversation's very first thing.
 */
export const NO_TALK = Object.freeze({ source: null, why: null, items: [], more: false, skipped: 0, parts: Object.freeze({}), summary: null, error: null, signIn: false, gone: false, gaps: Object.freeze([]), before: null, older: null, whole: false });
/** The name, in `parts`, of what came of looking for where a message arrived (find): { loading } while asked, { error } when it could not be gone to. */
export const LINK = "link";
/** The name of one part of one item, in `parts`. */
export const partKey = (id, what) => `${id} ${what}`;
/**
 * What is held with everything read again put after it (the conversation's last things, when there was more new than is given at
 * once, or it is to be begun again): nothing held is dropped. One that came again is the one read now, in its place there, so no
 * item is twice. `gap`: the id of the first thing read when none of it was held, so that some between the two may be missing
 * (how many is not told); else null. Each id is looked at once: as many things as there are, however long their words.
 */
export function joined(held, got) {
  const ids = new Set(got.map((x) => x.id)), kept = held.filter((x) => !ids.has(x.id));
  // The same id twice in one reading: its last.
  const read = ids.size === got.length ? got : [...new Map(got.map((x) => [x.id, x])).values()];
  return { items: [...kept, ...read], gap: read.length && kept.length && kept.length === held.length ? read[0].id : null };
}

export class TalkStore {
  #win; #id; #now = NO_TALK; #heard = new Set(); #cursor = ""; #asking = null; #timer = null;
  /** `win`: fetch, timers, the document (the browser's window, or a test's). `id`: the person. */
  constructor(win, id) { this.#win = win; this.#id = id; }
  subscribe = (fn) => { this.#heard.add(fn); return () => this.#heard.delete(fn); };
  snapshot = () => this.#now;
  get now() { return this.#now; }
  #set(patch) { this.#now = Object.freeze({ ...this.#now, ...patch }); for (const fn of this.#heard) fn(); }
  #url(rest = "") { return `/api/person/${encodeURIComponent(this.#id)}${rest}`; }

  /** Reads what is new (everything, the first time). One at a time: asked again meanwhile, it is the same reading. */
  load() {
    return (this.#asking ??= (async () => {
      try {
        const r = await this.#win.fetch(this.#url(`/talk${this.#cursor ? `?after=${encodeURIComponent(this.#cursor)}` : ""}`));
        if (r.status === 401) return this.#set({ signIn: true });
        if (r.status === 404) return this.#set({ gone: true });
        if (!r.ok) throw new Error();
        const t = await r.json(), patch = { source: t.source, why: t.why ?? null, skipped: t.skipped ?? 0, error: null, signIn: false, gone: false };
        if (t.source !== "claude") {
          this.#cursor = "";
          // No record to read: what the hub itself kept of the conversation stands in for it.
          const s = await this.#win.fetch(this.#url());
          Object.assign(patch, { items: [], more: false, summary: s.ok ? await s.json() : this.#now.summary });
        } else {
          // Told to begin again with things on the page: they stay, and what is read now is joined to them.
          const fresh = !this.#cursor || (t.reset && !this.#now.items.length);
          this.#cursor = t.cursor;
          if (fresh) Object.assign(patch, { items: t.items, more: !!t.more, summary: null, gaps: NO_TALK.gaps, before: typeof t.before === "string" ? t.before : null, older: null, whole: false });
          else if (t.reset) {
            const { items, gap } = joined(this.#now.items, t.items);
            Object.assign(patch, { items, summary: null }, gap ? { gaps: Object.freeze([...this.#now.gaps, gap]) } : {});
          } else if (t.items.length) {
            // Put in by id: one that came again (a tool whose result arrived) takes its own place, a new one goes last.
            const items = [...this.#now.items], at = new Map(items.map((x, i) => [x.id, i]));
            for (const x of t.items) { if (at.has(x.id)) items[at.get(x.id)] = x; else { at.set(x.id, items.length); items.push(x); } }
            patch.items = items;
          }
        }
        this.#set(patch);
      } catch { this.#set({ error: "連不到 hub" }); }
    })().finally(() => { this.#asking = null; }));
  }

  /**
   * The page before the first item held (GET …/talk?before=): put before what is held, each item once, and nothing held changes.
   * One at a time; nothing is asked without a place to ask from. When it cannot be read, `older.error` says why and what to do.
   */
  async older() {
    const place = this.#now.before, said = (error) => this.#set({ older: Object.freeze({ error }) });
    if (!place || this.#now.older?.loading) return;
    this.#set({ older: Object.freeze({ loading: true }) });
    try {
      const r = await this.#win.fetch(this.#url(`/talk?before=${encodeURIComponent(place)}`));
      if (r.status === 401) { this.#set({ signIn: true }); return said("這個瀏覽器還沒有登入，讀不到更早的對話。登入後再按一次。"); }
      if (r.status === 404) return said("讀不到更早的對話：對方已經不在辦公室了。");
      if (r.status === 409) return said("讀不到更早的對話：對話已經換了一場，或紀錄檔被清掉了。重新整理這一頁再看。");
      if (!r.ok) throw new Error();
      const t = await r.json();
      // An office that does not know the question answers with the newest page: nothing of it is put in.
      if (t.older !== true || !Array.isArray(t.items)) return said("Atrium 還沒有重開，還不能看更早的對話。重開之後再按一次。");
      const have = new Set(this.#now.items.map((x) => x.id)), more = !!t.more && typeof t.before === "string";
      this.#set({ items: [...t.items.filter((x) => !have.has(x.id)), ...this.#now.items], more, before: more ? t.before : null, whole: !more, older: null });
    } catch { said("讀不到更早的對話：連不到 Atrium。再按一次。"); }
  }

  /**
   * One part of one item: pressed the first time it is fetched and shown, pressed again it is put away,
   * and again shown (it is kept). `what`: "text", "note" or "result".
   */
  async part(id, what) {
    const key = partKey(id, what), had = this.#now.parts[key];
    const put = (p) => this.#set({ parts: Object.freeze({ ...this.#now.parts, [key]: Object.freeze(p) }) });
    if (had?.loading) return;
    if (had && had.text != null) return put({ ...had, open: !had.open });
    put({ open: true, loading: true });
    try {
      const r = await this.#win.fetch(this.#url(`/talk/part?item=${encodeURIComponent(id)}&what=${what}`));
      if (r.status === 401) { this.#set({ signIn: true }); return put({ open: true, error: "這個瀏覽器還沒有登入" }); }
      if (r.status === 404) return put({ open: true, error: "這一段已經不在對話紀錄裡了" });
      if (!r.ok) throw new Error();
      const p = await r.json();
      put({ open: true, text: String(p.text ?? ""), cut: p.cut || 0 });
    } catch { put({ open: true, error: "連不到 hub，再按一次" }); }
  }

  /**
   * Where the message with the number `ref` arrived (GET /api/person/talk/find): asked only when pressed. Resolves with
   * { employeeId, name, item? } when the hub knows; else with null, and why is kept with the item `id` (parts, LINK) for its card to say.
   * `name`: whom the card says it is for. `why(status, error, name)`: the reason in the user's words (card.js).
   */
  async find(id, ref, name, why) {
    const key = partKey(id, LINK), put = (p) => this.#set({ parts: Object.freeze({ ...this.#now.parts, [key]: Object.freeze(p) }) });
    if (this.#now.parts[key]?.loading) return null;
    put({ loading: true });
    let status = 0, body = null;
    try {
      const r = await this.#win.fetch(`/api/person/talk/find?ref=${encodeURIComponent(ref)}`);
      status = r.status;
      body = await r.json().catch(() => null);
    } catch { status = 0; }
    if (status === 200 && body && typeof body.employeeId === "string") { put({}); return body; }
    if (status === 401) this.#set({ signIn: true });
    put({ error: why(status === 200 ? 502 : status, body?.error, name) });
    return null;
  }
  /** Says with the item `id` why its message could not be gone to after all (whoever has it is not on the page). */
  noLink(id, error) { this.#set({ parts: Object.freeze({ ...this.#now.parts, [partKey(id, LINK)]: Object.freeze({ error }) }) }); }

  /** Reads now and then every 2 s while the page is seen; not while signed out or once they are gone. Returns how to stop. */
  start() {
    const win = this.#win, doc = win.document;
    this.load();
    this.#timer = win.setInterval(() => { if (!doc.hidden && !this.#now.signIn && !this.#now.gone) this.load(); }, EVERY);
    return () => { win.clearInterval(this.#timer); this.#timer = null; };
  }
  /** After signing in: asks once more, and goes on if that was answered. */
  retry() { this.#set({ signIn: false }); return this.load(); }
}

/** The conversation of the person with this id, read while the component that asks is on the page. */
export function useTalk(id) {
  const store = useMemo(() => new TalkStore(globalThis, id), [id]);
  useEffect(() => store.start(), [store]);
  return [useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot), store];
}
