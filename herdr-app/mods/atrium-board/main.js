// Atrium board: the office as cards. One card per office (a project's team, or the posts of a
// group), its lead first and its people under it, each with what they do for the plan
// ("開發 #2", "檢查 #3", "開發 · 臨時"), how long, and the last thing their terminal says.
// Who is working breathes (a ring around them); who waits for you breathes red and faster;
// who is free is still. A strip on each card beats when its people do something.
//
// Click a person: their terminal comes up in the work area (agent.focus). Herdr's agent.next /
// agent.prev follow the board's order. It reads the Atrium hub (props.hub, default
// http://127.0.0.1:4800) every two seconds while the window is shown, and nothing else.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, theme, agents, terminals, spaces, run, setAgentOrder, checking, window } from "herdr";
import { buildBoard } from "./model.js";

const EVERY = 2000;
const SIGNED_IN_ONLY = "The office is read signed in only: open it in this Mac's browser.";
const read = async (url) => {
  const r = await fetch(url);
  if (r.status === 401) throw new Error(SIGNED_IN_ONLY);
  return r.json();
};
const BEATS = 36; // samples on a card's strip: 72 s
const MONO = "Menlo";

export default class Board extends View {
  init(_props, cx) {
    this.hub = String(props()?.hub ?? "http://127.0.0.1:4800").replace(/\/+$/, "");
    this.state = null;
    this.needs = [];
    this.error = null;
    this.showQuiet = false;
    this.seq = new Map(); // address -> agent seq at the last sample
    this.beats = new Map(); // office id -> numbers, oldest first
    this.order = "";
    if (checking()) return;
    cx.timer.every(EVERY, (cx) => this.refresh(cx));
    this.refresh(cx);
  }

  refresh(cx) {
    if (window()?.visible === false) return;
    cx.spawn(async (cx) => {
      try {
        const [state, needs] = await Promise.all([
          read(`${this.hub}/api/state`),
          read(`${this.hub}/api/needs`),
        ]);
        this.state = state;
        this.needs = needs.needs ?? [];
        this.error = null;
      } catch (e) {
        this.error = e?.message === SIGNED_IN_ONLY ? SIGNED_IN_ONLY : `No Atrium hub at ${this.hub}`;
      }
      this.sample();
      cx.notify();
    });
  }

  /** One beat per office: how many of its people's terminals changed since the last sample. */
  sample() {
    if (!this.state) return;
    const board = this.board();
    const live = new Map(agents().map((a) => [a.address, a.seq]));
    for (const c of [...board.offices, ...board.quiet]) {
      let n = 0;
      for (const m of c.members) {
        if (!m.terminal) continue;
        const s = live.get(m.terminal);
        if (s !== undefined && this.seq.has(m.terminal) && s !== this.seq.get(m.terminal)) n++;
        if (s !== undefined) this.seq.set(m.terminal, s);
      }
      const list = this.beats.get(c.id) ?? Array(BEATS).fill(0);
      list.push(n + (c.working ? 0.2 : 0));
      if (list.length > BEATS) list.shift();
      this.beats.set(c.id, list);
    }
  }

  board() {
    return buildBoard({ state: this.state, needs: this.needs, agents: agents(), terminals: terminals(), spaces: spaces() });
  }

  focus(m) {
    if (m.terminal) run("agent.focus", { terminal: m.terminal });
  }

  render() {
    const t = theme();
    const color = { working: t.working ?? t.accent, waiting: t.blocked ?? "#ff5d73", error: t.blocked ?? "#ff5d73", idle: t.idle ?? t.dim, offline: t.dim };

    if (!this.state) {
      return v_flex().size_full().p(12).gap(6).bg(t.chrome)
        .child(div().text_size(13).font_medium().text_color(t.foreground).child("Atrium"))
        .child(div().text_size(12).text_color(t.muted).child(this.error ?? "連線到 hub…"));
    }
    const board = this.board();
    const order = board.order.join(",");
    if (order !== this.order) { this.order = order; setAgentOrder(board.order); }

    const chip = (text, fg) => div().flex_none().px(7).py(1).rounded(10).border_1().border_color(fg).text_size(10.5).text_color(fg).child(text);

    // A ring that breathes around the initials: faster for who waits.
    const avatar = (m, size) => {
      const c = color[m.state];
      const ring = (m.state === "working" || m.state === "waiting") && div().absolute().rounded_full().border_2().border_color(c)
        .w(size).h(size).left(0).top(0)
        .loop("width", { from: size, to: size + 10, period: m.state === "waiting" ? 900 : 1800 })
        .loop("height", { from: size, to: size + 10, period: m.state === "waiting" ? 900 : 1800 })
        .loop("left", { from: 0, to: -5, period: m.state === "waiting" ? 900 : 1800 })
        .loop("top", { from: 0, to: -5, period: m.state === "waiting" ? 900 : 1800 })
        .loop("opacity", { from: 0.9, to: 0, period: m.state === "waiting" ? 900 : 1800 });
      return div().relative().flex_none().w(size).h(size)
        .when(Boolean(ring), (el) => el.child(ring))
        .child(h_flex().absolute().left(0).top(0).w(size).h(size).rounded_full().items_center().justify_center()
          .bg(t.raised).border_1().border_color(c).text_size(size > 26 ? 11.5 : 10.5).text_color(c).child(m.name.slice(0, 2)));
    };

    const person = (m, lead) => {
      const c = color[m.state];
      const selected = Boolean(m.terminal) && agents().some((a) => a.address === m.terminal && a.focused);
      return h_flex().id(`p-${m.id}`).gap(9).px(9).py(lead ? 6 : 8).rounded(10).items_center()
        .bg(m.state === "waiting" ? t.selected ?? t.raised : t.raised)
        .border_1().border_color(selected ? t.accent : m.state === "waiting" ? c : t.border)
        .cursor_pointer().hover((s) => s.opacity(0.85)).on_click(() => this.focus(m))
        .child(avatar(m, lead ? 24 : 30))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(h_flex().gap(6).items_center()
            .child(div().text_size(13).font_medium().text_color(t.foreground).truncate().child(m.name))
            .when(Boolean(m.tag), (el) => el.child(chip(m.tag, m.tag === "lead" ? t.muted : c))))
          .when(Boolean(m.activity) && !lead, (el) => el.child(div().text_size(11).font_family(MONO).text_color(t.muted).truncate().child(`› ${m.activity}`))))
        .child(div().flex_none().text_size(11).font_family(MONO).text_color(m.state === "idle" ? t.dim : c)
          .child(m.state === "waiting" ? `等你${m.minutes != null ? ` ${m.minutes}m` : ""}` : m.state === "working" ? `${m.minutes ?? 0}m` : m.state === "idle" ? "空閒" : m.state));
    };

    // The strip: one bar per sample, flat when nobody moved.
    const strip = (c) => {
      const beats = this.beats.get(c.id) ?? [];
      return h_flex().h(16).gap(1).items_end().children(beats.map((b, i) => div().flex_1().rounded(1)
        .h(b >= 1 ? Math.min(16, 5 + b * 5) : b > 0 ? 3 : 1)
        .bg(b > 0 ? color.working : t.border)
        .opacity(0.35 + (0.65 * i) / BEATS)));
    };

    const officeCard = (c) => {
      const lead = c.members.filter((m) => m.role === "manager" && c.kind !== "group");
      const rest = c.members.filter((m) => !(m.role === "manager" && c.kind !== "group"));
      return v_flex().gap(6).p(10).rounded(14).bg(t.background)
        .border_1().border_color(c.attention === "waiting" ? color.waiting : t.border)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).text_size(13.5).font_semibold().text_color(t.foreground).truncate().child(c.name))
          .when(Boolean(c.plan), (el) => el.child(div().flex_none().max_w(170).truncate().text_size(11).text_color(t.muted)
            .child(`${c.plan.title} `)))
          .when(Boolean(c.plan), (el) => el.child(div().flex_none().text_size(11).font_family(MONO).text_color(color.working).child(`${c.plan.done}/${c.plan.total}`))))
        .when(c.attention === "working" || c.attention === "waiting", (el) => el.child(strip(c)))
        .children(lead.map((m) => person(m, true)))
        .when(rest.length > 0, (el) => el.child(v_flex().gap(6).pl(lead.length ? 12 : 0).border_l_1().border_color(lead.length ? t.border : t.background)
          .children(rest.map((m) => person(m, false)))))
        .when(c.members.length === 0, (el) => el.child(div().text_size(11.5).text_color(t.dim).child("還沒有人")));
    };

    const live = div().w(7).h(7).rounded_full().bg(this.error ? color.waiting : color.working).loop("opacity", { from: 1, to: 0.25, period: 1400 });
    return v_flex().size_full().bg(t.chrome).child(
      v_flex().id("board-scroll").size_full().overflow_y_scroll().p(10).gap(10)
        .child(h_flex().gap(8).items_center().px(2)
          .child(live)
          .child(div().flex_1().text_size(13).font_semibold().text_color(t.foreground).child("Atrium"))
          .when(board.counts.working > 0, (el) => el.child(chip(`${board.counts.working} 運作`, color.working)))
          .when(board.counts.waiting + board.counts.needs > 0, (el) => el.child(chip(`${Math.max(board.counts.waiting, board.counts.needs)} 等你`, color.waiting))))
        .when(Boolean(this.error), (el) => el.child(div().text_size(11.5).text_color(color.waiting).child(this.error)))
        .children(board.desk.map((m) => person(m, true)))
        .children(board.offices.map(officeCard))
        .when(board.quiet.length > 0, (el) => el.child(
          h_flex().id("quiet").gap(6).px(10).py(8).rounded(12).border_1().border_color(t.border).cursor_pointer()
            .on_click((_e, cx) => { this.showQuiet = !this.showQuiet; cx.notify(); })
            .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(`安靜：${board.quiet.map((c) => c.name).join(" · ")}`))
            .child(div().text_size(11).text_color(t.dim).child(this.showQuiet ? "▾" : "▸"))))
        .when(this.showQuiet, (el) => el.children(board.quiet.map(officeCard))));
  }
}
