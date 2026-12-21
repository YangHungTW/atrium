// What the focus area's views (library.js, duties.js, offices.js) are made of: their head and body, notes,
// buttons, boxes that keep what is typed, and one way to post a change.
import { h } from "./dom.js";
import { tr } from "./i18n.js";

export const st = (text, kind = "") => h("span", { class: `st ${kind}` }, text);
/** While something is read: the mark, drawing itself (icon-loading.svg), and what is read. */
export const loading = (text = "讀取中…") => h("div", { class: "loading", role: "status" }, h("img", { src: "/icon-loading.svg", alt: "", width: "64", height: "64" }), h("span", {}, text));
export const note = (...kids) => h("div", { class: "note" }, ...kids);
export const bad = (...kids) => h("div", { class: "note bad" }, ...kids);
export const line = (...kids) => h("div", { class: "line" }, ...kids);
export const part = (title, ...kids) => h("div", { class: "conn", role: "group", "aria-label": typeof title === "string" ? title : null }, h("h3", {}, title), ...kids);

/** An input (or a textarea, a select) that keeps what is typed in `map`, so drawing again loses nothing; `first` is shown until then. */
export function field(map, key, attrs = {}, tag = "input", first = "", kids = []) {
  const el = h(tag, { autocomplete: "off", spellcheck: "false", ...attrs }, kids);
  el.value = map.get(key) ?? first;
  el.addEventListener("input", () => map.set(key, el.value));
  return el;
}

/** The pieces that need the page: its state `S`, what it keeps of the hub `C`, and its own ways to draw and post. */
export function focusKit({ S, C, render, api, busyDo, loadSettings, closeBtn }) {
  return {
    btn: (label, onclick, cls = "", off = false) => h("button", { class: `btn sm ${cls}`, disabled: !!S.busy || off, onclick }, label),
    head: (title, ...meta) => h("div", { class: "planhead" }, h("h2", {}, title), closeBtn(), h("div", { class: "meta" }, ...meta)),
    body: (f, ...kids) => h("div", { class: "planview" }, f.note ? h("div", { class: "banner" }, f.note) : null, ...kids),
    /** Open a view, reading what it needs of the hub: what is not here yet, and what must be as it is now (`fresh`). */
    open(f, needs, fresh = []) {
      S.focus = { sure: null, note: null, ...f };
      render();
      for (const k of needs) if (!C[k] || fresh.includes(k)) loadSettings(k);
    },
    /** One change posted: what the hub answers with is kept; a refusal is said at the top of the view. */
    act(path, sent, said, f = S.focus) {
      if (!S.busy) f.note = null;
      return busyDo("focus", () => api(path, sent), {
        keep: (r) => { if (r.connections) C.conns = r; if (Array.isArray(r.skills) && "memory" in r) C.memory = { memory: r.memory, skills: r.skills }; if (r.routines) C.routines = r; if (r.managerPlatforms) C.office = r; }, said,
        fail: (m) => { f.note = tr(m); },
      });
    },
  };
}
