// What the user asks of the front desk (or of one office) from /app2: POST /api/instruct, as the old
// page sends it, and what became of each thing asked: being sent, taken by the office (which answers
// with the request it made of it: its id is kept, and the row leaves once the conversation has that
// request), or not sent and why. Nothing is sent a second time by itself. What is being written, and
// to whom, is kept (sessionStorage) until the office has taken it. Nothing is drawn here; a test gives
// it a window of its own.

/** How long the office is waited for (ms). */
export const ASK_WAIT = 20_000;
/** Where what is being written is kept: { text, office }, and with files put up for it, { files: [{ id, name, size }] } too. */
export const FRONT_DRAFT = "atrium.front.draft";
/** The states of a thing asked, in the user's words. */
export const ASKED_STATE = { sending: "送出中…", taken: "辦公室收下了", failed: "沒送出" };
/** How long after the office took a thing it may be missing from the conversation before that is said (ms). */
export const TAKEN_WAIT = 60_000;
/** Whether a row the office took has been missing from the conversation too long: said then, and never sent again by itself. */
export const isLate = (row, now) => row?.state === "taken" && now - row.at >= TAKEN_WAIT;
/** How many things asked were not sent. */
export const notSent = (rows) => (rows ?? []).filter((r) => r.state === "failed").length;
/** Before anything is asked. */
export const NOTHING_ASKED = Object.freeze({ rows: Object.freeze([]) });
const NO_DRAFT = Object.freeze({ text: "", office: "" });

/** Why the office did not take it, in the user's words: by what it answered (instruct() of src/hub/hub.ts, and the server's own refusals). */
export function whyNotAsked(status, error) {
  const said = String(error ?? "");
  let m;
  if (status === 401) return "這個瀏覽器還沒有登入，所以沒有送出。先登入，再按「重送」。";
  if (status === 413 || /request body exceeds/.test(said)) return "太長了，辦公室沒有收下。分成幾則再送。";
  if (/^no manager hired/.test(said)) return "還沒有前台，也沒有負責人可以接，沒有送出。先請一位，再按「重送」。";
  if (/^which office\?/.test(said)) return "有好幾間辦公室，要先選交給誰，沒有送出。按「放回輸入框」，在「交給」選一間再交辦。";
  if ((m = /^(.{1,200}) has no manager yet$/s.exec(said))) return `「${m[1]}」還沒有負責人，沒有送出。先替那一間請一位，或按「放回輸入框」改交給別間。`;
  if ((m = /^no office (.{1,200})$/s.exec(said))) return `找不到「${m[1]}」這間辦公室，沒有送出。按「放回輸入框」，在「交給」重選。`;
  if (/^say what you want or attach a file/.test(said)) return "沒有寫字，所以沒有送出。";
  if (/^attachment not found/.test(said)) return "附的檔案已經不在辦公室了，沒有送出。按「放回輸入框」，拿掉那個檔再附一次。";
  if ((m = /^at most (\d+) attachments per message$/.exec(said))) return `一次最多附 ${m[1]} 個檔案，沒有送出。按「放回輸入框」，拿掉幾個再交辦。`;
  return `辦公室沒有收下（${said || `回了 ${status}`}）。可以按「重送」。`;
}

export class FrontStore {
  #win; #clock; #now = NOTHING_ASKED; #heard = new Set(); #n = 0;
  /** `win`: fetch and sessionStorage (the browser's window, or a test's). `now()`: the time (a test's own). */
  constructor(win, { now = () => Date.now() } = {}) { this.#win = win; this.#clock = now; }
  subscribe = (fn) => { this.#heard.add(fn); return () => this.#heard.delete(fn); };
  snapshot = () => this.#now;
  get now() { return this.#now; }
  #put(rows) { this.#now = Object.freeze({ rows: Object.freeze(rows) }); for (const fn of this.#heard) fn(); }
  #row(key, patch) { this.#put(this.#now.rows.map((r) => (r.key === key ? Object.freeze({ ...r, ...patch }) : r))); }

  #kept() { try { return JSON.parse(this.#win.sessionStorage.getItem(FRONT_DRAFT) || "null"); } catch { return null; } }
  /** What was being written, and to whom: { text, office }. Nothing when the browser keeps none, or what it kept is not this. */
  draft() {
    const j = this.#kept();
    return { text: typeof j?.text === "string" ? j.text : "", office: typeof j?.office === "string" ? j.office : "" };
  }
  /** The files put up for what is being written, as kept: [{ id, name, size }]. */
  draftFiles() {
    const files = this.#kept()?.files;
    return (Array.isArray(files) ? files : []).filter((f) => f && typeof f.id === "string" && f.id && typeof f.name === "string").map((f) => ({ id: f.id, name: f.name, size: Number(f.size) || 0 }));
  }
  #keep(text, office, files) {
    try {
      if (text || office || files.length) this.#win.sessionStorage.setItem(FRONT_DRAFT, JSON.stringify({ text: String(text ?? ""), office: String(office ?? ""), ...(files.length ? { files } : {}) }));
      else this.#win.sessionStorage.removeItem(FRONT_DRAFT);
    } catch {}
  }
  /** Keeps it (nothing written, no one chosen and no file: kept no longer). A browser that keeps none loses it on a reload, no more. */
  keepDraft(text, office = "") { this.#keep(text, office, this.draftFiles()); }
  /** Keeps the files that are up (`files`: [{ id, name, size }]), beside what is written. */
  keepFiles(files) { const d = this.draft(); this.#keep(d.text, d.office, (files ?? []).map(({ id, name, size }) => ({ id, name, size }))); }

  /**
   * Asks it. `office`: the name of the one it is given to ("": the front desk, which passes it on). `attachmentIds`: files
   * already given to the office (or `files`: the same as [{ id, name, size }], kept with the row so that what is not sent can be taken back with them). Answers { ok: true, key, done } once a row is made for it (the sending goes on behind;
   * `done` ends when the office has answered), or { ok: false, why } when nothing was sent: nothing written.
   * The very same thing asked while it is still on its way is that one, not another: pressed twice, it is sent once.
   */
  send(text, { office = "", attachmentIds = null, files: given = [] } = {}) {
    // As written, line ends and all, less the white space around it: what is nothing but white space is nothing.
    const said = String(text ?? "").trim(), to = String(office ?? ""), files = [...(attachmentIds ?? given.map((f) => f.id))];
    if (!said && !files.length) return { ok: false, why: "" };
    const going = this.#now.rows.find((r) => r.state === "sending" && r.text === said && r.office === to && r.attachmentIds.join("\n") === files.join("\n"));
    if (going) return { ok: true, key: going.key, done: going.done };
    const key = `asked-${++this.#n}`;
    // Kept as the draft until the office has taken it: a page loaded again meanwhile still has the words.
    this.keepDraft(said, to);
    const row = { key, text: said, office: to, attachmentIds: Object.freeze(files), files: Object.freeze(given.map(({ id, name, size }) => ({ id, name, size }))), state: "sending", id: null, why: null, signIn: false, unsure: false, at: this.#clock(), done: null };
    this.#put([...this.#now.rows, row]);
    const done = this.#post(key, row);
    this.#row(key, { done });
    return { ok: true, key, done };
  }

  async #post(key, { text, office, attachmentIds }) {
    const fail = (why, more = {}) => this.#row(key, { state: "failed", why, signIn: false, unsure: false, done: null, ...more });
    let r;
    try {
      const signal = (this.#win.AbortSignal ?? globalThis.AbortSignal)?.timeout?.(ASK_WAIT);
      const body = { text, ...(office ? { office } : {}), ...(attachmentIds.length ? { attachmentIds } : {}) };
      r = await this.#win.fetch("/api/instruct", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
    } catch (e) {
      // No answer in time: the office may have taken it all the same. It is not sent again by itself: the conversation says whether it was.
      if (e?.name === "TimeoutError") return fail(`Atrium ${ASK_WAIT / 1000} 秒沒有回應，不確定有沒有送出。先看對話裡有沒有出現，沒有再按「重送」。`, { unsure: true });
      return fail("連不到 Atrium，沒有送出。連上後按「重送」。");
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return fail(whyNotAsked(r.status, j?.error), { signIn: r.status === 401 });
    // Taken: the draft goes, unless something else has been written since; the files that went with it are the office's now.
    const left = this.draftFiles().filter((f) => !attachmentIds.includes(f.id));
    if (this.draft().text === text) this.#keep("", "", left); else this.keepFiles(left);
    this.#row(key, { state: "taken", id: typeof j?.id === "string" ? j.id : null, why: null, done: null, at: this.#clock() });
  }

  /** The conversation as read now has these requests (their ids): a row the office took leaves once its own is among them. Returns the keys that left. */
  settle(ids) {
    const has = new Set(ids ?? []), gone = this.#now.rows.filter((r) => r.state === "taken" && r.id && has.has(r.id)).map((r) => r.key);
    if (gone.length) this.#put(this.#now.rows.filter((r) => !gone.includes(r.key)));
    return gone;
  }
  /** Sends again what was not sent: only when asked to, and only that. */
  resend(key) {
    const row = this.#now.rows.find((r) => r.key === key);
    if (row?.state !== "failed") return undefined;
    const done = this.#post(key, row);
    this.#row(key, { state: "sending", why: null, signIn: false, unsure: false, at: this.#clock(), done });
    return done;
  }
  /** What was not sent, back to be written on: the row goes, it is the draft and is returned ({ text, office, files }). Undefined: no such row. */
  takeBack(key) {
    const row = this.#now.rows.find((r) => r.key === key);
    if (row?.state !== "failed") return undefined;
    this.#put(this.#now.rows.filter((r) => r.key !== key));
    this.keepDraft(row.text, row.office);
    return { text: row.text, office: row.office, ...(row.files?.length ? { files: [...row.files] } : {}) };
  }
}
