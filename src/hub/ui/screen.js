// An agent's terminal, made to be read on a narrow page. Its program drew it for its own width
// (often 140 columns): lines broken there are put together again, the frames and the empty input
// box go, and who speaks is told apart. What is worked out is only how it looks: the terminal
// itself, as it is, stays one press away.
import { h } from "./dom.js";

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦\u{1f300}-\u{1faff}]/u;
const cols = (s) => { let n = 0; for (const c of s) n += WIDE.test(c) ? 2 : 1; return n; };
const RULE = /^\s*[─━═╌┄-]{12,}.*$/, FRAME = /^\s*[╭╰┌└][─━]{6,}/;
/** A line that begins something of its own: it is never the rest of the one before. */
const STARTS = /^\s*([-*•▪◦☐☒✔✓✗]\s|\d+[.)]\s|#{1,6}\s|[⏺●❯›>✻✽✶✢·⎿│└├|]|$)/;
const indent = (s) => s.length - s.trimStart().length;

/** What was asked, out of what the hub sent the agent: the rest of it is the hub's briefing, whose start may be off the screen. */
function asked(piece) {
  if (piece.kind !== "you" && piece.kind !== "text") return piece;
  const t = piece.text, own = [...t.matchAll(/(?:^|\n)\s*# (?:Request|Instruction) from the user[^\n]*\n/g)].at(-1);
  // Other work of the hub's (a routine, a check): its last heading says what it is.
  const at = own ?? (/^You are \S/.test(t) ? [...t.matchAll(/\n\s*(?=# \S)/g)].at(-1) : null);
  if (!at) return /^You are \S/.test(t) ? { kind: "note", text: "（hub 給的職務說明，按「原樣」看）" } : piece;
  const rest = t.slice(at.index + at[0].length).split(/\n\s*(?:Connections \(the user's|What a connection answers|Language: the user)/)[0];
  return { kind: "you", text: rest.trim() };
}

/** A long piece is cut to its last, or first, `max` lines: all of it is in the terminal itself. */
const cut = (text, max, end) => { const l = text.split("\n"); return l.length <= max ? text : end ? `… 還有 ${l.length - max} 行\n${l.slice(-max).join("\n")}` : `${l.slice(0, max).join("\n")}\n… 還有 ${l.length - max} 行`; };

/**
 * The screen as pieces, oldest first: { kind, text }, kind one of "you" (what was sent to it), "said"
 * (what it says), "tool" (what it did and what came of it), "note" (its program's own lines),
 * "text", and last "status" (what stands at its input box).
 * `platform`: Antigravity marks what it does with the ● that Claude Code puts before what it says.
 */
export function readable(screen, platform = "") {
  let lines = String(screen ?? "").replace(/\r/g, "").split("\n").map((l) => l.trimEnd());
  while (lines.length && !lines.at(-1)) lines.pop();
  const width = Math.max(0, ...lines.map(cols));

  // The input box at the end: two rules with the prompt between them, and the program's status under it.
  let status = "";
  const rules = lines.flatMap((l, i) => (RULE.test(l) ? [i] : []));
  const [from, to] = rules.slice(-2);
  if (to !== undefined && lines.length - to <= 6 && to - from <= 12 && /^\s*[❯›>]/.test(lines[from + 1] ?? "")) {
    const typed = lines.slice(from + 1, to).join(" ").replace(/^\s*[❯›>]\s*/, "").trim();
    status = [typed && `還沒送出：${typed}`, ...lines.slice(to + 1).map((l) => l.trim().replace(/\s{2,}/g, " · "))].filter(Boolean).join("\n");
    lines = lines.slice(0, from);
  }

  const joined = [];
  let last = "";
  for (const line of lines) {
    if (RULE.test(line) || FRAME.test(line)) { joined.push(""); last = ""; continue; }
    const word = line.trim().split(/\s/)[0], lead = /^\s*([⏺●❯›>✻]|[-*•]|\d+[.)])\s+/.exec(last)?.[0].length ?? indent(last);
    // It was broken here when its next word would not have fit.
    if (last && line && !STARTS.test(line) && !/^\s*#/.test(last) && [lead, indent(last)].some((n) => Math.abs(indent(line) - n) <= 1) && cols(last) + 1 + cols(word) > width - 8) {
      const end = joined.at(-1), next = line.trim();
      joined[joined.length - 1] = end + (WIDE.test([...end].at(-1)) || WIDE.test([...next][0]) ? "" : " ") + next;
      last = " ".repeat(lead) + next; continue;
    }
    joined.push(line); last = line;
  }

  const out = [], agy = platform === "agy";
  const open = (kind, text) => out.push({ kind, lines: [text] });
  let blank = true;
  for (const line of joined) {
    const prev = out.at(-1); let m;
    if ((m = /^\s?[⏺●]\s+(.*)$/.exec(line))) open(agy || /^[A-Z][\w:.-]*( \w+)?\(/.test(m[1]) ? "tool" : "said", m[1]);
    // "❯ 1. Yes" is a choice it waits for, not something that was said to it.
    else if ((m = /^[❯›>]\s+(?!\d+[.)]\s)(.*)$/.exec(line))) open("you", m[1]);
    else if ((m = /^\s*⎿\s*(.*)$/.exec(line))) open("tool", m[1]);
    else if (/^[✻✽✶✢○⚠…]\s/.test(line)) open("note", line);
    else if (agy && blank && line.trim() && (prev?.kind === "tool" || prev?.kind === "note")) open("said", line.trim());
    else if (prev && !(prev.kind === "note" && line.trim())) prev.lines.push(line.replace(/^ {1,2}/, ""));
    else if (line.trim()) open("text", line);
    blank = !line.trim();
  }
  const pieces = [];
  for (const { kind, lines } of out) {
    const p = asked({ kind, text: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() });
    if (!p.text || (p.kind === "text" && /[▀▄█]{2}/.test(p.text))) continue; // the program's own picture and greeting
    if (p.kind === "tool" && pieces.at(-1)?.kind === "tool") pieces.at(-1).text += `\n${p.text}`; else pieces.push(p);
  }
  if (status) pieces.push({ kind: "status", text: status });
  return pieces.map((p) => (p.kind === "tool" ? { ...p, text: cut(p.text, 6, true) } : p.kind === "you" ? { ...p, text: cut(p.text, 12) } : p));
}

/** What they are doing now, in a few lines: the last of what its program says it did since it was last spoken to. */
export function doingNow(screen, platform, max = 3) {
  const pieces = readable(screen, platform), from = pieces.findLastIndex((p) => p.kind === "you");
  return pieces.slice(from + 1).filter((p) => p.kind !== "status").flatMap((p) => p.text.split("\n")).map((l) => l.trim()).filter(Boolean).slice(-max);
}

/**
 * The pieces, drawn. What it did on the way (tools, its program's notes) is one line to open, `steps`
 * being whether the reader has them open; while it is at work the last of them are in sight.
 */
export function screenNodes(screen, { platform, working = false, steps = false, onsteps } = {}) {
  const out = [], pieces = readable(screen, platform), way = (p) => p.kind === "tool" || p.kind === "note";
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.kind === "status") { if (p.text.startsWith("還沒送出")) out.push(h("div", { class: "sc note" }, p.text.split("\n")[0])); continue; }
    if (!way(p)) { out.push(h("div", { class: `sc ${p.kind}` }, p.text)); continue; }
    const group = [p]; while (pieces[i + 1] && way(pieces[i + 1])) group.push(pieces[++i]);
    const n = group.reduce((k, g) => k + (g.kind === "tool" ? g.text.split("\n").length : 1), 0), now = working && !pieces.slice(i + 1).some((x) => x.kind !== "status");
    out.push(h("details", { class: "sc way", open: steps || now, ontoggle: (e) => { if (!now) onsteps?.(e.target.open); } }, h("summary", {}, now ? "正在做" : `過程：${n} 行`), group.map((g) => h("div", { class: `sc ${g.kind}` }, g.text))));
  }
  return out;
}
