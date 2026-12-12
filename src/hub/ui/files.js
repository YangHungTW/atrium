// Files sent along with what the user says: chosen with the button, pasted, or dropped on the box.
// Each is put up to the hub at once (POST /api/uploads); the message then names only the ids.
// The hub decides what it takes and says so in GET /api/state (hub.uploads); this says it beforehand.

import { h } from "./dom.js";
import { tr } from "./i18n.js";

const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** A picture from a phone's photos or the clipboard often has no kind in its name, or no name. */
const KINDS = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif" };

export const sizeText = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const extOf = (name) => { const s = String(name ?? "").trim(), dot = s.lastIndexOf("."); return dot > 0 ? s.slice(dot + 1).toLowerCase() : ""; };
export function nameOf(file) {
  const name = String(file.name ?? "").trim(), kind = KINDS[String(file.type ?? "").toLowerCase()];
  return extOf(name) || !kind ? name : `${name || "image"}.${kind}`;
}
/** Why a file is not taken, for the user; null when it is. `already`: how many are chosen; `rules`: hub.uploads of GET /api/state. */
export function unfit(file, already, rules) {
  const name = nameOf(file);
  if (!rules?.enabled) return "還讀不到 hub 能收哪些檔案，等一下再試";
  if (already >= rules.maxPerMessage) return `一次最多附 ${rules.maxPerMessage} 個檔案`;
  if (!rules.extensions.includes(extOf(name))) return `不能附這種檔案：${name || file.type || "?"}`;
  if (file.size > rules.maxFileBytes) return `太大了，最多 ${sizeText(rules.maxFileBytes)}：${name}`;
  return file.size ? null : `檔案是空的：${name}`;
}

/**
 * The files of one box. `box`: the element they are dropped on and the tray is drawn in; `area`: its
 * textarea; `rules()`: what the hub takes; `say(text)`: how a refusal is said; `changed()`: called
 * when one is added, done, failed or taken off. Gives { button, tray, ids(), busy(), clear(), kept(), restore() }.
 */
export function filesFor({ box, area, rules, say, changed = () => {}, icon }) {
  let list = [], no = 0;
  const tray = h("div", { class: "filetray", hidden: true });
  const picker = h("input", { type: "file", multiple: true, hidden: true });
  const draw = () => { tray.replaceChildren(...list.map(chip)); tray.hidden = !list.length; changed(); };
  const drop = (id) => fetch(`/api/uploads/${id}`, { method: "DELETE" }).catch(() => {}); // sent with nothing: the hub need not keep it
  const free = (f) => { if (f.url) URL.revokeObjectURL(f.url); f.url = null; };
  function chip(f) {
    const el = h("div", { class: `filechip${f.state === "failed" ? " bad" : ""}`, title: f.why ? `${f.name}：${f.why}` : f.name },
      f.url ? h("img", { src: f.url, alt: "", onerror: () => { free(f); draw(); } }) : h("span", { class: "k" }, extOf(f.name).toUpperCase()),
      h("span", { class: "n" }, f.name), h("small", {}, f.state === "failed" ? "沒有傳上去" : f.state === "up" ? `${Math.round(f.sent * 100)}%` : sizeText(f.size)),
      f.state === "failed" && f.file ? h("button", { type: "button", "aria-label": `再傳一次 ${f.name}`, onclick: () => { upload(f); draw(); } }, "↻") : null,
      h("button", { type: "button", "aria-label": `拿掉 ${f.name}`, onclick: () => { list = list.filter((x) => x !== f); if (f.state === "up") f.xhr.abort(); if (f.id) drop(f.id); free(f); draw(); } }, "×"));
    f.el = el;
    return el;
  }
  function upload(f) {
    Object.assign(f, { state: "up", sent: 0, why: null });
    const x = (f.xhr = new XMLHttpRequest()), mine = () => list.includes(f) && f.xhr === x;
    const failed = (why) => { if (!mine()) return; Object.assign(f, { state: "failed", why }); say(`沒有傳上去：${f.name}（${why}）`); draw(); };
    x.open("POST", "/api/uploads");
    x.setRequestHeader("X-Filename", encodeURIComponent(f.name));
    x.setRequestHeader("Content-Type", "application/octet-stream");
    x.upload.onprogress = (e) => { if (!mine() || !e.lengthComputable) return; f.sent = e.loaded / e.total; const t = f.el?.querySelector("small"); if (t) t.textContent = `${Math.round(f.sent * 100)}%`; };
    x.onload = () => {
      let j = null;
      try { j = JSON.parse(x.responseText); } catch {}
      if (x.status !== 200 || !j?.id) return failed(x.status === 401 ? "請先登入" : j?.error ? tr(j.error) : `hub 回了 ${x.status}`);
      if (!mine()) return void drop(j.id); // taken off while it went up
      Object.assign(f, { state: "done", id: j.id, size: j.size ?? f.size });
      draw();
    };
    x.onerror = () => failed("連線斷了");
    x.send(f.file);
  }
  function add(files) {
    for (const file of files) {
      const why = unfit(file, list.length, rules());
      if (why) { say(why); continue; }
      const f = { key: ++no, file, name: nameOf(file), size: file.size, url: PICTURES.includes(file.type) ? URL.createObjectURL(file) : null };
      list.push(f); upload(f);
    }
    draw();
  }
  picker.addEventListener("change", () => { add([...picker.files]); picker.value = ""; });
  // A screenshot on the clipboard is a file; text that is there as well is pasted as ever.
  area.addEventListener("paste", (e) => {
    const got = [...(e.clipboardData?.files ?? [])];
    if (!got.length) return;
    if (!e.clipboardData.getData("text/plain")) e.preventDefault();
    add(got);
  });
  const carries = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
  for (const type of ["dragenter", "dragover"]) box.addEventListener(type, (e) => { if (carries(e)) { e.preventDefault(); box.classList.add("dropping"); } });
  box.addEventListener("dragleave", (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove("dropping"); });
  box.addEventListener("drop", (e) => { if (!carries(e)) return; e.preventDefault(); box.classList.remove("dropping"); add([...e.dataTransfer.files]); });
  const button = h("button", { class: "btn sm clip", type: "button", title: "附加檔案", "aria-label": "附加檔案", onclick: () => {
    const r = rules();
    // `image/*` first: a phone then offers its photos and its camera, not only its files.
    if (r?.extensions) picker.accept = `image/*,${r.extensions.map((x) => `.${x}`).join(",")}`;
    picker.click();
  } }, icon, picker);
  return {
    button, tray,
    ids: () => list.filter((f) => f.state === "done").map((f) => f.id),
    busy: () => list.some((f) => f.state === "up"),
    failed: () => list.some((f) => f.state === "failed"),
    /** Sent: the hub has them with the message now. */
    clear() { list.forEach(free); list = []; draw(); },
    /** Thought better of: the hub need not keep them either. */
    discard() { for (const f of list) { if (f.state === "up") f.xhr.abort(); if (f.id) drop(f.id); free(f); } list = []; draw(); },
    /** The hub no longer has one of them: what to say, null when `error` is about something else. */
    lost(error) {
      const f = list.find((x) => x.id && error === `attachment not found: ${x.id}`);
      if (!f) return null;
      Object.assign(f, { state: "failed", id: null, why: "hub 已經清掉了" }); draw();
      return `「${f.name}」已經不在 hub 上了：${f.file ? "按 ↻ 再傳一次" : "拿掉後再附一次"}`;
    },
    /** What is up already, as it is kept over a reload, and back. */
    kept: () => list.filter((f) => f.state === "done").map(({ id, name, size }) => ({ id, name, size })),
    restore(kept) { list = (kept ?? []).map((f) => ({ ...f, key: ++no, state: "done", url: null })); draw(); },
  };
}

async function fetchFile(a) {
  const r = await fetch(`/api/uploads/${a.id}`);
  if (!r.ok) throw new Error(r.status === 401 ? "請先登入" : "這個檔案已經不在了");
  return r.blob();
}
/** The files a message carried: a picture is shown and opens large, anything else is saved. Each is made once: drawn anew, a picture would be fetched again. */
const made = new Map();
export function sentFiles(list, say) {
  if (!list?.length) return null;
  return h("div", { class: "sentfiles" }, list.map((a) => {
    if (made.has(a.id)) return made.get(a.id);
    if (made.size > 300) made.clear();
    const pic = PICTURES.includes(a.mime);
    const el = h("button", { class: pic ? "pic" : "filechip", type: "button", title: `${a.name} · ${sizeText(a.size)}`, "aria-label": pic ? `放大 ${a.name}` : `下載 ${a.name}`, onclick: () => (pic ? enlarge(a, say) : save(a, say)) },
      pic ? h("img", { src: `/api/uploads/${a.id}`, alt: a.name, loading: "lazy", onerror: () => { el.className = "filechip"; el.disabled = true; el.replaceChildren(`${a.name}（已經不在了）`); } })
        : [h("span", { class: "k" }, extOf(a.name).toUpperCase()), h("span", { class: "n" }, a.name), h("small", {}, sizeText(a.size))]);
    made.set(a.id, el);
    return el;
  }));
}
function save(a, say) {
  return fetchFile(a).then((blob) => {
    const url = URL.createObjectURL(blob), link = h("a", { href: url, download: a.name });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }, (e) => say(e.message));
}
function enlarge(a, say) {
  const end = () => { box.close(); box.remove(); };
  const box = h("dialog", { class: "look", oncancel: (e) => { e.preventDefault(); end(); }, onclick: (e) => { if (e.target === box) end(); } },
    h("img", { src: `/api/uploads/${a.id}`, alt: a.name }),
    h("div", { class: "line" }, h("span", { class: "ro" }, `${a.name} · ${sizeText(a.size)}`), h("button", { class: "btn sm", onclick: () => save(a, say) }, "下載"), h("button", { class: "btn sm primary", onclick: end }, "關閉")));
  document.body.append(box); box.showModal();
}
