// Openplan in the Herdr app: what the office needs from you. A plan to approve, a finished
// plan to land, a worker's question: each is a row; open it to read it and answer with a
// button or in your own words (a reason, "gate: <command>", a reply). An agent stuck at a
// question in its own terminal is listed too. The gear opens the office's settings: which
// CLI may be manager, worker or checker, on which model, and how much may run at once. They
// hold from the hub's next decision; nothing needs a restart.
//
// It asks the Openplan hub on this computer (props.hub, default http://127.0.0.1:4800) every
// few seconds and posts your answers back. "review" on a finished plan opens the hub's review
// page for it in your browser. Nothing else: no programs, no other hosts.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, theme, notify, checking } from "herdr";

const EVERY = 3000;
const KIND = { plan: "PLAN", land: "LAND", question: "ASKS", waiting: "WAITS" };
const PLATFORMS = ["claude", "codex", "agy", "pi"];
const ROLES = ["manager", "worker", "checker"];

export default class Openplan extends View {
  init(_props, cx) {
    this.hub = String(props()?.hub ?? "http://127.0.0.1:4800").replace(/\/+$/, "");
    this.needs = [];
    this.office = null; // { manager, managerPlatforms } once the hub has answered
    this.known = null; // ids seen so far; null before the first answer from the hub
    this.open = null;
    this.error = null;
    this.busy = null;
    this.failed = null; // { id, message }: an answer the hub refused
    this.text = "";
    this.input = InputState.new({ value: "", placeholder: "or answer in your own words" });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); cx.notify(); });
    this.input.on("submit", (_e, cx) => { if (this.open && this.text.trim()) this.answer(this.open, this.text.trim(), cx); });
    this.settings = null; // { settings, platforms } as the hub gives them
    this.showSettings = false;
    this.settingsError = null;
    this.models = {};
    for (const id of PLATFORMS) {
      const input = InputState.new({ value: "", placeholder: id === "pi" ? "provider/model, Enter to save" : "model (empty: the CLI's own), Enter to save" });
      input.on("submit", (_e, cx) => this.change({ platforms: { [id]: { model: input.value() } } }, cx));
      this.models[id] = input;
    }
    if (checking()) return;
    cx.timer.every(EVERY, (cx) => this.refresh(cx));
    this.refresh(cx);
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      let needs, office = null, error = null;
      try {
        const j = await (await fetch(`${this.hub}/api/needs`)).json();
        needs = j.needs ?? [];
        office = j.office ?? null;
      } catch {
        needs = [];
        error = `No Openplan hub at ${this.hub}`;
      }
      const before = JSON.stringify([this.needs, this.error, this.office]);
      if (!error) {
        // Tell the user once about each new thing, but not about what already waited at start.
        if (this.known) for (const n of needs) if (!this.known.has(n.id)) notify({ title: "Openplan needs you", body: n.title, level: "warning" });
        this.known = new Set(needs.map((n) => n.id));
      }
      this.needs = needs;
      this.office = office;
      this.error = error;
      if (this.open && !needs.some((n) => n.id === this.open)) this.close();
      if (JSON.stringify([needs, error, office]) !== before) cx.notify();
    });
  }

  loadSettings(cx) {
    cx.spawn(async (cx) => {
      try {
        this.take(await (await fetch(`${this.hub}/api/settings`)).json());
      } catch (e) {
        this.settingsError = `the hub did not answer: ${e?.message ?? e}`;
      }
      cx.notify();
    });
  }

  /** What the hub says the settings are now; the model boxes follow it. */
  take(view) {
    if (view?.error) { this.settingsError = view.error; return; }
    this.settings = view;
    this.settingsError = null;
    for (const id of PLATFORMS) this.models[id].set_value(view.settings.platforms[id]?.model ?? "");
  }

  change(patch, cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await fetch(`${this.hub}/api/settings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
        this.take(await r.json());
      } catch (e) {
        this.settingsError = `the hub did not answer: ${e?.message ?? e}`;
      }
      cx.notify();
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

  /** Hire the manager; from then on the user talks to it in its own tab, in the space HQ. */
  hire(platform, cx) {
    if (this.busy) return;
    this.busy = "hire";
    this.failed = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await fetch(`${this.hub}/api/hire`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ platform, role: "manager" }) });
        const j = await r.json();
        if (j.error) this.failed = { id: "hire", message: j.error };
      } catch (e) {
        this.failed = { id: "hire", message: `the hub did not answer: ${e?.message ?? e}` };
      }
      this.busy = null;
      cx.notify();
      this.refresh(cx);
    });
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
        .when(Boolean(need.review), (el) => el.child(button(`op-${need.id}-review`, "review", false, (_e, cx) => cx.open_url(`${this.hub}${need.review}`))))
        .when(need.kind === "land", (el) => el.child(button(`op-${need.id}-dismiss`, "leave on branch", false, (_e, cx) => this.post("dismiss", { id: need.id }, need.id, cx)))))
      .child(Input.new(this.input).h(28).px(8).rounded(6).border_1().border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground))
      .when(this.failed?.id === need.id, (el) => el.child(div().text_size(11.5).text_color(t.blocked ?? t.accent).child(this.failed.message)));

    const row = (need) => v_flex().rounded(8).bg(t.raised).border_1().border_color(this.open === need.id ? t.accent : t.border)
      .child(h_flex().id(`op-row-${need.id}`).gap(8).px(10).h(30).items_center().cursor_pointer()
        .hover((s) => s.opacity(0.85)).on_click((_e, cx) => this.toggle(need.id, cx))
        .child(div().flex_none().px(5).rounded(4).bg(t.accent).text_color(t.accent_foreground).text_size(9.5).font_semibold().child(KIND[need.kind] ?? "?"))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(need.title.replace(/^(Approve|Land) plan: /, ""))))
      .when(this.open === need.id, (el) => el.child(detail(need)));

    // With no manager there is nobody to talk to: offer to hire one, on a platform the settings allow.
    const hireManager = () => !this.office || this.office.manager ? [] : [v_flex().gap(6).p(10).rounded(8).bg(t.raised).border_1().border_color(t.border)
      .child(div().text_size(12).text_color(t.muted).child(this.office.managerPlatforms.length ? "No manager yet. Hire one; you then talk to it in its tab, in the space HQ." : "No manager yet, and the settings allow no platform as manager."))
      .child(h_flex().gap(6).flex_wrap().children(this.office.managerPlatforms.map((p, i) => button(`op-hire-${p.id}`, this.busy === "hire" ? "…" : p.label, i === 0, (_e, cx) => this.hire(p.id, cx)))))
      .when(this.failed?.id === "hire", (el) => el.child(div().text_size(11.5).text_color(t.blocked ?? t.accent).child(this.failed.message)))];

    // ---- settings -----------------------------------------------------------
    const chip = (id, text, on, action) => h_flex().id(id).h(20).px(7).flex_none().items_center().rounded(10)
      .border_1().border_color(on ? t.accent : t.border).bg(on ? t.accent : t.background)
      .text_color(on ? t.accent_foreground : t.dim).text_size(10.5).cursor_pointer()
      .hover((s) => s.opacity(0.85)).on_click(action).child(text);
    const stepper = (id, label, value, step, min, max, patch) => h_flex().gap(4).items_center().flex_none()
      .child(div().text_size(11).text_color(t.muted).child(label))
      .child(chip(`${id}-less`, "−", false, (_e, cx) => { if (value - step >= min) this.change(patch(value - step), cx); }))
      .child(div().min_w(18).text_size(11.5).text_color(t.foreground).child(String(value)))
      .child(chip(`${id}-more`, "+", false, (_e, cx) => { if (value + step <= max) this.change(patch(value + step), cx); }));
    const account = (p) => p.unsupported ? "no office tools in a terminal yet"
      : !p.account ? "" : p.account.state === "in" ? `signed in${p.account.plan ? ` · ${p.account.plan}` : ""}`
      : p.account.state === "out" ? `signed out · ${p.signIn}` : p.account.state === "missing" ? "not installed" : (p.account.detail ?? "");
    const platformRow = (p) => {
      const s = this.settings.settings.platforms[p.id];
      return v_flex().gap(5).p(8).rounded(8).bg(t.raised).border_1().border_color(t.border).opacity(s.enabled && !p.unsupported ? 1 : 0.6)
        .child(h_flex().gap(8).items_center()
          .child(chip(`op-set-${p.id}-enabled`, s.enabled ? "on" : "off", s.enabled, (_e, cx) => this.change({ platforms: { [p.id]: { enabled: !s.enabled } } }, cx)))
          .child(div().flex_none().text_size(12.5).font_medium().child(p.label))
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(account(p))))
        .child(h_flex().gap(5).flex_wrap().items_center()
          .children(ROLES.map((role) => chip(`op-set-${p.id}-${role}`, role, s[role], (_e, cx) => this.change({ platforms: { [p.id]: { [role]: !s[role] } } }, cx))))
          .child(stepper(`op-set-${p.id}-max`, "at once", s.maxConcurrent, 1, 1, 32, (v) => ({ platforms: { [p.id]: { maxConcurrent: v } } }))))
        .child(Input.new(this.models[p.id]).h(24).px(8).rounded(6).border_1().border_color(t.input).bg(t.background).text_size(11.5).text_color(t.foreground));
    };
    const settings = () => {
      if (!this.settings) return [div().px(4).text_size(11.5).text_color(t.dim).child(this.settingsError ?? "asking the hub…")];
      const s = this.settings.settings;
      return [
        ...this.settings.platforms.map(platformRow),
        v_flex().gap(6).p(8).rounded(8).bg(t.raised).border_1().border_color(t.border)
          .child(div().text_size(12.5).font_medium().child("The office"))
          .child(h_flex().gap(10).flex_wrap().items_center()
            .child(stepper("op-set-max", "workers at once", s.maxConcurrent, 1, 1, 32, (v) => ({ maxConcurrent: v })))
            .child(stepper("op-set-timeout", "task limit, min (0: none)", s.taskTimeoutMin, 15, 0, 1440, (v) => ({ taskTimeoutMin: v })))
            .child(stepper("op-set-waiting", "tell me after waiting, min", s.waitingAlertMin, 1, 0, 1440, (v) => ({ waitingAlertMin: v }))))
          .child(h_flex().gap(6).items_center()
            .child(chip("op-set-independent", s.independentChecks ? "on" : "off", s.independentChecks, (_e, cx) => this.change({ independentChecks: !s.independentChecks }, cx)))
            .child(div().flex_1().text_size(11).text_color(t.muted).child("a check is never given to someone who wrote the work"))),
        ...(this.settingsError ? [div().px(4).text_size(11.5).text_color(t.blocked ?? t.accent).child(this.settingsError)] : []),
      ];
    };

    return v_flex().id("openplan").size_full().bg(t.surface).text_color(t.foreground)
      .child(h_flex().flex_none().h(30).px(12).gap(8).items_center()
        .child(div().text_size(12).font_semibold().child("Openplan"))
        .child(div().flex_1().truncate().text_size(11.5).text_color(n ? t.accent : t.dim)
          .child(this.error ?? (n ? `${n} waiting for you` : "nothing waits for you")))
        .child(chip("op-settings", this.showSettings ? "needs" : "settings", this.showSettings, (_e, cx) => {
          this.showSettings = !this.showSettings;
          if (this.showSettings) this.loadSettings(cx);
          cx.notify();
        })))
      .child(v_flex().id("openplan-list").flex_1().min_h(0).overflow_y_scroll().px(8).pb(8).gap(6)
        .children(this.showSettings ? settings() : [...hireManager(), ...this.needs.map(row)]));
  }
}
