// Openplan in the Herdr app: what the office needs from you. A plan to approve, a finished
// plan to land, a worker's question: each is a row; open it to read it and answer with a
// button or in your own words (a reason, "gate: <command>", a reply).
//
// It asks the Openplan hub on this computer (props.hub, default http://127.0.0.1:4800) every
// few seconds and posts your answers back. Nothing else: no programs, no other hosts.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, theme, notify, checking } from "herdr";

const EVERY = 3000;
const KIND = { plan: "PLAN", land: "LAND", question: "ASKS" };

export default class Openplan extends View {
  init(_props, cx) {
    this.hub = String(props()?.hub ?? "http://127.0.0.1:4800").replace(/\/+$/, "");
    this.needs = [];
    this.known = null; // ids seen so far; null before the first answer from the hub
    this.open = null;
    this.error = null;
    this.busy = null;
    this.failed = null; // { id, message }: an answer the hub refused
    this.text = "";
    this.input = InputState.new({ value: "", placeholder: "or answer in your own words" });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); cx.notify(); });
    this.input.on("submit", (_e, cx) => { if (this.open && this.text.trim()) this.answer(this.open, this.text.trim(), cx); });
    if (checking()) return;
    cx.timer.every(EVERY, (cx) => this.refresh(cx));
    this.refresh(cx);
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      let needs, error = null;
      try {
        const r = await fetch(`${this.hub}/api/needs`);
        needs = (await r.json()).needs ?? [];
      } catch {
        needs = [];
        error = `No Openplan hub at ${this.hub}`;
      }
      const before = JSON.stringify([this.needs, this.error]);
      if (!error) {
        // Tell the user once about each new thing, but not about what already waited at start.
        if (this.known) for (const n of needs) if (!this.known.has(n.id)) notify({ title: "Openplan needs you", body: n.title, level: "warning" });
        this.known = new Set(needs.map((n) => n.id));
      }
      this.needs = needs;
      this.error = error;
      if (this.open && !needs.some((n) => n.id === this.open)) this.close();
      if (JSON.stringify([needs, error]) !== before) cx.notify();
    });
  }

  close() {
    this.open = null;
    this.text = "";
    this.failed = null;
    this.input.set_value("");
  }

  toggle(id, cx) {
    const next = this.open === id ? null : id;
    this.close();
    this.open = next;
    cx.notify();
  }

  answer(id, text, cx) {
    this.post("answer", { id, text }, id, cx);
  }

  post(what, body, id, cx) {
    if (this.busy) return;
    this.busy = id;
    this.failed = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await fetch(`${this.hub}/api/needs/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        const j = await r.json();
        if (j.error) this.failed = { id, message: j.error };
      } catch (e) {
        this.failed = { id, message: `the hub did not answer: ${e?.message ?? e}` };
      }
      this.busy = null;
      cx.notify();
      this.refresh(cx);
    });
  }

  render() {
    const t = theme();
    const n = this.needs.length;
    const button = (id, text, primary, action) => h_flex().id(id).h(26).px(10).flex_none().items_center().rounded(6)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.85)).on_click(action).child(text);

    const detail = (need) => v_flex().gap(8).px(10).pb(10)
      .child(v_flex().id(`op-text-${need.id}`).max_h(180).overflow_y_scroll().p(8).rounded(6).bg(t.background).text_size(11.5).text_color(t.muted)
        .children(need.text.split("\n").map((line) => div().min_h(15).child(line))))
      .child(h_flex().gap(6).flex_wrap().items_center()
        .children(need.options.map((o, i) => button(`op-${need.id}-${o}`, this.busy === need.id ? "…" : o, i === 0, (_e, cx) => {
          // "reject" alone says nothing to the manager: it needs the reason typed below.
          if (o === "reject" && !this.text.trim()) { this.failed = { id: need.id, message: "say why below, then press Enter" }; this.input.focus(); cx.notify(); }
          else this.answer(need.id, o === "reject" ? this.text.trim() : o, cx);
        })))
        .when(need.kind === "land", (el) => el.child(button(`op-${need.id}-dismiss`, "leave on branch", false, (_e, cx) => this.post("dismiss", { id: need.id }, need.id, cx)))))
      .child(Input.new(this.input).h(28).px(8).rounded(6).border_1().border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground))
      .when(this.failed?.id === need.id, (el) => el.child(div().text_size(11.5).text_color(t.blocked ?? t.accent).child(this.failed.message)));

    const row = (need) => v_flex().rounded(8).bg(t.raised).border_1().border_color(this.open === need.id ? t.accent : t.border)
      .child(h_flex().id(`op-row-${need.id}`).gap(8).px(10).h(30).items_center().cursor_pointer()
        .hover((s) => s.opacity(0.85)).on_click((_e, cx) => this.toggle(need.id, cx))
        .child(div().flex_none().px(5).rounded(4).bg(t.accent).text_color(t.accent_foreground).text_size(9.5).font_semibold().child(KIND[need.kind] ?? "?"))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(need.title.replace(/^(Approve|Land) plan: /, ""))))
      .when(this.open === need.id, (el) => el.child(detail(need)));

    return v_flex().id("openplan").size_full().bg(t.surface).text_color(t.foreground)
      .child(h_flex().flex_none().h(30).px(12).gap(8).items_center()
        .child(div().text_size(12).font_semibold().child("Openplan"))
        .child(div().flex_1().truncate().text_size(11.5).text_color(n ? t.accent : t.dim)
          .child(this.error ?? (n ? `${n} waiting for you` : "nothing waits for you"))))
      .child(v_flex().id("openplan-list").flex_1().min_h(0).overflow_y_scroll().px(8).pb(8).gap(6).children(this.needs.map(row)));
  }
}
