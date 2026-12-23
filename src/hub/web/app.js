// The page: the frame (shell.js) given what the browser knows (the address, the width, the clock), the
// office as the hub tells it (office.js), and which page /app is with the two presses that change it.
import { html, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "./lib.js";
import { firstView } from "./term-model.js";
import { canLive } from "./term.js";
import { buildBoard } from "../ui/board-model.js";
import { Shell, escCloses } from "./shell.js";
import { useOffice } from "./office.js";
import { tabOf, oldPage, whyNot, onTheFloor, MOVED } from "./place.js";

/** Whether a media query holds, kept up to date. */
function useMedia(query) {
  const [q] = useState(() => matchMedia(query));
  return useSyncExternalStore((fn) => { q.addEventListener("change", fn); return () => q.removeEventListener("change", fn); }, () => q.matches);
}
/** What follows # in the address, kept up to date ("back" goes back a tab, as on the old page). */
function useHash() {
  return useSyncExternalStore((fn) => { addEventListener("hashchange", fn); addEventListener("popstate", fn); return () => { removeEventListener("hashchange", fn); removeEventListener("popstate", fn); }; }, () => location.hash.slice(1));
}
/** The time, once a second: the clocks tick here, not on the hub. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}

/**
 * Which page /app is (the hub's setting appPage, read from GET /api/settings), and changing it (POST
 * /api/settings): a decision of the user's, which the hub takes only with their session. What it does
 * not take is said in the user's words (whyNot), and nothing is changed then.
 */
function useTwo(signedOut) {
  const [two, setTwo] = useState({ page: null, why: null, asking: false, busy: null, cannot: null });
  const put = (patch) => setTwo((t) => ({ ...t, ...patch }));
  const asked = useRef(false);
  useEffect(() => {
    // Found signed out after it was asked: the hub would only say 401 again, so it is not asked (signed out, the page asks nothing by itself).
    if (signedOut && asked.current) return void put({ page: null, why: "signin" });
    asked.current = true;
    let gone = false;
    // Not read is said as not read, with why: never as "the old page", which it may not be. Read again once signed in.
    fetch("/api/settings").then(async (r) => { if (!gone) put(r.ok ? { page: (await r.json()).settings?.appPage === "new" ? "new" : "old", why: null } : { page: null, why: r.status === 401 ? "signin" : "error" }); }).catch(() => { if (!gone) put({ page: null, why: "error" }); });
    return () => { gone = true; };
  }, [signedOut]);
  /** Asks the hub for the change; resolves to whether it was taken. */
  const change = useCallback(async (to) => {
    put({ busy: to, cannot: null });
    let status = 0;
    try { status = (await fetch("/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ appPage: to }), signal: AbortSignal.timeout(20_000) })).status; } catch {}
    if (status === 200) { put({ busy: null, asking: false, page: to }); return true; }
    put({ busy: null, asking: false, cannot: whyNot(status) });
    return false;
  }, []);
  return [two, {
    ask: () => put({ asking: true, cannot: null }),
    cancel: () => put({ asking: false }),
    toNew: () => void change("new"),
    /** Back to the old page: /app is the old page again, then the same place in it. Not taken: said, and the link beside it still opens the old page. */
    toOld: (e) => { e.preventDefault(); const to = e.currentTarget.getAttribute("href"); void change("old").then((ok) => { if (ok) location.assign(to); }); },
  }];
}

export function App({ office, views }) {
  const at = useHash(), wide = useMedia("(min-width: 1280px)"), phone = useMedia("(max-width: 760px)");

  const go = useCallback((tab) => { if (tabOf(location.hash) !== tab || location.hash.slice(1) !== tab) location.hash = tab; }, []);
  const reload = useCallback(() => location.reload(), []);
  const read = useOffice(office), [who, setWho] = useState(null), [mark, setMark] = useState(null);
  // The report that is opened, by its id: in the column a person's panel opens in, so one of the two at a time.
  const [report, setReport] = useState(null);
  // A person's panel with its head and their terminal ("person" in MOVED): which view is open is kept here with who is open, and
  // another person begins at the view a panel opens in (term-model.js firstView). `why`: the live terminal's program did not load,
  // so the terminal is only read until 即時 is pressed again.
  const [view, setView] = useState("talk"), [raw, setRaw] = useState(false), [why, setWhy] = useState(null);
  const say = useCallback(() => document.querySelector(".col.focus .say textarea")?.focus(), []);
  const [two, twoOn] = useTwo(read.signIn);
  // The board of what the hub said, as the old page makes it.
  const board = useMemo(() => (read.state ? onTheFloor(buildBoard({ state: read.state, needs: read.needs }), { reports: read.reports }) : null), [read.state, read.needs, read.reports]);
  // The person pressed, as the board has them now (gone from it: their panel closes).
  const person = who && board ? [...board.desk, ...board.offices.flatMap((c) => c.members), ...board.quiet.flatMap((c) => c.members)].find((m) => m.id === who) ?? null : null;
  const people = board ? [...board.desk, ...board.offices.flatMap((c) => c.members), ...board.quiet.flatMap((c) => c.members)] : [];
  /** From a card to its message where it arrived: that person's panel, with the item to show. False: they are not on the board. */
  const jump = (found) => {
    if (!people.some((m) => m.id === found.employeeId)) return false;
    setReport(null);
    setWho(found.employeeId);
    setView("talk");
    setMark({ who: found.employeeId, item: found.item });
    return true;
  };
  // Esc closes a person's panel as 關閉 does, where the key means nothing else (shell.js escCloses), and the keys go back to that
  // person on the floor once the page is drawn without the panel. Heard at the window, after whatever on the page takes the key itself.
  useEffect(() => {
    if (!who) return undefined;
    let composing = false;
    const begins = () => { composing = true; }, ends = () => { composing = false; };
    const keys = (e) => {
      if (!escCloses(e, document, composing)) return;
      e.preventDefault();
      setWho(null); setMark(null);
      requestAnimationFrame(() => [...document.querySelectorAll("button.node[data-id]")].find((b) => b.dataset.id === who && !b.closest(".col.focus"))?.focus());
    };
    document.addEventListener("compositionstart", begins, true); document.addEventListener("compositionend", ends, true);
    window.addEventListener("keydown", keys);
    return () => { document.removeEventListener("compositionstart", begins, true); document.removeEventListener("compositionend", ends, true); window.removeEventListener("keydown", keys); };
  }, [who]);
  // To a card from a person's panel: wide, 待辦 is beside the panel; narrower it is a tab of its own, under the panel, which closes.
  const toNeed = () => { if (!wide) { setWho(null); setMark(null); } };
  /** Closed: the keys go back to the line of the list it was opened from, once the page is drawn without it. */
  const closeReport = useCallback(() => setReport((id) => {
    if (id) requestAnimationFrame(() => [...document.querySelectorAll(".reports button[data-id]")].find((b) => b.dataset.id === id)?.focus());
    return null;
  }), []);
  const openReport = useCallback((r) => { setWho(null); setMark(null); setReport(r.id); }, []), reports = useCallback(() => void office.load(["reports"]), [office]);
  const panel = {
    view, raw, why, canLive: canLive(), setRaw, say,
    setView: (to) => { if (to === "live") setWhy(null); setView(to); },
    /** 終端機, from the conversation: live where a panel opens live, else only read. */
    term: () => setView(firstView({ phone: false, canLive: canLive() && !phone && !why })),
    failed: (said) => { setWhy(said); setView("read"); },
    /** To their terminal from their conversation (到終端機回答, 看 X 的終端機): live wherever it can be, a phone too, since that is where it is answered. */
    terminal: () => setView(canLive() && !why ? "live" : "read"),
  };
  const on = { ...twoOn, toNeed, needs: () => void office.load(["needs"]), reports, go: (tab) => { setWho(null); setMark(null); setReport(null); go(tab); }, reload, retry: () => void office.retry(), person: (m) => { setReport(null); if (m.id !== who) setView(firstView({ phone, canLive: canLive() && !why })); setWho(m.id); setMark(null); }, talkTo: (m) => { setReport(null); setView("talk"); setWho(m.id); setMark(null); }, terminal: (m) => { setReport(null); setView(canLive() && !why ? "live" : "read"); setWho(m.id); setMark(null); }, closePerson: () => { setWho(null); setMark(null); }, report: openReport, closeReport, jump };
  return html`<${Shell} tab=${tabOf(at)} at=${at} wide=${wide} phone=${phone} office=${read} board=${board} person=${person} report=${report} mark=${mark} now=${useNow()} two=${two} on=${on} views=${views} panel=${MOVED.includes("person") ? panel : null} />`;
}
