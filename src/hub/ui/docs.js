// The user's documents (flows, wireframes, prototypes, research, as pages, Markdown, PDFs and
// pictures), from the projects and the user's own folder: a list by project or by kind, narrowed
// by tags and types, and one document shown (a page in its sandbox) with what was said about it.
import { h } from "./dom.js";
import { tr } from "./i18n.js";
import { md } from "./md.js";

export const KINDS = { flow: "流程", wireframe: "線框", prototype: "原型", report: "研究報告", design: "設計", other: "其他" };
export const TYPES = { html: "網頁", md: "Markdown", pdf: "PDF", image: "圖片" };
const ORDER = Object.keys(KINDS);
/** What a document is called: its title; without one, its file with the folder it is in (many are all called prototype.html). */
export const nameOf = (d) => d.title || d.path.split("/").slice(-2).join("/");
/** A document's tags: its own (in the file) and those the user gave it. */
export const tagsOf = (d) => [...new Set([...(d.tags ?? []), ...(d.userTags ?? [])])];
/** Waiting for the user to look at it. */
export const waits = (d) => Boolean(d.share?.review && !d.share.seen);
export const keyOf = (d) => `${d.root ?? d.project}\n${d.path}`;
const day = (t) => new Date(t).toLocaleDateString("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit" });

/** The documents a filter lets through: words in any of their names, every tag picked, the type picked, and only those waiting. */
export function pick(docs, { words = "", tags = [], type = "", waiting = false } = {}) {
  const q = words.trim().toLowerCase();
  return docs.filter((d) => (!q || `${d.title} ${d.path} ${d.project} ${KINDS[d.kind]} ${tagsOf(d).join(" ")}`.toLowerCase().includes(q))
    && tags.every((t) => tagsOf(d).includes(t)) && (!type || (d.type ?? "html") === type) && (!waiting || waits(d)));
}

/** Every tag of the documents, the most used first. */
export function allTags(docs) {
  const n = new Map();
  for (const d of docs) for (const t of tagsOf(d)) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}

/** Group the documents: by project (the latest touched first) or by kind (in the order above); each group newest first. */
export function grouped(docs, by, words = "", filter = {}) {
  const groups = new Map();
  for (const d of pick(docs, { ...filter, words })) { const k = by === "kind" ? d.kind : d.project; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(d); }
  const all = [...groups].map(([k, list]) => ({ key: k, name: by === "kind" ? KINDS[k] ?? k : k, docs: list.sort((a, b) => b.at - a.at) }));
  return by === "kind" ? all.sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key)) : all.sort((a, b) => b.docs[0].at - a.docs[0].at);
}

export function docsUi({ S, render, closeBtn, toast, icon, I, api }) {
  const D = (S.docs ??= { by: "project", words: "", tags: [], type: "", waiting: false, shut: new Set(), list: null, loading: false, err: null });
  async function load(fresh = false) {
    if (D.loading) return;
    D.loading = true; render();
    try { const r = await fetch(`/api/docs${fresh ? "?fresh=1" : ""}`); if (!r.ok) throw new Error(`hub 回了 ${r.status}`); D.list = (await r.json()).docs; D.err = null; }
    catch (e) { D.err = e.message; } finally { D.loading = false; render(); }
  }
  /** Open one, by where it is: from the list, a card in a conversation, or a card in 待辦. */
  const openDoc = (d) => {
    const root = d.root ?? d.project;
    S.focus = { kind: "doc", id: `${root}\n${d.path}`, root, path: d.path, url: null, n: 0, comments: null, share: null, say: "", tag: "" };
    render(); void addressOf(S.focus);
  };
  async function addressOf(f) {
    f.asking = true;
    try {
      const r = await fetch(`/api/docs/open?root=${encodeURIComponent(f.root)}&path=${encodeURIComponent(f.path)}`), j = await r.json();
      if (!r.ok) throw new Error(j.error);
      Object.assign(f, { url: j.url, comments: j.comments, share: j.share });
      const d = D.list?.find((x) => keyOf(x) === f.id);
      if (d?.share) d.share.seen = true;
      if ((f.type = d?.type ?? typeOfPath(f.path)) === "md") f.text = await (await fetch(j.url)).text();
    } catch (e) { f.err = tr(e.message); }
    render();
  }
  const typeOfPath = (p) => (/\.(md|markdown)$/i.test(p) ? "md" : /\.pdf$/i.test(p) ? "pdf" : /\.(png|jpe?g|gif|webp|svg)$/i.test(p) ? "image" : "html");

  function filters() {
    const list = D.list ?? [], tags = allTags(list), types = Object.keys(TYPES).filter((t) => list.some((d) => (d.type ?? "html") === t)), waiting = list.filter(waits).length;
    const chip = (on, label, click, extra = "") => h("button", { class: `tagchip${on ? " on" : ""}${extra}`, "aria-pressed": String(on), onclick: click }, label);
    const toggle = (t) => { D.tags = D.tags.includes(t) ? D.tags.filter((x) => x !== t) : [...D.tags, t]; render(); };
    const chips = [
      waiting ? chip(D.waiting, `等你看 ${waiting}`, () => { D.waiting = !D.waiting; render(); }, " wait") : null,
      ...(types.length > 1 ? types.map((t) => chip(D.type === t, TYPES[t], () => { D.type = D.type === t ? "" : t; render(); }, " type")) : []),
      ...tags.slice(0, 30).map((t) => chip(D.tags.includes(t), `#${t}`, () => toggle(t))),
    ].filter(Boolean);
    return chips.length ? h("div", { class: "tagbar", role: "group", "aria-label": "篩選" }, ...chips) : null;
  }

  function view() {
    if (!D.list && !D.loading && !D.err) void load();
    const box = h("input", { type: "search", class: "docfind", placeholder: "找文件", value: D.words, "aria-label": "找文件", oninput: (e) => { D.words = e.target.value; render(); } });
    const seg = (k, label) => h("button", { class: `btn sm${D.by === k ? " on" : ""}`, "aria-pressed": String(D.by === k), onclick: () => { D.by = k; render(); } }, label);
    const head = h("div", { class: "dochead" }, h("div", { class: "docsort", role: "group", "aria-label": "分類方式" }, seg("project", "依專案"), seg("kind", "依類型")), box,
      h("button", { class: "btn sm", disabled: D.loading, onclick: () => load(true), "aria-label": "重新找一次" }, icon(I.reload)));
    if (D.err) return [head, h("div", { class: "banner" }, `讀不到文件：${D.err}`)];
    if (!D.list) return [head, h("div", { class: "empty" }, "正在找文件…")];
    // A filter whose chip is gone (nothing waits now, a tag taken away) would hide everything with no way back: it is dropped.
    const known = allTags(D.list);
    if (D.waiting && !D.list.some(waits)) D.waiting = false;
    D.tags = D.tags.filter((t) => known.includes(t));
    if (D.type && !D.list.some((d) => (d.type ?? "html") === D.type)) D.type = "";
    const filter = { tags: D.tags, type: D.type, waiting: D.waiting }, narrowed = D.words || D.tags.length || D.type || D.waiting;
    const groups = grouped(D.list, D.by, D.words, filter);
    if (!groups.length) return [head, filters(), h("div", { class: "empty" }, h("b", {}, narrowed ? "沒有符合的文件" : "還沒有文件"), narrowed ? h("button", { class: "btn sm", onclick: () => { Object.assign(D, { words: "", tags: [], type: "", waiting: false }); render(); } }, "清除篩選") : "專案 docs/ 裡和 ~/Atrium/docs 裡的流程圖、線框、原型、研究報告（網頁、Markdown、PDF、圖片）會出現在這裡")];
    return [head, filters(), ...groups.map((g) => {
      const shut = D.shut.has(`${D.by}:${g.key}`) && !narrowed;
      return h("section", { class: "docgrp" },
        h("button", { class: "docgrp-h", "aria-expanded": String(!shut), onclick: () => { const k = `${D.by}:${g.key}`; D.shut.has(k) ? D.shut.delete(k) : D.shut.add(k); render(); } },
          h("span", { class: "nm" }, g.name), h("span", { class: "n" }, String(g.docs.length)), h("span", { class: "go", "aria-hidden": "true" }, shut ? "▸" : "▾")),
        shut ? null : g.docs.map((d) => h("button", { class: `docrow${S.focus?.kind === "doc" && S.focus.id === keyOf(d) ? " on" : ""}`, onclick: () => openDoc(d) },
          h("span", { class: "t" }, waits(d) ? h("span", { class: "dot wait", "aria-label": "等你看" }) : null, nameOf(d)),
          h("span", { class: "p" }, [d.path, day(d.at), d.share ? `${d.share.byName} 分享` : "", d.comments ? `${d.comments} 則意見` : "", ...tagsOf(d).map((t) => `#${t}`)].filter(Boolean).join(" · ")),
          h("span", { class: "chips" }, d.own ? h("span", { class: "chip c-dim" }, "私人") : null, (d.type ?? "html") !== "html" ? h("span", { class: "chip c-dim" }, TYPES[d.type]) : null, D.by === "kind" ? h("span", { class: "chip c-dim" }, d.project) : d.kind !== "other" ? h("span", { class: "chip c-dim" }, KINDS[d.kind]) : null))));
    })];
  }

  /** The document itself, drawn as what it is: a page in its sandbox, Markdown by the office, a PDF by the browser, a picture. */
  function body(f, d) {
    if (f.err) return h("div", { class: "banner" }, f.err);
    if (!f.url || (f.type === "md" && f.text === undefined)) return h("div", { class: "empty" }, "打開中…");
    const title = d ? nameOf(d) : f.path;
    if (f.type === "md") return h("div", { class: "docmd" }, md(f.text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "")));
    if (f.type === "image") return h("div", { class: "docimg" }, h("img", { src: f.url, alt: title }));
    if (f.type === "pdf") return h("iframe", { class: "docframe", src: f.url, title, "data-n": String(f.n) });
    return h("iframe", { class: "docframe", src: f.url, title, sandbox: "allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals", referrerpolicy: "no-referrer", "data-n": String(f.n) });
  }

  async function setTags(f, d, tags) {
    try { const j = await api("/api/docs/tags", { root: f.root, path: f.path, tags }); if (d) d.userTags = j.tags; f.tag = ""; render(); }
    catch (e) { toast(tr(e.message)); }
  }
  async function say(f) {
    const text = f.say.trim();
    if (!text || f.sending) return;
    // A part picked in a Markdown document goes with it, for the one who wrote it to find.
    const sel = String(globalThis.getSelection?.() ?? "").trim(), quote = f.type === "md" && sel && f.text?.includes(sel.split("\n")[0]) ? sel : undefined;
    f.sending = true; render();
    try {
      const j = await api("/api/docs/comment", { root: f.root, path: f.path, text, quote });
      f.comments = j.comments; f.say = "";
      const d = D.list?.find((x) => keyOf(x) === f.id); if (d) d.comments = j.comments.length;
      toast(`已交給 ${j.comments.at(-1)?.to ?? "寫它的人"}`);
    } catch (e) { toast(tr(e.message)); }
    f.sending = false; render();
  }

  /** What was said about it, and a box to say more: it goes to whoever wrote it. */
  function talk(f, d) {
    const own = d?.userTags ?? [], file = d?.tags ?? [];
    const tags = h("div", { class: "doctags" },
      ...file.map((t) => h("span", { class: "tagchip" }, `#${t}`)),
      ...own.map((t) => h("span", { class: "tagchip mine" }, `#${t}`, h("button", { "aria-label": `拿掉 ${t}`, onclick: () => setTags(f, d, own.filter((x) => x !== t)) }, "×"))),
      d ? h("input", { class: "tagadd", placeholder: "+ 標籤", value: f.tag, "aria-label": "加標籤", oninput: (e) => { f.tag = e.target.value; }, onkeydown: (e) => { if (e.key === "Enter" && f.tag.trim()) { e.preventDefault(); void setTags(f, d, [...own, f.tag.trim()]); } } }) : null);
    const who = f.share?.byName;
    const list = (f.comments ?? []).map((c) => h("div", { class: "doccmt" },
      h("div", { class: "who" }, `你 → ${c.to ?? "?"} · ${new Date(c.at).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}`),
      c.quote ? h("blockquote", {}, c.quote) : null, h("div", {}, c.text)));
    return h("details", { class: "doctalk", open: f.open ?? Boolean(f.comments?.length), ontoggle: (e) => { f.open = e.target.open; } },
      h("summary", {}, `意見${f.comments?.length ? ` ${f.comments.length}` : ""}`, h("span", { class: "dim" }, who ? ` · 會交給 ${who}` : " · 會交給負責的人")),
      tags, ...list,
      h("div", { class: "docsay" },
        h("textarea", { rows: 2, placeholder: f.type === "md" ? "對這份文件的意見（先選取一段文字，會一起附上）" : "對這份文件的意見", value: f.say, "aria-label": "意見", oninput: (e) => { f.say = e.target.value; },
          onkeydown: (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void say(f); } } }),
        h("button", { class: "btn sm primary", disabled: f.sending, onclick: () => say(f) }, "送出")));
  }

  function viewDoc(f) {
    const d = D.list?.find((x) => keyOf(x) === f.id);
    if (!D.list && !D.loading) void load();
    if (!f.url && !f.err && !f.asking) void addressOf(f);
    const project = f.root.replace(/^~/, "");
    return [h("div", { class: "planhead" }, h("h2", { title: f.path }, d ? nameOf(d) : f.path.split("/").pop()), closeBtn(),
      h("div", { class: "meta" }, h("span", { class: "chip c-dim" }, d ? KINDS[d.kind] : "文件"), f.root.startsWith("~") ? h("span", { class: "chip c-dim" }, "私人") : null, h("span", {}, project), h("span", { style: "color:var(--dim)" }, f.path),
        f.share?.note ? h("span", {}, `${f.share.byName}：${f.share.note}`) : null,
        f.url ? h("a", { class: "btn sm", href: f.url, target: "_blank", rel: "noopener noreferrer" }, icon(I.out), "開新分頁") : null,
        f.url && f.type !== "md" ? h("button", { class: "btn sm", onclick: () => { f.n++; render(); } }, icon(I.reload), "重新載入") : null)),
      body(f, d), talk(f, d)];
  }

  /** A card for a document shared with an answer: in a conversation or a report. */
  const card = (doc) => {
    if (!D.list && !D.loading && !D.err) void load(); // for the names of the cards
    const d = D.list?.find((x) => keyOf(x) === `${doc.root}\n${doc.path}`);
    return h("button", { class: "doccard", onclick: (e) => { e.stopPropagation(); openDoc(doc); } }, icon(I.docs),
      h("span", { class: "t" }, d ? nameOf(d) : doc.path.split("/").pop()), h("span", { class: "p" }, [doc.root.replace(/^~/, ""), d && waits(d) ? "等你看" : ""].filter(Boolean).join(" · ")));
  };
  return { view, viewDoc, openDoc, load, card };
}
