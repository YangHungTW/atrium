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

/** The words of the user in what the hub sent the agent: the rest of it is the hub's briefing, whose start may be off the screen. */
function asked(piece) {
  const m = piece.kind !== "you" && piece.kind !== "text" ? null : /(?:^|\n)\s*# (?:Request|Instruction) from the user\n([\s\S]*?)(?=\n\s*\n\s*Language: |$)/.exec(piece.text);
  return m ? { kind: "you", text: m[1].trim() } : piece;
}

/**
 * The screen as pieces, oldest first: { kind, text }, kind one of "you" (what was sent to it), "said"
 * (what it says), "tool" (what a tool gave back), "note" (its program's own lines) and "text".
 */
export function readable(screen) {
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
    if (last && line && !STARTS.test(line) && [lead, indent(last)].some((n) => Math.abs(indent(line) - n) <= 1) && cols(last) + 1 + cols(word) > width - 8) {
      const end = joined.at(-1), next = line.trim();
      joined[joined.length - 1] = end + (WIDE.test([...end].at(-1)) || WIDE.test([...next][0]) ? "" : " ") + next;
      last = " ".repeat(lead) + next; continue;
    }
    joined.push(line); last = line;
  }

  const out = [];
  const open = (kind, text) => out.push({ kind, lines: [text] });
  for (const line of joined) {
    let m;
    if ((m = /^\s?[⏺●]\s+(.*)$/.exec(line))) open("said", m[1]);
    // "❯ 1. Yes" is a choice it waits for, not something that was said to it.
    else if ((m = /^[❯›>]\s+(?!\d+[.)]\s)(.*)$/.exec(line))) open("you", m[1]);
    else if ((m = /^\s*⎿\s*(.*)$/.exec(line))) open("tool", m[1]);
    else if (/^[✻✽✶✢]\s/.test(line)) open("note", line);
    else if (out.length && !(out.at(-1).kind === "note" && line.trim())) out.at(-1).lines.push(line.replace(/^ {1,2}/, ""));
    else if (line.trim()) open("text", line);
  }
  const pieces = out.map(({ kind, lines }) => ({ kind, text: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() }))
    .map(asked).filter((p) => p.text);
  if (status) pieces.push({ kind: "note", text: status });
  return pieces;
}

/** The pieces, drawn. */
export const screenNodes = (screen) => readable(screen).map((p) => h("div", { class: `sc ${p.kind}` }, p.text));
