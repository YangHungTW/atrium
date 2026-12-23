// A person's terminal, live: what it prints as it prints it, and what is typed goes into it (GET /api/term/<id>,
// POST /api/term/in and /api/term/size, as the old page uses them). The emulator (xterm, /vendor/xterm/) is put on the
// page the first time such a terminal is opened, not before: the page itself stays thin. What xterm draws is its own, in
// the box it is given; React draws the box and the keys under it and does not touch what is inside.
import { html, useEffect, useRef, useState } from "./lib.js";
import { packed, withLocks } from "./term-model.js";
import { TermKeys, KEYS_ROW } from "./term-keys.js";
import { NO_TERMINAL, GONE, NOT_SIGNED, noneWhy } from "./screen-store.js";

/** The box's name and the keys' (what a person, or a screen reader, is told), and what is said when the emulator did not load. */
export const LIVE = "即時終端機", NO_PROGRAM = "終端機的程式沒有載到";
export { KEYS_ROW };
/** How long what is typed is gathered before it is sent (ms): a paste is one message and not hundreds. */
export const GATHER = 8;
/** Said when the office could not be asked why, and when it answered something else than a screen or its reason. */
export const NO_OFFICE = "連不到辦公室", saidStatus = (status) => `Atrium 回了 ${status}`;
/**
 * Why a line to someone's terminal ended before the office said anything on it: the office does not say on that line (a browser is
 * told only that it failed), so the reading of their screen is asked once (GET /api/screen/<id>, what the terminal that is only read
 * asks) and its answer said in the same words (screen-store.js). { why, signIn } (signIn: the way to sign in goes with it), or null
 * where the screen can be read, and so nothing is known of why. Asked once: never again by itself.
 */
export async function whyEnded(win, id) {
  try {
    const r = await win.fetch(`/api/screen/${encodeURIComponent(id)}`);
    if (r.status === 401) return { why: NOT_SIGNED, signIn: true };
    if (r.status === 404) return { why: GONE, signIn: false };
    if (!r.ok) return { why: saidStatus(r.status), signIn: false };
    const s = await r.json();
    return typeof s?.text === "string" ? null : { why: noneWhy(s?.none), signIn: false };
  } catch { return { why: NO_OFFICE, signIn: false }; }
}
const FILES = { css: "/vendor/xterm/xterm.css", scripts: ["/vendor/xterm/xterm.js", "/vendor/xterm/addon-fit.js"] };
const FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

/** Whether a live terminal can be tried here at all: it comes over an EventSource. */
export const canLive = (win = globalThis) => typeof win.EventSource === "function";

let loading = null;
/**
 * The emulator on the page: its style and its two scripts, one after the other, once. Resolves to { Terminal, FitAddon };
 * rejects when one of them did not load (asked again at the next try, the element that failed taken away).
 */
export function loadXterm(win = globalThis) {
  const doc = win.document, got = () => (win.Terminal && win.FitAddon?.FitAddon ? { Terminal: win.Terminal, FitAddon: win.FitAddon.FitAddon } : null);
  if (got()) return Promise.resolve(got());
  const one = (src) => new Promise((ok, no) => {
    const el = doc.createElement("script");
    el.src = src;
    el.onload = () => ok();
    el.onerror = () => { el.remove(); no(new Error(src)); };
    doc.head.append(el);
  });
  loading ??= (async () => {
    if (!doc.querySelector(`link[href="${FILES.css}"]`)) doc.head.append(Object.assign(doc.createElement("link"), { rel: "stylesheet", href: FILES.css }));
    for (const src of FILES.scripts) await one(src);
    const x = got();
    if (!x) throw new Error("xterm");
    return x;
  })().catch((e) => { loading = null; throw e; });
  return loading;
}

/**
 * The terminal of the person `id`, opened when this is put on the page and closed when it is taken off (another person,
 * another view, the panel closed): one line to the office at a time. Drawn again, it is the same box with the same
 * terminal in it. `on.state(state)`: "connecting", "on", "ended" (term-model.js says them). It does not connect again by
 * itself, since each try would put another viewer on the terminal: the row above has 重新連線, which puts this on the
 * page anew. `on.failed(why)`: the emulator did not load, said in the user's words. `on.why(said)`: the line ended before the
 * office said anything on it, and why (whyEnded), told once after "ended"; a line the office closed after it was live is told no why.
 * Under it the row of keys (term-keys.js). What is typed, or sent by a key, while Ctrl or Alt is locked there is changed by the lock
 * and lets it go (term-model.js withLocks).
 */
export function Term({ id, on = {} }) {
  const host = useRef(null), live = useRef(null), tell = useRef(on), held = useRef({ ctrl: false, alt: false }), [locks, setLocks] = useState(held.current);
  tell.current = on;
  const hold = (next) => { if (next.ctrl !== held.current.ctrl || next.alt !== held.current.alt) { held.current = next; setLocks(next); } };
  useEffect(() => {
    const win = globalThis, t = { term: null, es: null, stream: null, watch: null, timer: null, pending: [] };
    let gone = false;
    live.current = t;
    const post = (path, body) => void win.fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => {});
    const flush = () => { t.timer = null; const bytes = t.pending; t.pending = []; if (t.stream && bytes.length) post("/api/term/in", { stream: t.stream, data: packed(bytes) }); };
    t.keys = (bytes) => {
      const sent = withLocks(bytes, held.current);
      hold({ ctrl: sent.ctrl, alt: sent.alt });
      t.pending.push(...sent.bytes);
      t.timer ??= win.setTimeout(flush, GATHER);
    };
    tell.current.state?.("connecting");
    loadXterm(win).then(({ Terminal, FitAddon }) => {
      if (gone || !host.current) return;
      const term = (t.term = new Terminal({ fontSize: 13, fontFamily: FONT, cursorBlink: true, scrollback: 5000, macOptionIsMeta: true, theme: { background: "#0b0e12" } })), fit = new FitAddon();
      term.loadAddon(fit);
      term.onData((d) => t.keys(new TextEncoder().encode(d)));
      term.onBinary((d) => t.keys(Uint8Array.from(d, (c) => c.charCodeAt(0))));
      term.onResize(({ cols, rows }) => { if (t.stream) post("/api/term/size", { stream: t.stream, cols, rows }); });
      term.open(host.current);
      fit.fit();
      t.watch = new win.ResizeObserver(() => { try { fit.fit(); } catch {} });
      t.watch.observe(host.current);
      const es = (t.es = new win.EventSource(`/api/term/${encodeURIComponent(id)}?${new URLSearchParams({ cols: term.cols, rows: term.rows })}`));
      es.addEventListener("stream", (e) => { t.stream = e.data; t.heard = true; term.reset(); tell.current.state?.("on"); });
      es.onmessage = (e) => term.write(Uint8Array.from(atob(e.data), (c) => c.charCodeAt(0)));
      // No retrying by itself: each try would put another viewer on the terminal.
      const over = () => {
        es.close();
        if (gone || t.over) return;
        t.over = true;
        const heard = t.heard;
        t.stream = null; term.blur(); tell.current.state?.("ended");
        if (!heard) void whyEnded(win, id).then((said) => { if (!gone && said) tell.current.why?.(said); });
      };
      es.addEventListener("end", over);
      es.onerror = over;
      term.focus();
    }, () => { if (!gone) tell.current.failed?.(NO_PROGRAM); });
    return () => {
      gone = true;
      win.clearTimeout(t.timer);
      t.es?.close();
      t.watch?.disconnect();
      // The line is closed at once. The emulator is thrown away a moment later: opened, it leaves itself something to do at the next
      // moment (its viewport's first measuring), which would find it gone and fail on the page if this were sooner.
      const term = t.term;
      if (term) win.setTimeout(() => { try { term.dispose(); } catch {} }, 0);
      live.current = null;
    };
  }, [id]);
  const keys = {
    send: (bytes) => { live.current?.keys(bytes); live.current?.term?.focus(); },
    lock: (name) => { hold({ ...held.current, [name]: !held.current[name] }); live.current?.term?.focus(); },
  };
  return html`<div class="term-live" role="group" aria-label=${LIVE} ref=${host} onClick=${() => live.current?.term?.focus()}></div>
    <${TermKeys} locks=${locks} on=${keys} />`;
}
