// The files sent along with what the user asks: chosen with the button, pasted, or dropped on the box.
// Each is put up to the office at once (POST /api/uploads, as the old page does it); what is asked then
// names only their ids. What the office takes (size, kind, how many) is its own to say, in GET
// /api/state (hub.uploads); the rules are read here by the old page's own functions (ui/files.js), so a
// file it would refuse is said before anything is sent. Those that are up are kept with what is being
// written (front-store.js), and are there again once the page is loaded again.
import { html, useSyncExternalStore } from "./lib.js";
import { unfit, sizeText, extOf, nameOf } from "../ui/files.js";

export const ATTACH = "附檔", STILL_UP = "檔案還在傳，傳完再送出", NOT_UP = "有檔案沒有傳上去：再傳一次，或先拿掉";
const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** Before any file is chosen. */
export const NO_FILES = Object.freeze([]);

/** Why a file is not taken, in the page's words: ui/files.js's reason, which calls the office by another name. */
export const whyUnfit = (file, already, rules) => { const why = unfit(file, already, rules); return why ? why.replace(/\s?hub\s?/g, "辦公室") : null; };
/** Why the office did not take a file put up to it. */
export function whyNotUp(status, error) {
  if (status === 401) return "還沒登入";
  if (status === 413) return "太大了，辦公室沒有收下";
  return `辦公室沒有收下：${String(error ?? "") || `回了 ${status}`}`;
}

/**
 * The files of the box. `win`: XMLHttpRequest, fetch and URL (the browser's window, or a test's). `keep(list)`: called with
 * those that are up ([{ id, name, size }]) whenever they change; `kept`: those a page before this one left.
 * A file is { key, name, size, state: "up" | "done" | "failed", sent (0 to 1), id, why, url (a picture's, to show it small), file }.
 */
export class Files {
  #win; #keep; #list = NO_FILES; #heard = new Set(); #n = 0; #sending = new Map();
  constructor(win, { keep = () => {}, kept = [] } = {}) {
    this.#win = win; this.#keep = keep;
    this.#list = Object.freeze(kept.map((f) => Object.freeze({ key: `file-${++this.#n}`, name: f.name, size: f.size, state: "done", sent: 1, id: f.id, why: null, url: null, file: null })));
  }
  subscribe = (fn) => { this.#heard.add(fn); return () => this.#heard.delete(fn); };
  snapshot = () => this.#list;
  get now() { return this.#list; }
  #put(list, keep = true) { this.#list = Object.freeze(list); if (keep) this.#keep(this.up()); for (const fn of this.#heard) fn(); }
  #set(key, patch, keep = true) { this.#put(this.#list.map((f) => (f.key === key ? Object.freeze({ ...f, ...patch }) : f)), keep); }
  #has(key) { return this.#list.some((f) => f.key === key); }
  #free(f) { if (f.url) try { this.#win.URL.revokeObjectURL(f.url); } catch {} }
  /** Sent with nothing, or taken off: the office need not keep it. */
  #drop(id) { try { void this.#win.fetch(`/api/uploads/${id}`, { method: "DELETE" }).catch(() => {}); } catch {} }

  /** Those that are up: [{ id, name, size }]. */
  up() { return this.#list.filter((f) => f.state === "done" && f.id).map(({ id, name, size }) => ({ id, name, size })); }
  busy() { return this.#list.some((f) => f.state === "up"); }
  failed() { return this.#list.some((f) => f.state === "failed"); }

  /**
   * Files chosen, pasted or dropped. `rules`: hub.uploads of GET /api/state. Each the office would take goes up at once;
   * of each it would not, why is returned (nothing is sent for it).
   */
  add(files, rules) {
    const no = [];
    let list = [...this.#list];
    const begun = [];
    for (const file of files ?? []) {
      const why = whyUnfit(file, list.length, rules);
      if (why) { no.push(why); continue; }
      let url = null;
      if (PICTURES.includes(file.type)) try { url = this.#win.URL.createObjectURL(file); } catch {}
      const f = Object.freeze({ key: `file-${++this.#n}`, name: nameOf(file), size: file.size, state: "up", sent: 0, id: null, why: null, url, file });
      list.push(f); begun.push(f);
    }
    if (begun.length) { this.#put(list, false); for (const f of begun) this.#send(f); }
    return no;
  }
  #send(f) {
    const x = new this.#win.XMLHttpRequest(), key = f.key, mine = () => this.#has(key) && this.#sending.get(key) === x;
    this.#sending.set(key, x);
    const failed = (why) => { if (mine()) { this.#sending.delete(key); this.#set(key, { state: "failed", why }, false); } };
    x.open("POST", "/api/uploads");
    x.setRequestHeader("X-Filename", encodeURIComponent(f.name));
    x.setRequestHeader("Content-Type", "application/octet-stream");
    x.upload.onprogress = (e) => { if (mine() && e.lengthComputable && e.total) this.#set(key, { sent: e.loaded / e.total }, false); };
    x.onload = () => {
      let j = null;
      try { j = JSON.parse(x.responseText); } catch {}
      if (x.status !== 200 || !j?.id) return failed(whyNotUp(x.status, j?.error));
      // Taken off while it went up: the office has it and nothing will name it.
      if (!mine()) return void this.#drop(j.id);
      this.#sending.delete(key);
      this.#set(key, { state: "done", sent: 1, id: j.id, size: j.size ?? f.size, why: null });
    };
    x.onerror = () => failed("連線斷了");
    x.send(f.file);
  }
  /** Puts up again one that did not get there (the file is still in the page's hands). */
  retry(key) {
    const f = this.#list.find((x) => x.key === key);
    if (f?.state !== "failed" || !f.file) return;
    this.#set(key, { state: "up", sent: 0, why: null }, false);
    this.#send(f);
  }
  /** Taken off: what was going up stops, and what was up the office is told to throw away. */
  remove(key) {
    const f = this.#list.find((x) => x.key === key);
    if (!f) return;
    const x = this.#sending.get(key);
    this.#sending.delete(key);
    this.#put(this.#list.filter((y) => y.key !== key));
    if (f.state === "up") try { x?.abort(); } catch {}
    if (f.id) this.#drop(f.id);
    this.#free(f);
  }
  /** Sent: they are with what was asked now, and the box has none. What is kept of them is the store's to drop once the office has taken it. */
  sent() { for (const f of this.#list) this.#free(f); this.#put([], false); }
  /** Given back with what was not sent: beside what is there already. */
  restore(files) {
    const have = new Set(this.#list.map((f) => f.id));
    this.#put([...this.#list, ...(files ?? []).filter((f) => f?.id && !have.has(f.id)).map((f) => Object.freeze({ key: `file-${++this.#n}`, name: f.name, size: f.size, state: "done", sent: 1, id: f.id, why: null, url: null, file: null }))]);
  }
}

/** One file of the tray: its name as written, its size or how much of it is up; a picture shown small; taken off, or put up again. */
function Chip({ f, files }) {
  const bad = f.state === "failed";
  return html`<div class=${`fchip${bad ? " bad" : ""}`} role="listitem" title=${f.why ? `${f.name}：${f.why}` : f.name}>
    ${f.url ? html`<img src=${f.url} alt="" />` : html`<span class="k" aria-hidden="true">${extOf(f.name).toUpperCase()}</span>`}
    <span class="n">${f.name}</span>
    <small>${bad ? `沒有傳上去：${f.why}` : f.state === "up" ? `${Math.round(f.sent * 100)}%` : sizeText(f.size)}</small>
    ${bad && f.file ? html`<button type="button" class="btn sm" aria-label=${`再傳一次 ${f.name}`} onClick=${() => files.retry(f.key)}>↻</button>` : null}
    <button type="button" class="btn sm" aria-label=${`拿掉 ${f.name}`} onClick=${() => files.remove(f.key)}>×</button>
  </div>`;
}
/** The files chosen, over the box: nothing when there are none. `files`: a Files. */
export function FileTray({ files }) {
  const list = useSyncExternalStore(files.subscribe, files.snapshot, files.snapshot);
  return list.length ? html`<div class="ftray" role="list" aria-label="附上的檔案">${list.map((f) => html`<${Chip} key=${f.key} f=${f} files=${files} />`)}</div>` : null;
}
/** What the picker offers: pictures first (a phone then offers its photos and its camera, not only its files), then every kind the office takes. */
export const acceptOf = (rules) => (rules?.extensions ? `image/*,${rules.extensions.map((x) => `.${x}`).join(",")}` : null);
/** The files a paste or a drop carries: none when it carries only words. */
export const carried = (data) => [...(data?.files ?? [])];
