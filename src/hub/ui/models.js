// Which model an agent runs on, chosen in three places: a platform's own (settings), a place's
// (the front desk, an office's lead and workers, a duty), and that of someone who is there now.
import { h } from "./dom.js";
import { tr } from "./i18n.js";
import { PLATFORMS } from "./people.js";
import { bad, line, note } from "./focus.js";

const OTHER = "\u0000other";

export function modelsUi({ S, C, render, api, busyDo, toast, loadSettings }) {
  /** The select whose model is being typed by hand, and what is typed. */
  const typed = { key: null, text: "" };
  const listOf = (pf) => C.models?.[pf] ?? [];
  const say = (m) => String(m.label).replace(" (latest)", "（最新）");
  const nameOf = (pf, id) => { const m = id && listOf(pf).find((x) => x.id === id); return m ? say(m) : id; };
  const usual = (pf) => { const m = C.settings?.settings?.platforms?.[pf]?.model; return m ? `平台預設（${nameOf(pf, m)}）` : "平台預設"; };
  const opt = (value, label, now) => h("option", { value, selected: value === now }, label);
  const busy = () => !!S.busy;
  /** A select that answers as soon as something is picked; the last choice asks for a name to be typed. */
  function pick(key, label, now, options, set) {
    const el = h("select", { "aria-label": label, disabled: busy(), onchange: () => {
      const v = el.value; el.blur();
      if (v.startsWith(OTHER)) { Object.assign(typed, { key, text: "", pf: v.slice(OTHER.length) }); return render(); }
      typed.key = null; set(v);
    } }, options);
    if (typed.key !== key) return el;
    const box = h("input", { value: typed.text, "aria-label": `${label}：名稱`, placeholder: typed.pf === "pi" ? "provider/model" : "模型名稱", autocomplete: "off", spellcheck: "false", oninput: (e) => { typed.text = e.target.value; },
      onkeydown: (e) => { if (e.key === "Enter") keep(); } });
    const keep = () => { const v = box.value.trim(), pf = typed.pf; if (!v) return box.focus(); typed.key = null; set(v, pf); };
    return [box, h("button", { class: "btn sm primary", disabled: busy(), onclick: keep }, "用這個"), h("button", { class: "btn sm", onclick: () => { typed.key = null; render(); } }, "取消")];
  }
  /** A platform's models as options; one that is set and not listed is listed too. */
  const choices = (pf, now, value = (id) => id) => [
    ...listOf(pf).map((m) => opt(value(m.id), say(m), now)),
    now && now !== value("") && !now.startsWith(OTHER) && !listOf(pf).some((m) => value(m.id) === now) ? opt(now, now.slice(value("").length), now) : null,
    opt(OTHER + pf, "其他，自己輸入…", now)];

  /** Settings, AI platforms: the model of whoever is hired on it with none chosen for their place. */
  const ofPlatform = (p, c, put) => pick(`pf:${p.id}`, `${p.label} 的模型`, c.model ?? "", [opt("", "CLI 自己的預設", c.model ?? ""), choices(p.id, c.model ?? "")], (v) => put("model", v, "模型存好了，下次找來的人開始用"));

  /** A place of an office (`lead` or `staff`): a platform and its model in one choice. */
  function ofPlace(o, k, label, changed) {
    const on = (C.settings?.platforms ?? []).filter((p) => !p.unsupported && ((c) => c?.enabled && c[k === "staff" ? "worker" : "manager"])(C.settings.settings.platforms[p.id]));
    const is = o[k], now = is ? `${is.platform}:${is.model ?? ""}` : "", gone = is && !on.some((p) => p.id === is.platform);
    const set = (v, pf) => { const at = v.indexOf(":"), to = pf ? { platform: pf, model: v } : v ? { platform: v.slice(0, at), model: v.slice(at + 1) || undefined } : null; return changed({ id: o.id, [k]: to }, "存好了"); };
    return [line(h("span", { class: "note modelof" }, label), pick(`${o.id}:${k}`, `${label}的模型`, now, [
      opt("", k === "staff" ? "自動：主管決定平台" : "自動", now),
      on.map((p) => h("optgroup", { label: p.label }, opt(`${p.id}:`, `${p.label}・${usual(p.id)}`, now), choices(p.id, is?.platform === p.id ? now : `${p.id}:`, (id) => `${p.id}:${id}`))),
      gone ? opt(now, `${PLATFORMS[is.platform]?.name ?? is.platform}・${nameOf(is.platform, is.model) ?? "平台預設"}`, now) : null], set)),
      gone ? bad(`${PLATFORMS[is.platform]?.name ?? is.platform} 現在沒有開給這個角色，會先用別的平台。`) : null];
  }

  /** Someone who is there: their model, another one for them, and whether that waits for their work to end. */
  function ofPerson(e, f) {
    if (!e) return null;
    const own = C.settings?.settings?.platforms?.[e.platform]?.model, now = e.nextModel ?? e.model ?? "", ask = (model, at) => busyDo("focus", () => api("/api/model", { id: e.id, model, now: at }), { fail: (m) => { if (f) { f.note = tr(m); render(); } else toast(tr(m)); } });
    const works = !!e.currentTaskId;
    return [line(h("span", { class: "note modelof" }, `${e.name} 的模型`), pick(`who:${e.id}`, `${e.name} 的模型`, now, [own ? null : opt("", usual(e.platform), now), choices(e.platform, now)], (v) => { if (f) f.note = null; void ask(v, false); })),
      e.nextModel !== undefined ? line(h("span", { class: "note" }, `${works ? "做完手上的工作" : "忙完"}就換成 ${nameOf(e.platform, e.nextModel) || "平台預設"}，對話會接著。`),
        works ? h("button", { class: "btn sm", disabled: busy(), onclick: () => ask(e.nextModel, true) }, "現在就換") : null, h("button", { class: "btn sm", disabled: busy(), onclick: () => ask(e.model ?? "", false) }, "不換了"),
        works ? note("現在就換：會停下正在做的這一步，換好後接回同一段對話繼續做。") : null) : null];
  }
  /** Read once, when something that shows them opens. */
  const need = () => { if (!C.models) void loadSettings("models"); };
  return { ofPlatform, ofPlace, ofPerson, nameOf, need, typing: () => typed.key };
}
