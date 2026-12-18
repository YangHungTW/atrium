// Atrium in the Herdr app: what the office needs from you. A plan to approve, a finished
// plan to land, a worker's question: each is a row; open it to read it and answer with a
// button or in your own words (a reason, "gate: <command>", a reply). An agent stuck at a
// question in its own terminal is listed too. The gear opens the office's settings: which
// CLI may be manager, worker or checker, on which model, and how much may run at once. They
// hold from the hub's next decision; nothing needs a restart. Offices are made there too: each
// has its own manager and projects, and with more than one, every row says whose it is and
// the list can be narrowed to one office.
//
// It asks the Atrium hub on this computer (props.hub, default http://127.0.0.1:4800) every
// few seconds and posts your answers back. "review" on a finished plan opens the hub's review
// page for it in your browser. Nothing else: no programs, no other hosts.
//
// On this Mac too, deciding now takes a browser signed in to the office (so that a program running
// here cannot press for the user), and this panel has no sign-in and keeps none. Once the hub refuses
// it so (401, why "here"), it sends nothing more: each button that would decide becomes "decide on
// the office page", which opens that page in the browser, with why beside it. Reading goes on.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, theme, notify, checking } from "herdr";

const EVERY = 3000;
/**
 * What a card says, for the panel: a request from another office (`body`) whole, with the card's own
 * words around it, up to BODY_MAX characters; past that, cut here and said where all of it is. Any
 * other card's text as the hub gives it. Only shown: nothing here answers or sends.
 */
const BODY_MAX = 12000;
function cardText(need) {
  if (typeof need.body !== "string") return { text: need.text, cut: false };
  const cut = need.body.length > BODY_MAX;
  const body = cut ? `${need.body.slice(0, BODY_MAX)}\n… (cut here: ${need.body.length - BODY_MAX} more characters; the whole request is on the office page, press "open in browser")` : need.body;
  return { text: [need.around?.[0], "", body, "", need.around?.[1]].filter((x) => x !== undefined && x !== null).join("\n").trim(), cut };
}

/** Whether the hub refused because what decides needs a browser signed in on this Mac: not tried again, nothing kept. */
function signInHere(status, answer) { return status === 401 && answer?.why === "here"; }
const HERE_WHY = "On this Mac too, deciding needs a browser signed in to the office, so that a program running here cannot press for you. This panel has no sign-in: decide it on the office page.";
/** The office page in the browser: `office` for what waits for you, `settings` for the settings. */
/** The panel has no sign-in: refused for that, it says where to look instead of showing that nothing waits. */
const SIGNED_IN_ONLY = "The office is read signed in only: open it in this Mac's browser.";
const read = async (url) => {
  const r = await fetch(url);
  if (r.status === 401) throw new Error(SIGNED_IN_ONLY);
  return r.json();
};
/** The office page, at one of its tabs: "needs" (what waits), "set" (the settings, the offices, hiring). */
const officePage = (hub, tab) => `${hub}/app#${tab}`;

const KIND = { plan: "PLAN", land: "LAND", question: "ASKS", waiting: "WAITS", stuck: "STUCK", pr: "PR", setup: "SET UP", referral: "PASS ON", refused: "REFUSED", held: "HELD" };
const PLATFORMS = ["claude", "codex", "agy", "pi"];
const ROLES = ["manager", "worker", "checker"];

export default class Atrium extends View {
  init(_props, cx) {
    this.hub = String(props()?.hub ?? "http://127.0.0.1:4800").replace(/\/+$/, "");
    this.needs = [];
    this.office = null; // { manager, offices, managerPlatforms } once the hub has answered
    this.only = null; // the office the list is narrowed to, by name
    this.officeInputs = {}; // per office id: the box its projects are typed in
    this.routines = null; // what the hub does every day, once asked for
    this.newRoutine = InputState.new({ value: "", placeholder: "every day: 03:00 what the manager is to do; Enter to add" });
    this.newRoutine.on("submit", (_e, cx) => {
      const m = /^(\d{1,2}:\d{2})\s+(.+)$/s.exec(this.newRoutine.value().trim());
      if (!m) { this.settingsError = "a routine is a time and what to do, like: 03:00 run the tests in every project and plan fixes for what fails"; cx.notify(); return; }
      this.saveRoutine({ at: m[1], text: m[2], office: this.only ?? "" }, cx, () => this.newRoutine.set_value(""));
    });
    this.newOffice = InputState.new({ value: "", placeholder: "new office: its name, Enter to make it" });
    this.newOffice.on("submit", (_e, cx) => { const name = this.newOffice.value().trim(); if (name) this.saveOffice({ name }, cx, () => this.newOffice.set_value("")); });
    this.known = null; // ids seen so far; null before the first answer from the hub
    this.open = null;
    this.error = null;
    this.busy = null;
    this.failed = null; // { id, message }: an answer the hub refused
    this.here = false; // the hub refused a decision from here: decided on the office page from then on (see signInHere)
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
        const j = await read(`${this.hub}/api/needs`);
        needs = j.needs ?? [];
        office = j.office ?? null;
      } catch (e) {
        needs = [];
        error = e?.message === SIGNED_IN_ONLY ? SIGNED_IN_ONLY : `No Atrium hub at ${this.hub}`;
      }
      const before = JSON.stringify([this.needs, this.error, this.office]);
      if (!error) {
        // Tell the user once about each new thing, but not about what already waited at start.
        if (this.known) for (const n of needs) if (!this.known.has(n.id)) notify({ title: "Atrium needs you", body: n.title, level: "warning" });
        this.known = new Set(needs.map((n) => n.id));
      }
      this.needs = needs;
      this.office = office;
      this.takeOffices();
      this.error = error;
      if (this.open && !needs.some((n) => n.id === this.open)) this.close();
      if (JSON.stringify([needs, error, office]) !== before) cx.notify();
    });
  }

  loadSettings(cx) {
    cx.spawn(async (cx) => {
      try {
        this.take(await read(`${this.hub}/api/settings`));
      } catch (e) {
        this.settingsError = `the hub did not answer: ${e?.message ?? e}`;
      }
      cx.notify();
    });
  }

  /** A box per office for its projects; it follows the hub unless it is being typed in. */
  takeOffices() {
    const offices = this.office?.offices ?? [];
    if (this.only && !offices.some((o) => o.name === this.only)) this.only = null;
    for (const o of offices) {
      if (o.id === "main") continue;
      const shown = o.projects.map((q) => q.split("/").pop()).join(", ");
      let box = this.officeInputs[o.id];
      if (!box) {
        box = this.officeInputs[o.id] = { input: InputState.new({ value: shown, placeholder: "its projects: names, separated by commas; Enter to save" }), shown, paths: o.projects };
        const id = o.id;
        box.input.on("submit", (_e, cx) => {
          const b = this.officeInputs[id];
          // A name that was already there keeps its path; a new one is looked up by the hub.
          const projects = b.input.value().split(",").map((x) => x.trim()).filter(Boolean).map((x) => b.paths.find((q) => q.split("/").pop() === x) ?? x);
          this.saveOffice({ id, projects }, cx);
        });
      } else if (shown !== box.shown) { box.input.set_value(shown); box.shown = shown; }
      box.paths = o.projects;
    }
  }

  /** Make or change a routine, or (remove: true) drop it; with no body, ask what there is. */
  saveRoutine(body, cx, then) {
    if (body && this.here) return;
    cx.spawn(async (cx) => {
      try {
        const r = body
          ? await fetch(`${this.hub}/api/routines${body.remove ? "/remove" : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
          : await fetch(`${this.hub}/api/routines`);
        const j = await r.json();
        if (signInHere(r.status, j)) this.toOfficePage();
        else if (j.error) this.settingsError = j.error;
        else { this.settingsError = null; this.routines = j.routines; then?.(); }
      } catch (e) {
        this.settingsError = `the hub did not answer: ${e?.message ?? e}`;
      }
      cx.notify();
    });
  }

  /** Make or change an office, or (remove: true) close it. */
  saveOffice(body, cx, then) {
    if (this.here) return;
    cx.spawn(async (cx) => {
      try {
        const r = await fetch(`${this.hub}/api/offices${body.remove ? "/remove" : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        const j = await r.json();
        if (signInHere(r.status, j)) this.toOfficePage();
        else if (j.error) this.settingsError = j.error;
        else { this.settingsError = null; this.office = j; this.takeOffices(); then?.(); }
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
    if (this.here) return;
    cx.spawn(async (cx) => {
      try {
        const r = await fetch(`${this.hub}/api/settings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
        const j = await r.json();
        if (signInHere(r.status, j)) this.toOfficePage();
        else this.take(j);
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
  hire(platform, office, cx) {
    if (this.busy || this.here) return;
    this.busy = "hire";
    this.failed = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await fetch(`${this.hub}/api/hire`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ platform, role: "manager", office }) });
        const j = await r.json();
        if (signInHere(r.status, j)) this.toOfficePage();
        else if (j.error) this.failed = { id: "hire", message: j.error };
      } catch (e) {
        this.failed = { id: "hire", message: `the hub did not answer: ${e?.message ?? e}` };
      }
      this.busy = null;
      cx.notify();
      this.refresh(cx);
    });
  }

  post(what, body, id, cx) {
    if (this.busy || this.here) return;
    this.busy = id;
    this.failed = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await fetch(`${this.hub}/api/needs/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        const j = await r.json();
        if (signInHere(r.status, j)) this.toOfficePage();
        else if (j.error) this.failed = { id, message: j.error };
      } catch (e) {
        this.failed = { id, message: `the hub did not answer: ${e?.message ?? e}` };
      }
      this.busy = null;
      cx.notify();
      this.refresh(cx);
    });
  }

  /** Refused for want of a browser signed in on this Mac: from now on, what decides is done on the office page. */
  toOfficePage() {
    this.here = true;
    this.failed = null;
    this.settingsError = null;
  }

  render() {
    const t = theme();
    const offices = this.office?.offices ?? [];
    const many = offices.length > 1;
    const shown = many && this.only ? this.needs.filter((x) => x.office === this.only) : this.needs;
    const n = this.needs.length;
    const button = (id, text, primary, action) => h_flex().id(id).h(26).px(10).flex_none().items_center().rounded(6)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.85)).on_click(action).child(text);
    // In place of what would decide, once the hub asked for a browser signed in on this Mac: the office page, and why.
    const elsewhere = (id, where) => v_flex().gap(4)
      .child(div().text_size(11).text_color(t.muted).child(HERE_WHY))
      .child(h_flex().child(button(id, "decide on the office page", true, (_e, cx) => cx.open_url(officePage(this.hub, where)))));

    const detail = (need) => v_flex().gap(8).px(10).pb(10)
      .child(v_flex().id(`op-text-${need.id}`).max_h(need.body ? 320 : 180).overflow_y_scroll().p(8).rounded(6).bg(t.background).text_size(11.5).text_color(t.muted)
        .children(cardText(need).text.split("\n").map((line) => div().min_h(15).child(line))))
      // A request from another office is read whole on the office page too (folded there, with "Show the whole request").
      .when(Boolean(need.body), (el) => el.child(h_flex().gap(6).items_center()
        .child(div().text_size(11).text_color(t.dim).child(cardText(need).cut ? "Cut short here: read all of it on the office page." : "Also on the office page, with its lists as lists."))
        .child(button(`op-${need.id}-open`, "open in browser", false, (_e, cx) => cx.open_url(officePage(this.hub, "needs"))))))
      .when(this.here, (el) => el.child(elsewhere(`op-${need.id}-office`, "needs"))
        .when(Boolean(need.review), (el) => el.child(h_flex().child(button(`op-${need.id}-review`, "review", false, (_e, cx) => cx.open_url(`${this.hub}${need.review}`))))))
      .when(!this.here, (el) => el.child(h_flex().gap(6).flex_wrap().items_center()
        .children(need.options.map((o, i) => button(`op-${need.id}-${o}`, this.busy === need.id ? "…" : o, i === 0, (_e, cx) => {
          // "reject" alone says nothing to the manager: it needs the reason typed below.
          if (o === "reject" && !this.text.trim()) { this.failed = { id: need.id, message: "say why below, then press Enter" }; this.input.focus(); cx.notify(); }
          else this.answer(need.id, o === "reject" ? this.text.trim() : o, cx);
        })))
        .when(Boolean(need.review), (el) => el.child(button(`op-${need.id}-review`, "review", false, (_e, cx) => cx.open_url(`${this.hub}${need.review}`))))
        .when(need.kind === "land", (el) => el.child(button(`op-${need.id}-dismiss`, "leave on branch", false, (_e, cx) => this.post("dismiss", { id: need.id }, need.id, cx)))))
      .child(Input.new(this.input).h(28).px(8).rounded(6).border_1().border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground)))
      .when(this.failed?.id === need.id, (el) => el.child(div().text_size(11.5).text_color(t.blocked ?? t.accent).child(this.failed.message)));

    const row = (need) => v_flex().rounded(8).bg(t.raised).border_1().border_color(this.open === need.id ? t.accent : t.border)
      .child(h_flex().id(`op-row-${need.id}`).gap(8).px(10).h(30).items_center().cursor_pointer()
        .hover((s) => s.opacity(0.85)).on_click((_e, cx) => this.toggle(need.id, cx))
        .child(div().flex_none().px(5).rounded(4).bg(t.accent).text_color(t.accent_foreground).text_size(9.5).font_semibold().child(KIND[need.kind] ?? "?"))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(need.title.replace(/^(Approve|Land) plan: /, "")))
        .when(many && !this.only, (el) => el.child(div().flex_none().max_w(90).truncate().text_size(10.5).text_color(t.dim).child(need.office ?? ""))))
      .when(this.open === need.id, (el) => el.child(detail(need)));

    // An office without a manager has nobody to talk to: offer to hire one, on a platform the settings allow.
    const where = (o) => (o.id === "main" ? "HQ" : `HQ ${o.name}`);
    const hireManager = () => offices.filter((o) => !o.manager && (!this.only || o.name === this.only)).map((o) => v_flex().gap(6).p(10).rounded(8).bg(t.raised).border_1().border_color(t.border)
      .child(div().text_size(12).text_color(t.muted).child(this.office.managerPlatforms.length
        ? `${many ? `${o.name} has no manager yet` : "No manager yet"}. Hire one; you then talk to it in its tab, in the space ${where(o)}.`
        : `${many ? `${o.name} has no manager yet` : "No manager yet"}, and the settings allow no platform as manager.`))
      .child(this.here ? elsewhere(`op-hire-${o.id}-office`, "set")
        : h_flex().gap(6).flex_wrap().children(this.office.managerPlatforms.map((p, i) => button(`op-hire-${o.id}-${p.id}`, this.busy === "hire" ? "…" : p.label, i === 0, (_e, cx) => this.hire(p.id, o.id, cx)))))
      .when(this.failed?.id === "hire", (el) => el.child(div().text_size(11.5).text_color(t.blocked ?? t.accent).child(this.failed.message))));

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
    const officeRow = (o) => {
      const main = o.id === "main", at = o.maxConcurrent ?? 0;
      return v_flex().gap(5).p(8).rounded(8).bg(t.raised).border_1().border_color(t.border)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_none().text_size(12.5).font_medium().child(o.name))
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(`${o.manager ? `manager ${o.manager}` : "no manager"} · ${o.workers} worker${o.workers === 1 ? "" : "s"}`))
          .when(!main, (el) => el.child(chip(`op-office-${o.id}-close`, "close", false, (_e, cx) => this.saveOffice({ id: o.id, remove: true }, cx)))))
        .child(main
          ? div().text_size(11).text_color(t.muted).child("every project no other office was given")
          : Input.new(this.officeInputs[o.id].input).h(24).px(8).rounded(6).border_1().border_color(t.input).bg(t.background).text_size(11.5).text_color(t.foreground))
        .child(h_flex().gap(4).items_center()
          .child(div().text_size(11).text_color(t.muted).child("its workers at once (0: no limit of its own)"))
          .child(chip(`op-office-${o.id}-less`, "−", false, (_e, cx) => { if (at > 0) this.saveOffice({ id: o.id, maxConcurrent: at - 1 }, cx); }))
          .child(div().min_w(18).text_size(11.5).text_color(t.foreground).child(String(at)))
          .child(chip(`op-office-${o.id}-more`, "+", false, (_e, cx) => { if (at < 32) this.saveOffice({ id: o.id, maxConcurrent: at + 1 }, cx); })));
    };
    const settings = () => {
      if (!this.settings) return [div().px(4).text_size(11.5).text_color(t.dim).child(this.settingsError ?? "asking the hub…")];
      const s = this.settings.settings;
      return [
        ...(this.here ? [v_flex().p(8).rounded(8).bg(t.raised).border_1().border_color(t.border).child(elsewhere("op-settings-office", "set"))] : []),
        ...this.settings.platforms.map(platformRow),
        v_flex().gap(6).p(8).rounded(8).bg(t.raised).border_1().border_color(t.border)
          .child(div().text_size(12.5).font_medium().child("Everyone together"))
          .child(h_flex().gap(10).flex_wrap().items_center()
            .child(stepper("op-set-max", "workers at once", s.maxConcurrent, 1, 1, 32, (v) => ({ maxConcurrent: v })))
            .child(stepper("op-set-timeout", "task limit, min (0: none)", s.taskTimeoutMin, 15, 0, 1440, (v) => ({ taskTimeoutMin: v })))
            .child(stepper("op-set-waiting", "tell me after waiting, min", s.waitingAlertMin, 1, 0, 1440, (v) => ({ waitingAlertMin: v }))))
          .child(h_flex().gap(6).items_center()
            .child(chip("op-set-independent", s.independentChecks ? "on" : "off", s.independentChecks, (_e, cx) => this.change({ independentChecks: !s.independentChecks }, cx)))
            .child(div().flex_1().text_size(11).text_color(t.muted).child("a check is never given to someone who wrote the work"))),
        div().px(4).pt(4).text_size(11).text_color(t.dim).child("Offices: each has its own manager and its own projects"),
        ...offices.filter((o) => o.id === "main" || this.officeInputs[o.id]).map(officeRow),
        Input.new(this.newOffice).h(26).px(8).rounded(6).border_1().border_color(t.input).bg(t.background).text_size(11.5).text_color(t.foreground),
        div().px(4).pt(4).text_size(11).text_color(t.dim).child(`Every day: an instruction a manager is given at a time${many && this.only ? ` (new ones go to ${this.only})` : ""}`),
        ...(this.routines ?? []).map((r) => h_flex().gap(6).p(8).items_center().rounded(8).bg(t.raised).border_1().border_color(t.border).opacity(r.enabled ? 1 : 0.6)
          .child(chip(`op-routine-${r.id}-on`, r.enabled ? "on" : "off", r.enabled, (_e, cx) => this.saveRoutine({ id: r.id, enabled: !r.enabled }, cx)))
          .child(div().flex_none().text_size(11.5).font_medium().child(r.when ?? r.at))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(`${many ? `${r.office}: ` : ""}${r.text}`))
          .child(chip(`op-routine-${r.id}-drop`, "drop", false, (_e, cx) => this.saveRoutine({ id: r.id, remove: true }, cx)))),
        Input.new(this.newRoutine).h(26).px(8).rounded(6).border_1().border_color(t.input).bg(t.background).text_size(11.5).text_color(t.foreground),
        ...(this.settingsError ? [div().px(4).text_size(11.5).text_color(t.blocked ?? t.accent).child(this.settingsError)] : []),
      ];
    };

    return v_flex().id("atrium").size_full().bg(t.surface).text_color(t.foreground)
      .child(h_flex().flex_none().h(30).px(12).gap(8).items_center()
        .child(div().text_size(12).font_semibold().child("Atrium"))
        .child(div().flex_1().truncate().text_size(11.5).text_color(n ? t.accent : t.dim)
          .child(this.error ?? (n ? `${n} waiting for you` : "nothing waits for you")))
        .child(chip("op-settings", this.showSettings ? "needs" : "settings", this.showSettings, (_e, cx) => {
          this.showSettings = !this.showSettings;
          if (this.showSettings) { this.loadSettings(cx); this.saveRoutine(null, cx); }
          cx.notify();
        })))
      .child(v_flex().id("atrium-list").flex_1().min_h(0).overflow_y_scroll().px(8).pb(8).gap(6)
        .children(this.showSettings ? settings() : [
          // With several offices: all of them, or one.
          ...(many ? [h_flex().gap(5).flex_wrap().children([
            chip("op-only-all", `all ${n}`, !this.only, (_e, cx) => { this.only = null; cx.notify(); }),
            ...offices.map((o) => chip(`op-only-${o.id}`, `${o.name} ${this.needs.filter((x) => x.office === o.name).length}`, this.only === o.name, (_e, cx) => { this.only = this.only === o.name ? null : o.name; cx.notify(); })),
          ])] : []),
          ...hireManager(), ...shown.map(row),
        ]));
  }
}
