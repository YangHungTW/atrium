// The pieces the new screens are built from: a person, a room, and the readouts around them.
// People and readouts only: thin lines, LEDs and mono text. Pages only (DOM); what they show is worked
// out in signals.js, which Herdr's mod shares.

import { h } from "./dom.js";
import { face, tagClass } from "./avatar.js";
import { tone, planSegments, heartbeat, flat, restOf } from "./signals.js";
import { clock } from "./needs.js";

const SVG = "http://www.w3.org/2000/svg";

/** A LED in a tone; blinking when `blink`. */
export const led = (t, blink) => h("span", { class: `led k-${t}${blink ? " blink" : ""}`, "aria-hidden": "true" });

/** The plan's items as segments. */
export const segments = (plan) => h("div", { class: "segs", role: "img", "aria-label": plan ? `${(plan.items ?? []).filter((i) => i.status === "done").length}/${(plan.items ?? []).length}` : "" },
  planSegments(plan).map((s) => h("i", { class: s })));

/** The heartbeat line of `levels`. */
export function ecg(levels, w = 160, h2 = 24) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${h2}`); svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("class", `ecg${flat(levels) ? " flat" : ""}`); svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(SVG, "path"); p.setAttribute("d", heartbeat(levels, w, h2));
  svg.append(p);
  return svg;
}

/** The raised hand of "等你": a line icon, no emoji. */
function hand() {
  const s = document.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" })) s.setAttribute(k, v);
  const p = document.createElementNS(SVG, "path");
  p.setAttribute("d", "M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-7.5a1.5 1.5 0 0 1 3 0V12m0-6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-.5a6 6 0 0 1-4.6-2.2L4.2 14.6a1.5 1.5 0 0 1 2.3-1.9L8 14.5");
  s.append(p);
  return s;
}
/** "等你 m:ss" in a red bubble that bobs; the time ticks on the page (data-since). */
export const bubble = (since) => h("span", { class: "bubble" }, hand(), h("span", { class: "tick", "data-since": since ?? "", "data-kind": "waiting" }, `等你 ${clock(since)}`));

/** What the readout in a person's corner says: their clock, or how long they have been free. */
function readout(m, now) {
  if (m.state === "waiting") return bubble(m.since);
  if (m.state === "working") return h("span", { class: "ro" }, h("b", { class: "tick", "data-since": m.since ?? "" }, clock(m.since, now) || "…"));
  // The office runs the tests on what they handed in: not idle, though their terminal is.
  if (m.checking) return h("span", { class: "ro checking" }, "測試中 ", h("b", { class: "tick", "data-since": m.checking.since ?? "" }, clock(m.checking.since, now) || "…"));
  const r = restOf(m, now);
  return h("span", { class: "ro" }, r.minutes == null ? "待命" : r.asleep ? `z  ${r.minutes}m` : `待命 ${r.minutes}m`);
}

/**
 * A person: face with its ring, name and role tag, what they do now (with a cursor while at
 * work), and their clock. `onopen` opens them in the focus area.
 */
export function person(m, { now = Date.now(), onopen } = {}) {
  const t = tone(m), r = restOf(m, now);
  return h("button", { class: `node k-${t}${r.asleep ? " asleep" : ""}`, type: "button", onclick: onopen ? () => onopen(m) : null, "data-id": m.id },
    face(m),
    h("span", { class: "nm" }, h("span", {}, m.name), m.tag ? h("span", { class: `chip ${tagClass(m)}` }, m.tag) : null),
    readout(m, now),
    m.state !== "idle" && m.activity ? h("span", { class: "act" }, `› ${m.activity}`, m.state === "working" ? h("span", { class: "cursor", "aria-hidden": "true" }) : null) : null);
}

/** A free person in the lobby: a small chip, dimmer once asleep. */
export function standby(m, { now = Date.now(), onopen } = {}) {
  const r = restOf(m, now);
  return h("button", { class: `standby${r.asleep ? " asleep" : ""}`, type: "button", onclick: onopen ? () => onopen(m) : null },
    face(m, { size: 24, badge: false }), m.name, h("span", { class: "ro" }, r.minutes == null ? "" : r.asleep ? `z ${r.minutes}m` : `${r.minutes}m`));
}

/** The tone of a room: its most urgent person, else lit while its plan runs, else dark. */
export function roomTone(card) {
  if (card.attention === "waiting") return "wait";
  if (card.members?.some((m) => tone(m) === "check") && !card.members.some((m) => tone(m) === "work")) return "check";
  return card.attention === "working" ? "work" : "idle";
}

/**
 * A room: an office card of buildBoard() — its LED, name, plan and progress, a "● 新回報"
 * when it has news, its heartbeat, then the lead and the others. A quiet room is one line.
 */
export function room(card, { beats = [], fresh = false, now = Date.now(), onopen, quiet = false } = {}) {
  const t = roomTone(card), plan = card.plan;
  const head = h("div", { class: "hud-head" }, led(t), h("span", { class: "hud-name" }, card.name),
    h("span", { class: "hud-plan" }, plan ? plan.title : card.kind === "group" ? (card.posts ?? []).join(" · ") : quiet ? "安靜" : ""),
    fresh ? h("span", { class: "ro new" }, "● 新回報") : null,
    plan ? h("span", { class: "ro" }, h("b", {}, `${plan.done}/${plan.total}`)) : null);
  if (quiet) return h("section", { class: `hud k-idle`, style: "padding:9px 12px" }, head);
  const leads = card.kind === "group" ? [] : card.members.filter((m) => m.role === "manager");
  const rest = card.members.filter((m) => !leads.includes(m));
  return h("section", { class: `hud k-${t}` }, head,
    plan ? h("div", { style: "margin-top:9px" }, segments(plan)) : null,
    h("div", { style: "margin:8px 0 4px" }, ecg(beats.length ? beats : [0])),
    leads.length ? h("div", { style: "margin-top:6px" }, leads.map((m) => person(m, { now, onopen }))) : null,
    rest.length ? h("div", { style: "display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr));gap:8px;margin-top:8px" }, rest.map((m) => person(m, { now, onopen }))) : null,
    !card.members.length ? h("div", { class: "ro", style: "margin-top:6px" }, "還沒有人") : null);
}

/** Make every .tick under `root` show its time from data-since; call it once a second. */
export function tick(root = document, now = Date.now()) {
  for (const el of root.querySelectorAll(".tick[data-since]")) {
    const since = Number(el.dataset.since); if (!since) continue;
    el.textContent = el.dataset.kind === "waiting" && el.closest(".bubble") ? `等你 ${clock(since, now)}` : clock(since, now);
  }
}
