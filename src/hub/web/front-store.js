// What the user asks of the front desk (or of one office) from /app2: POST /api/instruct, as the old
// page sends it, and what became of each thing asked: being sent, taken by the office (which answers
// with the request it made of it: its id is kept, and the row leaves once the conversation has that
// request), or not sent and why. Nothing is sent a second time by itself. What is being written, and
// to whom, is kept (sessionStorage) until the office has taken it. Nothing is drawn here; a test gives
// it a window of its own.

/** How long the office is waited for (ms). */
export const ASK_WAIT = 20_000;
/**
 * Where what is being written is kept: { text, office }, and with files put up for it, { files: [{ id, name, size }] } too;
 * and what it replies to, when it replies to something: { reply: { task | question, line, name } } (replyOf below).
 */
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
/** How much of what is replied to is said over the box: its first line, this many characters at most. */
export const REPLY_LINE = 40;
/** What is replied to, as it is kept and sent: the office's id of the message (a request, or a question), its first line, and whom the reply goes to. Null: not that. */
export function replyOf(r) {
  const at = typeof r?.task === "string" && r.task ? { task: r.task } : typeof r?.question === "string" && r.question ? { question: r.question } : null;
  return at ? Object.freeze({ ...at, line: String(r.line ?? "").slice(0, REPLY_LINE + 1), name: String(r.name ?? "").slice(0, 80) }) : null;
}
/** The first line of a message that has anything on it, as written, cut to REPLY_LINE characters (then it ends in …). */
export function firstLine(text) {
  const line = String(text ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "", all = [...line];
  return all.length > REPLY_LINE ? `${all.slice(0, REPLY_LINE).join("")}…` : line;
}
/**
 * What is written was said to be a new matter, as it is kept: { said: true } by 新的一件事 itself (it holds until it is sent), or
 * { no: [keys] } by × over what would be replied to, with what waited then (waitingOf's keys). Null: not said, or not that.
 */
export function freshOf(f) {
  if (f?.said === true) return FRESH_SAID;
  return Array.isArray(f?.no) ? Object.freeze({ no: Object.freeze(f.no.filter((k) => typeof k === "string" && k).slice(0, 50)) }) : null;
}
const FRESH_SAID = Object.freeze({ said: true });
/**
 * Whether it still holds, with what waits now (waitingOf's; null: not known yet). × holds while nothing waits that did not wait
 * when it was pressed: the thing turned down is not taken up again, another that comes after it is.
 */
export function freshHolds(f, waiting) {
  if (!f) return false;
  return f.said === true || (waiting?.items ?? []).every((i) => f.no.includes(i.key));
}
/** Why the office did not take a reply whose message it has no more: said with the way on. */
export const REPLY_GONE = "那一則已經不在了，沒有送出。按 × 改成新的一件事再送。";

/** Why the office did not take it, in the user's words: by what it answered (instruct() of src/hub/hub.ts, and the server's own refusals). */
export function whyNotAsked(status, error) {
  const said = String(error ?? "");
  let m;
  if (status === 401) return "這個瀏覽器還沒有登入，所以沒有送出。先登入，再按「重送」。";
  if (/^no (message|question) .{0,200} to reply to$/s.test(said)) return REPLY_GONE;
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
  #win; #clock; #now = NOTHING_ASKED; #heard = new Set(); #n = 0; #fresh;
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
  /** What is being written replies to, as kept: { task | question, line, name }, or null. */
  draftReply() { return replyOf(this.#kept()?.reply); }
  /** Keeps what is being written replies to (null: nothing, a new matter), beside what is written. Replying to something, it is no new matter. */
  keepReply(reply) { const d = this.draft(), r = replyOf(reply); if (r) this.#fresh = null; this.#keep(d.text, d.office, this.draftFiles(), r); }
  /** That what is being written is a new matter (freshOf), as kept: from the tab the first time, so that it is there on a page loaded again. */
  draftFresh() { if (this.#fresh === undefined) this.#fresh = freshOf(this.#kept()?.fresh); return this.#fresh; }
  /**
   * Keeps it (null: not said any more), beside what is written: with nothing written, no one chosen and no file there is nothing it
   * is said of, and the tab keeps none of it (it holds for as long as this page is open).
   */
  keepFresh(fresh) { this.#fresh = freshOf(fresh); const d = this.draft(); this.#keep(d.text, d.office, this.draftFiles()); }
  /** The files put up for what is being written, as kept: [{ id, name, size }]. */
  draftFiles() {
    const files = this.#kept()?.files;
    return (Array.isArray(files) ? files : []).filter((f) => f && typeof f.id === "string" && f.id && typeof f.name === "string").map((f) => ({ id: f.id, name: f.name, size: Number(f.size) || 0 }));
  }
  #keep(text, office, files, reply = this.draftReply()) {
    const fresh = reply ? null : this.draftFresh();
    try {
      if (text || office || files.length || reply) this.#win.sessionStorage.setItem(FRONT_DRAFT, JSON.stringify({ text: String(text ?? ""), office: String(office ?? ""), ...(files.length ? { files } : {}), ...(reply ? { reply } : {}), ...(fresh ? { fresh } : {}) }));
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
   * `reply`: what it replies to (replyOf): sent as replyTo, and the office works out from that message who gets it (no office is named).
   * `fresh`: the user said it is a new matter while something waits on them: sent as fresh: true (never with a reply).
   */
  send(text, { office = "", attachmentIds = null, files: given = [], reply: at = null, fresh: marked = false } = {}) {
    // As written, line ends and all, less the white space around it: what is nothing but white space is nothing.
    const reply = replyOf(at), fresh = !reply && marked === true, mark = reply ? reply.task ?? `q ${reply.question}` : fresh ? "fresh" : "";
    const said = String(text ?? "").trim(), to = reply ? "" : String(office ?? ""), files = [...(attachmentIds ?? given.map((f) => f.id))];
    if (!said && !files.length) return { ok: false, why: "" };
    const going = this.#now.rows.find((r) => r.state === "sending" && r.text === said && r.office === to && r.attachmentIds.join("\n") === files.join("\n") && (r.reply ? r.reply.task ?? `q ${r.reply.question}` : r.fresh ? "fresh" : "") === mark);
    if (going) return { ok: true, key: going.key, done: going.done };
    const key = `asked-${++this.#n}`;
    // Kept as the draft until the office has taken it: a page loaded again meanwhile still has the words.
    this.keepDraft(said, to);
    const row = { key, text: said, office: to, attachmentIds: Object.freeze(files), files: Object.freeze(given.map(({ id, name, size }) => ({ id, name, size }))), state: "sending", id: null, why: null, signIn: false, unsure: false, at: this.#clock(), done: null, ...(reply ? { reply } : {}), ...(fresh ? { fresh } : {}) };
    this.#put([...this.#now.rows, row]);
    const done = this.#post(key, row);
    this.#row(key, { done });
    return { ok: true, key, done };
  }

  async #post(key, { text, office, attachmentIds, reply, fresh }) {
    const fail = (why, more = {}) => this.#row(key, { state: "failed", why, signIn: false, unsure: false, done: null, ...more });
    let r;
    try {
      const signal = (this.#win.AbortSignal ?? globalThis.AbortSignal)?.timeout?.(ASK_WAIT);
      const replyTo = reply ? (reply.task ? { task: reply.task } : { question: reply.question }) : null;
      const body = { text, ...(office ? { office } : {}), ...(attachmentIds.length ? { attachmentIds } : {}), ...(replyTo ? { replyTo } : {}), ...(fresh && !replyTo ? { fresh: true } : {}) };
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
    if (row.reply) this.keepReply(row.reply);
    return { text: row.text, office: row.office, ...(row.files?.length ? { files: [...row.files] } : {}), ...(row.reply ? { reply: row.reply } : {}) };
  }
}

// ---- taking back what waits its turn ("queue" in MOVED of place.js): asked of the office, remembered here, and the words given back to the box ----

/**
 * Why it was not taken back, said on the row. `name`: who it waits for. "old": the office does not know the request (it was not
 * started again since it was updated). Such an office takes the request for words said with nothing in them and answers 400
 * (say what you want or attach a file); one that does not know the path at all answers 404. An office that knows the request
 * answers neither to a task's id: 200, or 409 with why.
 */
export const NOT_BACK = {
  started: (name) => `${name} 已經開始讀了，收不回。要補充就回覆這一則。`,
  ended: () => "這一則已經結束了，收不回。",
  old: () => "Atrium 更新後還沒有重開，現在還不能收回。",
  signIn: () => "要先登入才能收回。",
  failed: () => "沒有收回：連不到辦公室，再按一次。",
};
/**
 * POST /api/instruct/withdraw { task }. Answers { ok: true, text, replyTo?, attachments } (the words as they were said, what they
 * replied to, how many files were attached), or { ok: false, why } with a name of NOT_BACK. Never throws. `win`: fetch.
 */
export async function withdraw(task, win = globalThis) {
  try {
    const r = await win.fetch("/api/instruct/withdraw", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ task }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j?.ok !== false && typeof j?.text === "string") return { ok: true, text: j.text, replyTo: j.replyTo ?? null, attachments: Number(j.attachments) || 0 };
    return { ok: false, why: r.status === 404 || r.status === 400 ? "old" : r.status === 401 ? "signIn" : j?.why === "started" ? "started" : r.status === 409 ? "ended" : "failed" };
  } catch { return { ok: false, why: "failed" }; }
}

const BACK = "atrium.front.withdrawn";
/**
 * What was taken back in this tab, by its task: { edit, files }, `edit` when it was to write it again (改), `files` how many were
 * attached. The office keeps such a request as cancelled, like any other: that it was taken back here is known here alone, while the tab is.
 */
export function takenBack(win = globalThis) {
  try { const all = JSON.parse(win.sessionStorage?.getItem(BACK) ?? "{}"); return all && typeof all === "object" && !Array.isArray(all) ? all : {}; } catch { return {}; }
}
export function keepTakenBack(task, what, win = globalThis) {
  try { win.sessionStorage?.setItem(BACK, JSON.stringify({ ...takenBack(win), [task]: { edit: !!what.edit, files: Number(what.files) || 0 } })); } catch { /* not kept: it says cancelled, as the office has it */ }
}

/** The box that is on the page takes words given back (front-box.js listens; a row of the conversation gives: front-item.js). */
const BOXES = new Set();
export const listenBack = (fn) => { BOXES.add(fn); return () => BOXES.delete(fn); };
/** `what`: { text, officeId } (the office it was given to; none: the front desk). True when a box took it. */
export const giveBack = (what) => { for (const fn of BOXES) fn(what); return BOXES.size > 0; };
