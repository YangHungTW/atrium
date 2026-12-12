// What went between the offices (GET /api/handoffs), how the plans went (GET /api/record), and
// when the user is reminded of what waits on them (the hub's settings).

import { h } from "./dom.js";
import { md } from "./md.js";
import { st } from "./focus.js";

const HOW = {
  "direct delivered": ["直接交到了", "ok"], "direct failed": ["沒有送到", "bad"], "card waiting": ["等你放行", "bad"],
  "card delivered": ["你放行了", "ok"], "card declined": ["你沒有放行", "bad"], "card failed": ["沒有送到", "bad"],
};
/** Why a hand-off waited on the user instead of going straight to the other lead. */
export function whyWaited(why) {
  switch (why?.code) {
    case undefined: return "";
    case "untrusted": return `「${why.office || "其中一間"}」沒有開放直接交辦，所以先問你。`;
    case "attachments": return "帶著你的檔案，所以先問你。";
    case "outside": return "事情是外面來的（值班、信件、訊息），所以先問你。";
    case "thread": return `同一件事來回 ${why.round ?? ""} 次了（上限 ${why.limit ?? ""}），可能在繞圈子，所以先問你。`;
    case "hour": return `這兩間一小時內互相交辦 ${why.count ?? ""} 次了（上限 ${why.limit ?? ""}），所以先問你。`;
    case "no-lead": return "另一間找不到人接，所以先問你。";
    default: return "先問過你。";
  }
}
/** The counts that remind, as typed: whole numbers of 1 or more; null when it says something else. */
export function countsOf(text) {
  const got = String(text).split(/[\s,，、]+/).filter(Boolean).map(Number);
  return got.every((n) => Number.isInteger(n) && n >= 1) ? got : null;
}
/** The banner for what waits on the user; null: nothing to remind of, or closed for this count not long ago. */
export function reminderText(pending, closed, repeatHours, staleHours, now = Date.now()) {
  if (!pending?.reminder?.banner || (closed && closed.count === pending.total && now - closed.at < repeatHours * 36e5)) return null;
  return pending.reminder.reasons.map((r) => (r.kind === "count" ? `有 ${r.count} 件事在等你` : `有事等你超過 ${staleHours} 小時了`)).join("，");
}

export function logUi({ S, C, render, api, sw, stepper, setSetting, closeBtn, toast }) {
  async function load(f) {
    const q = new URLSearchParams({ limit: "50", ...(f.office ? { office: f.office } : {}) });
    try {
      const r = await fetch(`/api/handoffs?${q}${f.older ? `&before=${f.list.at(-1).at}` : ""}`);
      if (!r.ok) throw new Error(r.status === 401 ? "請先登入" : `hub 回了 ${r.status}`);
      const j = await r.json();
      f.list = f.older ? [...f.list, ...j.handoffs] : j.handoffs; f.more = j.more; f.err = null;
    } catch (e) { f.err = e.message === "Failed to fetch" ? "連不到 hub" : e.message; }
    f.older = false;
    if (S.focus === f) render();
  }
  function open() { S.focus = { kind: "handoffs" }; render(); }
  const at = (ms) => new Date(ms).toLocaleString("zh-TW", { hour12: false, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  function handoffs(f) {
    if (!f.list && !f.asked) { f.asked = true; load(f); }
    const list = (f.list ?? []).filter((x) => !f.thread || x.thread === f.thread);
    const pick = (id, label) => h("button", { class: (f.office ?? null) === id ? "on" : "", onclick: () => { f.office = id; f.thread = null; load(f); render(); } }, label);
    return [
      h("div", { class: "planhead" }, h("h2", {}, "office 之間的交接"), closeBtn(), h("div", { class: "meta" }, h("div", { class: "chatfilter" }, pick(null, "全部"), (S.state?.offices ?? []).filter((o) => !o.within).map((o) => pick(o.id, o.name))))),
      h("div", { class: "planview" },
        f.err ? h("div", { class: "banner" }, f.err) : null,
        f.thread ? h("div", { class: "line" }, h("span", { class: "note" }, "只看這一件事"), h("button", { class: "btn sm", onclick: () => { f.thread = null; render(); } }, "看全部")) : null,
        !f.list ? (f.err ? null : h("div", { class: "note" }, "讀取中…")) : list.length ? list.map((x) => {
          const [how, tone] = HOW[`${x.via} ${x.status}`] ?? [`${x.via} ${x.status}`, ""];
          return h("section", { class: "conn" },
            h("h3", {}, `${x.fromOffice}（${x.fromName}）→ ${x.toOffice}${x.toName ? `（${x.toName}）` : ""}`),
            h("div", { class: "line" }, h("span", { class: "note" }, `${at(x.at)} · ${x.kind === "reply" ? "回覆" : "交辦"} · 第 ${x.round} 次`), st(how, tone), x.attachments ? h("span", { class: "note" }, `帶了 ${x.attachments} 個檔案`) : null),
            x.why ? h("div", { class: "note" }, whyWaited(x.why)) : null,
            h("details", { class: "out" }, h("summary", {}, (x.text || "").split("\n")[0].slice(0, 100) || "內容"), md(x.text, { links: false })),
            f.thread ? null : h("button", { class: "linkbtn", style: "align-self:flex-start", onclick: () => { f.thread = x.thread; render(); } }, "只看這一件事"));
        }) : h("div", { class: "note" }, "還沒有交接過"),
        f.more ? h("button", { class: "btn sm", style: "align-self:center", onclick: () => { f.older = true; load(f); } }, "更早的") : null),
    ];
  }

  const typed = new Map();
  function reminders(row, grp) {
    const r = C.settings?.settings?.reminders;
    if (!r) return [];
    const set = (part, said) => setSetting({ reminders: part }, said);
    const counts = h("input", { value: typed.get("counts") ?? r.thresholds.join(", "), placeholder: "3, 6", "aria-label": "累積幾件提醒", class: "short", oninput: (e) => typed.set("counts", e.target.value) });
    const save = async () => { const got = countsOf(counts.value); if (!got) return toast("寫 1 以上的整數，用逗號隔開"); counts.blur(); typed.delete("counts"); await set({ thresholds: got }, "存好了"); };
    const time = (k, label) => h("input", { type: "time", value: r.quiet[k], "aria-label": label, class: "short", onchange: (e) => { if (e.target.value) { const v = e.target.value; e.target.blur(); set({ quiet: { ...r.quiet, [k]: v } }); } } });
    const notify = C.settings.settings.notify;
    return [grp("提醒",
      row("累積幾件事等你時提醒", "可以寫好幾個數字；空白是不看件數", [counts, h("button", { class: "btn sm", onclick: save }, "儲存")]),
      row("一件事等你多久就提醒", "小時，0 是永不", stepper(r.staleHours, 0, 720, (v) => set({ staleHours: v }), "等待提醒小時")),
      row("同樣的件數多久才再提醒", "小時", stepper(r.repeatHours, 0, 168, (v) => set({ repeatHours: v }), "重複提醒小時")),
      row("勿擾時段", "照這台 Mac 的時鐘", [r.quiet ? [time("from", "勿擾開始"), "–", time("to", "勿擾結束")] : null, sw(!!r.quiet, (v) => set({ quiet: v ? { from: "22:00", to: "09:00" } : null }), "勿擾時段")].flat()),
      row("在這個頁面上提醒", "上方會出現一行字", sw(r.banner, (v) => set({ banner: v }), "頁面提醒")),
      row("在 Mac 上用通知提醒", notify ? null : "要先打開「有事等你時在這台 Mac 上通知」", notify ? sw(r.mac, (v) => set({ mac: v }), "Mac 通知提醒") : st("關著")))];
  }

  function record(row, grp) {
    const rows = (C.record?.record ?? []).filter((r) => r.plans), pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "–");
    return [grp("計畫成績", ...(rows.length ? rows.map((r) => {
      const caught = r.findings.verify_failed + r.findings.check_failed + r.findings.gate_failed + r.findings.pr_failed;
      return row(r.office === "all" ? "全部" : r.office, `${r.plans} 個計畫，land 了 ${r.landed} 個${caught ? `・office 自己抓到 ${caught} 個問題` : ""}`,
        [r.landed ? st(`一次就過 ${pct(r.clean, r.landed)}`, r.clean === r.landed ? "ok" : "") : null, r.landed && r.sentBack ? st(`你退回過 ${pct(r.sentBack, r.landed)}`, "bad") : null, r.stuck ? st(`${r.stuck} 個卡住`, "bad") : null]);
    }) : [row("還沒有計畫", "有計畫 land 之後，這裡會列出一次就過的比例", null)]),
      row("office 之間的交接", "誰把什麼事交給誰，有沒有等你放行", h("button", { class: "btn sm", onclick: open }, "看紀錄")))];
  }

  const CLOSED = "atrium-reminder-closed";
  function banner() {
    const r = S.reminders; let closed = null;
    try { closed = JSON.parse(localStorage.getItem(CLOSED) || "null"); } catch {}
    const text = r && reminderText(S.pending, closed, r.repeatHours, r.staleHours);
    return text ? h("div", { class: "banner remind", role: "status" }, h("span", {}, text), h("button", { class: "btn sm", "aria-label": "關掉提醒", onclick: () => { try { localStorage.setItem(CLOSED, JSON.stringify({ count: S.pending.total, at: Date.now() })); } catch {} render(); } }, "知道了")) : null;
  }
  return { views: { handoffs }, reminders, record, banner, openHandoffs: open };
}
