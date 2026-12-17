// /app's offices, in the focus area: opened, given projects, told what they are for, their duties
// (a duty: a lasting task held by one agent), who is there, and closed; and who is at the front desk.
import { h } from "./dom.js";
import { tr } from "./i18n.js";
import { st, note, bad, line, part, field, focusKit, loading } from "./focus.js";
import { projectSources } from "./projects.js";

// ---- what is said, without the page ----
/** What an office is: settled when it is made. */
export const kindOf = (o) => (o.id === "main" ? "main" : o.group ? "group" : o.standing ? "duty" : "projects");
export const KIND = { main: "Main", projects: "專案 office", duty: "職務", group: "職務 office" };
const within = (path, around) => path === around || path.startsWith(`${around}/`);

/**
 * The projects an office can be given: each with whether it is there (`mine`), in a folder that
 * is (`inside`), or another office's (`owner`). Those it has that the hub no longer finds are listed too.
 */
export function projectRows(projects, offices, id) {
  const me = offices.find((o) => o.id === id), own = me?.projects ?? [], known = new Set(projects.map((p) => p.path));
  return [...own.filter((q) => !known.has(q)).map((q) => ({ name: q, path: q })), ...projects].map((p) => ({
    name: p.name, path: p.path, git: p.git ?? null, mine: own.includes(p.path),
    inside: own.find((q) => q !== p.path && within(p.path, q)) ?? null,
    owner: offices.find((o) => o.id !== id && o.projects.some((q) => within(p.path, q) || within(q, p.path)))?.name ?? null,
  }));
}

/** Why an office cannot be closed yet; null when it can. The hub refuses these too. */
export function keepsOpen(o, offices, people) {
  const kids = offices.filter((x) => x.within === o.id);
  if (people.length) return `${people.map((e) => e.name).join("、")} 還在這裡，先讓他們離開。`;
  if (kids.length) return `這裡還有職務：${kids.map((k) => k.name).join("、")}。先刪除，或移到別的地方。`;
  return null;
}

/** The platforms whose agents the hub cannot start in a sandbox, as the page names them. */
const SANDBOX_NOT = { codex: "Codex", pi: "Pi", agy: "Antigravity" };

/** The most a name and a goal hold: the hub's own limits. */
const NAME_MAX = 40, GOAL_MAX = 2000;
const lines = (text) => text.split("\n").map((x) => x.trim()).filter(Boolean);

export function officesUi(page) {
  const { S, C, render, api, busyDo, confirmIn, askIn, loadSettings, closeFocus, openConn, openMemory, openRoutine, openNewRoutine, sw, stepper, models: M } = page;
  const { btn, head, body, open, act } = focusKit(page);
  /** What was typed and not saved, by box. */
  const D = new Map();

  const all = () => C.office?.offices ?? [];
  const peopleOf = (id) => (S.state?.employees ?? []).filter((e) => e.role !== "desk" && (e.officeId ?? "main") === id);
  const routinesOf = (id) => (C.routines?.routines ?? []).filter((r) => (r.officeId ?? "main") === id);
  /** `src`: which way its projects come from is shown first (現有資料夾, GitHub, 建立新專案). */
  const openOffice = (id, src) => open({ kind: "office", id, clash: null, ...(src ? { src } : {}) }, ["office", "projects", "conns", "routines", "settings", "models"], ["office", "projects"]);
  const openNewOffice = (make = "projects", home = "") => open({ kind: "newoffice", make, home }, ["office", "projects"], ["office", "projects"]);
  /** What other views know the offices by is read again once one changed. */
  const changed = async (sent, said, f, path = "/api/offices") => { const r = await act(path, sent, said, f); if (r) void loadSettings("conns"); return r; };
  const P = projectSources(page, { btn, D, changed, openOffice });

  // ---- a new one ----
  function viewNew(f) {
    if (!C.office) return [head("新增 office"), body(f, loading())];
    const homes = all().filter((o) => o.group), duty = f.make === "duty";
    const kind = h("select", { "aria-label": "哪一種", disabled: !!S.busy, onchange: () => { f.make = kind.value; f.note = null; kind.blur(); render(); } },
      ["projects", "duty", "group"].map((k) => h("option", { value: k, selected: k === f.make }, KIND[k])));
    const home = duty && homes.length ? h("select", { "aria-label": "放在哪裡", onchange: () => { f.home = home.value; } }, [["", "獨立一間"], ...homes.map((o) => [o.id, `放在 ${o.name}`])].map(([v, l]) => h("option", { value: v, selected: v === f.home }, l))) : null;
    const name = field(D, "new:name", { placeholder: duty ? "名稱，例如：信件" : "名稱，例如：交易", "aria-label": "名稱", maxlength: String(NAME_MAX) });
    const goal = field(D, "new:goal", { rows: "5", maxlength: String(GOAL_MAX), placeholder: duty ? "目標：要為你達成什麼結果，不是雜務清單" : "目標（可以之後再寫）", "aria-label": "目標" }, "textarea");
    const make = async () => {
      const n = name.value.trim(), g = goal.value.trim();
      if (!n) { f.note = tr("Give the office a name."); return render(); }
      if (duty && !g) { f.note = "職務要有目標：它要為你達成什麼。"; return render(); }
      const before = new Set(all().map((o) => o.id));
      const given = f.make === "projects" ? f.pick ?? [] : [];
      const r = await changed({ name: n, goal: g || undefined, standing: duty, group: f.make === "group", ...(duty && f.home ? { within: f.home } : {}), ...(given.length ? { projects: given } : {}) }, `${n} 開好了`, f);
      if (!r) return;
      D.delete("new:name"); D.delete("new:goal");
      const made = r.offices.find((o) => !before.has(o.id));
      // Opened where its projects are to come from: GitHub or a new one is done there, now that it is.
      if (made && S.focus === f) openOffice(made.id, f.make === "projects" ? f.src : undefined);
    };
    return [head("新增 office"), body(f, h("div", { class: "conn" }, line(kind, home),
      note({ projects: "有自己的主管和一組專案。", duty: "長期要做、但不屬於專案的事，例如看信、看新聞。由一個 agent 負責，有事才找人來，做完就離開。", group: "把相關的職務放在一起，例如信件和訊息。它自己沒有專案，裡面每個職務各由一個 agent 負責。" }[f.make]),
      line(name), goal, f.make === "projects" ? (C.projects ? P.pickNew(f, projectRows(C.projects.projects, all(), null)) : note("讀取專案中…")) : null,
      line(btn("開 office", make, "primary"))))];
  }

  // ---- one office ----
  /**
   * Its name, its goal and what it may use. An agent, or the user on another device, may have
   * changed them meanwhile: they are read again first, and what is new there is shown, not written over.
   */
  function words(f, o) {
    const kind = kindOf(o), k = (x) => `office:${o.id}:${x}`, from = (x) => `${k(x)}:from`;
    const read = (x) => ({ name: (q) => q.name, goal: (q) => q.goal ?? "", allow: (q) => (q.allow ?? []).join("\n") })[x];
    const LABEL = { name: "名稱", goal: kind === "group" ? tr("For everyone here") : "目標", allow: tr("May use without asking") };
    const boxes = {
      name: field(D, k("name"), { "aria-label": LABEL.name, maxlength: String(NAME_MAX) }, "input", o.name),
      goal: field(D, k("goal"), { rows: "5", "aria-label": LABEL.goal, maxlength: String(GOAL_MAX) }, "textarea", o.goal ?? ""),
      ...(kind === "duty" ? { allow: field(D, k("allow"), { rows: "5", "aria-label": LABEL.allow }, "textarea", read("allow")(o)) } : {}),
    };
    const forget = () => { for (const x of Object.keys(boxes)) { D.delete(k(x)); D.delete(from(x)); } f.clash = null; };
    const edited = () => Object.keys(boxes).filter((x) => boxes[x].value.trim() !== read(x)(o));
    const save = async (over = false) => {
      const mine = Object.fromEntries(edited().map((x) => [x, boxes[x].value.trim()])), started = Object.fromEntries(Object.keys(mine).map((x) => [x, D.get(from(x)) ?? read(x)(o)]));
      f.note = null;
      const fresh = await busyDo("focus", async () => { const r = await fetch("/api/needs"); if (!r.ok) throw new Error(`hub 回了 ${r.status}`); return (await r.json()).office; }, { keep: (r) => { C.office = r; }, fail: (m) => { f.note = tr(m); } });
      const there = fresh?.offices.find((x) => x.id === o.id);
      if (!there) return;
      const moved = Object.keys(mine).filter((x) => read(x)(there) !== (over && f.clash && x in f.clash ? f.clash[x] : started[x]) && read(x)(there) !== mine[x]);
      if (moved.length) { f.clash = Object.fromEntries(moved.map((x) => [x, read(x)(there)])); return render(); }
      const sent = { id: o.id, ...mine, ...("allow" in mine ? { allow: lines(mine.allow) } : {}) };
      if (await changed(sent, "存好了", f)) { forget(); render(); }
    };
    const saveBtn = btn(tr("Save"), () => save(), "primary"), undo = btn("還原", () => { forget(); render(); });
    const sync = () => { const n = edited().length; saveBtn.disabled = !!S.busy || !n || !!f.clash; undo.hidden = !n; };
    for (const [x, el] of Object.entries(boxes)) el.addEventListener("input", () => { if (!D.has(from(x))) D.set(from(x), read(x)(o)); sync(); });
    sync();
    return [
      f.clash ? part("你在改的時候，這裡變了", bad("下面是現在的內容。照你的存，會換掉它。"), Object.entries(f.clash).map(([x, v]) => [note(LABEL[x]), h("pre", {}, v || "（空的）")]),
        line(btn("照我的存", () => save(true), "danger"), btn("用現在的，丟掉我改的", () => { forget(); render(); }))) : null,
      part("名稱和目標", line(boxes.name),
        note({ group: "這裡的每個職務在自己的目標之前都會先讀到：你是誰、希望怎麼回報。", duty: "這個職務要為你達成什麼：寫結果，不是雜務清單。負責的人最先讀到這一段。", projects: "這間 office 是為了什麼，用你自己的話寫。它的主管會照著規劃。" }[kind]), boxes.goal,
        boxes.allow ? [h("h3", {}, LABEL.allow), note(tr("One per line, as Claude Code names tools: WebSearch, WebFetch, mcp__gmail-personal__gmail_search, Bash(curl -s http://127.0.0.1:3000/*). Everything else is refused, and its answer says what it could not do. Holds for whoever is hired next.")), boxes.allow,
          // What is written here and does nothing (the hub says which): why, beside the list.
          o.allowIdle?.length ? h("div", { class: "note", "data-allow-idle": o.id }, `${o.allowIdle.join("、")}：已限定寫入資料夾，${o.allowIdle.length > 1 ? "這幾條" : "這條"}不會生效。這個職務只能寫進自己的文件資料夾和職務資料夾。`) : null] : null,
        line(saveBtn, undo)),
    ];
  }
  /** Whether who holds this duty may read the user's Chrome: off unless turned on here, and only while the platform's setting lets Claude Code agents at all. */
  function browser(f, o) {
    const allowed = !!C.settings?.settings?.platforms?.claude?.chrome, put = (v) => changed({ id: o.id, chrome: v }, v ? "這個職務可以讀你的 Chrome 了，下次找來的人開始" : "關掉了，下次找來的人開始", f);
    return part("你的 Chrome", line(confirmIn(f, "chrome", "確定開放", () => put(true), "danger") ?? sw(!!o.chrome, (v) => (v ? askIn(f, "chrome") : put(false)), "讓這個職務讀我的 Chrome"), h("span", { class: "note" }, "讓這個職務讀我的 Chrome（以你的登入身分）")),
      f.sure === "chrome" ? bad("這個職務會讀到陌生人寫的內容。打開後，它能不經詢問就打開網頁、讀你登入中的網站。") : null,
      o.chrome && C.settings && !allowed ? note("設定裡的 Claude Code 還沒有開放讀 Chrome，所以目前沒有作用。") : null);
  }
  /**
   * A duty's commands (Bash, and what they start) in Claude Code's own sandbox: off unless turned
   * on here, with the hosts they may reach. Only who holds it on Claude Code is started so: for
   * another platform the switch cannot be turned on, and why is said beside it.
   */
  function sandbox(f, o) {
    const holder = peopleOf(o.id).find((e) => e.role === "manager"), platform = holder?.platform ?? o.lead?.platform ?? C.office.managerPlatforms[0]?.id;
    const other = platform && platform !== "claude" ? SANDBOX_NOT[platform] ?? platform : null;
    const k = `office:${o.id}:hosts`, was = (o.sandboxDomains ?? []).join("\n");
    // What the hub refused of this part is said here too, beside what was typed (the top of the view may be out of sight).
    const put = async (sent, said) => { if (!(await changed({ id: o.id, ...sent }, said, f))) { f.sandboxSaid = f.note; render(); return false; } return true; };
    // Turned off whoever holds it; turned on only for Claude Code.
    const turn = h("button", { class: "sw lg" + (o.sandbox ? " on" : ""), role: "switch", "aria-checked": String(!!o.sandbox), "aria-label": "讓這個職務的指令在沙箱裡跑", "data-sandbox": o.id, disabled: !!S.busy || (!!other && !o.sandbox),
      onclick: () => { hosts.blur(); return put({ sandbox: !o.sandbox }, o.sandbox ? "沙箱關了，下次找來的人開始" : "沙箱開了，下次找來的人開始"); } });
    const hosts = field(D, k, { rows: "3", "aria-label": "沙箱裡可以連的網域", "data-sandbox-hosts": o.id, placeholder: "一行一個，例如 news.example.com" }, "textarea", was);
    // The page is not drawn again while a box is typed in (a browser that leaves the cursor there when a button is pressed): let go of it first, so that what the hub answers is shown.
    const save = btn(tr("Save"), async () => { hosts.blur(); if (await put({ sandboxDomains: lines(hosts.value) }, "網域存好了，下次找來的人開始")) { D.delete(k); render(); } }, "primary tall");
    const sync = () => { save.disabled = !!S.busy || hosts.value.trim() === was; };
    hosts.addEventListener("input", sync);
    sync();
    return part("指令沙箱", line(turn, h("span", { class: "note" }, "讓這個職務的指令在沙箱裡跑")),
      note("打開後，這個職務用 Bash 跑的指令（python3、curl 這類）只能寫進它自己的文件資料夾和職務資料夾，只能連下面列出的網域；其他一律由系統擋下。搜尋、讀網頁和 office 的工具不受影響。"),
      other ? h("div", { class: "note bad", "data-sandbox-why": o.id }, `這個職務的負責人用的是 ${other}：沙箱只有 Claude Code 才有，所以不能打開。`) : null,
      h("h3", {}, "沙箱裡可以連的網域"), note("一行一個主機名稱，不能有萬用字元（*）或空白。留空就是指令完全不能連網。"), hosts,
      f.note && f.sandboxSaid === f.note ? h("div", { class: "note bad", "data-sandbox-said": o.id }, f.note) : null,
      line(save));
  }
  function projects(f, o) {
    if (!C.projects) return part("專案", note("讀取中…"));
    return P.pick(f, o, projectRows(C.projects.projects, all(), o.id));
  }
  /** Why an office cannot hand work on directly, and what would let it. */
  const TRUST_WHY = {
    post: "職務會讀信、LINE 或網頁，轉來的內容可能夾帶別人的指示，所以它的請求一律先變成卡片給你看。要把它的請求交給某個團隊，核准那張卡片。",
    group: "這是放職務的 office，自己不做事。裡面的職務各自列出，也一樣不能打開。",
    office: "這間 office 還沒有專案，不寫程式。先在上面給它專案，就能打開。",
  };
  /** For an office that cannot hand work on directly: why, in its own part. */
  function trustWhy(o) {
    const mine = C.settings?.trust?.offices.find((x) => x.id === o.id);
    return mine && TRUST_WHY[mine.why] ? part("直接交辦", h("div", { class: "note", "data-trust-why": o.id }, TRUST_WHY[mine.why])) : null;
  }
  function team(f, o) {
    const t = C.settings?.trust, mine = t?.offices.find((x) => x.id === o.id), ids = (t?.offices ?? []).filter((x) => x.trusted).map((x) => x.id);
    const trust = (on) => busyDo("focus", () => api("/api/settings", { officeTrust: on ? [...ids, o.id] : ids.filter((x) => x !== o.id) }), { keep: (r) => { C.settings = r; }, said: on ? "可以直接交辦了" : "改回先問你", fail: (m) => { f.note = tr(m); } });
    return part("怎麼做事", line(stepper(o.maxConcurrent || 0, 0, 32, (v) => changed({ id: o.id, maxConcurrent: v }, null, f), "同時工作的人數"), h("span", { class: "note" }, o.maxConcurrent ? "個 agent 同時工作" : "同時工作的人數：不另設上限")),
      mine?.trustable ? [line(sw(mine.trusted, trust, "直接交辦"), h("span", { class: "note" }, "和其他打開這項的 office 直接互相交辦，不用先問你")),
        note(`同一件事最多來回 ${t.perThread} 次、每小時最多 ${t.perHour} 次，超過就改成卡片先問你。合併、PR、往外送和刪除，仍然等你按。`),
        mine.trusted && ids.length === 1 ? note("目前只有這間打開，至少要兩間才有作用。") : null]
      : mine && TRUST_WHY[mine.why] ? h("div", { class: "note", "data-trust-why": o.id }, h("b", {}, "不能直接交辦："), TRUST_WHY[mine.why]) : null,
      t?.custom && mine?.trustable ? line(h("button", { class: "btn sm", disabled: !!S.busy, onclick: () => busyDo("focus", () => api("/api/settings", { officeTrust: null }), { keep: (r) => { C.settings = r; }, said: "回到預設值了", fail: (m) => { f.note = tr(m); } }) }, "回到預設值"),
        h("span", { class: "note" }, "所有 office 的「直接交辦」都改回原本的設定")) : null);
  }
  function people(f, o) {
    const here = peopleOf(o.id), kind = kindOf(o), lead = here.some((e) => e.role === "manager"), bare = kind === "projects" && !o.projects.length;
    const say = (path, sent, said) => busyDo("focus", () => api(path, sent), { said, fail: (m) => { f.note = tr(m); } }).then((r) => { if (r) void loadSettings("office"); });
    return part("在這裡的人", here.map((e) => [f.sure === `fire:${e.id}` ? bad(tr(`Let ${e.name} go? Its terminal ends; committed work stays on its branch.`)) : null,
        line(h("b", {}, e.name), h("span", { class: "note" }, e.role === "manager" ? (kind === "duty" ? "負責人" : "主管") : "做事的人"), confirmIn(f, `fire:${e.id}`, "確定讓他離開", () => say("/api/fire", { id: e.id }, `${e.name} 離開了`)) ?? btn("讓他離開", () => askIn(f, `fire:${e.id}`))), M.ofPerson(e, f)]),
      here.length ? null : note(bare ? "先給它專案，才能找主管。" : o.team || kind === "duty" ? "現在沒有人。有工作時會自動找人來。" : "現在沒有人。這間要你先找主管，才能接工作。"),
      lead || bare ? null : line(C.office.managerPlatforms.length ? [h("span", { class: "note" }, kind === "duty" ? "現在就找負責人：" : "現在就找主管："), C.office.managerPlatforms.map((p) => btn(p.label, () => say("/api/hire", { platform: p.id, role: "manager", office: o.id }, "找到人了，正在 Mac 的 terminal 裡啟動")))] : note("沒有平台可以當主管，到設定的「AI 平台」打開一個。")));
  }
  /** Whom the next ones are to be: a platform and its model for each place here. */
  function places(f, o) {
    const set = (sent, said) => changed(sent, said, f), duty = kindOf(o) === "duty";
    return part("用哪個模型", M.ofPlace(o, "lead", duty ? "負責人" : "主管", set), duty ? null : M.ofPlace(o, "staff", "做事的人", set),
      note("同一個平台的人在這裡時，會做完手上的工作再換過去；換平台要等下一位。"));
  }
  function dutiesOf(o) {
    const kids = all().filter((x) => x.within === o.id);
    return part("職務", kids.map((k) => line(h("b", {}, k.name), h("span", { class: "note" }, (k.goal ?? "").split("\n")[0].slice(0, 60)), btn("管理", () => openOffice(k.id)))),
      kids.length ? null : note("還沒有職務。"), line(btn("新增職務", () => openNewOffice("duty", o.id), "primary")));
  }
  function has(o) {
    const conns = (C.conns?.connections ?? []).filter((c) => !c.disconnected && (c.everyone || (c.offices ?? []).includes(o.id))), runs = routinesOf(o.id);
    return part("它有的東西", line(h("span", { class: "note" }, "記憶"), btn("打開", () => openMemory(o.id))),
      line(h("span", { class: "note" }, "例行工作"), runs.map((r) => btn(r.name || r.text.split("\n")[0].slice(0, 20), () => openRoutine(r.id))), btn("新增", () => openNewRoutine(o.id))),
      line(h("span", { class: "note" }, "連線"), conns.length ? conns.map((c) => btn(c.name, () => openConn(c.id))) : note("還沒有，到設定的「連線」開給它。")));
  }
  function closing(f, o) {
    const why = keepsOpen(o, all(), peopleOf(o.id)), runs = routinesOf(o.id), duty = kindOf(o) === "duty";
    const close = async () => {
      if (!(await changed({ id: o.id }, `${o.name} 刪除了`, f, "/api/offices/remove"))) return void document.querySelector("#focusbody .planview")?.scrollTo({ top: 0 }); // why not stands at the top
      for (const k of ["memory", "routines", "settings"]) void loadSettings(k);
      if (S.focus === f) closeFocus();
    };
    return part("刪除", why ? note(why) : null, f.sure === "close" ? bad([
      duty ? `刪除職務 ${o.name}？它的目標、可用的工具和學到的東西都會刪除，之後這件事就沒有人做了。` : `刪除 ${o.name}？${kindOf(o) === "projects" ? "專案的檔案不會動，之後有需要會再開新的 office；" : ""}它的目標和記憶會刪除。`,
      runs.length ? tr(`Its routines are deleted with it and will no longer run: ${runs.map((r) => r.name || r.when).join("、")}.`) : "", tr("This cannot be undone.")].join("")) : null,
      line((why ? null : confirmIn(f, "close", "確定刪除", close)) ?? btn(duty ? "刪除職務" : "刪除 office", () => askIn(f, "close"), "danger", !!why)));
  }
  /** From the top of the view to the part that deletes it: asked at once, or why it cannot be yet. */
  function toDelete(f, o) {
    if (!keepsOpen(o, all(), peopleOf(o.id))) askIn(f, "close");
    document.querySelector("#focusbody .planview > :last-child")?.scrollIntoView({ block: "end" });
  }
  function viewOffice(f) {
    if (!C.office) return [head("Office"), body(f, loading())];
    const o = all().find((x) => x.id === f.id);
    if (!o) return [head("這間 office 不見了")];
    const kind = kindOf(o), homes = all().filter((x) => x.group), home = homes.find((x) => x.id === o.within);
    const move = kind === "duty" && homes.length ? h("select", { "aria-label": "放在哪裡", disabled: !!S.busy, onchange: () => { const to = move.value; move.blur(); void changed({ id: o.id, within: to || null }, "移好了", f); } },
      [["", "獨立一間"], ...homes.map((x) => [x.id, `放在 ${x.name}`])].map(([v, l]) => h("option", { value: v, selected: v === (o.within ?? "") }, l))) : null;
    return [head(o.name, h("span", {}, KIND[kind]), home ? btn(`在 ${home.name}`, () => openOffice(home.id)) : null,
      // Said at the top too: the part that does it stands at the end, below all there is to set.
      kind === "main" ? null : btn("刪除", () => toDelete(f, o), "danger")), body(f,
      kind === "main" ? h("div", { class: "conn" }, note("還沒有自己 office 的專案在這裡做。這間由 hub 留著備用，不能刪除。")) : null,
      kind === "projects" ? projects(f, o) : null,
      kind === "group" ? dutiesOf(o) : people(f, o),
      kind === "group" || kind === "main" ? null : places(f, o),
      kind === "main" ? null : words(f, o),
      kind === "duty" ? browser(f, o) : null,
      kind === "duty" ? sandbox(f, o) : null,
      move ? part("放在哪裡", line(move)) : null,
      kind === "projects" ? team(f, o) : kind === "duty" || kind === "group" ? trustWhy(o) : null,
      kind === "group" ? null : has(o),
      kind === "main" ? null : closing(f, o))];
  }

  // ---- the front desk ----
  const openDesk = () => open({ kind: "desk" }, ["office", "settings", "models"], ["office"]);
  /** Whoever is there, and someone new in their place: one goes, then the other is hired, as the hub has one front desk at a time. */
  function viewDesk(f) {
    if (!C.office) return [head("前台"), body(f, loading())];
    const desk = C.office.desk, on = C.office.managerPlatforms;
    const work = desk ? (S.state?.tasks ?? []).filter((t) => t.assigneeId === desk.id && (t.status === "running" || t.status === "queued")) : [], asks = desk ? (S.state?.questions ?? []).filter((q) => q.employeeId === desk.id) : [];
    /** Posts one after the other; what stopped it is said, and who is there is read again whatever came of it. */
    const run = async (said, ...calls) => {
      f.note = null;
      let gone = false;
      await busyDo("focus", async () => { for (const [path, sent] of calls) { await api(path, sent); gone ||= path === "/api/fire"; } }, { said, fail: (m) => { f.note = gone ? `${desk.name} 離開了，但沒找到新的前台：${tr(m)}` : tr(m); } });
      await loadSettings("office");
    };
    const hire = (p) => ["/api/hire", { platform: p.id, role: "desk" }], fire = ["/api/fire", { id: desk?.id }], started = "新的前台正在 Mac 的 terminal 裡啟動";
    const none = note("沒有平台可以當前台，到設定的「AI 平台」打開一個，並讓它當主管。");
    const main = all().find((o) => o.id === "main"), who = desk && (S.state?.employees ?? []).find((e) => e.id === desk.id);
    return [head("前台", desk ? h("span", {}, desk.name) : null), body(f,
      h("div", { class: "conn" }, note("你說要做什麼，不用說是哪個專案；前台會找到對的 office 交過去。")),
      main ? part("用哪個模型", M.ofPlace(main, "lead", "前台", (sent, said) => changed(sent, said, f)), M.ofPerson(who, f),
        note("換同一個平台的模型，對話會接著；換平台要按下面的「換人」。")) : null,
      !desk ? part("現在沒有前台", on.length ? line(h("span", { class: "note" }, "找一位："), on.map((p) => btn(p.label, () => run(started, hire(p)), "primary"))) : none) : [
        part("換一位新的", note(`${desk.name} 的對話會結束；記憶、例行工作和已經交出去的工作都會留著。`),
          work.length ? bad(`${desk.name} 手上還有 ${work.length} 件事，換人會取消：${work.map((t) => t.title).join("、")}。`) : null,
          !on.length ? none : f.sure === "swap" ? [bad("確定要換嗎？選新前台用的平台："), line(on.map((p) => btn(p.label, () => { f.sure = null; void run(started, fire, hire(p)); }, "danger")), btn("取消", () => askIn(f, null)))]
            : line(btn("換人", () => askIn(f, "swap"), "primary"))),
        asks.length ? part("還沒回答的提問", note("換人或讓人離開後，這些提問會消失。"), asks.map((q) => h("pre", {}, q.text))) : null,
        part("不要前台", f.sure === "leave" ? bad(`${desk.name} 離開後，你要自己選把事情交給哪個 office。`) : null, line(confirmIn(f, "leave", "確定讓前台離開", () => run(`${desk.name} 離開了`, fire)) ?? btn("讓前台離開", () => askIn(f, "leave"), "danger")))])];
  }

  /** The settings' group: the front desk, and every office, a duty under the office it is in. */
  function groups(row, grp) {
    // Main is the hub's own fallback: shown only while someone works there.
    const offices = all(), top = offices.filter((o) => !offices.some((x) => x.id === o.within) && (o.id !== "main" || peopleOf("main").length)), names = new Map((C.projects?.projects ?? []).map((p) => [p.path, p.name]));
    const sub = (o) => ({
      main: () => "還沒有自己 office 的專案", group: () => `${offices.filter((x) => x.within === o.id).length} 個職務`, duty: () => (o.goal ?? "").split("\n")[0].slice(0, 60),
      projects: () => o.projects.map((q) => names.get(q) ?? q.split("/").pop()).join("、") || "還沒有專案",
    })[kindOf(o)]();
    const holder = (o) => (o.manager ? st(`${o.manager}${o.workers ? ` +${o.workers}` : ""}`, "ok") : null);
    const face = (o, up) => h("button", { type: "button", class: "offrow", "aria-label": `管理 ${o.name}${up ? `（在 ${up.name} 底下）` : ""}`, onclick: () => openOffice(o.id) },
      h("span", { class: "nm" }, o.name, up || o.group || kindOf(o) === "main" ? null : h("span", { class: `chip ${kindOf(o) === "projects" ? "c-dim" : "c-plan"}` }, kindOf(o) === "projects" ? "專案" : "職務")), holder(o), h("span", { class: "go", "aria-hidden": "true" }, "›"),
      sub(o) ? h("span", { class: "sub" }, sub(o)) : null);
    // What is in an office stands in its frame: that a duty belongs to it is seen, not read.
    const box = (o) => {
      const kids = offices.filter((x) => x.within === o.id);
      return h("div", { class: "offbox", role: "group", "aria-label": o.name }, face(o), o.group ? h("div", { class: "offkids" }, kids.map((k) => face(k, o)),
        h("button", { type: "button", class: "offrow add", onclick: () => openNewOffice("duty", o.id) }, `＋ 在 ${o.name} 新增職務`)) : null);
    };
    // Those with duties first, then the duties on their own, the projects', and Main, which holds the rest.
    const RANK = { group: 0, duty: 1, projects: 2, main: 3 }, ordered = [...top].sort((x, y) => RANK[kindOf(x)] - RANK[kindOf(y)]);
    const desk = C.office?.desk;
    return [grp("Office", C.office ? row("前台", desk ? "聽你說要做什麼，再交給對的 office" : "還沒有：有了前台，交辦時不用選 office", [desk ? st(desk.name, "ok") : null, btn(desk ? "管理" : "找一位", openDesk)]) : null, C.office ? h("div", { class: "offs" }, ordered.map(box)) : null,
      row("新增 office", "給一組專案，或一件長期要做的事", btn("新增", () => openNewOffice(), "primary")))];
  }
  return { openOffice, openNewOffice, openDesk, groups, views: { desk: viewDesk, office: viewOffice, newoffice: viewNew } };
}
