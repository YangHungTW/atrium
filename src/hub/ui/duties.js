// /app's memory and routines, in the focus area: what every agent is told and what each office
// has learned (read and rewritten), and what an office is told by the clock (when, what, how its
// last run went, run now, off, dropped).
import { h } from "./dom.js";
import { tr } from "./i18n.js";
import { st, note, bad, line, part, field, focusKit, loading } from "./focus.js";

// ---- what is said, without the page ----
const DAY = ["日", "一", "二", "三", "四", "五", "六"];
/** When a routine runs, in Chinese, from the hub's own fields. */
export function whenZh(r) {
  const d = r.days ?? [], days = !d.length ? "每天" : d.join() === "1,2,3,4,5" ? "平日" : d.join() === "0,6" ? "週末" : `每週${d.map((x) => DAY[x]).join("、")}`;
  if (!r.every) return `${days} ${r.at.split(",").join("、")}`;
  return `${days}${r.from && r.to ? ` ${r.from}–${r.to}` : ""} 每 ${r.every % 60 ? `${r.every} 分鐘` : `${r.every / 60} 小時`}`;
}
/** A time of the clock: today's as it is, another day's with its date. */
export function at(ms, now = new Date()) {
  const d = new Date(ms), p = (n) => String(n).padStart(2, "0");
  return `${d.toDateString() === now.toDateString() ? "" : `${d.getMonth() + 1}/${d.getDate()} `}${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** What to do when a run went wrong for no reason the user can mend first. */
export const AGAIN = "See the failed report below, or press Run now on the routine to try again.";
/**
 * A routine's last run in words (English, for tr), from what the hub says of it (`r.last`): its
 * tone, what it came to, and, when it did not do its work, why and what to do (`connect`: in the
 * connection's settings). As the office page says it: test/duties-ui.test.ts holds the two alike.
 */
export function lastSaid(r, label = (id) => id) {
  const l = r.last ?? { kind: "none" }, post = l.officeLabel || r.office || "", read = Object.keys(l.read ?? {}).filter((c) => l.read[c] > 0);
  const badly = (status, why, todo, connect) => ({ tone: "bad", status, why, todo, ...(connect ? { connect: true } : {}) });
  switch (l.kind) {
    case "running": return { tone: "info", status: "Running now" };
    case "quiet": return { tone: "ok", status: read.length ? `Looked at ${read.join(", ")}, nothing for you` : "Nothing new" };
    case "quiet_unread": return { tone: "warn", status: "Ended quietly, but read no connection this time" };
    case "reported": return { tone: "ok", status: "Reported", taskId: l.taskId };
    case "refused": {
      const c = l.refused?.connection, where = "on the Connect page; that can be done once signed in on this computer or the local network.";
      if (c && l.refused.noTools) return badly(`Could not read ${c}`, `The connection ${c} is open to ${post}, but has no tools open.`, `Open the reading tools for ${c} on the Connect page.`, true);
      if (c) return badly(`Could not read ${c}`, `The connection ${c} is not open to ${post}.`, `Tick it for ${post} ${where}`, true);
      return badly("Could not read any connection", `No connection is open to ${post}.`, `Tick the one it needs for ${post} ${where}`, true);
    }
    case "logged_out": {
      const a = l.authError ?? {}, name = a.connection || "", line = /^line\b/i.test(name);
      const why = (line
        ? { revoked: "LINE's server signed this computer out. The usual cause: the same account signed in to LINE for desktop on another computer.", expired: "The LINE sign-in on this computer ran out and could not be renewed.", missing: "LINE has not been signed in on this computer yet." }
        : { revoked: `The service signed this computer out of ${name}.`, expired: `The sign-in to ${name} on this computer ran out and could not be renewed.`, missing: `${name} has not been signed in on this computer yet.` })[a.kind] || "";
      return badly(`${line ? "LINE" : name} signed out`, why, line
        ? "Open the Connect page and press Sign in again on LINE; then on your main phone close LINE completely and open it again, and type the PIN the page shows."
        : `Open the Connect page and press Sign in again on ${name}.`, true);
    }
    case "conn_error": return l.connError ? badly("Connection error", l.undone || "", `On the Connect page, test ${l.connError} again on this computer, or sign in to it again.`, true) : badly("Connection error", l.undone || "", AGAIN);
    case "failed": return badly("Failed", "It ended without doing its work or saying why (no report, or out of time).", AGAIN);
    case "not_given": {
      const n = l.notGiven ?? {}, [why, todo] = {
        "no-manager": [`${post} has no manager to give the routine to.`, `Hire a manager for ${post}, then run it again.`],
        away: [`${n.who}${n.status === "error" ? " is in error" : " is offline"}, so the routine was not given to it.`, `Wait until ${n.who} is back, or let it go so that someone else is hired; then run it again.`],
        nobody: [`Nobody could be hired for ${post}.`, "See in the settings that a platform may manage and is signed in; then run it again."],
        staffing: [`${post} is being staffed already.`, "Run it again in a moment."],
      }[n.kind] ?? ["", ""];
      return badly("Not given to anyone", why, todo);
    }
    case "spent": return badly("Usage limit used up", l.spent ? `${label(l.spent.platform)}${l.spent.model ? ` (${l.spent.model})` : ""}: usage limit used up${l.spent.until ? `, starts over at ${at(l.spent.until)}` : ""}` : "", "It starts again by itself once the usage resets.");
    default: return { tone: "muted", status: "No run yet" };
  }
}
/** The connection a run could not use, by name. */
const blamed = (l) => l?.refused?.connection ?? l?.authError?.connection ?? l?.connError;

/** The most a memory holds, and a routine's text and name: the hub's own limits. */
const MEMORY_MAX = 12_000, TEXT_MAX = 2000, NAME_MAX = 20;
const WHEN = [["每天 08:00", "08:00"], ["平日早晚", "08:30, 21:30 weekdays"], ["白天每 30 分鐘", "every 30m 09:00-18:00"], ["週一、週四", "09:00 mon,thu"]];

export function duties(page) {
  const { S, C, render, api, busyDo, confirmIn, askIn, loadSettings, closeFocus, openConn, openReport, go, sw } = page;
  const { btn, head, body, open, act } = focusKit(page);
  /** What was typed and not saved, by view. */
  const D = new Map();

  const offices = () => (C.conns?.offices ?? []).filter((o) => !o.group);
  /** An office's name, a duty's with the office of posts it is in: "助理 · LINE". */
  const officeName = (id) => { const all = C.conns?.offices ?? [], o = all.find((x) => x.id === id), up = o?.within && all.find((x) => x.id === o.within); return up ? `${up.name} · ${o.name}` : id === "main" ? "前台" : o?.name ?? id; };
  const platformLabel = (id) => C.settings?.platforms?.find((p) => p.id === id)?.label ?? id;
  const TONE = { ok: "ok", bad: "bad", warn: "bad" };
  const said = (r) => lastSaid(r, platformLabel);

  const openMemory = (scope = "global") => open({ kind: "memory", scope, clash: null }, ["memory", "conns"], ["memory"]);
  const openRoutine = (id) => { open({ kind: "routine", id }, ["routines", "conns"], ["routines"]); watch(); };
  /** A new one, for `office` when it is asked from there. */
  const openNewRoutine = (office) => { if (office) D.set("routine::office", office); openRoutine(null); };

  // ---- memory ----
  const textOf = (M, scope) => (scope === "global" ? M.global : M.offices[scope]) ?? "";
  function viewMemory(f) {
    const M = C.memory?.memory;
    if (!M) return [head("記憶"), body(f, loading())];
    const key = `memory:${f.scope}`, from = `${key}:from`, now = textOf(M, f.scope), forget = () => { D.delete(key); D.delete(from); f.clash = null; };
    const which = h("select", { "aria-label": "哪一份記憶", disabled: !!S.busy, onchange: () => { f.scope = which.value; f.clash = f.note = null; which.blur(); render(); } },
      [["global", "共用記憶：每個 agent 都會拿到"], ...offices().map((o) => [o.id, officeName(o.id)])].map(([v, l]) => h("option", { value: v, selected: v === f.scope }, v !== "global" && textOf(M, v) ? `${l}（${textOf(M, v).length} 字）` : l)));
    const text = field(D, key, { rows: "16", "aria-label": "記憶的內容" }, "textarea", now), size = h("span", { class: "note" });
    /** What agents wrote meanwhile is not written over: the memory is read again, and saved only over what was being edited. */
    const save = async (over = false) => {
      const mine = text.value, started = D.get(from) ?? now;
      f.note = null;
      const fresh = await busyDo("focus", async () => { const r = await fetch("/api/memory"); if (!r.ok) throw new Error(`hub 回了 ${r.status}`); return r.json(); }, { keep: (r) => { C.memory = r; }, fail: (m) => { f.note = tr(m); } });
      if (!fresh) return;
      const there = textOf(fresh.memory, f.scope);
      if (there !== (over ? f.clash : started) && there !== mine.trim()) { D.set(key, mine); f.clash = there; return render(); }
      if (await act("/api/memory", { scope: f.scope, text: mine }, "記憶存好了", f)) { forget(); render(); }
    };
    const saveBtn = btn(tr("Save"), () => save(), "primary"), undo = btn("還原", () => { forget(); render(); });
    const sync = () => { const n = text.value.trim().length, same = text.value === now; size.textContent = `${n} / ${MEMORY_MAX} 字${same ? "" : "・還沒存"}`; saveBtn.disabled = !!S.busy || same || n > MEMORY_MAX || f.clash !== null; undo.hidden = same; };
    text.addEventListener("input", () => { if (!D.has(from)) D.set(from, now); sync(); });
    sync();
    return [head("記憶"), body(f,
      h("div", { class: "conn" }, line(which), note(f.scope === "global"
        ? tr("Who you are, how you want things done, rules that hold everywhere. Every agent of every office is given this with every task; the front desk adds to it when you say \"remember…\".")
        : tr(`What ${officeName(f.scope)} has learned about its own work. Whoever leads it adds to this; whoever leads it next is given it.`))),
      f.clash !== null ? part("你在改的時候，這份記憶變了", bad("下面是現在的內容。照你的存，會整份換掉它。"), h("pre", {}, f.clash || "（清空了）"),
        line(btn("照我的存", () => save(true), "danger"), btn("用現在的，丟掉我改的", () => { forget(); render(); }))) : null,
      h("div", { class: "conn" }, text, line(saveBtn, undo, size)))];
  }

  // ---- routines ----
  /**
   * While the routine shown is running, it is read again every 5 s, so that its end is seen. One
   * run by hand is given only once someone is hired for it: until it is, it is looked for for 2 minutes.
   */
  let timer = null, given = null;
  function watch() {
    clearTimeout(timer);
    const r = S.focus?.kind === "routine" && C.routines?.routines.find((x) => x.id === S.focus.id);
    if (!r) return;
    if (given && (given.id !== r.id || given.was !== lastKey(r) || Date.now() > given.until)) { given = null; render(); }
    if (given || r.last?.kind === "running") timer = setTimeout(async () => { if (!document.hidden) await loadSettings("routines"); watch(); }, given ? 2000 : 5000);
  }
  const lastKey = (r) => `${r.last?.kind}:${r.last?.taskId ?? ""}:${r.last?.at ?? ""}`;
  const runNow = async (f, r) => {
    const was = lastKey(r);
    if (!(await act("/api/routines/run", { id: r.id }, tr(`Given to ${r.office}.`), f))) return;
    given = { id: r.id, was, until: Date.now() + 120_000 }; render(); watch();
  };
  function form(f, r) {
    const k = (x) => `routine:${r?.id ?? ""}:${x}`, first = { name: r?.name ?? "", at: r?.when ?? "", text: r?.text ?? "", office: r ? r.officeId ?? "main" : offices().find((o) => o.id !== "main")?.id ?? "main" };
    const name = field(D, k("name"), { placeholder: "名稱（可不填）", "aria-label": "名稱", maxlength: String(NAME_MAX) }, "input", first.name);
    const office = field(D, k("office"), { "aria-label": "交給哪個 office" }, "select", first.office, offices().filter((o) => o.id !== "main" || first.office === "main").map((o) => h("option", { value: o.id }, officeName(o.id))));
    const when = field(D, k("at"), { placeholder: "08:00, 17:30 weekdays", "aria-label": "什麼時候" }, "input", first.at);
    const text = field(D, k("text"), { rows: "6", maxlength: String(TEXT_MAX), placeholder: tr("what is to be done each time"), "aria-label": tr("what is to be done each time") }, "textarea", first.text);
    const boxes = { name, office, at: when, text }, changed = () => Object.keys(boxes).filter((x) => boxes[x].value.trim() !== first[x]);
    const clear = () => { for (const x of Object.keys(boxes)) D.delete(k(x)); };
    const save = async () => {
      if (!when.value.trim() || !text.value.trim()) { f.note = tr("A routine needs when and what to do."); return render(); }
      // Only what changed is sent: a time sent again would start its clock over.
      const sent = r ? Object.fromEntries(changed().map((x) => [x, boxes[x].value.trim()])) : { name: name.value.trim() || undefined, office: office.value, at: when.value.trim(), text: text.value.trim() };
      const before = new Set((C.routines?.routines ?? []).map((x) => x.id)), got = await act("/api/routines", { ...(r ? { id: r.id } : {}), ...sent }, r ? "存好了" : "排好了", f);
      if (!got) return;
      clear();
      const made = !r && got.routines.find((x) => !before.has(x.id));
      if (made && S.focus === f) openRoutine(made.id); else render();
    };
    const go = btn(r ? tr("Save") : tr("Add"), save, "primary"), undo = r ? btn("還原", () => { clear(); render(); }) : null;
    const sync = () => { const n = changed().length; if (r) { go.disabled = !!S.busy || !n; undo.hidden = !n; } };
    for (const el of Object.values(boxes)) el.addEventListener("input", sync);
    sync();
    return part(r ? "內容" : "新的例行工作", line(name, office), line(when),
      line(...WHEN.map(([label, v]) => btn(label, () => { when.value = v; D.set(k("at"), v); sync(); }))),
      note("時刻（08:00, 17:30）或間隔（every 30m 09:00-18:00），後面可以加 weekdays、weekends 或 mon,thu。"), text, line(go, undo));
  }
  function lastRun(r) {
    const s = said(r), l = r.last ?? {}, name = blamed(l), conn = name && C.conns?.connections.find((c) => c.name === name), skipped = r.skipped && r.skipped.until > Date.now();
    return part("上次執行", line(st(tr(s.status), TONE[s.tone]), l.at && s.tone !== "muted" ? h("span", { class: "note" }, at(l.at)) : null,
        l.todayQuiet ? h("span", { class: "note" }, tr(`${l.todayQuiet} quiet today`)) : null, l.todayUndone ? h("span", { class: "note bad" }, tr(`${l.todayUndone} not done today`)) : null,
        r.next ? h("span", { class: "note" }, tr(`next run ${at(r.next)}`)) : null),
      l.summary ? note(l.summary) : null, s.taskId ? line(btn("看回報", () => openReport(s.taskId))) : null,
      skipped ? bad(`${platformLabel(r.skipped.platform)}${r.skipped.model ? `（${r.skipped.model}）` : ""} 額度用完，先跳過；${at(r.skipped.until)} 之後再執行。`)
        : [s.why ? bad(tr(s.why)) : null, s.todo ? note(s.todo === AGAIN ? "可以按「立刻執行」再試一次。" : tr(s.todo)) : null,
          s.connect ? line(btn(conn ? `打開 ${conn.name}` : "打開連線設定", () => (conn ? openConn(conn.id) : go("set")))) : null],
      r.lacks ? [bad(tr(`Moved here from ${r.lacks.from}. These connections are open there and not to ${r.office}: ${r.lacks.connections.join(", ")}.`)),
        line(...r.lacks.connections.map((n) => C.conns?.connections.find((c) => c.name === n)).filter(Boolean).map((c) => btn(`打開 ${c.name}`, () => openConn(c.id))), btn("知道了", () => act("/api/routines", { id: r.id, reminded: true }, null)))] : null);
  }
  function viewRoutine(f) {
    if (!C.routines || !C.conns) return [head("例行工作"), body(f, loading())];
    if (!f.id) return [head("新增例行工作"), body(f, note("定時交代給 office 的事，就像你自己打字一樣。每次到時間，那個 office 會有人來做。"), form(f, null))];
    const r = C.routines.routines.find((x) => x.id === f.id);
    if (!r) return [head("這個例行工作不見了")];
    const title = r.name || r.text.split("\n")[0].slice(0, 30), handing = given?.id === r.id, running = handing || r.last?.kind === "running";
    return [head(title, h("span", {}, officeName(r.officeId ?? "main")), h("span", {}, whenZh(r))), body(f,
      h("div", { class: "conn" }, line(sw(r.enabled, (v) => act("/api/routines", { id: r.id, enabled: v }, v ? "打開了" : "關掉了", f), "例行工作開關"), h("span", { class: "note" }, r.enabled ? "開著：時間到就執行" : "關著：不會自動執行"),
        btn(tr("Run now"), () => runNow(f, r), "", running), handing ? h("span", { class: "note" }, "找人來做…") : null)),
      lastRun(r), form(f, r),
      part("移除", f.sure === "drop" ? bad("以後不會再執行。已經有的回報會留著。") : null, line(confirmIn(f, "drop", "確定移除", async () => { if (await act("/api/routines/remove", { id: r.id }, "移除了", f) && S.focus === f) closeFocus(); })
        ?? btn("移除例行工作", () => askIn(f, "drop"), "danger"))))];
  }

  /** The settings' two groups: the memory, and each routine with its switch and how its last run went. */
  function groups(row, grp) {
    const M = C.memory?.memory, all = C.routines?.routines, learned = M ? offices().filter((o) => M.offices[o.id]).length : 0;
    return [
      grp("記憶", row("記憶", M ? `共用 ${M.global.length} 字・${learned} 間 office 有自己的` : null, btn("管理", () => openMemory()))),
      grp("例行工作",
        (all ?? []).map((r) => { const s = said(r); return row(r.name || r.text.split("\n")[0].slice(0, 30), `${officeName(r.officeId ?? "main")}・${whenZh(r)}`,
          [r.enabled ? st(tr(s.status), TONE[s.tone]) : null, btn("管理", () => openRoutine(r.id)), sw(r.enabled, (v) => busyDo("focus", () => api("/api/routines", { id: r.id, enabled: v }), { keep: (x) => { C.routines = x; } }), `${r.name || "例行工作"} 開關`)]); }),
        row("新增例行工作", "每天早上、每半小時…交代一個 office 做一件事", btn("新增", () => openNewRoutine(), "primary"))),
    ];
  }
  return { openMemory, openRoutine, openNewRoutine, groups, views: { memory: viewMemory, routine: viewRoutine } };
}
