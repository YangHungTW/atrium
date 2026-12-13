// The user's documents in HTML (flows, wireframes, prototypes, research) found in the projects:
// a list by project or by kind, and one document shown in its sandbox (src/hub/docs.ts).
import { h } from "./dom.js";
import { tr } from "./i18n.js";

export const KINDS = { flow: "流程", wireframe: "線框", prototype: "原型", report: "研究報告", design: "設計", other: "其他" };
const ORDER = Object.keys(KINDS);
/** What a document is called: its title; without one, its file with the folder it is in (many are all called prototype.html). */
export const nameOf = (d) => d.title || d.path.split("/").slice(-2).join("/");
const day = (t) => new Date(t).toLocaleDateString("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit" });

/** Group the documents: by project (the latest touched first) or by kind (in the order above); each group newest first. */
export function grouped(docs, by, words = "") {
  const q = words.trim().toLowerCase(), hit = (d) => !q || `${d.title} ${d.path} ${d.project} ${KINDS[d.kind]}`.toLowerCase().includes(q);
  const groups = new Map();
  for (const d of docs.filter(hit)) { const k = by === "kind" ? d.kind : d.project; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(d); }
  const all = [...groups].map(([k, list]) => ({ key: k, name: by === "kind" ? KINDS[k] ?? k : k, docs: list.sort((a, b) => b.at - a.at) }));
  return by === "kind" ? all.sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key)) : all.sort((a, b) => b.docs[0].at - a.docs[0].at);
}

export function docsUi({ S, C, render, closeBtn, toast, icon, I }) {
  const D = (S.docs ??= { by: "project", words: "", shut: new Set(), list: null, loading: false, err: null });
  async function load(fresh = false) {
    if (D.loading) return;
    D.loading = true; render();
    try { const r = await fetch(`/api/docs${fresh ? "?fresh=1" : ""}`); if (!r.ok) throw new Error(`hub 回了 ${r.status}`); D.list = (await r.json()).docs; D.err = null; }
    catch (e) { D.err = e.message; } finally { D.loading = false; render(); }
  }
  const openDoc = (d) => { S.focus = { kind: "doc", id: `${d.project}\n${d.path}`, project: d.project, path: d.path, url: null, n: 0 }; render(); void addressOf(S.focus); };
  async function addressOf(f) {
    try { const r = await fetch(`/api/docs/open?project=${encodeURIComponent(f.project)}&path=${encodeURIComponent(f.path)}`), j = await r.json(); if (!r.ok) throw new Error(j.error); f.url = j.url; }
    catch (e) { f.err = tr(e.message); } render();
  }

  function view() {
    if (!D.list && !D.loading && !D.err) void load();
    const box = h("input", { type: "search", class: "docfind", placeholder: "找文件：名稱、路徑、專案", value: D.words, "aria-label": "找文件", oninput: (e) => { D.words = e.target.value; render(); } });
    const seg = (k, label) => h("button", { class: `btn sm${D.by === k ? " on" : ""}`, "aria-pressed": String(D.by === k), onclick: () => { D.by = k; render(); } }, label);
    const head = h("div", { class: "dochead" }, h("div", { class: "segs", role: "group", "aria-label": "分類方式" }, seg("project", "依專案"), seg("kind", "依類型")), box,
      h("button", { class: "btn sm", disabled: D.loading, onclick: () => load(true), "aria-label": "重新找一次" }, icon(I.reload)));
    if (D.err) return [head, h("div", { class: "banner" }, `讀不到文件：${D.err}`)];
    if (!D.list) return [head, h("div", { class: "empty" }, "正在找專案裡的 HTML 文件…")];
    const groups = grouped(D.list, D.by, D.words);
    if (!groups.length) return [head, h("div", { class: "empty" }, h("b", {}, D.words ? "沒有符合的文件" : "還沒有 HTML 文件"), D.words ? "換個字找找" : "專案裡的流程圖、線框、原型、研究報告（.html）會出現在這裡")];
    return [head, ...groups.map((g) => {
      const shut = D.shut.has(`${D.by}:${g.key}`) && !D.words;
      return h("section", { class: "docgrp" },
        h("button", { class: "docgrp-h", "aria-expanded": String(!shut), onclick: () => { const k = `${D.by}:${g.key}`; D.shut.has(k) ? D.shut.delete(k) : D.shut.add(k); render(); } },
          h("span", { class: "nm" }, g.name), h("span", { class: "n" }, String(g.docs.length)), h("span", { class: "go", "aria-hidden": "true" }, shut ? "▸" : "▾")),
        shut ? null : g.docs.map((d) => h("button", { class: `docrow${S.focus?.kind === "doc" && S.focus.id === `${d.project}\n${d.path}` ? " on" : ""}`, onclick: () => openDoc(d) },
          h("span", { class: "t" }, nameOf(d)), h("span", { class: "chip c-dim" }, D.by === "kind" ? d.project : KINDS[d.kind]),
          h("span", { class: "p" }, `${d.path} · ${day(d.at)}`))));
    })];
  }

  function viewDoc(f) {
    const d = D.list?.find((x) => x.project === f.project && x.path === f.path);
    if (!f.url && !f.err && !f.asking) { f.asking = true; void addressOf(f); }
    return [h("div", { class: "planhead" }, h("h2", { title: f.path }, d ? nameOf(d) : f.path.split("/").pop()), closeBtn(),
      h("div", { class: "meta" }, h("span", { class: "chip c-dim" }, d ? KINDS[d.kind] : "文件"), h("span", {}, f.project), h("span", { style: "color:var(--dim)" }, f.path),
        f.url ? h("a", { class: "btn sm", href: f.url, target: "_blank", rel: "noopener noreferrer" }, icon(I.out), "開新分頁") : null,
        f.url ? h("button", { class: "btn sm", onclick: () => { f.n++; render(); } }, icon(I.reload), "重新載入") : null)),
      f.err ? h("div", { class: "banner" }, f.err) : f.url ? h("iframe", { class: "docframe", src: f.url, title: d ? nameOf(d) : f.path, sandbox: "allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals", referrerpolicy: "no-referrer", "data-n": String(f.n) })
        : h("div", { class: "empty" }, "打開中…")];
  }
  return { view, viewDoc, openDoc, load };
}
