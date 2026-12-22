// What colleagues write, as they wrote it, drawn on /app2: Markdown, of which only what an answer
// needs is read (headings, lists, tables, code, bold, links), by the rules of the old page's own
// ui/md.js, element for element. Every piece is text in an element of its own, given to React as
// text: nothing is parsed as HTML, and a link is one only to an http(s) address. Then an answer:
// those words, or, when nothing was reported, why and the end of their screen as it stood.
// Drawn from what it is given and nothing else: a test draws it in node (test/web-front.test.ts).
import { createElement } from "./lib.js";

/** An element with these children, each in its place (no list of them for React to ask keys of). */
const el = (tag, props, kids = []) => createElement(tag, props, ...kids);

const ADDRESS = /\]\((https?:\/\/[^)\s]+)\)/y;
/**
 * `links: false`: a link is said as its words and its address, for what someone outside wrote and the user decides on.
 * What the old page reads with one pattern, read here once through: of many `[` before one `]`, each would else look all the way
 * to it. So where the next `]` is, and whether an address follows it, is found once and kept (`close`, `end`).
 */
function inline(text, links) {
  const out = [], re = /`([^`]+)`|\*\*([^*]+)\*\*|\[/g;
  let at = 0, m, close = -1, end = -1;
  while ((m = re.exec(text))) {
    let piece;
    if (m[1] !== undefined) piece = el("code", null, [m[1]]);
    else if (m[2] !== undefined) piece = el("strong", null, [m[2]]);
    else {
      if (close <= m.index) {
        close = text.indexOf("]", m.index + 1);
        if (close < 0) close = Infinity;
        ADDRESS.lastIndex = close;
        const found = close === Infinity ? null : ADDRESS.exec(text);
        end = found ? ADDRESS.lastIndex : -1;
      }
      // No words between the brackets, or no address after them: the bracket is a bracket.
      if (end < 0 || close === m.index + 1) continue;
      const words = text.slice(m.index + 1, close), address = text.slice(close + 2, end - 1);
      piece = !links ? (words === address ? address : `${words}（${address}）`) : el("a", { href: address, target: "_blank", rel: "noopener noreferrer" }, [words]);
      re.lastIndex = end;
    }
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(piece);
    at = re.lastIndex;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const ITEM = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/, FENCE = /^\s*```/, HEAD = /^(#{1,6})\s+(.*)$/;
const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** The text as elements, one after the other: what stands in `<div class="md">`. */
function blocks(text, links) {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n"), out = [], say = (s) => inline(s, links);
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    if (FENCE.test(l)) {
      const code = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) code.push(lines[i]);
      i++;
      out.push(el("pre", null, [code.join("\n")]));
      continue;
    }
    const head = HEAD.exec(l);
    if (head) { out.push(el(`h${Math.min(5, head[1].length + 2)}`, null, say(head[2]))); i++; continue; }
    if (l.trim().startsWith("|") && /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(lines[i + 1] || "")) {
      const rows = [el("tr", null, cells(l).map((c) => el("th", null, say(c))))];
      for (i += 2; i < lines.length && lines[i].trim().startsWith("|"); i++) rows.push(el("tr", null, cells(lines[i]).map((c) => el("td", null, say(c)))));
      out.push(el("div", { className: "tablewrap" }, [el("table", null, [el("tbody", null, rows)])]));
      continue;
    }
    if (ITEM.test(l)) {
      // One list per run of items; an item indented under another is a list inside it.
      const build = (indent) => {
        const first = ITEM.exec(lines[i]), items = [];
        let li = null;
        while (i < lines.length) {
          const m = ITEM.exec(lines[i]);
          if (m && m[1].length > indent && li) { li.push(build(m[1].length)); continue; }
          if (m && m[1].length < indent) break;
          if (m) { li = say(m[3]); items.push(li); i++; continue; }
          // A wrapped line of the item above it.
          if (lines[i].trim() && /^\s+/.test(lines[i]) && li) { li.push(" ", ...say(lines[i].trim())); i++; continue; }
          break;
        }
        return el(/\d/.test(first[2]) ? "ol" : "ul", null, items.map((kids) => el("li", null, kids)));
      };
      out.push(build(ITEM.exec(l)[1].length));
      continue;
    }
    const para = [l.trim()];
    for (i++; i < lines.length && lines[i].trim() && !/^\s*```|^#{1,6}\s|^\s*\|/.test(lines[i]) && !ITEM.test(lines[i]); i++) para.push(lines[i].trim());
    out.push(el("p", null, para.flatMap((x, k) => [...(k ? [el("br")] : []), ...say(x)])));
  }
  return out;
}

/** `text` as its author wrote it: `<div class="md">`. `links: false`: no link is one (see inline). */
export function Md({ text, links = true }) {
  return el("div", { className: "md" }, blocks(text, links));
}

/** The office's note of why a turn ended without a report (Report.missing), as the answer's first line says it. */
export function missingWhy(report) {
  const until = report?.spent?.until ? new Date(report.spent.until).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "";
  return ({
    "plan-mode": "在計畫模式裡只寫了計畫，沒有回報",
    spent: until ? `額度用完（${until} 重置），沒有回報` : "額度用完，沒有回報",
    timeout: "超過時間，辦公室把它停下了，沒有回報",
    cancelled: "被取消，沒有回報",
    none: "沒有呼叫回報工具",
  })[report?.missing] ?? "沒有正式回報";
}

const SCRAPED = /^\(no report; last words\)\s*/;
const MARK = "(no report; last words)";
/**
 * What someone answered: as they wrote it, or, when they reported nothing, why (`report`: the
 * task's Report, whose `missing` the office noted) and under it the end of their screen as it stood.
 */
export function Answer({ text, report }) {
  const t = String(text ?? ""), at = SCRAPED.test(t) ? 0 : report?.missing ? t.indexOf(MARK) : -1;
  if (at < 0) return el(Md, { text: t });
  // Said before the screen: the office's own words when it ended the turn, which the reason already says for the time limit.
  const before = report?.missing === "timeout" ? "" : t.slice(0, at).replace(/\n?The worker reported:\s*$/, "").trim();
  return el("div", { className: "md" }, [el("p", { className: "ro why" }, [missingWhy(report)]), before ? el("p", { className: "ro" }, [before]) : null,
    el("details", null, [el("summary", null, ["終端機最後的畫面"]), el("pre", null, [t.slice(at).replace(SCRAPED, "")])])]);
}
