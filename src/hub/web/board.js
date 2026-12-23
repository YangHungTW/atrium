// 工作中: who is at work, in which room, on what, read only. It draws the board the hub's state makes
// (buildBoard of herdr-app/mods/atrium-board/model.js, which the old page and Herdr's panel draw too);
// React changes only what changed, so a row that is as it was is left alone (a selection in it stays).
import { html, useEffect, useRef, useState } from "./lib.js";
import { Person, Fresh } from "./person.js";
import { Room } from "./room.js";
import { countOf, MOVED } from "./place.js";
import { freshOf } from "./state.js";

const EVERY = 3000, BEATS = 30;

/**
 * One beat per office every three seconds, as on the old page: how many of its people changed what they
 * do since the last look (and a little while it works). Returns the samples by office.
 */
function useBeats(board) {
  const [beats, setBeats] = useState(() => new Map()), now = useRef(board), last = useRef(new Map());
  now.current = board;
  useEffect(() => {
    const t = setInterval(() => {
      const b = now.current;
      if (!b || document.hidden) return;
      setBeats((was) => {
        const next = new Map(was);
        for (const c of [...b.offices, ...b.quiet]) {
          let n = 0;
          for (const m of c.members) {
            const key = `${m.state}|${m.task?.id ?? ""}|${m.task?.updatedAt ?? ""}|${m.activity}`;
            if (last.current.has(m.id) && last.current.get(m.id) !== key) n++;
            last.current.set(m.id, key);
          }
          next.set(c.id, [...(was.get(c.id) ?? Array(BEATS).fill(0)), n + (c.working ? 0.3 : 0)].slice(-BEATS));
        }
        return next;
      });
    }, EVERY);
    return () => clearInterval(t);
  }, []);
  return beats;
}

/** The room a report belongs in: a post's report lights its group's room. */
function roomOfOffice(state, officeId) {
  const o = (state?.offices ?? []).find((x) => x.id === officeId);
  return o?.standing && o.within ? o.within : officeId ?? "main";
}

/**
 * `board`: buildBoard()'s answer for what the hub said (null until it is read). `office`: the office as
 * read (office.js). `now`: the time the clocks are read at. `on.person(m)`: a person was pressed; `on.go(tab)`.
 */
export function Board({ board: b, office, now, phone, on = {} }) {
  const [quiet, setQuiet] = useState(false), beats = useBeats(b);
  if (!b) return office.error || office.signIn ? null : html`<div class="loading" role="status"><img src="/icon-loading.svg" alt="" width="96" height="96" /><div>正在讀取辦公室的狀態</div></div>`;
  // The sixth state: who has reports not read, and how many. Only with it on, and with the reports here to be read.
  const news = MOVED.includes("fresh") && MOVED.includes("reports") ? freshOf(office.reports) : null;
  const fresh = new Set(office.reports.filter((r) => !r.read && r.officeId).map((r) => roomOfOffice(office.state, r.officeId)));
  const room = (c) => html`<${Room} key=${c.id} card=${c} beats=${beats.get(c.id)} fresh=${fresh.has(c.id)} now=${now} open=${on.person} needs=${office.needs} questions=${office.state?.questions} />`;
  // The front desk is no office: its own state lights it, and while it is at work the floor is not quiet.
  const desk = ["waiting", "working"].find((x) => b.desk.some((m) => m.state === x)), waits = countOf("needs", office);
  return html`<${Fresh} value=${news}>
    ${phone && waits ? html`<button type="button" class="banner" style=${{ textAlign: "left", display: "flex", minHeight: "44px", alignItems: "center" }} onClick=${() => on.go?.("needs")}><span style=${{ flex: 1 }}>${`${waits} 件事等你決定`}</span>›</button>` : null}
    ${b.desk.length ? html`<div class=${`hud k-${{ waiting: "wait", working: "work" }[desk] ?? "idle"}`} style=${{ padding: "8px" }}>${b.desk.map((m) => html`<${Person} key=${m.id} m=${m} now=${now} open=${on.person} needs=${office.needs} questions=${office.state?.questions} />`)}</div>` : null}
    ${b.offices.map(room)}
    ${!b.offices.length && !desk ? html`<div class="empty"><b>大家都在待命</b>在舊畫面的交辦框說一件事，辦公室就會動起來</div>` : null}
    ${b.quiet.length ? html`<button type="button" class="quietbtn" aria-expanded=${String(quiet)} onClick=${() => setQuiet(!quiet)}><span>${`待命中的辦公室：${b.quiet.map((c) => c.name).join(" · ")}`}</span><span>${quiet ? "收起" : "展開"}</span></button>` : null}
    ${quiet ? b.quiet.map(room) : null}
  <//>`;
}
