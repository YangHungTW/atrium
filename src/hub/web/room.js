// A room on the floor, as the old page draws one (ui/kit.js): an office card of buildBoard() with its
// light, name, plan and progress, "● 新回報" when it has news, its heartbeat, then the lead and the others.
import { html } from "./lib.js";
import { tone, planSegments, heartbeat, flat } from "../ui/signals.js";
import { Person } from "./person.js";

/** The tone of a room: its most urgent person, else lit while its plan runs, else dark. */
export function roomTone(card) {
  if (card.attention === "waiting") return "wait";
  if (card.members?.some((m) => tone(m) === "check") && !card.members.some((m) => tone(m) === "work")) return "check";
  return card.attention === "working" ? "work" : "idle";
}

const GRID = { display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,240px),1fr))", gap: "8px", marginTop: "8px" };

/** `needs`, `questions`: the cards of 待辦 and who asked, for each person's state (state.js). */
/** `card`: an office of buildBoard(). `beats`: its heartbeat's samples. `fresh`: it has a report not read yet. `quiet`: one line. */
export function Room({ card, beats = [], fresh = false, now, open, quiet = false, needs, questions }) {
  const t = roomTone(card), plan = card.plan, levels = beats.length ? beats : [0];
  const head = html`<div class="hud-head"><span class=${`led k-${t}`} aria-hidden="true"></span><span class="hud-name">${card.name}</span>
    <span class="hud-plan">${plan ? plan.title : card.kind === "group" ? (card.posts ?? []).join(" · ") : quiet ? "待命" : ""}</span>
    ${fresh ? html`<span class="ro new">● 新回報</span>` : null}
    ${plan ? html`<span class="ro"><b>${`${plan.done}/${plan.total}`}</b></span>` : null}</div>`;
  if (quiet) return html`<section class="hud k-idle" style=${{ padding: "9px 12px" }}>${head}</section>`;
  const leads = card.kind === "group" ? [] : card.members.filter((m) => m.role === "manager");
  const rest = card.members.filter((m) => !leads.includes(m));
  return html`<section class=${`hud k-${t}`}>${head}
    ${plan ? html`<div style=${{ marginTop: "9px" }}><div class="segs" role="img" aria-label=${`${(plan.items ?? []).filter((i) => i.status === "done").length}/${(plan.items ?? []).length}`}>${planSegments(plan).map((s, i) => html`<i key=${i} class=${s}></i>`)}</div></div>` : null}
    <div style=${{ margin: "8px 0 4px" }}><svg class=${`ecg${flat(levels) ? " flat" : ""}`} viewBox="0 0 160 24" preserveAspectRatio="none" aria-hidden="true"><path d=${heartbeat(levels, 160, 24)} /></svg></div>
    ${leads.length ? html`<div style=${{ marginTop: "6px" }}>${leads.map((m) => html`<${Person} key=${m.id} m=${m} now=${now} open=${open} needs=${needs} questions=${questions} />`)}</div>` : null}
    ${rest.length ? html`<div style=${GRID}>${rest.map((m) => html`<${Person} key=${m.id} m=${m} now=${now} open=${open} needs=${needs} questions=${questions} />`)}</div>` : null}
    ${!card.members.length ? html`<div class="ro" style=${{ marginTop: "6px" }}>還沒有人</div>` : null}
  </section>`;
}
