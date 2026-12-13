// /app: where an office's projects come from, in three ways: a folder already in the projects
// folder, a repository of the user's on GitHub (cloned there with gh), or a new one made there.
// Nothing is typed as a path. The hub (GET /api/projects, /api/projects/github, POST
// /api/projects/clone, /create) checks everything again; what is said here only spares a refusal.
import { h } from "./dom.js";
import { tr } from "./i18n.js";
import { note, bad, line, part, field } from "./focus.js";

// ---- what is said, without the page ----
export const SOURCES = [["folders", "現有資料夾"], ["github", "GitHub"], ["new", "建立新專案"]];
/** A project made or cloned here is a folder right in the projects folder, named so: the hub's own rule (projects.ts PROJECT_NAME). */
export const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const within = (path, around) => path === around || path.startsWith(`${around}/`);
const last = (path) => path.split("/").filter(Boolean).pop() ?? path;

/** What is wrong with `name` for a new folder in the projects folder; null when nothing is. */
export function nameProblem(name, projects = []) {
  const n = name.trim();
  if (!n) return "先取一個名稱：它就是資料夾的名稱。";
  if (!PROJECT_NAME.test(n)) return "只能用英文字母、數字、點、連字號和底線，最多 64 個字，開頭要是字母或數字。";
  const there = projects.find((p) => p.name.toLowerCase() === n.toLowerCase() || (!p.name.includes("/") && last(p.path).toLowerCase() === n.toLowerCase()));
  if (there) return `專案資料夾裡已經有 ${there.name}：換一個名稱，或到「現有資料夾」直接勾選它。`;
  return null;
}

/** Why GitHub cannot be used from here, and what to do on the Mac the hub runs on. */
export const GH_HELP = {
  missing: { title: "這台 Mac 還沒安裝 GitHub CLI（gh）", say: "在執行 Atrium 的 Mac 終端機安裝 gh，裝好之後按「重新檢查」。", cmd: "brew install gh" },
  logged_out: { title: "這台 Mac 的 GitHub CLI 還沒登入", say: "請在執行 Atrium 的 Mac 終端機執行 gh auth login 後再按重新檢查。", cmd: "gh auth login" },
  error: { title: "gh 沒辦法確認 GitHub 的登入狀態", say: "可能是網路或 GitHub 暫時有問題。在執行 Atrium 的 Mac 終端機執行下面的指令看看原因，再按「重新檢查」。", cmd: "gh auth status" },
};
export const ghHelp = (status) => (status && status.status !== "ready" ? GH_HELP[status.status] ?? GH_HELP.error : null);

/**
 * How one folder stands for office `id` (a row of projectRows): what to show next to it, whether
 * it can be ticked or unticked, and why not. `employees`: everyone in the office now (with cwd).
 */
export function rowWhy(row, employees, id) {
  const workers = employees.filter((e) => e.role === "worker" && e.cwd && within(e.cwd, row.path));
  const ours = workers.filter((e) => (e.officeId ?? "main") === id), theirs = workers.filter((e) => (e.officeId ?? "main") !== id);
  const chips = [[row.git === false ? "非 git" : row.git ? "git" : null, row.git ? "c-dim" : "c-wait"], [row.mine ? "已指派" : null, "c-check"],
    [row.inside ? `包含於 ${last(row.inside)}` : null, "c-dim"], [row.owner ? `在 ${row.owner}` : null, "c-plan"], [workers.length ? `${workers.length} 位進行中` : null, "c-work"]].filter(([t]) => t);
  const why = row.inside ? `已經包含在指派的 ${last(row.inside)} 裡，不用另外勾。`
    : row.owner ? `屬於 ${row.owner}：一個專案只屬於一間 office。`
    : theirs.length ? `其他 office 的 ${theirs.map((e) => e.name).join("、")} 正在這裡工作，先讓他們離開。`
    : row.mine && ours.length ? `${ours.map((e) => e.name).join("、")} 還在這裡工作（${ours.length} 位進行中），先讓他們離開才能移出。`
    : row.git === false ? "不是 git 專案：做事的人不會有自己的分支，會直接改這個資料夾。" : null;
  return { chips, why, off: !!(row.inside || row.owner || theirs.length || (row.mine && ours.length)) };
}

/** How one of the user's GitHub repositories stands for office `name`: here and its (`mine`), another's, here and nobody's, or not here. */
export function repoState(repo, name) {
  if (!repo.localPath) return "remote";
  return repo.office === name ? "mine" : repo.office ? "other" : "local";
}

/** Whether what was typed in a search box is in any of `texts` (no box, or an empty one: all are). */
export const matches = (q, ...texts) => !q.trim() || texts.some((t) => String(t ?? "").toLowerCase().includes(q.trim().toLowerCase()));

// ---- on the page ----
export function projectSources({ S, C, render, busyDo, loadSettings, toast, ago }, { btn, D, changed, openOffice }) {
  /** The user's repositories as GitHub last answered: null until asked. */
  const G = { list: null, loading: false };

  /** Ask GitHub again (gh is asked afresh): its status is kept for the other parts too. */
  async function loadGithub() {
    if (G.loading) return;
    G.loading = true; render();
    try {
      const r = await fetch("/api/projects/github");
      if (r.status === 401) { S.signIn = true; return; }
      const j = await r.json();
      G.list = r.ok ? j : { status: "error", detail: j.error ?? `hub 回了 ${r.status}` };
      if (C.projects) C.projects.github = { status: G.list.status, ...(G.list.login ? { login: G.list.login } : {}), ...(G.list.detail ? { detail: G.list.detail } : {}) };
    } catch {
      G.list = { status: "error", detail: "連不到 hub" };
    } finally {
      G.loading = false; render();
    }
  }

  /** A clone or a new project posted: 409 for a folder in the way comes back as `exists`, any other refusal at the top of the view. */
  const post = (path, sent, f) => busyDo("focus", async () => {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sent) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { S.signIn = true; throw new Error("請先登入"); }
    if (r.status === 409 && j.why === "exists") return { exists: true, error: j.error };
    if (!r.ok) throw new Error(j.error || `hub 回了 ${r.status}`);
    return j;
  }, { fail: (m) => { f.note = tr(m); } });

  /** After a project was made or cloned: the lists and the office are read again, and what went half right is said. */
  function after(f, r, said) {
    if (C.projects && r.projects) C.projects = { ...C.projects, projects: r.projects };
    f.srcSaid = r.hasCommit === false ? "此 repo 尚無初始 commit，建立工作分支前需先有 commit。" : null;
    if (r.assignError) f.note = `${r.project} 已經下載好，但沒有指派成功：${tr(r.assignError)}`;
    else toast(said);
    void loadSettings("office");
    void loadSettings("projects");
    if (G.list) void loadGithub();
  }

  /** A command to run on the Mac, a button that copies it, and one to ask gh again. */
  function ghCard(status) {
    const help = ghHelp(status);
    if (!help) return null;
    const copy = h("button", { type: "button", class: "btn", onclick: async () => {
      try { await navigator.clipboard.writeText(help.cmd); copy.textContent = "已複製"; } catch { getSelection()?.selectAllChildren(code); copy.textContent = "已選取，按 ⌘C 複製"; }
    } }, "複製指令");
    const code = h("code", { class: "cmd" }, help.cmd);
    return h("div", { class: "ghhelp", role: "status", "data-gh": status.status }, h("b", {}, help.title), note(help.say),
      status.status === "error" && status.detail ? h("pre", { class: "cmd" }, status.detail) : null,
      code, line(copy, btn(G.loading ? "檢查中…" : "重新檢查", () => void loadGithub(), "", G.loading)));
  }

  /** A search box that hides the rows that do not match in place: what is typed and where the caret is stay. */
  function search(key, label, rows) {
    const box = field(D, key, { type: "search", placeholder: label, "aria-label": label, class: "srcfind" });
    const apply = () => { for (const r of rows) r.hidden = !matches(box.value, r.dataset.find); };
    box.addEventListener("input", apply);
    apply();
    return box;
  }

  /** The three ways, as buttons: the one shown is pressed. */
  const modes = (f, on) => h("div", { class: "srcmode", role: "group", "aria-label": "專案從哪裡來" }, SOURCES.map(([k, label]) =>
    h("button", { type: "button", class: f.src === k ? "on" : "", "aria-pressed": String(f.src === k), // The view is not drawn again under a box being typed in: one left there (Safari does not move it to a button pressed) lets go first.
    onclick: () => { document.activeElement?.blur?.(); f.src = k; f.srcSaid = null; on?.(k); render(); } }, label)));

  // ---- a folder already there ----
  function folders(f, o, rows, give) {
    const employees = S.state?.employees ?? [];
    const els = rows.map((p) => {
      const w = rowWhy(p, employees, o?.id ?? null), ticked = p.mine || !!p.inside;
      return h("label", { class: `prow${w.off ? " off" : ""}`, "data-find": `${p.name} ${p.owner ?? ""}` },
        h("input", { type: "checkbox", checked: ticked, disabled: w.off || !!S.busy, onchange: (e) => give(p, e.target.checked) }),
        h("span", { class: "nm" }, p.name), w.chips.map(([t, c]) => h("span", { class: `chip ${c}` }, t)),
        w.why ? h("span", { class: "why" }, w.why) : null);
    });
    return [line(search(`src:${o?.id ?? "new"}:find`, "搜尋資料夾", els), btn("重新掃描", () => void loadSettings("projects"))),
      els.length ? h("div", { class: "prows" }, els) : note(`${C.projects.root ?? "專案資料夾"} 裡沒有專案。`)];
  }

  // ---- GitHub ----
  function github(f, o, give) {
    if (!G.list || (G.loading && !G.list.repos)) return [G.loading || !G.list ? note("正在問 GitHub…") : null];
    if (G.list.status !== "ready") return [ghCard(G.list)];
    const clone = async (repo, dirName) => {
      f.cloning = repo.nameWithOwner;
      const r = await post("/api/projects/clone", { repo: repo.nameWithOwner, officeId: o.id, ...(dirName ? { dirName } : {}) }, f);
      f.cloning = null;
      if (!r) return render();
      if (r.exists) { f.srcClash = { repo: repo.nameWithOwner, error: tr(r.error) }; return render(); }
      f.srcClash = null; D.delete(`src:dir:${repo.nameWithOwner}`);
      after(f, r, `${repo.nameWithOwner} 下載好了，給 ${o.name} 了`);
    };
    const els = (G.list.repos ?? []).map((repo) => {
      const state = repoState(repo, o.name), local = state === "mine" || state === "local", clash = f.srcClash?.repo === repo.nameWithOwner;
      const doing = f.cloning === repo.nameWithOwner;
      return h("div", { class: `prow${state === "other" ? " off" : ""}`, "data-find": `${repo.nameWithOwner} ${repo.description}` },
        local ? h("input", { type: "checkbox", checked: state === "mine", disabled: !!S.busy, "aria-label": `${repo.nameWithOwner} 給 ${o.name}`, onchange: (e) => give({ name: repo.name, path: repo.localPath }, e.target.checked) }) : null,
        h("span", { class: "nm" }, repo.nameWithOwner), repo.isPrivate ? h("span", { class: "chip c-dim" }, "私有") : null,
        repo.updatedAt && ago ? h("span", { class: "chip c-dim" }, `更新 ${ago(Date.parse(repo.updatedAt))}`) : null,
        repo.localPath ? h("span", { class: "chip c-check" }, "已在本機") : null,
        state === "other" ? h("span", { class: "why" }, `已在本機，屬於 ${repo.office}：一個專案只屬於一間 office。`) : null,
        state === "local" ? h("span", { class: "why" }, `已在本機的 ${last(repo.localPath)}，勾選就給 ${o.name}。`) : null,
        state === "remote" ? h("button", { type: "button", class: "btn", disabled: !!S.busy, onclick: () => void clone(repo) }, doing ? "下載中…" : "下載並指派") : null,
        clash ? renameAfterClash(f, repo, clone) : null);
    });
    return [G.list.login ? note(`以 ${G.list.login} 的身分列出，最多 100 個。`) : null,
      line(search(`src:${o.id}:gh`, "搜尋 repo", els), btn(G.loading ? "讀取中…" : "重新整理", () => void loadGithub(), "", G.loading)),
      els.length ? h("div", { class: "prows" }, els) : note("這個帳號在 GitHub 上沒有 repo。")];
  }
  /** A folder of that name is there already: another name for the clone, or the folder that is there. */
  function renameAfterClash(f, repo, clone) {
    const key = `src:dir:${repo.nameWithOwner}`, box = field(D, key, { placeholder: "換一個資料夾名稱", "aria-label": `${repo.nameWithOwner} 的資料夾名稱` }, "input", `${repo.name}-2`);
    const hint = h("span", { class: "why" }), go = h("button", { type: "button", class: "btn primary", disabled: !!S.busy, onclick: () => void clone(repo, box.value.trim()) }, "用這個名稱下載");
    const check = () => { const why = nameProblem(box.value, C.projects?.projects ?? []); hint.textContent = why ?? ""; go.disabled = !!S.busy || !!why; };
    box.addEventListener("input", check);
    check();
    return h("div", { class: "clash" }, bad(f.srcClash.error), line(box, go), hint,
      line(h("span", { class: "note" }, "或是那個資料夾就是它："), h("button", { type: "button", class: "btn", onclick: () => { f.src = "folders"; f.srcClash = null; render(); } }, "到「現有資料夾」勾選")));
  }

  // ---- a new one ----
  function fresh(f, o) {
    const status = C.projects?.github, ready = status?.status === "ready";
    const box = field(D, `src:${o.id}:new`, { placeholder: "名稱，例如 my-site", "aria-label": "新專案的名稱" });
    const hint = h("span", { class: "why", "aria-live": "polite" });
    const gh = h("input", { type: "checkbox", checked: ready && !!f.withGh, disabled: !ready || !!S.busy, onchange: (e) => { f.withGh = e.target.checked; } });
    const make = h("button", { type: "button", class: "btn primary", disabled: true, onclick: async () => {
      const name = box.value.trim(), r = await post("/api/projects/create", { name, github: ready && !!f.withGh, officeId: o.id }, f);
      if (!r) return;
      if (r.exists) { hint.textContent = tr(r.error); return; }
      D.delete(`src:${o.id}:new`); f.withGh = false;
      after(f, r, `${name} 建好了，給 ${o.name} 了${r.github ? `（GitHub：${r.github}）` : ""}`);
    } }, "建立並指派");
    const check = () => { const why = box.value ? nameProblem(box.value, C.projects?.projects ?? []) : null; hint.textContent = why ?? ""; make.disabled = !!S.busy || !box.value.trim() || !!why; };
    box.addEventListener("input", check);
    check();
    return [note(`在 ${C.projects?.root ?? "專案資料夾"} 裡開一個新資料夾，放好 README 並做第一個 commit（main 分支）。`), line(box), hint,
      h("label", { class: `prow${ready ? "" : " off"}` }, gh, h("span", { class: "nm" }, "同時建立私有 GitHub repo"),
        ready ? null : h("span", { class: "why" }, status ? "GitHub 現在不能用，原因和處理方式在下面。" : "正在確認 GitHub…")),
      ready ? null : status ? ghCard(status) : null, line(make)];
  }

  /** An office's part: its projects, from any of the three. */
  function pick(f, o, rows) {
    f.src ??= "folders";
    if (f.src === "github" && !G.list && !G.loading) void loadGithub();
    const give = (p, on) => changed({ id: o.id, projects: on ? [...o.projects, p.path] : o.projects.filter((q) => q !== p.path) }, on ? `${p.name} 給 ${o.name} 了` : `${p.name} 不在 ${o.name} 了`, f);
    return part("專案", note("一個專案只屬於一間 office。還沒有 office 的專案，交辦時會自動開一間。"), h("div", { class: "src" },
      modes(f), f.srcSaid ? note(f.srcSaid) : null,
      f.src === "github" ? github(f, o, give) : f.src === "new" ? fresh(f, o) : folders(f, o, rows, give)));
  }

  /** The part of a new office: folders ticked go with it; GitHub and a new project are done in it once it is open. */
  function pickNew(f, rows) {
    f.src ??= "folders";
    f.pick ??= [];
    const give = (p, on) => { f.pick = on ? [...f.pick, p.path] : f.pick.filter((q) => q !== p.path); render(); };
    const marked = rows.map((p) => ({ ...p, mine: f.pick.includes(p.path), inside: f.pick.find((q) => q !== p.path && within(p.path, q)) ?? null }));
    return h("div", { class: "src" }, h("h3", {}, "專案"), modes(f),
      f.src === "folders" ? folders(f, null, marked, give)
        : note(f.src === "github" ? "按「開 office」之後會直接打開這間 office 的 GitHub 頁，在那裡下載 repo 並指派。" : "按「開 office」之後會直接打開這間 office 的「建立新專案」，在那裡取名、建立並指派。"));
  }

  return { pick, pickNew, loadGithub, openWith: (id, f) => openOffice(id, f.src) };
}
