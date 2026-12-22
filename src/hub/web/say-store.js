// What the user says to one person from /app2 (POST /api/say, as the old page sends it), and what became
// of each thing said: being sent, taken by the hub but not in their conversation yet, there (seen in
// what the hub reads of the conversation: talk-store.js), not sent and why, or not seen a minute on.
// The hub answers once it has taken the words (it waits 5 s at most; said to someone at work they wait
// for the end of the turn), so its answer is no word that they arrived: the conversation is.
// Nothing is sent a second time by itself. What is being written is kept (sessionStorage, a draft a
// person) until the hub has taken it. Nothing is drawn here; a test gives it a window of its own.

/** The most that is sent at once (characters): what the hub itself keeps of a thing said. */
export const SAY_MAX = 20_000;
/** How long the hub is waited for (ms), and after how long what it took is said not to have been seen (ms). */
export const SAY_WAIT = 20_000, LATE = 60_000;
/** How much of a text is compared: the hub gives no more of an item than this (talk.ts). */
const COMPARED = 4_000;
/** The states of a thing said, in the user's words. "there" is the one a row leaves by: it is in the conversation then, not in `rows`. */
export const SAID_STATE = { sending: "送出中…", held: "辦公室收下了，還沒進對話", there: "已在對話裡", failed: "沒送出", late: "等了一分鐘，還沒在對話裡看到" };
/** Before anything is said. */
export const NOTHING_SAID = Object.freeze({ rows: Object.freeze([]) });

/** A text as it is compared: its first part, the white space in it made one space. (One class repeated, nothing nested: read once through, however long a run.) */
const plain = (s) => String(s ?? "").slice(0, COMPARED).replace(/\s+/g, " ").trim();
/**
 * Whether two texts are the same thing said, however their white space was kept. Only what the hub
 * gives of an item is compared: of two that are longer, one begins as the other does.
 */
export function same(a, b) {
  const x = plain(a), y = plain(b);
  if (String(a ?? "").length < COMPARED && String(b ?? "").length < COMPARED) return x === y;
  const n = Math.min(x.length, y.length);
  return n >= COMPARED / 2 && x.slice(0, n) === y.slice(0, n);
}

/** Why the hub did not take it, in the user's words: by what it answered. `name`: who was spoken to. */
export function whyNotSaid(status, error, name) {
  const said = String(error ?? "");
  if (status === 401) return "這個瀏覽器還沒有登入，所以沒有送出。先登入，再按「重送」。";
  if (status === 413 || /request body exceeds/.test(said)) return "太長了，辦公室沒有收下。分成幾則再送。";
  if (/is changing models right now/.test(said)) return `${name} 正在換模型，沒有送出。等一下再按「重送」。`;
  if (/^unknown employee/.test(said)) return `${name} 已經不在辦公室，沒有送出。`;
  if (/is still busy with its turn before/.test(said)) return `${name} 上一輪一直沒有結束，沒有送出。`;
  return `辦公室沒有收下（${said || `回了 ${status}`}）。可以按「重送」。`;
}
/** The summary's turns (GET /api/person/<id>) as settle() reads a list: the hub gives each thing said a time of its own. */
export const ofTurns = (turns) => (turns ?? []).map((t) => ({ id: `turn ${t.kind} ${t.at}`, kind: t.kind, text: t.text }));

export class SayStore {
  #win; #id; #name; #clock; #now = NOTHING_SAID; #heard = new Set(); #n = 0; #known = new Map(); #used = new Set();
  /** `win`: fetch and sessionStorage (the browser's window, or a test's). `id`, `name`: the person. `now()`: the time (a test's own). */
  constructor(win, id, { name = "對方", now = () => Date.now() } = {}) { this.#win = win; this.#id = id; this.#name = name; this.#clock = now; }
  subscribe = (fn) => { this.#heard.add(fn); return () => this.#heard.delete(fn); };
  snapshot = () => this.#now;
  get now() { return this.#now; }
  #put(rows) { this.#now = Object.freeze({ rows: Object.freeze(rows) }); for (const fn of this.#heard) fn(); }
  #row(key, patch) { this.#put(this.#now.rows.map((r) => (r.key === key ? Object.freeze({ ...r, ...patch }) : r))); }
  #drop(key) { this.#known.delete(key); this.#put(this.#now.rows.filter((r) => r.key !== key)); }

  get #draftKey() { return `atrium.say.${this.#id}`; }
  /** What was being written to this person; nothing when the browser keeps none. */
  draft() { try { return this.#win.sessionStorage.getItem(this.#draftKey) ?? ""; } catch { return ""; } }
  /** Keeps what is being written (nothing written: kept no longer). A browser that keeps none loses it on a reload, no more. */
  keepDraft(text) {
    try { if (text) this.#win.sessionStorage.setItem(this.#draftKey, String(text)); else this.#win.sessionStorage.removeItem(this.#draftKey); } catch {}
  }

  /**
   * Says it. `seen`: the ids of what is in the conversation now (an item's id, or ofTurns()'s): only what
   * comes after counts as this arriving. Answers { ok: true, key } once a row is made for it (the sending
   * goes on behind), or { ok: false, why } when nothing was sent: nothing written, or too long.
   */
  send(text, seen = []) {
    const said = String(text ?? "").trim();
    if (!said) return { ok: false, why: "" };
    if (said.length > SAY_MAX) return { ok: false, why: `太長了：一則最多 ${SAY_MAX.toLocaleString("en-US")} 字，這一則有 ${said.length.toLocaleString("en-US")} 字。分成幾則再送。` };
    const key = `said-${++this.#n}`;
    this.#known.set(key, new Set(seen));
    // Kept as the draft until the hub has taken it: a page loaded again meanwhile still has the words.
    this.keepDraft(said);
    this.#put([...this.#now.rows, Object.freeze({ key, text: said, state: "sending", why: null, signIn: false, unsure: false, at: this.#clock() })]);
    return { ok: true, key, done: this.#post(key, said) };
  }

  async #post(key, said) {
    const fail = (why, more = {}) => this.#row(key, { state: "failed", why, signIn: false, unsure: false, ...more });
    let r;
    try {
      const signal = (this.#win.AbortSignal ?? globalThis.AbortSignal)?.timeout?.(SAY_WAIT);
      r = await this.#win.fetch("/api/say", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ employeeId: this.#id, text: said }), signal });
    } catch (e) {
      // No answer in time: the hub may have taken it all the same, so the conversation is still watched for it.
      if (e?.name === "TimeoutError") return fail(`Atrium ${SAY_WAIT / 1000} 秒沒有回應，不確定有沒有送出。先看對話裡有沒有出現，沒有再按「重送」。`, { unsure: true });
      return fail("連不到 Atrium，沒有送出。連上後按「重送」。");
    }
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      return fail(whyNotSaid(r.status, j?.error, this.#name), { signIn: r.status === 401 });
    }
    // Taken: the draft goes, unless something else has been written since.
    if (this.draft() === said) this.keepDraft("");
    this.#row(key, { state: "held", why: null, at: this.#clock() });
  }

  /**
   * Looks for what was said in the conversation as read now. `list`: its items ({ id, kind, text }), or
   * ofTurns(turns). A row the hub took (or may have) leaves once there is a "you" with its text that was
   * not there when it was sent; one item answers one row. Taken a minute ago and not seen: late.
   * Returns what arrived: [{ key, id }] (their state is "there").
   */
  settle(list) {
    const there = [], t = this.#clock();
    let rows = this.#now.rows, changed = false;
    for (const row of rows) {
      if (row.state !== "held" && row.state !== "late" && !row.unsure) continue;
      const seen = this.#known.get(row.key);
      const hit = (list ?? []).find((x) => x.kind === "you" && !seen?.has(x.id) && !this.#used.has(x.id) && same(x.text, row.text));
      if (hit) { this.#used.add(hit.id); there.push({ key: row.key, id: hit.id }); }
    }
    if (there.length) {
      const gone = new Set(there.map((x) => x.key));
      for (const k of gone) this.#known.delete(k);
      rows = rows.filter((r) => !gone.has(r.key)); changed = true;
    }
    if (rows.some((r) => r.state === "held" && t - r.at >= LATE)) { rows = rows.map((r) => (r.state === "held" && t - r.at >= LATE ? Object.freeze({ ...r, state: "late" }) : r)); changed = true; }
    if (changed) this.#put(rows);
    return there;
  }

  /** Sends again what was not sent: only when asked to, and only that. */
  resend(key) {
    const row = this.#now.rows.find((r) => r.key === key);
    if (row?.state !== "failed") return undefined;
    this.#row(key, { state: "sending", why: null, signIn: false, unsure: false, at: this.#clock() });
    return this.#post(key, row.text);
  }
  /** What was not sent, back to be written on: the row goes, its text is the draft and is returned. Undefined: no such row. */
  takeBack(key) {
    const row = this.#now.rows.find((r) => r.key === key);
    if (row?.state !== "failed") return undefined;
    this.#drop(key);
    this.keepDraft(row.text);
    return row.text;
  }
  /** A row that was taken and never seen, put away by the reader: nothing is sent and nothing taken back. */
  forget(key) {
    if (this.#now.rows.find((r) => r.key === key)?.state === "late") this.#drop(key);
  }
}
