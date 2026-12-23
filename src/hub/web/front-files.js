// The files sent along with what the user asks: chosen with the button, pasted, or dropped on the box.
// Each is put up to the office at once (POST /api/uploads, as the old page does it); what is asked then
// names only their ids. What the office takes (size, kind, how many) is its own to say, in GET
// /api/state (hub.uploads); the rules are read here by the old page's own functions (ui/files.js), so a
// file it would refuse is said before anything is sent. Those that are up are kept with what is being
// written (front-store.js), and are there again once the page is loaded again.
//
// And what is under a row of the conversation: the files a thing said carried (SentFiles: a picture shown
// small that opens large, anything else a chip that is saved), and the documents an answer shared
// (DocCards: each opens in a tab of its own, at the address the office gives).
import { html, useEffect, useRef, useState, useSyncExternalStore } from "./lib.js";
import { Icon } from "./icon.js";
import { unfit, sizeText, extOf, nameOf } from "../ui/files.js";

export const ATTACH = "附檔", STILL_UP = "檔案還在傳，傳完再送出", NOT_UP = "有檔案沒有傳上去：再傳一次，或先拿掉";
const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/**
 * A picture that is up already and whose file this page does not have (kept from a page before, or put back from what was not
 * sent): shown small from the office's own copy (GET /api/uploads/<id>). Told by its name, which is all that is kept of its kind.
 */
export const shownOf = (f) => (f?.id && /\.(png|jpe?g|gif|webp)$/i.test(String(f.name ?? "")) ? `/api/uploads/${encodeURIComponent(f.id)}` : null);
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
    this.#list = Object.freeze(kept.map((f) => Object.freeze({ key: `file-${++this.#n}`, name: f.name, size: f.size, state: "done", sent: 1, id: f.id, why: null, url: shownOf(f), file: null })));
  }
  subscribe = (fn) => { this.#heard.add(fn); return () => this.#heard.delete(fn); };
  snapshot = () => this.#list;
  get now() { return this.#list; }
  #put(list, keep = true) { this.#list = Object.freeze(list); if (keep) this.#keep(this.up()); for (const fn of this.#heard) fn(); }
  #set(key, patch, keep = true) { this.#put(this.#list.map((f) => (f.key === key ? Object.freeze({ ...f, ...patch }) : f)), keep); }
  #has(key) { return this.#list.some((f) => f.key === key); }
  #free(f) { if (f.url?.startsWith("blob:")) try { this.#win.URL.revokeObjectURL(f.url); } catch {} }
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
    this.#put([...this.#list, ...(files ?? []).filter((f) => f?.id && !have.has(f.id)).map((f) => Object.freeze({ key: `file-${++this.#n}`, name: f.name, size: f.size, state: "done", sent: 1, id: f.id, why: null, url: shownOf(f), file: null }))]);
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

// ---- under a row of the conversation ----

export const SAVE = "下載", CLOSE = "關閉";
/** What stands where a file was that the office no longer has. */
export const goneText = (name) => `${name}（已經不在了）`;
export const NO_TAB = "瀏覽器沒有讓這一頁開新分頁。允許這個網站開新視窗後再按一次。", DOC_GONE = "辦公室找不到這份文件：可能被搬走或刪掉了。", NOT_REACHED = "連不到 Atrium。連上後再按一次。", SIGN_IN = "還沒登入，登入後再按一次。";
const pathOf = (a) => `/api/uploads/${encodeURIComponent(a.id)}`;

/**
 * Saves a file the office has, as the browser saves one: fetched, then handed over by its name.
 * Answers null when it was, "gone" when the office no longer has it, else why it was not (in the page's words).
 */
export async function saveFile(win, a) {
  let r;
  try { r = await win.fetch(pathOf(a)); } catch { return NOT_REACHED; }
  if (r.status === 404) return "gone";
  if (!r.ok) return r.status === 401 ? SIGN_IN : `辦公室沒有給這個檔案（回了 ${r.status}）。`;
  const doc = win.document, url = win.URL.createObjectURL(await r.blob()), link = doc.createElement("a");
  link.href = url; link.download = a.name;
  doc.body.append(link); link.click(); link.remove();
  win.setTimeout(() => win.URL.revokeObjectURL(url), 60_000);
  return null;
}

/** A picture, large, over the page: 下載 and 關閉 under it; Esc and a press beside it close it too. */
function Look({ a, onSave, onClose }) {
  const box = useRef(null);
  useEffect(() => { const el = box.current; if (el && !el.open) el.showModal?.(); }, []);
  return html`<dialog ref=${box} class="sent-look" aria-label=${a.name} onCancel=${(e) => { e.preventDefault(); onClose(box.current); }} onClick=${(e) => { if (e.target === box.current) onClose(box.current); }}>
    <img src=${pathOf(a)} alt=${a.name} />
    <div class="line"><span class="n">${a.name} · ${sizeText(a.size)}</span>
      <button type="button" class="btn" onClick=${onSave}>${SAVE}</button>
      <button type="button" class="btn primary" onClick=${() => onClose(box.current)}>${CLOSE}</button></div>
  </dialog>`;
}

/**
 * The files a thing said carried. `list`: the task's attachments ([{ id, name, mime, size }]). Each is keyed by its id: drawn
 * again, a picture's node stays and is not fetched again. `win`: the browser's window (a test's).
 */
export function SentFiles({ list, win = globalThis }) {
  const [gone, setGone] = useState(NO_FILES), [look, setLook] = useState(null), [note, setNote] = useState(null), pics = useRef({});
  if (!list?.length) return null;
  const lost = (id) => setGone((g) => (g.includes(id) ? g : [...g, id]));
  const save = async (a) => { const why = await saveFile(win, a); if (why === "gone") { lost(a.id); setLook(null); } else setNote(why); };
  // The picture that was pressed has the focus again once the large one is closed (while it is open, nothing under it can).
  const close = (el) => { const id = look?.id; try { el?.close?.(); } catch {} setLook(null); pics.current[id]?.focus?.(); };
  return html`<div class="sent-files">
    ${list.map((a) => {
      if (gone.includes(a.id)) return html`<span key=${a.id} class="sent-file gone">${goneText(a.name)}</span>`;
      if (PICTURES.includes(a.mime)) return html`<button key=${a.id} ref=${(el) => { pics.current[a.id] = el; }} type="button" class="sent-pic" title=${`${a.name} · ${sizeText(a.size)}`} aria-label=${`放大 ${a.name}`} onClick=${() => { setNote(null); setLook(a); }}>
        <img src=${pathOf(a)} alt=${a.name} loading="lazy" onError=${() => lost(a.id)} />
      </button>`;
      return html`<button key=${a.id} type="button" class="sent-file" title=${`${a.name} · ${sizeText(a.size)}`} aria-label=${`下載 ${a.name}`} onClick=${() => save(a)}>
        <span class="k" aria-hidden="true">${extOf(a.name).toUpperCase()}</span><span class="n">${a.name}</span><small>${sizeText(a.size)}</small>
      </button>`;
    })}
    ${note ? html`<div class="sent-note" role="alert">${note}</div>` : null}
    ${look ? html`<${Look} key=${look.id} a=${look} onSave=${() => save(look)} onClose=${close} />` : null}
  </div>`;
}

/**
 * Opens a document in a tab of its own: the office gives its address (GET /api/docs/open, as the card in 待辦 does it). The tab
 * is opened at the press itself (a browser lets a page open one only then) and sent there after. Answers null, or why it was not opened.
 */
export async function openDoc(win, doc) {
  const tab = win.open?.("about:blank", "_blank") ?? null;
  if (!tab) return NO_TAB;
  const fail = (why) => { try { tab.close(); } catch {} return why; };
  let r;
  try { r = await win.fetch(`/api/docs/open?root=${encodeURIComponent(doc.root ?? "")}&path=${encodeURIComponent(doc.path ?? "")}`); } catch { return fail(NOT_REACHED); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || typeof j?.url !== "string" || !j.url.startsWith("/doc/")) return fail(r.status === 404 ? DOC_GONE : r.status === 401 ? SIGN_IN : `辦公室沒有打開這份文件（回了 ${r.status}）。`);
  tab.location = j.url;
  return null;
}
/** The name a document's card has: the file's. And where it is: its place, then its path. */
export const docName = (doc) => String(doc.path ?? "").split("/").pop() || String(doc.path ?? "");
export const docPlace = (doc) => `${String(doc.root ?? "").replace(/^~/, "")}/${doc.path ?? ""}`.replace(/\/{2,}/g, "/");
/** The documents an answer shared (report.docs: [{ root, path }]), a card each. */
export function DocCards({ docs, win = globalThis }) {
  const [why, setWhy] = useState(null);
  if (!docs?.length) return null;
  return html`<div class="doc-cards">
    ${docs.map((d) => html`<button key=${`${d.root}\n${d.path}`} type="button" class="doc-card" aria-label=${`打開文件 ${docName(d)}`} onClick=${async () => { setWhy(null); setWhy(await openDoc(win, d)); }}>
      <${Icon} name="docs" /><span class="t">${docName(d)}</span><span class="p">${docPlace(d)}</span>
    </button>`)}
    ${why ? html`<div class="sent-note" role="alert">${why}</div>` : null}
  </div>`;
}
