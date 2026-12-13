// A choice an agent's CLI shows in its terminal and waits on (allow this command? trust this
// folder? which of these?), read off its screen: the question, and the answers it numbers. The
// user picks one on the office page and the office presses its key in the terminal, so nobody
// has to open the terminal for a menu.

export interface Choice { key: string; label: string }
export interface ScreenChoice { question: string; choices: Choice[] }

/** A numbered answer: `❯ 1. Yes`, `  2) No, and tell Claude what to do differently (esc)`, `│ 3. No │`. */
const NUMBERED = /^\s*[│┃|]?\s*(?:[❯>›▶●]\s*)?(\d)[.)]\s+(\S.*?)\s*[│┃|]?\s*$/;
/** What a CLI writes under its menu, which is no part of the question: `Esc to cancel`, `↑/↓ to select`. */
const HINT = /^(esc|enter|press|use|↑|↓|tab)\b|to (cancel|select|confirm|navigate)/i;
/** The second line of an answer: further in than its number (inside a frame or not). */
const INDENTED = /^\s*[│┃|]?\s{4,}\S/;
/** Box drawing, rules, an empty line: none of the question. */
const RULE = /^[\s│┃|─━═╭╮╰╯┌┐└┘╔╗╚╝-]*$/;

const clean = (l: string) => l.replace(/^\s*[│┃|]\s?/, "").replace(/\s*[│┃|]\s*$/, "").trim();

/**
 * The choice at the end of a screen, when there is one: two or more answers numbered 1, 2, 3… in
 * a row among its last lines, and the few lines above them as the question. None when the
 * numbers do not run in order from 1 (a list in an answer, not a menu).
 */
export function choiceOf(screen: string): ScreenChoice | undefined {
  return numberedOf(screen) ?? cursorOf(screen);
}

/** A menu picked with the arrow keys: one answer marked by the cursor (❯), the others in line with it. */
const CURSOR = /^(\s*[│┃|]?\s*)[❯›▶➜>]\s+(\S.*?)\s*[│┃|]?\s*$/;
/** A radio or check mark before an answer: ○ ● ◯ ◉ ☐ ☑ [ ] [x]. */
const MARK = /^(?:[○●◯◉☐☑✓✔]|\[[ xX✓]\])\s+/;
const indentOf = (l: string) => /^(\s*[│┃|]?\s*)/.exec(l)![1].length;

function cursorOf(screen: string): ScreenChoice | undefined {
  const lines = screen.split("\n").slice(-30);
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (CURSOR.test(lines[i])) { at = i; break; }
  if (at < 0) return undefined;
  const m = CURSOR.exec(lines[at])!, col = m[1].length + (lines[at].slice(m[1].length).match(/^\S\s+/)![0].length);
  // An answer is a line whose words start where the cursor's answer does; one further in is its description.
  const isAnswer = (l: string) => !RULE.test(l) && indentOf(l) === col && !CURSOR.test(l);
  const deeper = (l: string) => !RULE.test(l) && indentOf(l) > col;
  const rows: { i: number; label: string }[] = [{ i: at, label: m[2] }];
  for (let i = at - 1; i >= 0; i--) { if (isAnswer(lines[i])) rows.unshift({ i, label: clean(lines[i]) }); else if (!deeper(lines[i])) break; }
  let end = at;
  for (let i = at + 1; i < lines.length; i++) { if (isAnswer(lines[i])) { rows.push({ i, label: clean(lines[i]) }); end = i; } else if (deeper(lines[i])) end = i; else break; }
  if (rows.length < 2 || rows.length > 9) return undefined;
  // Without numbers, only a menu that says how to move in it is taken for one (an input box with words above it looks alike).
  const under = lines.slice(end + 1);
  if (under.some((l) => !RULE.test(l) && !HINT.test(clean(l))) || !under.some((l) => HINT.test(clean(l)))) return undefined;
  const now = rows.findIndex((r) => r.i === at);
  const question: string[] = [];
  for (let i = rows[0].i - 1; i >= 0 && question.length < 4; i--) {
    const l = clean(lines[i]);
    if (RULE.test(lines[i]) || !l) { if (question.length) break; continue; }
    question.unshift(l);
  }
  // The key of an answer: as many steps up or down from where the cursor is, then Enter.
  const keys = (to: number) => [...Array(Math.abs(to - now)).fill(to > now ? "down" : "up"), "enter"].join(" ");
  return { question: question.join("\n").slice(0, 600), choices: rows.map((r, n) => ({ key: keys(n), label: r.label.replace(MARK, "").replace(/\s{2,}.*$/, "").slice(0, 120) })) };
}

function numberedOf(screen: string): ScreenChoice | undefined {
  const lines = screen.split("\n").slice(-30);
  let end = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (NUMBERED.test(lines[i])) { end = i; break; }
  if (end < 0) return undefined;
  // The last answer may run on, indented; under the menu only hints and frames may follow: words of the agent after it mean it is no menu waiting.
  let after = end + 1;
  while (after < lines.length && !RULE.test(lines[after]) && INDENTED.test(lines[after])) after++;
  if (lines.slice(after).some((l) => !RULE.test(l) && !HINT.test(clean(l)))) return undefined;
  let start = end;
  const found: { n: number; label: string }[] = [];
  for (let i = end; i >= 0; i--) {
    const m = NUMBERED.exec(lines[i]);
    if (m) { found.unshift({ n: Number(m[1]), label: m[2].replace(/\s{2,}.*$/, "").trim() }); start = i; continue; }
    // An answer may run over two lines: its second carries no number.
    if (i > 0 && NUMBERED.test(lines[i - 1]) && !RULE.test(lines[i])) continue;
    break;
  }
  if (found.length < 2 || found.some((f, i) => f.n !== i + 1)) return undefined;
  const question: string[] = [];
  for (let i = start - 1; i >= 0 && question.length < 4; i--) {
    const l = clean(lines[i]);
    if (RULE.test(lines[i]) || !l) { if (question.length) break; continue; }
    question.unshift(l);
  }
  return { question: question.join("\n").slice(0, 600), choices: found.map((f) => ({ key: String(f.n), label: f.label.slice(0, 120) })) };
}
