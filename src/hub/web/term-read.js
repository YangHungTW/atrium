// A person's terminal, only read, on /app2: made to be read (整理過: what was said to them on the right, what they
// say, and what they did on the way folded into one line, 過程：N 行, the last of it open as 正在做 while they are at
// work) or as it is (原樣: the screen to the letter). With nobody at work, what they last reported to the user stands
// last, since that went through a tool and is not on their screen. The pieces are term-model.js's (the old page's
// readable()); how they are grouped is the old page's (ui/screen.js screenNodes), only drawn here by React.
//
// A terminal's words are text and only text: nothing in them is read as markup, and a colour code is taken out, not
// drawn. Drawn again only when what it shows changed (sameRead), so a text being marked or read stays as it is.
import { html, memo, useLayoutEffect, useRef, useState } from "./lib.js";
import { Md } from "./md.js";
import { piecesOf } from "./term-model.js";
import { NOT_SIGNED } from "./screen-store.js";

export const READING = "讀取中…", NOW = "正在做", TOLD = "回報給你的", RETRY = "再試一次", TIDY = "整理過", RAW = "原樣";
export const wayText = (n) => `過程：${n} 行`;
/** How far above the last thing said to them the page stands when it is opened. */
export const ABOVE = 12;

const ESC = String.fromCharCode(27);
const COLOUR = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]|${ESC}\\][^${ESC}\\u0007]*(?:\\u0007|${ESC}\\\\)|${ESC}[()][0-9A-Za-z]|${ESC}[@-Z\\\\-_]?`, "g");
/** A screen without its control sequences (colours, the cursor's moves): they are no words, and no page draws them. */
export const plain = (text) => (typeof text === "string" ? text.replace(COLOUR, "") : "");

const way = (p) => p.kind === "tool" || p.kind === "note";
/**
 * What is drawn of a screen made to be read, in order: { kind, text } for a piece that stands by itself, and
 * { kind: "way", lines, now, pieces } for a run of what they did on the way. `now`: they are at work and nothing but
 * what stands at their input box comes after it: it is what they are doing. Of that box, only words not sent yet are kept.
 */
export function groupsOf(text, { platform = "", working = false } = {}) {
  const out = [], pieces = piecesOf(plain(text), platform);
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.kind === "status") { if (p.text.startsWith("還沒送出")) out.push({ kind: "note", text: p.text.split("\n")[0] }); continue; }
    if (!way(p)) { out.push({ kind: p.kind, text: p.text }); continue; }
    const group = [p];
    while (pieces[i + 1] && way(pieces[i + 1])) group.push(pieces[++i]);
    out.push({ kind: "way", lines: group.reduce((k, g) => k + (g.kind === "tool" ? g.text.split("\n").length : 1), 0), now: working && !pieces.slice(i + 1).some((x) => x.kind !== "status"), pieces: group.map((g) => ({ kind: g.kind, text: g.text })) });
  }
  return out;
}

/**
 * What the person last reported to the user, when they have nothing in hand: the newest task of theirs that is done and
 * has a report ({ id, updatedAt, summary }), or null. `state`: GET /api/state.
 */
export function toldOf(state, id) {
  const emp = (Array.isArray(state?.employees) ? state.employees : []).find((e) => e?.id === id);
  if (!emp || emp.currentTaskId) return null;
  const t = (Array.isArray(state?.tasks) ? state.tasks : []).filter((x) => x?.assigneeId === id && x.status === "done" && typeof x.summary === "string" && x.summary && !x.summary.startsWith("(no report")).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
  return t ? { id: t.id, updatedAt: t.updatedAt ?? 0, summary: t.summary } : null;
}
/** A day and a time, as the old page writes them beside a report. */
export const dayTime = (at) => new Date(at).toLocaleString("zh-TW", { hour12: false, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

const shown = (p) => [p.name, !!p.raw, p.platform ?? "", !!p.working, p.snap?.read, p.snap?.text, p.snap?.none, p.snap?.error, !!p.snap?.signIn, p.told?.id ?? "", p.told?.updatedAt ?? "", p.told?.summary ?? ""];
/** Whether a screen is not drawn again: it shows the same, to the same person's name, with the same button. */
export function sameRead(a, b) {
  const x = shown(a), y = shown(b);
  return x.every((v, i) => v === y[i]) && a.on?.retry === b.on?.retry;
}

/** A run of what they did on the way: one line to open. `open`, `toggle(open)`: whether the reader has such runs open (not asked of the one that is 正在做: it is open while it is). */
function Way({ g, open, toggle }) {
  return html`<details class="sc way" open=${open || g.now} onToggle=${g.now ? null : (e) => toggle(e.currentTarget.open)}>
    <summary>${g.now ? NOW : wayText(g.lines)}</summary>
    ${g.pieces.map((p, i) => html`<div key=${i} class=${`sc ${p.kind}`}>${p.text}</div>`)}
  </details>`;
}

/**
 * `snap`: screen-store.js's (what the office read). `name`: the person's. `raw`: as it is, not made to be read.
 * `platform`, `working`: the person's (Antigravity marks what it does otherwise; at work, the last run is open).
 * `told`: toldOf()'s. `on.retry()`: 再試一次, once signed in.
 */
function Read({ snap, name = "", raw = false, platform = "", working = false, told = null, on = {} }) {
  const box = useRef(null), first = useRef(true), atEnd = useRef(true), [steps, setSteps] = useState(false);
  const text = snap?.text ?? null, tidy = !raw && text !== null;
  // Opened: at the last thing that was said to them, with what came of it under it. After: at the end if the reader was there, else where they are.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || text === null) return;
    const ask = first.current && tidy ? [...el.querySelectorAll(".sc.you")].at(-1) : null;
    first.current = false;
    if (ask) el.scrollTop += ask.getBoundingClientRect().top - el.getBoundingClientRect().top - ABOVE;
    else if (atEnd.current) el.scrollTop = el.scrollHeight;
  }, [text, tidy, told?.id, told?.updatedAt]);
  const scrolled = (e) => { const el = e.currentTarget; atEnd.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 8; };
  const said = snap?.signIn ? html`<div class="banner" role="alert">${NOT_SIGNED}<a href="/login?next=%2Fapp2">去登入</a>，登入後回到這一頁按<button type="button" class="btn sm" onClick=${on.retry ?? null}>${RETRY}</button></div>`
    : snap?.error ? html`<div class="term-read-why" role="alert">${snap.error}</div>` : null;
  return html`<div class=${`term-read ${raw ? "raw" : "tidy"}`} role="group" aria-label=${`${name} 的終端機`}>
    ${said}
    <div class="term-read-body" tabIndex="0" ref=${box} onScroll=${scrolled}>
      ${text === null ? html`<div class="term-read-none">${snap?.none ?? (snap?.read || snap?.error || snap?.signIn ? "" : READING)}</div>`
      : tidy ? html`${groupsOf(text, { platform, working }).map((g, i) => (g.kind === "way" ? html`<${Way} key=${i} g=${g} open=${steps} toggle=${setSteps} />` : html`<div key=${i} class=${`sc ${g.kind}`}>${g.text}</div>`))}
          ${told ? html`<div class="sc told"><div class="ro">${TOLD} · ${dayTime(told.updatedAt)}</div><${Md} text=${told.summary} /></div>` : null}`
      : html`<pre class="term-read-raw">${plain(text)}</pre>`}
    </div>
  </div>`;
}
export const TermRead = memo(Read, sameRead);
