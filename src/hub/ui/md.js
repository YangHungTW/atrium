// What agents write, as they wrote it: Markdown, of which only what an answer needs is read
// (headings, lists, tables, code, bold, links). Every piece becomes text in an element of its own:
// nothing is parsed as HTML. The office page (office.html) reads it by the same rules.

import { h } from "./dom.js";

/** `links: false`: a link is said as its words and its address, for what someone outside wrote and the user decides on. */
function inline(text, links) {
  const out = [], re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let at = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(m[1] !== undefined ? h("code", {}, m[1]) : m[2] !== undefined ? h("strong", {}, m[2])
      : !links ? (m[3] === m[4] ? m[4] : `${m[3]}（${m[4]}）`)
      : h("a", { href: m[4], target: "_blank", rel: "noopener noreferrer" }, m[3]));
    at = re.lastIndex;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const ITEM = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/, FENCE = /^\s*```/, HEAD = /^(#{1,6})\s+(.*)$/;
const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** The text as elements: `<div class="md">`. */
export function md(text, { links = true } = {}) {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n"), root = h("div", { class: "md" }), say = (s) => inline(s, links);
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    if (FENCE.test(l)) {
      const code = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) code.push(lines[i]);
      i++;
      root.append(h("pre", {}, code.join("\n")));
      continue;
    }
    const head = HEAD.exec(l);
    if (head) { root.append(h("h" + Math.min(5, head[1].length + 2), {}, say(head[2]))); i++; continue; }
    if (l.trim().startsWith("|") && /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(lines[i + 1] || "")) {
      const table = h("table", {}, h("tr", {}, cells(l).map((c) => h("th", {}, say(c)))));
      for (i += 2; i < lines.length && lines[i].trim().startsWith("|"); i++) table.append(h("tr", {}, cells(lines[i]).map((c) => h("td", {}, say(c)))));
      root.append(h("div", { class: "tablewrap" }, table));
      continue;
    }
    if (ITEM.test(l)) {
      // One list per run of items; an item indented under another is a list inside it.
      const build = (indent) => {
        const first = ITEM.exec(lines[i]), list = h(/\d/.test(first[2]) ? "ol" : "ul", {});
        let li;
        while (i < lines.length) {
          const m = ITEM.exec(lines[i]);
          if (m && m[1].length > indent && li) { li.append(build(m[1].length)); continue; }
          if (m && m[1].length < indent) break;
          if (m) { li = h("li", {}, say(m[3])); list.append(li); i++; continue; }
          // A wrapped line of the item above it.
          if (lines[i].trim() && /^\s+/.test(lines[i]) && li) { li.append(" ", ...say(lines[i].trim())); i++; continue; }
          break;
        }
        return list;
      };
      root.append(build(ITEM.exec(l)[1].length));
      continue;
    }
    const para = [l.trim()];
    for (i++; i < lines.length && lines[i].trim() && !/^\s*```|^#{1,6}\s|^\s*\|/.test(lines[i]) && !ITEM.test(lines[i]); i++) para.push(lines[i].trim());
    const p = h("p", {});
    para.forEach((x, k) => { if (k) p.append(h("br", {})); p.append(...say(x)); });
    root.append(p);
  }
  return root;
}

/** What someone answered: as they wrote it, or, when they reported nothing, the end of their screen as it stood. */
const SCRAPED = /^\(no report; last words\)\s*/;
export function answer(text) {
  const t = String(text ?? "");
  return SCRAPED.test(t) ? h("div", { class: "md" }, h("p", { class: "ro" }, "沒有正式回報，這是 terminal 最後的畫面："), h("pre", {}, t.replace(SCRAPED, ""))) : md(t);
}
