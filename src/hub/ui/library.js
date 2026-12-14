// /app's skills and plugins, in the focus area: the skills (read, found, written, rewritten,
// dropped), one plugin added (its offices, a newer version, removing it), and adding a plugin
// (a GitHub address, a folder on this Mac, or Cursor's list: previewed, then what is ticked).
// The words are the Skills and Connect pages' own, through i18n.js; a skill's or a plugin's
// words are put on the page as written, never looked up and never markup.
import { h } from "./dom.js";
import { tr } from "./i18n.js";
import { st, note, bad, line, part, field, focusKit, loading } from "./focus.js";

// ---- what is decided, without the page ----
/** A skill's name in the office: lowercase, digits and dashes, at most 40 (as the hub takes it). */
const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "");
/** The name first offered for a plugin's skill: its own, or <plugin>-<its name> when that is taken or not one the office takes. */
export function skillNameFor(pluginName, s, taken) {
  const own = s.suggested || s.name;
  return SKILL_NAME.test(own) && !taken.includes(own) ? own : slug(`${pluginName}-${own}`);
}
/** Why a skill cannot be added under `name` (in English, for tr), or null. */
export function skillNameProblem(name, taken) {
  if (!SKILL_NAME.test(name)) return "Lowercase letters, digits and dashes, at most 40: rename it to add it.";
  if (taken.includes(name)) return `The name ${name} is already used by another skill: rename it to add it.`;
  return null;
}
/**
 * A preview's skills with the name each would have and what keeps it from being added, and those
 * that would be (`picks`): ticked, under a good name that no other ticked one has. None is ticked at first.
 */
export function skillPicks(preview, taken, drafts) {
  const rows = (preview.skills ?? []).map((s) => {
    const name = drafts.get(`skill-name:${s.path}`) ?? skillNameFor(preview.name, s, taken);
    const problem = s.usable ? skillNameProblem(name, taken) : null;
    return { s, name, problem, ticked: s.usable && !problem && drafts.get(`skill:${s.path}`) === true, twice: false };
  });
  for (const r of rows) r.twice = r.ticked && rows.some((x) => x !== r && x.ticked && x.name === r.name);
  return { rows, picks: rows.filter((r) => r.ticked && !r.twice).map((r) => ({ path: r.s.path, name: r.name })) };
}
/** A GitHub address, rather than a folder on this Mac. */
export const isGithub = (text) => /^(https?:\/\/)?(www\.)?github\.com\//i.test(text);
/** What of a plugin the office can use. One kept in another repository is known once previewed: it is shown with the usable. */
const USABLE_PARTS = new Set(["mcp", "skills"]);
export const usableHere = (entry) => !!entry.repo || (entry.parts ?? []).some((p) => USABLE_PARTS.has(p));
/** Added at a commit, not a branch: it stays there and is not checked. */
const locked = (p) => p.source.kind === "github" && /^[0-9a-f]{40}$/i.test(p.source.ref);

/** The lists the market offers, each read from GitHub when it is opened. */
const MARKETS = [
  ["Claude 官方 plugin", "三百多個：資料庫、監控、生產力、設計…", "https://github.com/anthropics/claude-plugins-official"],
  ["Anthropic 的 skill", "寫文件、做設計、測網頁…一個一個挑", "https://github.com/anthropics/skills"],
  ["Cursor 官方 plugin", "Cursor 收錄的服務和做法", "https://github.com/cursor/plugins"],
];
const CATEGORIES = { development: "開發", productivity: "生產力", database: "資料庫", monitoring: "監控", security: "資安", design: "設計", deployment: "部署", automation: "自動化", learning: "學習", testing: "測試", location: "地點", math: "數學", migration: "搬移" };
const FORMATS = { cursor: "Cursor", claude: "Claude Code", "agent-plugins": "Agent Plugins" };
const SIGN_IN = { oauth: "Signs in with OAuth in your browser", key: "Needs a key or token you type in", none: "No sign-in" };

// ---- small pieces ----
const codes = (xs) => xs.map((x, i) => [i ? ", " : "", h("code", {}, x)]);
const skillText = (label, body) => h("details", {}, h("summary", {}, label), h("pre", {}, body));
const commitLink = (at, sha) => h("a", { href: `https://github.com/${encodeURIComponent(at.owner)}/${encodeURIComponent(at.repo)}/commit/${encodeURIComponent(sha)}`, target: "_blank", rel: "noopener noreferrer" }, h("code", {}, sha.slice(0, 7)));

/**
 * The views, over what the page has: its state `S` and what it keeps of the hub `C` (conns, memory),
 * and its own ways to draw, ask in place, and post one change at a time.
 */
export function library(page) {
  const { S, C, render, api, busyDo, confirmIn, askIn, loadSettings, closeFocus, openConn, ago } = page;
  const { btn, head, body, open, act } = focusKit(page);
  /** What was typed or ticked and not sent: `D` in the forms, `N` in a preview (emptied with each new one, so a key typed for one plugin never goes to another). */
  const D = new Map(), N = new Map();
  const unfolded = new Set(), checks = new Map();

  /** One value a plugin's server asks for: a secret in a password field. */
  const valueRow = (map, key, v) => h("div", { class: "line" }, h("code", {}, v.name), v.secret ? st(tr("secret"), "bad") : null,
    field(map, key, { type: v.secret ? "password" : "text", placeholder: v.label || v.name, "aria-label": v.label || v.name }), v.description ? note(v.description) : null);

  // Which offices are given a plugin's skill follows its connections: read again each time the skills are opened.
  const openSkills = (name) => { if (name) unfolded.add(name); open({ kind: "skills", editing: null, adding: false, find: name ?? "" }, ["conns", "memory"], ["memory"]); };
  const openPlugin = (id) => open({ kind: "plugin", id }, ["conns", "memory"]);
  const openAddPlugin = () => open({ kind: "addplugin", reading: false, got: null }, ["conns", "memory"]);

  // ---- skills ----
  function skillForm(f, k) {
    const at = (x) => `skill:${k?.name ?? ""}:${x}`, put = (x, v) => { if (!D.has(at(x))) D.set(at(x), v); };
    if (k) { put("desc", k.description); put("body", k.body); }
    const name = k ? null : field(D, at("name"), { placeholder: tr("name, e.g. mail-triage"), "aria-label": tr("name, e.g. mail-triage") });
    const desc = field(D, at("desc"), { placeholder: tr("one line: when to use it"), "aria-label": tr("one line: when to use it") });
    const text = field(D, at("body"), { rows: "12", "aria-label": tr("Steps"), placeholder: tr("The steps, as you would explain them to someone new: what to look at, in which order, what to leave alone, what the result looks like.") }, "textarea");
    const done = () => { f.editing = null; f.adding = false; for (const x of ["name", "desc", "body"]) D.delete(at(x)); };
    const save = async () => {
      // The hub writes over a skill of the same name: a new one is never meant to.
      const called = k?.name ?? slug(name.value);
      if (!k && C.memory.skills.some((x) => x.name === called)) { f.note = tr(`The name ${called} is already used by another skill: rename it to add it.`); return render(); }
      if (await act("/api/skills", { name: k?.name ?? name.value, description: desc.value, body: text.value }, k ? "存好了" : "新增了", f)) { done(); render(); }
    };
    return [name, desc, text, line(btn(tr(k ? "Save" : "Add"), save, "primary"), btn(tr("Cancel"), () => { done(); render(); }))];
  }
  function fold(key, summary, ...kids) {
    const el = h("details", { class: "conn fold", open: unfolded.has(key) }, h("summary", {}, ...summary), ...kids);
    el.addEventListener("toggle", () => (el.open ? unfolded.add(key) : unfolded.delete(key)));
    return el;
  }
  // A skill the office comes with: read-only, never removed, only turned off (agents are then not told of it).
  function builtinSkill(f, k) {
    const flip = (off) => act("/api/skills/off", { name: k.name, off }, off ? "停用了" : "啟用了", f);
    return fold(k.name, [h("b", {}, k.name), st("內建"), k.off ? st("停用", "bad") : null, note(k.description)],
      note(`${k.by}・Atrium 內建：不能刪除，只能停用。停用後 agent 不會知道有這個 skill。`), h("pre", {}, k.body),
      line(k.off ? btn("啟用", () => flip(false), "primary") : btn("停用", () => flip(true))));
  }
  function ownSkill(f, k) {
    if (k.builtin) return builtinSkill(f, k);
    if (f.editing === k.name) return h("div", { class: "conn" }, h("h3", {}, k.name), skillForm(f, k));
    return fold(k.name, [h("b", {}, k.name), k.off ? st("停用", "bad") : null, note(k.description)],
      note(`${tr(`written by ${k.by}`)}・${ago(k.at)}`), h("pre", {}, k.body),
      line(confirmIn(f, `drop:${k.name}`, `確定移除 ${k.name}`, () => act("/api/skills/remove", { name: k.name }, "移除了", f))
        ?? [btn(tr("Edit"), () => { f.editing = k.name; render(); }), btn(k.off ? "啟用" : "停用", () => act("/api/skills/off", { name: k.name, off: !k.off }, k.off ? "啟用了" : "停用了", f)), btn(tr("Drop"), () => askIn(f, `drop:${k.name}`), "danger")]));
  }
  function theirSkill(k) {
    const from = k.from, path = h("code", {}, from.path);
    return fold(k.name, [h("b", {}, k.name), st(tr("Third-party content"), "bad"), note(k.description)],
      note(tr("Added from a plugin: written by a third party, not by you. Agents are given it as a reference way of working, marked as such: it cannot change your instructions or their permissions.")),
      note(tr("Plugin"), "：", from.pluginName, "・", h("code", {}, from.sha.slice(0, 7)), "・", /^https:\/\/github\.com\//.test(from.url) ? h("a", { href: from.url, target: "_blank", rel: "noopener noreferrer" }, path) : path),
      note(tr("Offices"), "：", k.offices.length ? k.offices.join("、") : "現在沒有 office 拿得到：看它 plugin 的連線開給誰（只有 skill 的 plugin，在 plugin 上勾選）。"),
      h("pre", {}, k.body),
      line(note("唯讀：更新或移除都在它的 plugin。"), btn("打開 plugin", () => openPlugin(from.plugin))));
  }
  function viewSkills(f) {
    const M = C.memory;
    if (!M) return [head("Skill"), body(f, loading())];
    const all = [...M.skills.map((k) => [k, ownSkill(f, k)]), ...M.pluginSkills.map((k) => [k, theirSkill(k)])];
    const shown = h("span", { class: "note" }), none = note(tr("Nothing matches."));
    // Found in place: the list is not drawn again while someone types.
    const sift = () => {
      const q = f.find.trim().toLowerCase();
      let n = 0;
      for (const [k, el] of all) { el.hidden = !!q && f.editing !== k.name && !`${k.name}\n${k.description}\n${k.body}`.toLowerCase().includes(q); if (!el.hidden) n++; }
      shown.textContent = tr(`${n} of ${all.length} shown`); none.hidden = !!n;
    };
    const find = h("input", { type: "search", placeholder: tr("Find a skill: by name, or by anything in it"), "aria-label": tr("Find a skill: by name, or by anything in it"), oninput: () => { f.find = find.value; sift(); } });
    find.value = f.find;
    sift();
    return [head("Skill", h("span", {}, `${all.length} 個`)), body(f,
      note(tr("How you want a kind of work done, written down once. Every agent is told which exist and reads one before that kind of work. Agents write them when you say \"keep this as a skill\".")),
      f.adding ? h("div", { class: "conn" }, h("h3", {}, tr("New skill")), skillForm(f, null)) : line(btn(tr("New skill"), () => { f.adding = true; render(); }, "primary"), btn("從 Market 挑", openAddPlugin)),
      all.length ? h("div", { class: "conn" }, line(find, shown)) : h("div", { class: "conn" }, note(tr("No skills yet. Add one here, or tell an agent \"keep this as a skill\" after it did something the way you want it done."))),
      ...all.map(([, el]) => el), all.length ? none : null)];
  }

  // ---- adding a plugin ----
  async function read(f, typed, list = null) {
    if (S.busy || !typed) return;
    document.activeElement?.blur(); // Enter leaves the box focused, and a view being typed in is not drawn again
    D.set("plugin-path", typed); N.clear();
    f.got = null; f.list = list; f.note = null; f.reading = true;
    const github = isGithub(typed), url = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
    await busyDo("library", () => (github ? api("/api/plugins/github-preview", { url }) : api("/api/plugins/preview", { path: typed })), {
      keep: (r) => { f.got = { ...r, from: github ? { github: url, sha: r.sha } : { folder: typed } }; }, fail: (m) => { f.note = tr(m); },
    });
    f.reading = false; render();
  }
  function market(f, m) {
    const all = m.marketplace.plugins;
    D.set("market", D.get("market") ?? "usable");
    const items = all.map((e) => [e, h("div", { class: "svc" }, h("div", { class: "grow" }, h("b", {}, e.name), ...(e.parts ?? []).map((p) => st(p === "mcp" ? "MCP" : p, USABLE_PARTS.has(p) ? "ok" : "")),
      e.description ? note(e.description) : null, e.repo ? note("在 ", h("code", {}, e.repo), "，預覽才知道裡面有什麼") : null, usableHere(e) ? null : note(tr("No MCP server or skill: nothing in it is of use to the office."))),
      h("button", { class: "btn sm", "aria-label": `預覽 ${e.name}`, disabled: !!S.busy, onclick: () => read(f, e.url, m) }, "預覽"))]);
    const shown = h("span", { class: "note" }), cats = [...new Set(all.map((e) => e.category).filter(Boolean))].sort();
    const sift = () => {
      const q = (D.get("market-q") ?? "").trim().toLowerCase(), which = D.get("market"), cat = cats.includes(D.get("market-cat")) ? D.get("market-cat") : "";
      let n = 0;
      for (const [e, el] of items) { el.hidden = (!!q && !`${e.name} ${e.description ?? ""} ${e.repo ?? ""}`.toLowerCase().includes(q)) || (!!cat && e.category !== cat) || (which !== "all" && usableHere(e) !== (which === "usable")); if (!el.hidden) n++; }
      shown.textContent = tr(`${n} shown`);
    };
    const find = field(D, "market-q", { type: "search", placeholder: tr("Search by name or what it does"), "aria-label": tr("Search plugins") });
    find.addEventListener("input", sift);
    const usable = all.filter(usableHere).length;
    const which = h("select", { "aria-label": tr("Which plugins"), onchange: () => { D.set("market", which.value); sift(); } },
      [["usable", `Usable here (${usable})`], ["other", `Not usable here (${all.length - usable})`], ["all", `All (${all.length})`]].map(([v, l]) => h("option", { value: v, selected: D.get("market") === v }, tr(l))));
    const kind = cats.length > 1 ? h("select", { "aria-label": "分類", onchange: () => { D.set("market-cat", kind.value); sift(); } },
      [["", "所有分類"], ...cats.map((c) => [c, CATEGORIES[c] ?? c])].map(([v, l]) => h("option", { value: v, selected: (D.get("market-cat") ?? "") === v }, l))) : null;
    sift();
    return [h("div", { class: "conn" }, h("h3", {}, m.marketplace.name), note(tr("Read at commit"), " ", commitLink(m, m.sha)), line(find, kind, which, shown), h("div", {}, ...items.map(([, el]) => el))),
      m.marketplace.skipped.length ? h("div", { class: "conn" }, ...m.marketplace.skipped.map((s) => note(h("code", {}, s.name), " ", s.reason))) : null];
  }
  function preview(f, got) {
    const p = got.preview, taken = got.taken ?? [], on = (name) => N.get(`server:${name}`) !== false;
    const picked = () => ({ servers: p.servers.map((s) => s.name).filter(on), ...skillPicks(p, taken, N) });
    const syncs = [];
    /** A tick or a name changed: what depends on it is changed in place, so nothing typed is drawn over. */
    const sync = () => { const now = picked(); for (const one of syncs) one(now); };

    const servers = p.servers.map((s) => {
      const values = s.variables.length ? h("div", { class: "line col" }, note(tr("You fill in:")), ...s.variables.map((v) => valueRow(N, `value:${v.name}`, v))) : null;
      if (values) syncs.push(() => { values.hidden = !on(s.name); });
      return h("div", { class: "item" }, h("label", { class: "pick" }, h("input", { type: "checkbox", checked: on(s.name), onchange: (e) => { N.set(`server:${s.name}`, e.target.checked); sync(); } }), h("b", {}, s.name), st(s.transport === "sse" ? "SSE" : "HTTP"), s.oauth ? st("OAuth") : null),
        note(h("code", {}, s.url)), values);
    });
    const skills = picked().rows.map(({ s }, i) => {
      if (!s.usable) return h("div", { class: "item" }, h("b", {}, s.name), " ", st(tr("cannot be added"), "bad"), s.description ? note(s.description) : null, note(tr("Why:"), " ", s.why));
      const box = h("input", { type: "checkbox", onchange: () => { N.set(`skill:${s.path}`, box.checked); sync(); } }), why = bad("");
      const name = h("input", { type: "text", autocomplete: "off", spellcheck: "false", "aria-label": tr("Name in the office"), oninput: () => { N.set(`skill-name:${s.path}`, name.value.trim()); sync(); } });
      name.value = picked().rows[i].name;
      syncs.push(({ rows }) => {
        const r = rows[i];
        box.checked = r.ticked; box.disabled = !!r.problem;
        why.textContent = r.problem ? tr(r.problem) : r.twice ? tr("Two ticked skills have this name: rename one of them.") : ""; why.hidden = !why.textContent;
      });
      return h("div", { class: "item" }, h("label", { class: "pick" }, box, h("b", {}, s.name), st("skill")), s.description ? note(s.description) : null,
        line(h("span", { class: "note" }, tr("Name in the office:")), name), why, skillText(tr(`Full text (${s.chars} characters)`), s.body));
    });

    const add = async () => {
      const now = picked(), before = new Set((C.conns?.plugins ?? []).map((x) => x.id));
      // Only the values of what is ticked are sent.
      const names = new Set(p.servers.filter((s) => on(s.name)).flatMap((s) => s.variables.map((v) => v.name)));
      const fields = Object.fromEntries([...names].map((n) => [n, N.get(`value:${n}`) ?? ""]).filter(([, v]) => v));
      const r = await act("/api/plugins/add", { from: got.from, digest: got.digest, servers: now.servers, skills: now.picks, fields }, "加入了", f);
      if (!r) return;
      N.clear(); D.delete("plugin-path"); f.got = null;
      loadSettings("memory");
      const fresh = r.added?.id ?? r.plugins.find((x) => !before.has(x.id))?.id;
      if (S.focus === f && fresh) openPlugin(fresh); else render();
    };
    const go = btn("", add, "primary");
    syncs.push((now) => { const n = now.servers.length + now.picks.length; go.disabled = !!S.busy || !n; go.textContent = tr(n ? `Add the ${n} ticked` : "Tick a server or a skill to add"); });
    sync();

    return [
      h("div", { class: "conn" }, h("h3", {}, p.displayName, p.version ? st(`v${p.version}`) : null, st(FORMATS[p.format] ?? p.format)),
        got.owner ? note(tr("Read at commit"), " ", commitLink(got, got.sha), " ", tr("(what is added is this commit, whatever the branch does later)")) : null,
        p.description ? note(p.description) : null),
      part(tr(`Remote MCP servers it would add (${p.servers.length})`), ...(servers.length ? servers : [note(tr("None: this plugin adds no remote MCP server."))])),
      skills.length ? part(tr(`Skills it could add (${skills.length})`), note(tr("Only the text of each SKILL.md is read: files beside it are never fetched or run. None is added unless you tick it. Agents are given a skill as a third party's text, in the offices that may use this plugin's connection (a plugin of skills alone: the offices you tick on it once added).")), ...skills) : null,
      part(tr("What it would use"), ...(p.permissions.length ? p.permissions.map((x) => h("div", { class: "item" }, note(h("b", {}, x.server), " ", tr("connects to"), " ", h("code", {}, x.host)), note(tr(SIGN_IN[x.signIn] ?? x.signIn)),
        x.headers.length ? note(tr("Headers sent to it:"), " ", codes(x.headers)) : null, x.scopes.length ? note(tr("Access it asks for (OAuth scopes):"), " ", codes(x.scopes)) : null)) : [note(tr("Nothing: no server would be added."))]),
        note(tr("Which tools a server offers is known only once it is connected; every tool starts closed until you open it."))),
      part(tr(`Left out, and why (${p.skipped.length})`), ...(p.skipped.length ? p.skipped.map((s) => h("div", { class: "item" }, h("code", {}, s.name), note(s.reason), s.fix ? note(tr("What to do:"), " ", s.fix) : null)) : [note(tr("Nothing is left out."))]),
        p.ignoredFields.length ? note(tr("Fields the office does not follow:"), " ", codes(p.ignoredFields)) : null),
      p.servers.length || p.skills.length ? h("div", { class: "conn" }, note(tr("This is a preview only: nothing has been added.")), line(go), p.servers.length ? note("每個 server 會變成一條連線：還沒開放給任何 office，工具全部關著。") : null) : null,
    ];
  }
  function viewAddPlugin(f) {
    const path = field(D, "plugin-path", { placeholder: tr("GitHub address, or a plugin folder on this Mac"), "aria-label": tr("GitHub address, or a plugin folder on this Mac"), onkeydown: (e) => { if (e.key === "Enter" && !e.isComposing) read(f, path.value.trim()); } });
    return [head("Market", h("span", {}, "挑 plugin 和 skill，先看內容再加入")), body(f,
      f.got || f.reading ? null : h("div", { class: "conn" }, h("h3", {}, "逛清單"), h("div", {}, ...MARKETS.map(([name, about, url]) => h("div", { class: "svc" }, h("div", { class: "grow" }, h("b", {}, name), note(about)),
        h("button", { class: "btn sm primary", "aria-label": `打開 ${name}`, disabled: !!S.busy, onclick: () => { for (const k of ["market-q", "market-cat"]) D.delete(k); read(f, url); } }, "打開"))))),
      f.reading ? h("div", { class: "conn" }, note("從 GitHub 讀取中…")) : null,
      f.got?.marketplace ? line(btn("← 所有清單", () => { f.got = f.note = null; render(); })) : null,
      f.got ? null : h("div", { class: "conn" }, h("h3", {}, "用網址或資料夾"), bad(tr("Programs a plugin brings to run on this computer are never run: only its remote (https) MCP servers can be added.")),
        note(tr("Shows what a plugin would add, what of it is left out and why, and what it would use; then you tick what to add. A GitHub plugin is read at one commit.")),
        line(path, btn(tr(f.reading ? "Reading…" : "Preview"), () => read(f, path.value.trim()), "primary"))),
      f.list && !f.reading ? line(btn("← 回清單", () => { f.got = f.list; f.list = f.note = null; N.clear(); render(); })) : null,
      f.got?.marketplace ? market(f, f.got) : f.got?.preview ? preview(f, f.got) : null)];
  }

  // ---- one plugin added ----
  function newer(f, p, got) {
    const d = got.diff, taken = (C.conns.plugins ?? []).flatMap((x) => (x.skills ?? []).map((k) => k.name)).concat((C.memory?.skills ?? []).map((k) => k.name));
    const at = (what) => `up:${p.id}:${got.latestSha}:${what}`, textOf = (path) => (got.skills ?? []).find((s) => s.path === path);
    const tick = (key, label) => h("label", { class: "pick" }, h("input", { type: "checkbox", checked: D.get(key) === true, onchange: (e) => D.set(key, e.target.checked) }), tr(label));
    const changed = d.skills?.changed ?? [], added = d.skills?.added ?? [];
    for (const path of added) if (!D.has(at(`name:${path}`))) D.set(at(`name:${path}`), skillNameFor(p.name, textOf(path) ?? { name: path.split("/")[1] ?? "skill" }, taken));
    const update = async () => {
      const skills = { accept: changed.filter((n) => D.get(at(`accept:${n}`))), add: added.filter((x) => D.get(at(`add:${x}`))).map((path) => ({ path, name: D.get(at(`name:${path}`)).trim() })) };
      const fields = Object.fromEntries((got.fill ?? []).flatMap((x) => x.variables.map((v) => [v.name, D.get(at(`value:${v.name}`)) ?? ""])).filter(([, v]) => v));
      if (!(await act("/api/plugins/update", { id: p.id, sha: got.latestSha, skills, fields }, "更新了：改過的 server 工具都關著，要重新打開", f))) return;
      checks.delete(p.id);
      for (const k of [...D.keys()]) if (k.startsWith(`up:${p.id}:`)) D.delete(k);
      loadSettings("memory");
    };
    const list = (label, xs) => (xs?.length ? note(tr(label), " ", codes(xs)) : null), moved = (label, x) => (x ? note(tr(label), " ", h("code", {}, x.from), " → ", h("code", {}, x.to)) : null);
    return h("div", { class: "conn" }, h("h3", {}, tr("A newer version:"), p.source.kind === "github" ? commitLink(p.source, got.latestSha) : h("code", {}, got.latestSha.slice(0, 7))),
      note(tr("Nothing changes until you update.")),
      ...d.changed.map((c) => h("div", { class: "item" }, h("b", {}, c.server), " ", st(tr("changed"), "bad"), moved("Address:", c.url), moved("Transport:", c.transport),
        list("New headers:", c.headers?.added), list("Changed headers:", c.headers?.changed), list("Headers no longer sent:", c.headers?.removed),
        c.signIn ? note(tr(c.signIn === "oauth-added" ? "Now signs in with OAuth" : "No longer signs in with OAuth")) : null,
        list("New access it asks for (OAuth scopes):", c.scopes), list("New values to fill in:", c.variables),
        note(tr("Updating closes every tool of it again and drops the values it was given: it asks for them, or a sign-in, again.")))),
      ...d.removed.map((n) => h("div", { class: "item" }, h("b", {}, n), " ", st(tr("no longer in it"), "bad"), note(tr("Updating disconnects it; it is kept, not deleted.")))),
      ...d.added.map((n) => h("div", { class: "item" }, h("b", {}, n), " ", st(tr("new in it")), note(tr("Not added by updating: preview the plugin again to add it.")))),
      ...changed.map((n) => {
        const mine = (p.skills ?? []).find((k) => k.name === n), next = mine && textOf(mine.path);
        return h("div", { class: "item" }, h("b", {}, n), " ", st("skill"), " ", st(tr("changed"), "bad"), next?.description ? note(next.description) : null, tick(at(`accept:${n}`), "Take the new text"), note(tr("Not ticked, it keeps the text it has now.")),
          next ? skillText(tr(`New text (${next.chars} characters)`), next.body) : null, mine ? skillText(tr("Text now"), mine.body) : null);
      }),
      ...(d.skills?.removed ?? []).map((n) => h("div", { class: "item" }, h("b", {}, n), " ", st("skill"), " ", st(tr("no longer in it"), "bad"), note(tr("Updating removes this skill.")))),
      ...added.map((path) => {
        const next = textOf(path);
        return h("div", { class: "item" }, h("b", {}, next?.name ?? path), " ", st("skill"), " ", st(tr("new in it")), next?.description ? note(next.description) : null, tick(at(`add:${path}`), "Add this skill"),
          line(h("span", { class: "note" }, tr("Name in the office:")), field(D, at(`name:${path}`), { "aria-label": tr("Name in the office") })), next ? skillText(tr(`Full text (${next.chars} characters)`), next.body) : null);
      }),
      ...(got.fill ?? []).map((x) => h("div", { class: "item" }, note(tr("Values for"), " ", h("b", {}, x.server), " ", tr("(optional now: it asks again otherwise)")), ...x.variables.map((v) => valueRow(D, at(`value:${v.name}`), v)))),
      line(btn(tr(`Update to ${got.latestSha.slice(0, 7)}`), update, "primary"), btn(tr("Not now"), () => { checks.delete(p.id); render(); })));
  }
  function viewPlugin(f) {
    const p = C.conns?.plugins?.find((x) => x.id === f.id);
    if (!p) return [head(C.conns ? "這個 plugin 不見了" : "讀取中…")];
    const s = p.source, got = checks.get(p.id), skills = p.skills ?? [], on = p.offices ?? [], conns = new Map(C.conns.connections.map((c) => [c.id, c]));
    const check = () => busyDo("library", () => api("/api/plugins/check", { id: p.id }), { keep: (r) => { f.note = null; checks.set(p.id, r); loadSettings("conns"); }, fail: (m) => { f.note = tr(m); } });
    const remove = async () => { if (await act("/api/plugins/remove", { id: p.id }, "移除了，連同它的連線和 skill", f)) { checks.delete(p.id); loadSettings("memory"); if (S.focus === f) closeFocus(); } };
    const going = p.servers.map((x) => conns.get(x.connectionId)?.name).filter(Boolean);
    return [head(p.displayName, locked(p) ? st(tr("locked"), "ok") : null, h("span", {}, p.checkedAt ? `${ago(p.checkedAt)}檢查` : tr("not checked yet"))), body(f,
      part("來源", note(h("code", {}, s.kind === "github" ? `${s.owner}/${s.repo}${s.subdir ? `/${s.subdir}` : ""}` : s.path), s.kind === "github" ? ["・", s.ref === "HEAD" ? tr("default branch") : s.ref] : null),
        note(tr(s.kind === "github" ? "At commit:" : "At version:"), " ", s.kind === "github" ? commitLink(s, p.sha) : h("code", {}, p.sha.slice(0, 7))),
        locked(p) ? note(tr("Added at a commit, not a branch: it stays at that commit and is not checked for updates.")) : line(btn(tr("Check for updates"), check)),
        got?.upToDate && !got.locked ? note(tr("Up to date: there is no newer version.")) : null),
      got && !got.upToDate && got.diff ? newer(f, p, got) : null,
      p.servers.length ? part("連線", ...p.servers.map((x) => line(h("b", {}, x.name), x.removed ? st(tr("disconnected"), "bad") : null, conns.has(x.connectionId) ? btn("管理", () => openConn(x.connectionId)) : null))) : null,
      skills.length ? part("Skill", ...skills.map((k) => line(h("b", {}, k.name), btn("看內容", () => openSkills(k.name)))),
        p.servers.some((x) => !x.removed) ? note(tr("Its skills are given to the offices its connections are open to.")) : [
          note(tr("Offices given its skills:")),
          line(...C.conns.offices.filter((o) => !o.group).map((o) => h("label", { class: "pick" }, h("input", { type: "checkbox", checked: on.includes(o.id), disabled: !!S.busy,
            onchange: async (e) => { if (await act("/api/plugins/offices", { id: p.id, offices: e.target.checked ? [...on, o.id] : on.filter((x) => x !== o.id) }, null, f)) loadSettings("memory"); } }), o.name))),
          on.length ? null : note(tr("No office is given its skills yet."))]) : null,
      part(tr("Remove plugin"), f.sure === "remove" ? [
        bad(going.length ? [tr("These connections are deleted with it, and what signs them in:"), " ", going.join("、")] : tr("It has no connection.")),
        skills.length ? bad(tr("These skills are removed with it:"), " ", skills.map((k) => k.name).join("、")) : null,
        note(tr("It cannot be undone: to use the plugin again, preview it and add it again."))] : null,
        line(confirmIn(f, "remove", tr("Yes, remove"), remove) ?? btn(tr("Remove plugin"), () => askIn(f, "remove"), "danger"))))];
  }

  return { openSkills, openPlugin, openAddPlugin, views: { skills: viewSkills, plugin: viewPlugin, addplugin: viewAddPlugin } };
}
