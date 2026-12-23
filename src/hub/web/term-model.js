// A person's terminal and the head of their panel on /app2, worked out and not drawn: the keys of the row under the
// live terminal and the bytes each sends, what a locked Ctrl or Alt does to what is typed next, how bytes are packed for
// POST /api/term/in, what is said of the connection, which view a panel opens in, what the head says of the person,
// and the screen made to be read. Functions of what they are given and nothing of the browser's: a test asks them
// directly (test/web-term.test.ts).
//
// The nine keys the old page has are the old page's to the byte (src/hub/app.html, TERM_KEYS); the screen is read by
// the old page's own functions (ui/screen.js), which are only read here, so the two pages read a terminal alike.
// A title, a branch and a terminal's words are text and only text: nothing in them is read as markup.
import { readable, doingNow } from "../ui/screen.js";
import { PLATFORMS } from "../ui/people.js";
import { tagOf, sayOf } from "./state.js";

/** The keys the old page has, in its order: what stands on each and the bytes it sends. */
export const KEYS = [
  { label: "1", bytes: [49] }, { label: "2", bytes: [50] }, { label: "3", bytes: [51] },
  { label: "↑", bytes: [27, 91, 65] }, { label: "↓", bytes: [27, 91, 66] }, { label: "⏎", bytes: [13] },
  { label: "Esc", bytes: [27] }, { label: "Tab", bytes: [9] }, { label: "Ctrl+C", bytes: [3] },
];
/** The three the old page has not: Shift+Tab sends its bytes; Ctrl and Alt send nothing themselves, they are locked for what comes next. */
export const MORE_KEYS = [{ label: "Shift+Tab", bytes: [27, 91, 90] }, { label: "Ctrl", lock: "ctrl" }, { label: "Alt", lock: "alt" }];

const letter = (b) => (b >= 97 && b <= 122 ? b - 96 : b >= 65 && b <= 90 ? b - 64 : 0);
/**
 * What is sent for what was typed or pressed while Ctrl or Alt is locked, and the locks after it: { bytes, ctrl, alt }.
 * Ctrl makes a letter that comes first its control character (a to z: 1 to 26, either case); Alt puts Escape (27) before
 * it all. A lock holds for one sending and is let go by it, whatever was sent; with nothing sent, nothing is let go.
 */
export function withLocks(bytes, locks = {}) {
  const ctrl = !!locks.ctrl, alt = !!locks.alt, given = [...(bytes ?? [])];
  if (!given.length || (!ctrl && !alt)) return { bytes: given, ctrl, alt };
  const first = ctrl ? letter(given[0]) : 0, out = first ? [first, ...given.slice(1)] : given;
  return { bytes: alt ? [27, ...out] : out, ctrl: false, alt: false };
}

/** Bytes as the office takes them (POST /api/term/in, data): base64, as the old page's b64(). */
export function packed(bytes) {
  let x = "";
  for (const b of bytes ?? []) x += String.fromCharCode(b & 255);
  return btoa(x);
}

/** What is said of the live terminal's connection: "on" it is live, "ended" it was closed, anything else it is on its way. */
export const TERM_STATES = { on: "即時，可以直接打字", ended: "終端機關了", connecting: "連線中…" };
export const termState = (state) => (state === "on" || state === "ended" ? TERM_STATES[state] : TERM_STATES.connecting);

/** The view a panel opens in: the conversation on a phone; elsewhere the live terminal, or the one that is only read where the browser cannot have a live one. */
export const firstView = ({ phone, canLive } = {}) => (phone ? "talk" : canLive ? "live" : "read");

/** Said where someone has nothing given to them. */
export const NO_TASK = "目前沒有工作";
const str = (v) => (typeof v === "string" ? v : "");

/**
 * What the head of a person's panel says. `m`: the member of the board (buildBoard's); `state`: GET /api/state (the
 * person's branch is there); `board`: the board, for the office they are in.
 * { name, role, runs, office, task, working, branch, state, since }: `role` in the glossary's words (tagOf); `runs` the
 * platform and the model; `task` what they are given, an English title of the office's in Chinese (sayOf), or NO_TASK;
 * `since` when the clock beside the name began, while they work or wait, else null.
 */
export function headOf(m, state, board) {
  const emp = (Array.isArray(state?.employees) ? state.employees : []).find((e) => e?.id === m?.id);
  const office = [...(board?.offices ?? []), ...(board?.quiet ?? [])].find((c) => (c?.members ?? []).some((x) => x?.id === m?.id));
  const platform = PLATFORMS[m?.platform]?.name ?? str(m?.platform), model = str(m?.model), title = sayOf(m?.task?.title);
  return {
    name: str(m?.name), role: tagOf(m?.tag), runs: model ? (platform ? `${platform} · ${model}` : model) : platform, office: str(office?.name),
    task: title || NO_TASK, working: !!title, branch: str(emp?.branch), state: str(m?.state),
    since: (m?.state === "working" || m?.state === "waiting") && Number.isFinite(m?.since) ? m.since : null,
  };
}

/** A terminal's screen as pieces to read, oldest first ({ kind, text }): the old page's readable(), as it is. */
export const piecesOf = (text, platform = "") => readable(str(text), platform);
/** What they are doing now, in a few lines: the old page's doingNow(), as it is. */
export const nowOf = (text, platform = "", max = 3) => doingNow(str(text), platform, max);
