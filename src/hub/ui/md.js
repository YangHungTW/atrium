// What agents write, as they wrote it: Markdown, of which only what an answer needs is read
// (headings, lists, tables, code, bold, links). Every piece becomes text in an element of its own:
// nothing is parsed as HTML.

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

/** The hub's note of why a turn ended without a report (Report.missing), as the card's first line says it. */
export function missingWhy(report) {
  const until = report?.spent?.until ? new Date(report.spent.until).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "";
  return ({
    "plan-mode": "在 plan mode 裡只寫了計畫，沒有回覆",
    spent: until ? `額度用完（${until} 重置），沒有回覆` : "額度用完，沒有回覆",
    timeout: "逾時，office 把它停下了，沒有回覆",
    cancelled: "被取消，沒有回覆",
    none: "沒有呼叫回報工具",
  })[report?.missing] ?? "沒有正式回報";
}

/**
 * What someone answered: as they wrote it, or, when they reported nothing, why (`report`: the
 * task's Report, whose `missing` the hub noted) and under it the end of their screen as it stood.
 */
const SCRAPED = /^\(no report; last words\)\s*/;
const MARK = "(no report; last words)";
export function answer(text, report) {
  const t = String(text ?? ""), at = SCRAPED.test(t) ? 0 : report?.missing ? t.indexOf(MARK) : -1;
  if (at < 0) return md(t);
  // Said before the screen: the office's own words when it ended the turn, which the reason already says for the time limit.
  const before = report?.missing === "timeout" ? "" : t.slice(0, at).replace(/\n?The worker reported:\s*$/, "").trim();
  return h("div", { class: "md" }, h("p", { class: "ro why" }, missingWhy(report)), before ? h("p", { class: "ro" }, before) : null,
    h("details", {}, h("summary", {}, "terminal 最後的畫面"), h("pre", {}, t.slice(at).replace(SCRAPED, ""))));
}
