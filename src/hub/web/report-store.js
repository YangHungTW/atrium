// What the user does on the reports of /app2, kept apart from how they are drawn: which are read, which were marked
// as answered (and back), the earlier pages read in, what is on its way and why the office did not take it. The office
// keeps what is read (POST /api/read { ids }, POST /api/read/undo { ids }) and gives the list (GET /api/reports):
// nothing is kept in the browser, so a phone and a desk agree. The newest reports are read again every few seconds and
// given to take(); what was just done here is not undone by a list that was on its way before it.
// Nothing is drawn here; a test gives it a window and a clock of its own.
import { PAGE, listOf } from "./report-model.js";

/** How long the office is waited for (ms), and how long a report just marked stays as marked whatever a list says (the old page's minute). */
export const REPORT_WAIT = 20_000, DEALT_KEPT = 60_000;
/** What was not done, by what was pressed: said with why. (Of the earlier reports the list says which beside the button, before this.) */
const NOT_DONE = { read: "沒有標成已讀", all: "沒有標成已讀", dealt: "沒有標示成已回覆", undo: "沒有改回待回覆", more: "沒有讀到", load: "回報沒有讀到" };

/** Why it was not done, in the user's words: `status` 0 when the office was not reached, -1 when it did not answer in time. */
export function whyNot(what, status, error) {
  const not = NOT_DONE[what] ?? "沒有送出";
  if (status === 0) return `連不到 Atrium，${not}。連上後再按一次。`;
  if (status === -1) return `Atrium ${REPORT_WAIT / 1000} 秒沒有回應，${not}。可以再按一次。`;
  if (status === 401) return `這個瀏覽器還沒有登入，${not}。到舊畫面登入後再按一次。`;
  return `辦公室沒有收下（${String(error ?? "").slice(0, 300) || `回了 ${status}`}），${not}。可以再按一次。`;
}

/** The key of what is on its way for one report: "dealt:<id>" and "undo:<id>"; the list's own are "all", "more" and "load". */
export const keyOf = (what, r) => `${what}:${r?.id ?? ""}`;

const EMPTY = Object.freeze({ list: Object.freeze([]), more: false, unread: 0, busy: Object.freeze({}), why: null, ready: false });

export class ReportStore {
  #win; #clock; #heard = new Set(); #now = EMPTY;
  /** As the office gave them: the newest reports, the earlier pages, whether there are earlier ones still, how many are not read in all. */
  #reports = []; #extra = []; #more = false; #unread = 0; #ready = false;
  /** Reports being marked read (on their way), and those just marked answered or not: id → { owed, at }. */
  #reading = new Map(); #dealt = new Map();
  #busy = {}; #why = null;

  /** `win`: fetch (the browser's window, or a test's). `now`: the clock, in ms. */
  constructor(win, { now = () => Date.now() } = {}) { this.#win = win; this.#clock = now; }
  subscribe = (fn) => { this.#heard.add(fn); return () => this.#heard.delete(fn); };
  /**
   * { list, more, unread, busy, why, ready }. `list`: the reports as they are drawn, newest first. `more`: there are earlier ones
   * to read. `unread`: how many are not read, in all the office has. `busy`: what is on its way, by key. `why`: { key, text },
   * why the last thing pressed was not done. `ready`: a list was read at least once.
   */
  snapshot = () => this.#now;
  busy(key) { return !!this.#busy[key]; }

  #emit() {
    const t = this.#clock();
    for (const [id, d] of this.#dealt) if (t - d.at > DEALT_KEPT) this.#dealt.delete(id);
    let hidden = 0;
    const list = listOf(this.#reports, this.#extra).map((r) => {
      const d = r.needs ? this.#dealt.get(r.id) : undefined, reading = !r.read && this.#reading.has(r.id);
      if (reading) hidden++;
      return reading || (d && !!r.owed !== d.owed) ? { ...r, ...(reading ? { read: true } : {}), ...(d ? { owed: d.owed } : {}) } : r;
    });
    this.#now = Object.freeze({ list: Object.freeze(list), more: this.#more, unread: Math.max(0, this.#unread - hidden), busy: Object.freeze({ ...this.#busy }), why: this.#why, ready: this.#ready });
    for (const fn of this.#heard) fn();
  }
  #set(key, on) {
    if (on) this.#busy = { ...this.#busy, [key]: true };
    else { const { [key]: _, ...rest } = this.#busy; this.#busy = rest; }
  }
  /** Each of these reports as the office has it, changed by `patch(r)` where that gives one: in the newest and in the earlier pages. */
  #patch(ids, patch) {
    const has = new Set(ids), each = (r) => (has.has(r.id) ? patch(r) ?? r : r);
    this.#reports = this.#reports.map(each); this.#extra = this.#extra.map(each);
  }

  /** Asks the office; answers { ok, status, json }: status 0 when it was not reached, -1 when it did not answer in time. Nothing is asked twice by itself. */
  async #ask(path, body) {
    let r;
    try {
      const signal = (this.#win.AbortSignal ?? globalThis.AbortSignal)?.timeout?.(REPORT_WAIT);
      r = await this.#win.fetch(path, body === undefined ? { signal } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
    } catch (e) { return { ok: false, status: e?.name === "TimeoutError" ? -1 : 0, json: {} }; }
    const json = await r.json().catch(() => ({}));
    return { ok: !!r.ok, status: r.status, json: json ?? {} };
  }
  /** One thing pressed: nothing while the same is on its way. `done(json)` once the office took it; else why it did not is said. */
  async #press(key, what, path, body, done) {
    if (this.#busy[key]) return false;
    this.#set(key, true); this.#why = null; this.#emit();
    const a = await this.#ask(path, body);
    this.#set(key, false);
    if (a.ok) done(a.json); else this.#why = Object.freeze({ key, text: whyNot(what, a.status, a.json?.error) });
    this.#emit();
    return a.ok;
  }

  /**
   * The newest reports, as GET /api/reports?limit=30 answered: { reports, more, unread }. Whether there are earlier ones is the
   * office's word only while no earlier page was read in (after that the last page read says so).
   * Once an earlier page was read in, the list goes on past the newest thirty: a report that newer ones pushed out of them (it is
   * not among them any more, and is no newer than the last of them) is kept with the earlier pages, so that it stays where the
   * reader had it. One that is newer than their last and not among them is gone from the office, and from the list.
   * `keep`: the same though no earlier page was read in (the reader is down the list: reports.js); 更早的回報 is then as it was.
   */
  take(j, { keep = false } = {}) {
    const next = Array.isArray(j?.reports) ? j.reports : [];
    if ((keep || this.#extra.length) && next.length) {
      const has = new Set(next.map((r) => r?.id)), last = Math.min(...next.map((r) => Number(r?.at) || 0));
      const out = this.#reports.filter((r) => !has.has(r.id) && (Number(r.at) || 0) <= last);
      if (out.length) this.#extra = [...out, ...this.#extra];
    }
    this.#reports = next;
    this.#unread = Math.max(0, Number(j?.unread) || 0);
    if (!this.#extra.length) this.#more = !!j?.more;
    this.#ready = true;
    this.#emit();
  }
  /** Reads the newest reports. */
  load() { return this.#press("load", "load", `/api/reports?limit=${PAGE}`, undefined, (j) => this.take(j)); }

  /**
   * These reports (their ids) are read: shown so at once, then told to the office by what each is marked with. One that is read
   * already, or on its way, is not sent again. Not taken: they are not read after all, and why is said.
   */
  async read(ids) {
    const want = new Set(ids), those = this.#now.list.filter((r) => want.has(r.id) && !r.read);
    return this.#read(those, "read", `read:${those.map((r) => r.id).join()}`);
  }
  /** Every report of the list that is not read. Then, if the office has others not read (earlier than the list), the list is read again. */
  async readAll() {
    if (this.#busy.all) return false;
    const ok = await this.#read(this.#now.list.filter((r) => !r.read), "all", "all");
    if (ok && this.#unread > 0) await this.load();
    return ok;
  }
  async #read(those, what, key) {
    if (!those.length) return false;
    const mine = those.map((r) => r.id), marks = [...new Set(those.flatMap((r) => (r.marks?.length ? r.marks : [r.id])))];
    for (const id of mine) this.#reading.set(id, (this.#reading.get(id) ?? 0) + 1);
    const ok = await this.#press(key, what, "/api/read", { ids: marks }, () => {
      let n = 0;
      this.#patch(mine, (r) => (r.read ? null : (n++, { ...r, read: true })));
      this.#unread = Math.max(0, this.#unread - n);
    });
    for (const id of mine) { const n = this.#reading.get(id) - 1; if (n > 0) this.#reading.set(id, n); else this.#reading.delete(id); }
    this.#emit();
    return ok;
  }

  /** What the report asks of the user is dealt with: it waits no longer, and is read. */
  dealt(r) {
    return this.#press(keyOf("dealt", r), "dealt", "/api/read", { ids: [`did:${r.id}`, ...(r.marks ?? [])] }, () => {
      this.#dealt.set(r.id, { owed: false, at: this.#clock() });
      let n = 0;
      this.#patch([r.id], (x) => { if (!x.read) n++; return { ...x, owed: false, read: true }; });
      this.#unread = Math.max(0, this.#unread - (n ? 1 : 0));
    });
  }
  /** Not dealt with after all: back to 待回覆. */
  undo(r) {
    return this.#press(keyOf("undo", r), "undo", "/api/read/undo", { ids: [`did:${r.id}`] }, () => {
      this.#dealt.set(r.id, { owed: true, at: this.#clock() });
      this.#patch([r.id], (x) => ({ ...x, owed: true }));
    });
  }

  /** The page of reports before `last` (the last of the list when none is given), put after the others. */
  more(last = this.#now.list.at(-1)) {
    if (!last) return Promise.resolve(false);
    return this.#press("more", "more", `/api/reports?limit=${PAGE}&before=${last.at}`, undefined, (j) => {
      this.#extra = [...this.#extra, ...(Array.isArray(j?.reports) ? j.reports : [])];
      this.#more = !!j?.more;
    });
  }
}

const STORES = new WeakMap();
/** The page's one store: the list is drawn in more than one place (the right column, a phone's tab, a report opened) and they share it. */
export function storeOf(win) {
  if (!STORES.has(win)) STORES.set(win, new ReportStore(win));
  return STORES.get(win);
}
