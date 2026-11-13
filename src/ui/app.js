// Panel + state. Talks to the hub over SSE/HTTP and drives the 3D office.
import { createOffice } from "/office.js";
import { amount, explain, teamRows, total } from "/spend.js";
import { light, summary, explain as explainAccount } from "/accounts.js";
import { conversation, createTalk, snippet } from "/talk.js";

// Which of each person's words you have opened is this browser's own note, kept across reloads.
const READ_KEY = "openplan.read";
const loadRead = () => { try { return JSON.parse(localStorage.getItem(READ_KEY)) ?? {}; } catch { return {}; } };
const saveRead = () => { try { localStorage.setItem(READ_KEY, JSON.stringify(state.talk.readAt)); } catch {} };

const state = { employees: new Map(), tasks: new Map(), permissions: new Map(), questions: new Map(), plans: new Map(), meetings: new Map(), spend: new Map(), accounts: new Map(),
  talk: createTalk(loadRead()), // what everyone said, and what of it is unopened
  doing: new Map() };           // employeeId -> the last tool they used in the turn that is running
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const PLATFORM = { claude: "Claude Code", codex: "Codex", agy: "Antigravity" };
const post = (name, body) => fetch(`/api/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; })
  .catch((e) => log(`! ${e.message}`));

let selected = null, search = "";
let talking = null, talkingSince = 0; // whose balloon is open on the map, and what was already read when it opened
const office = createOffice($("#office"), {
  onSelect: (sel) => {
    selected = sel;
    if (!(sel?.type === "employee" && sel.id === talking)) closeTalk();
    if (sel?.type === "employee" && state.talk.unread(sel.id)) openTalk(sel.id); else render();
  },
  onTalk: (id) => openTalk(id),
});
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// ---- the balloon: what one person said, over their head on the map ------------------------
function openTalk(id) {
  if (!state.employees.has(id)) return;
  if (talking !== id) { talking = id; talkingSince = state.talk.readAt[id] ?? 0; $("#say-body").dataset.key = ""; }
  if (state.talk.read(id)) saveRead();
  $("#say").hidden = false;
  office.pin($("#say"), id);
  render();
}
function closeTalk() {
  if (!talking) return;
  talking = null;
  $("#say").hidden = true;
  office.pin(null, null);
}
const STATUS = { working: "working", waiting: "waiting for you", starting: "starting", idle: "idle", offline: "offline", error: "error" };
function renderSay() {
  if (!talking) return;
  const e = state.employees.get(talking);
  if (!e) return closeTalk();
  const doing = e.status === "working" ? state.doing.get(e.id) : undefined;
  $("#say-dot").className = `dot ${e.platform}`;
  $("#say-name").textContent = (e.role === "manager" ? "★ " : "") + e.name;
  $("#say-status").textContent = `${PLATFORM[e.platform]} · ${STATUS[e.status] ?? e.status}${doing ? ` · ${snippet(doing, 40)}` : ""}`;
  $("#say-form").text.placeholder = e.role === "manager" ? `Tell ${e.name} what you want done…` : `Say to ${e.name}…`;
  const lines = conversation([...state.tasks.values()], state.talk, e.id).slice(-30);
  const body = $("#say-body"), key = `${e.id}:${lines.length}:${lines.at(-1)?.at ?? 0}:${e.status === "working"}`;
  if (body.dataset.key === key) return;
  body.dataset.key = key;
  let about;
  body.innerHTML = lines.map((l) => {
    const task = l.taskId !== about ? state.tasks.get(l.taskId) : undefined;
    about = l.taskId;
    const re = l.who === "them" && task ? ` · on “${esc(snippet(task.title, 48))}”` : "";
    return `<div class="line ${l.who}${l.who === "them" && l.at > talkingSince ? " unread" : ""}"><time>${clock(l.at)}${re}</time>${esc(l.text)}</div>`;
  }).join("") + (e.status === "working" ? '<div><span class="typing"><i></i><i></i><i></i></span></div>' : "") ||
    `<div class="muted">${esc(e.name)} has not said anything yet.</div>`;
  body.scrollTop = body.scrollHeight;
}
// The line under the manager chat: something is happening even before the first word comes back.
function renderTyping() {
  const m = [...state.employees.values()].find((e) => e.role === "manager"), el = $("#typing");
  const doing = m && state.doing.get(m.id);
  const html = !m ? "" : m.status === "working" ? `<span class="typing"><i></i><i></i><i></i></span><span>${esc(m.name)} is working${doing ? ` · ${esc(snippet(doing, 60))}` : "…"}</span>`
    : m.status === "waiting" ? `${esc(m.name)} is waiting for you: see “Needs you” below.` : m.status === "starting" ? `${esc(m.name)} is starting…` : "";
  if (el.dataset.html === html) return; // rewriting it would start the dots' animation over
  el.dataset.html = html; el.innerHTML = html; el.hidden = !html;
  el.classList.toggle("waiting", m?.status === "waiting");
}

// ---- rendering -------------------------------------------------------------
function render() {
  const emps = [...state.employees.values()];
  const tasks = [...state.tasks.values()];
  // someone who has left is still known by name from the spend ledger
  const name = (id) => state.employees.get(id)?.name ?? (id === "user" ? "you" : id === "hub" ? "hub" : state.spend.get(id)?.name ?? "?");
  const office$ = total([...state.spend.values()]);
  $("#counts").textContent = `${emps.length} people · ${tasks.filter((t) => t.status === "running").length} running · ${tasks.filter((t) => t.status === "queued").length} queued${amount(office$) ? ` · ${amount(office$)} spent` : ""}`;
  $("#counts").title = amount(office$) ? `Everyone, the people who left included.\n${explain(office$)}` : "";
  // what one person or one team has spent, as a small figure with the breakdown on hover
  const cost = (s) => (amount(s) ? `<span class="cost" title="${esc(explain(s))}">${amount(s)}</span>` : "");
  const folder = (p) => esc(p.split("/").filter(Boolean).pop() ?? p);

  // the vendor accounts: signed in or not, and how their usage limits stand
  $("#accounts").innerHTML = state.watched ? Object.keys(PLATFORM).map((p) => {
    const a = state.accounts.get(p);
    return `<div class="acct" title="${esc(explainAccount(a, PLATFORM[p]))}"><i class="lamp ${light(a)}"></i><b>${PLATFORM[p]}</b> <span class="muted">${esc(summary(a))}</span></div>`;
  }).join("") + '<button class="small" id="recheck" title="Ask the three CLIs again. The office also asks every five minutes.">↻</button>' : "";

  // manager
  const manager = emps.find((e) => e.role === "manager");
  for (const el of $("#instruct").elements) el.disabled = !manager;
  $("#nomanager").hidden = Boolean(manager);
  $("#instruct textarea").placeholder = manager ? `Tell ${manager.name} what you want done…` : "Hire a manager first, then tell them what you want done.";
  // the exchange with the manager, rebuilt from what the hub keeps, so it is still there after a reload
  const chat = $("#chat"), said = manager ? conversation(tasks, state.talk, manager.id).slice(-40) : [];
  const chatKey = `${manager?.id}:${said.length}:${said.at(-1)?.at ?? 0}:${state.talk.readAt[manager?.id] ?? 0}`;
  if (chat.dataset.key !== chatKey) {
    chat.dataset.key = chatKey;
    chat.innerHTML = said.map((l) => (l.who === "you" ? `<div class="me">You: ${esc(l.text)}</div>`
      : `<div class="mgr${l.unread ? " unread" : ""}" data-talk="${manager.id}" title="Open over ${esc(manager.name)}'s head on the map">${esc(manager.name)}: ${esc(l.text)}</div>`)).join("");
    chat.scrollTop = chat.scrollHeight;
  }
  renderTyping();
  const unread = state.talk.unreadTotal();
  document.title = unread ? `(${unread}) Openplan` : "Openplan";

  // needs you
  const meeting = [...state.meetings.values()].find((m) => m.status !== "done");
  const plans = [...state.plans.values()];
  const deps = (i) => (i.dependsOn?.length ? `<span class="muted"> ← ${i.dependsOn.join(", ")}</span>` : "");
  const accept = (i) => (i.accept?.length ? `<ul class="accept">${i.accept.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : "");
  // The gate is run by the office itself, so its result is shown apart from what the workers reported.
  const gateOf = (p) => {
    const g = p.gateRun;
    if (!p.gate) return p.status === "done" || p.status === "running" ? '<div class="muted">no gate: rests on the workers\' own reports</div>' : "";
    if (!g || (p.status === "running" && g.status !== "running")) return `<div class="muted">gate <code>${esc(p.gate)}</code> runs when every item is done${g?.status === "failed" ? " (failed last time)" : ""}</div>`;
    const last = g.results.at(-1);
    const how = g.status === "running" ? "running…" : g.status === "passed" ? "passed" : g.status === "cancelled" ? "cancelled" : last?.timedOut ? "failed: time limit" : last?.exitCode == null ? "failed: could not run" : `failed: exit ${last.exitCode}`;
    return `<div class="gate"><span class="st ${g.status === "passed" ? "done" : g.status === "failed" ? "failed" : "running"}">gate ${how}</span> <code>${esc(g.command)}</code>
      ${p.status === "blocked" && g.status === "failed" ? `<button class="small" data-gate="${p.id}" title="Run the gate again; you can correct the command first">Re-run</button>` : ""}
      ${last?.output && g.status !== "passed" ? `<details><summary class="muted">output</summary><pre>${esc(last.output.slice(-3000))}</pre></details>` : ""}</div>`;
  };
  $("#pending").innerHTML =
    plans.filter((p) => p.status === "proposed").map((p) => `
      <div class="pending plan"><b>${esc(name(p.proposedBy))}</b> proposes a plan: <b>${esc(p.title)}</b>
        <ul class="items">${p.items.map((i) => `<li><code>${esc(i.id)}</code> ${i.kind === "check" ? '<span class="st">check</span> ' : ""}<b>${esc(i.to)}</b>: ${esc(i.title)}${deps(i)}<div class="muted">${esc(i.body).slice(0, 200)}</div>${accept(i)}</li>`).join("")}</ul>
        <form data-plan="${p.id}">
          <label class="gateline" title="A shell command the office itself runs on the result when every item is done. Exit code 0 means the plan is done; anything else sends it back. It runs with your permissions and without a permission prompt: approving the plan approves this command.">Gate <input class="grow mono" name="gate" value="${esc(p.gate ?? "")}" placeholder="e.g. npm ci && npm test (empty: trust the workers' reports)"></label>
          <div class="gatehint">The office runs this itself when every item is done, with your permissions and without a prompt. Approving the plan approves this command. Empty: the result rests on the workers' reports.</div>
          <div style="display:flex;gap:6px;margin-top:6px"><button class="primary small" name="approve" value="1">Approve &amp; run</button> <input class="grow" name="note" placeholder="reason (optional)"><button class="small" name="reject" value="1">Reject</button></div></form></div>`).join("") +
    (meeting ? `<div class="pending soft">Meeting in progress: <b>${esc(meeting.topic)}</b> · ${meeting.proposals.length}/${meeting.attendees.length} proposals in</div>` : "") +
    [...state.permissions.values()].map((p) => `
      <div class="pending"><b>${esc(name(p.employeeId))}</b> asks permission<br><code>${esc(p.title)}</code>${p.detail ? `<div class="muted">${esc(p.detail).slice(0, 300)}</div>` : ""}<div style="margin-top:6px">
        <button class="primary small" data-allow="${p.id}">Allow</button> <button class="small" data-deny="${p.id}">Deny</button></div></div>`).join("") +
    [...state.questions.values()].map((q) => `
      <div class="pending${q.forManager ? " soft" : ""}"><b>${esc(name(q.employeeId))}</b> asks${q.forManager ? " the manager" : ""}: ${esc(q.text)}
        <form data-reply="${q.id}" style="margin-top:6px"><input class="grow" name="text" placeholder="your answer" required><button class="primary small">Reply</button></form></div>`).join("") ||
    '<div class="muted">Nothing waiting.</div>';
  $("#needs").classList.toggle("hot", plans.filter((p) => p.status === "proposed").length + state.permissions.size + [...state.questions.values()].filter((q) => !q.forManager).length > 0);

  // plans in progress (the hub's loop), newest first; finished ones linger at the bottom
  const live = plans.filter((p) => p.status !== "proposed").sort((x, y) => y.updatedAt - x.updatedAt).slice(0, 6);
  $("#plans").innerHTML = live.map((p) => `
    <div class="plan ${p.status}"><div><b>${esc(p.title)}</b> <span class="st ${p.status}">${p.status}</span>
      ${p.status === "running" || p.status === "gating" || p.status === "blocked" ? `<button class="small" data-cancel-plan="${p.id}" style="float:right">Cancel</button>` : ""}
      ${p.status === "done" && p.branch && !p.landed?.at ? `<button class="primary small" data-land-plan="${p.id}" style="float:right" title="Merge ${esc(p.branch)} into the project's checkout">Land</button>` : ""}</div>
      ${p.branch ? `<div class="muted">${p.landed?.at ? "landed in the project" : `on branch <code>${esc(p.branch)}</code>${p.status === "done" ? ", not in your checkout yet" : ""}`}</div>` : ""}
      <ul class="items">${p.items.map((i) => `<li data-task="${i.taskId ?? ""}"><span class="st ${i.status}">${i.status}</span> <code>${esc(i.id)}</code> ${i.kind === "check" ? "🔍 " : ""}${esc(i.title)} <span class="muted">→ ${esc(i.to)}</span>${deps(i)}${i.reworks ? ` <span class="muted" title="Sent back to resolve conflicts with integrated work${i.conflicts ? ` in ${esc(i.conflicts.join(", "))}` : ""}">↻ conflict</span>` : ""}${i.summary ? `<div class="muted">${esc(i.summary).slice(0, 160)}</div>` : ""}</li>`).join("")}</ul>
      ${gateOf(p)}
    </div>`).join("") || '<div class="muted">No plan running. Large instructions become plans; the office runs them step by step.</div>';

  // selected
  const det = $("#detail");
  if (selected?.type === "employee" && state.employees.has(selected.id)) {
    const e = state.employees.get(selected.id);
    const mine = tasks.filter((t) => t.assigneeId === e.id).slice(-5).reverse();
    const last = state.talk.of(e.id).filter((s) => !s.fromUser).at(-1);
    det.hidden = false;
    $("#detail-body").innerHTML = `
      <div><span class="dot ${e.platform}" style="display:inline-block"></span> <b>${esc(e.name)}</b> ${e.role === "manager" ? '<span class="role">manager</span>' : ""} <span class="muted">${e.gender === "f" ? "♀" : "♂"} · ${PLATFORM[e.platform]}</span></div>
      <div class="muted">${esc(e.cwd)}</div>
      <div class="muted" style="white-space:pre-wrap">${state.spend.has(e.id) ? `Spent ${cost(state.spend.get(e.id))} · ${esc(explain(state.spend.get(e.id)))}` : "Nothing used yet."}</div>
      <div class="status ${e.status}">${e.status}${e.currentTaskId ? " · " + esc(state.tasks.get(e.currentTaskId)?.title ?? "") : ""}</div>
      ${last ? `<div class="tk lastsaid" data-talk="${e.id}" title="Open what ${esc(e.name)} said, over their head on the map"><span class="muted">said at ${clock(last.at)}:</span> ${esc(snippet(last.text, 160))}</div>` : ""}
      <div style="margin:8px 0"><button class="small" data-talk="${e.id}" data-write="1">Talk…</button> <button class="small" data-stop="${e.id}">Stop</button> <button class="small" data-fire="${e.id}">Fire</button></div>
      ${mine.map((t) => `<div class="tk muted">${esc(t.title)} <span class="st ${t.status}">${t.status}</span></div>`).join("")}`;
  } else if (selected?.type === "task" && state.tasks.has(selected.id)) {
    const t = state.tasks.get(selected.id);
    det.hidden = false;
    $("#detail-body").innerHTML = `<b>${esc(t.title)}</b> <span class="st ${t.status}">${t.status}</span>
      <div class="muted">→ ${esc(name(t.assigneeId))} · from ${esc(name(t.createdBy))} · ${new Date(t.createdAt).toLocaleTimeString()}</div>
      <div style="white-space:pre-wrap;font-size:13px;margin-top:6px">${esc(t.body)}</div>
      ${t.summary ? `<div style="margin-top:6px"><b>Summary:</b> ${esc(t.summary)}</div>` : ""}`;
  } else if (selected?.type === "project") {
    det.hidden = false;
    const here = emps.filter((e) => e.cwd === selected.id && e.role !== "manager");
    const team = teamRows(state.spend, selected.id).sort((x, y) => y.usd - x.usd);
    $("#detail-body").innerHTML = `<b>${esc(selected.id)}</b><div class="muted">${here.map((e) => esc(e.name)).join(", ") || "nobody here"}</div>
      ${team.length ? `<div style="margin-top:6px">Team spend ${cost(total(team))}</div>${team.map((s) => `<div class="tk muted">${esc(s.name)} · ${PLATFORM[s.platform]}${state.employees.has(s.employeeId) ? "" : " · left"} ${cost(s)}</div>`).join("")}` : '<div class="muted">Nothing used yet.</div>'}`;
  } else det.hidden = true;

  // team: the manager, then one group per project with what that team has spent
  const person = (e) => `
    <div class="row${selected?.type === "employee" && selected.id === e.id ? " sel" : ""}" data-emp="${e.id}">
      <span class="dot ${e.platform}" title="${PLATFORM[e.platform]}"></span>
      <div class="grow"><b>${esc(e.name)}</b> ${e.role === "manager" ? '<span class="role">manager</span>' : ""} ${state.talk.unread(e.id) ? `<button class="unreadbadge" data-talk="${e.id}" title="${esc(e.name)} said something you have not opened">💬 ${state.talk.unread(e.id)}</button>` : ""} ${cost(state.spend.get(e.id))} <span class="muted">${e.gender === "f" ? "♀" : "♂"} · ${PLATFORM[e.platform]}${e.role === "manager" ? " · " + folder(e.cwd) : ""}</span><br>
        <span class="muted status ${e.status}">${e.meetingId ? "in a meeting · " : ""}${e.status}${e.currentTaskId ? " · " + esc(state.tasks.get(e.currentTaskId)?.title ?? "") : ""}</span>${e.unlanded ? `<br><span class="muted">${e.unlanded} unlanded commit${e.unlanded > 1 ? "s" : ""} on <code>${esc(e.branch)}</code></span>` : ""}</div>
      ${e.unlanded && !e.currentTaskId ? `<button class="primary small" data-land-desk="${e.id}" title="Merge ${esc(e.branch)} into the project's checkout">Land</button>` : ""}
    </div>`;
  const workers = emps.filter((e) => e.role !== "manager");
  // projects with someone in them first, then those whose whole team has left but whose spend stays
  const projects = [...new Set([...workers.map((e) => e.cwd), ...[...state.spend.values()].filter((s) => s.role !== "manager").map((s) => s.project)])];
  $("#employees").innerHTML = emps.filter((e) => e.role === "manager").map(person).join("") + projects.map((p) => {
    const here = workers.filter((e) => e.cwd === p), rows = teamRows(state.spend, p), left = rows.filter((s) => !state.employees.has(s.employeeId));
    return `<div class="team${selected?.type === "project" && selected.id === p ? " sel" : ""}" data-project="${esc(p)}" title="${esc(p)}"><b>${folder(p)}</b> ${cost(total(rows))} <span class="muted">${here.length ? `${here.length} ${here.length > 1 ? "people" : "person"}` : "nobody here now"}${left.length ? ` · ${amount(total(left))} of it by ${left.map((s) => esc(s.name)).join(", ")}, who left` : ""}</span></div>` + here.map(person).join("");
  }).join("") || '<div class="muted">Nobody hired yet. Open "Hire someone" below.</div>';
  $("#assignee").innerHTML = emps.filter((e) => e.role !== "manager").map((e) => `<option value="${e.id}">${esc(e.name)} (${PLATFORM[e.platform]})</option>`).join("");

  // tasks
  const q = search.trim().toLowerCase();
  const shown = tasks.filter((t) => !q || t.title.toLowerCase().includes(q) || t.body.toLowerCase().includes(q) || (t.summary ?? "").toLowerCase().includes(q)).reverse().slice(0, 40);
  $("#tasks").innerHTML = shown.map((t) => `
    <div class="tk${selected?.type === "task" && selected.id === t.id ? " sel" : ""}" data-task="${t.id}"><b>${esc(t.title)}</b><span class="st ${t.status}">${t.status}</span>
      <div class="muted">→ ${esc(name(t.assigneeId))}${t.createdBy !== "user" ? " · from " + esc(name(t.createdBy)) : ""}${t.summary ? " · " + esc(t.summary).slice(0, 140) : ""}</div></div>`).join("") || '<div class="muted">No tasks yet.</div>';

  renderSay();
  office.update(state);
}

function log(line) {
  const el = $("#log");
  el.textContent += `${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })} ${line}\n`;
  el.scrollTop = el.scrollHeight;
}

// ---- events ----------------------------------------------------------------
function apply(ev) {
  switch (ev.type) {
    case "snapshot":
      state.employees = new Map(ev.employees.map((e) => [e.id, e]));
      state.tasks = new Map(ev.tasks.map((t) => [t.id, t]));
      state.permissions = new Map(ev.permissions.map((p) => [p.id, p]));
      state.questions = new Map(ev.questions.map((q) => [q.id, q]));
      state.plans = new Map((ev.plans ?? []).map((p) => [p.id, p]));
      state.meetings = new Map((ev.meetings ?? []).map((m) => [m.id, m]));
      state.spend = new Map((ev.spend ?? []).map((s) => [s.employeeId, s]));
      state.accounts = new Map((ev.accounts ?? []).map((a) => [a.platform, a]));
      state.watched ||= state.accounts.size > 0;
      state.talk.load(ev.said ?? []);
      for (const id of Object.keys(state.talk.readAt)) if (!state.employees.has(id)) delete state.talk.readAt[id];
      break;
    case "said": {
      const s = ev.said, emp = state.employees.get(s.employeeId);
      state.talk.add(s);
      if (talking === s.employeeId && state.talk.read(talking)) saveRead(); // the balloon is open: it is being read
      if (!s.fromUser && emp?.role !== "manager") log(`${emp?.name ?? s.employeeId.slice(0, 6)}: ${snippet(s.text, 200)}`);
      break;
    }
    case "account": {
      const was = state.accounts.get(ev.account.platform), a = ev.account;
      state.accounts.set(a.platform, a); state.watched = true;
      if (was && light(was) !== light(a)) log(`${PLATFORM[a.platform]}: ${summary(a)}`);
      else if (!was && light(a) !== "ok") log(`${PLATFORM[a.platform]}: ${summary(a)}`);
      break;
    }
    case "spend": state.spend.set(ev.spend.employeeId, ev.spend); break;
    case "employee": {
      const was = state.employees.get(ev.employee.id);
      state.employees.set(ev.employee.id, ev.employee);
      if (!was) log(`${ev.employee.name} joined (${PLATFORM[ev.employee.platform]}${ev.employee.role === "manager" ? ", manager" : ""})`);
      else if (was.status !== ev.employee.status && ev.employee.status === "waiting") log(`${ev.employee.name} is waiting for you`);
      break;
    }
    case "employee_removed":
      log(`${state.employees.get(ev.id)?.name ?? "someone"} left`);
      state.employees.delete(ev.id); state.doing.delete(ev.id); state.talk.forget(ev.id); saveRead();
      if (talking === ev.id) closeTalk();
      break;
    case "task": {
      const was = state.tasks.get(ev.task.id);
      state.tasks.set(ev.task.id, ev.task);
      const t = ev.task, who = state.employees.get(t.assigneeId)?.name ?? "?";
      if (!was) {
        if (state.employees.has(t.createdBy)) { office.carry(t.createdBy, t.assigneeId); log(`${state.employees.get(t.createdBy).name} → ${who}: ${t.title}`); }
        else if (t.createdBy === "user") log(`you → ${who}: ${t.title}`);
      } else if (was.status !== t.status && (t.status === "done" || t.status === "failed")) log(`${who} ${t.status}: ${t.title}${t.summary ? " — " + t.summary : ""}`);
      break;
    }
    case "permission": state.permissions.set(ev.permission.id, ev.permission); break;
    case "permission_resolved": state.permissions.delete(ev.id); break;
    case "question": state.questions.set(ev.question.id, ev.question); break;
    case "question_resolved": state.questions.delete(ev.id); break;
    case "plan": {
      const was = state.plans.get(ev.plan.id), p = ev.plan;
      state.plans.set(p.id, p);
      if (!was) log(`${state.employees.get(p.proposedBy)?.name ?? "manager"} submitted a plan: ${p.title}`);
      else if (was.status !== p.status) log(p.status === "gating" ? `running the gate for ${p.title}: ${p.gate}` : `plan ${p.status}${p.gateRun?.status === "failed" && p.status === "blocked" ? " (the gate failed)" : p.gateRun?.status === "passed" && p.status === "done" ? " (the gate passed)" : ""}: ${p.title}`);
      else if (!was.landed?.at && p.landed?.at) log(`plan landed in the project: ${p.title}`);
      else for (const i of p.items) {
        const w = was.items.find((x) => x.id === i.id);
        if (w && w.status !== i.status && (i.status === "blocked" || i.status === "failed")) log(`plan item ${i.id} ${i.status}: ${i.title}`);
        if (w && (i.reworks ?? 0) > (w.reworks ?? 0)) log(`plan item ${i.id} conflicts with integrated work (${(i.conflicts ?? []).join(", ")}); sent back to ${i.to}`);
      }
      break;
    }
    case "plan_resolved": break;
    case "plan_removed": state.plans.delete(ev.id); break;
    case "meeting": {
      const was = state.meetings.get(ev.meeting.id);
      state.meetings.set(ev.meeting.id, ev.meeting);
      if (!was) log(`meeting convened: ${ev.meeting.topic}`);
      else if (ev.meeting.status === "done" && was.status !== "done") log(`meeting over: ${ev.meeting.topic} (${ev.meeting.proposals.length} proposals)`);
      break;
    }
    case "agent": {
      const e = ev.event, emp = state.employees.get(ev.employeeId), who = emp?.name ?? ev.employeeId.slice(0, 6);
      // their words arrive as "said"; here only what they do
      if (e.type === "tool") {
        const what = `${e.name}${e.title ? " " + e.title.split("\n")[0].slice(0, 80) : ""}`;
        state.doing.set(ev.employeeId, what);
        if (e.state !== "started") log(`${who} ${what}`);
      } else if (e.type === "done") state.doing.delete(ev.employeeId);
      else if (e.type === "log") log(`${who} · ${e.message}`);
      else return;
      renderTyping(); renderSay();
      return;
    }
  }
  render();
}

const es = new EventSource("/events");
es.onopen = () => ($("#conn").textContent = "connected");
es.onerror = () => ($("#conn").textContent = "disconnected");
es.onmessage = (m) => apply(JSON.parse(m.data));

// ---- actions ---------------------------------------------------------------
function sendInstruction() {
  const ta = $("#instruct textarea"), text = ta.value.trim();
  if (!text || ta.disabled) return;
  post("instruct", { text }); ta.value = "";
  // answering the manager means its words were read
  const m = [...state.employees.values()].find((e) => e.role === "manager");
  if (m && state.talk.read(m.id)) { saveRead(); render(); }
}
$("#instruct").onsubmit = (e) => { e.preventDefault(); sendInstruction(); };
$("#instruct textarea").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendInstruction(); } };

// ---- voice input (Web Speech API; Chrome/Safari/Edge on localhost) --------
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Speech) {
  const mic = $("#mic"), bar = $("#micbar"), lang = $("#miclang"), ta = $("#instruct textarea");
  mic.hidden = false;
  try { lang.value = localStorage.getItem("openplan.lang") || (navigator.language.startsWith("zh") ? "zh-TW" : navigator.language.startsWith("ja") ? "ja-JP" : "en-US"); } catch {}
  lang.onchange = () => { try { localStorage.setItem("openplan.lang", lang.value); } catch {} };
  let rec = null, base = "";
  const stop = () => { rec?.stop(); };
  const start = () => {
    rec = new Speech();
    rec.lang = lang.value; rec.continuous = true; rec.interimResults = true;
    base = ta.value ? ta.value.replace(/\s*$/, " ") : "";
    rec.onresult = (ev) => {
      let final = "", interim = "";
      for (let i = 0; i < ev.results.length; i++) (ev.results[i].isFinal ? (final += ev.results[i][0].transcript) : (interim += ev.results[i][0].transcript));
      ta.value = base + final + interim;
      $("#micstate").textContent = interim ? "Listening… " + interim.slice(-40) : "Listening…";
    };
    let failed = false;
    rec.onerror = (ev) => { failed = true; log(`! mic: ${ev.error}`); $("#micstate").textContent = `mic error: ${ev.error}`; };
    rec.onend = () => {
      rec = null; mic.classList.remove("on"); bar.hidden = !failed;
      if (!failed && $("#micsend").checked && ta.value.trim()) sendInstruction();
    };
    rec.start();
    mic.classList.add("on"); bar.hidden = false; $("#micstate").textContent = "Listening…";
  };
  mic.onclick = () => (rec ? stop() : start());
  // Space bar (outside inputs) is push-to-talk: hold to dictate.
  let held = false;
  document.addEventListener("keydown", (e) => {
    if (e.code !== "Space" || e.repeat || held || e.target.matches("input,textarea,select") || mic.disabled) return;
    e.preventDefault(); held = true; if (!rec) start();
  });
  document.addEventListener("keyup", (e) => { if (e.code === "Space" && held) { held = false; stop(); } });
}
// ---- projects: named, not typed as paths ----------------------------------
// The hub knows the folder the user's projects live in; the hire form offers them by name
// and a manager needs no folder at all (it sits at that root and finds projects itself).
async function loadProjects() {
  try {
    const { root, projects } = await (await fetch("/api/projects")).json();
    $("#projects").innerHTML = projects.map((p) => `<option value="${esc(p.name)}">${esc(p.path)}${p.workers.length ? " · " + esc(p.workers.join(", ")) : ""}</option>`).join("");
    $("#rootnote").textContent = root ? `The manager starts read-only in ${root} and finds the project you mean by itself.` : "";
  } catch {}
}
function hireRole() {
  const f = $("#hire"), mgr = f.role.value === "manager";
  f.cwd.required = !mgr;
  f.cwd.placeholder = mgr ? "projects folder (default)" : "project (name or path)";
}
$("#hire").role.onchange = hireRole;
$("#hirebox").ontoggle = () => { if ($("#hirebox").open) loadProjects(); };
loadProjects();
$("#hire").onsubmit = (e) => { e.preventDefault(); post("hire", Object.fromEntries(new FormData(e.target))); e.target.reset(); hireRole(); };
$("#assign").onsubmit = (e) => { e.preventDefault(); post("assign", Object.fromEntries(new FormData(e.target))); e.target.title.value = ""; };
$("#search").oninput = (e) => { search = e.target.value; render(); };

$("#say-close").onclick = () => { closeTalk(); render(); };
$("#say-form").onsubmit = (e) => {
  e.preventDefault();
  const text = e.target.text.value.trim(), to = state.employees.get(talking);
  if (!text || !to) return;
  post(to.role === "manager" ? "instruct" : "say", to.role === "manager" ? { text } : { employeeId: to.id, text });
  e.target.text.value = "";
};
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && talking) { closeTalk(); render(); } });

document.body.addEventListener("click", (e) => {
  // anything that stands for someone's words opens them over that person's head
  const words = e.target.closest("[data-talk]");
  if (words) {
    selected = { type: "employee", id: words.dataset.talk };
    office.focus(selected);
    openTalk(selected.id);
    if (words.dataset.write) $("#say-form").text.focus();
    return;
  }
  const b = e.target.closest("button");
  if (b) {
    if (b.id === "recheck") { b.disabled = true; post("accounts", {}).finally(() => render()); }
    if (b.dataset.stop) post("interrupt", { employeeId: b.dataset.stop });
    if (b.dataset.fire && confirm("Fire this employee?")) post("fire", { id: b.dataset.fire });
    if (b.dataset.cancelPlan && confirm("Stop this plan? Items already running will finish.")) post("cancel_plan", { planId: b.dataset.cancelPlan });
    if (b.dataset.gate) { const gate = prompt("Run the gate again. The office runs this command itself, with your permissions:", state.plans.get(b.dataset.gate)?.gate ?? ""); if (gate?.trim()) post("gate", { planId: b.dataset.gate, gate }); }
    if (b.dataset.landPlan && confirm("Merge this plan's branch into the project's checkout?")) post("land", { planId: b.dataset.landPlan });
    if (b.dataset.landDesk && confirm("Merge this worker's branch into the project's checkout?")) post("land", { employeeId: b.dataset.landDesk });
    if (b.dataset.hireManager) post("hire", { platform: b.dataset.hireManager, role: "manager" });
    if (b.dataset.allow) post("answer", { permissionId: b.dataset.allow, decision: "allow" });
    if (b.dataset.deny) post("answer", { permissionId: b.dataset.deny, decision: "deny" });
    if (b.dataset.time) { for (const x of document.querySelectorAll("[data-time]")) x.classList.toggle("on", x === b); office.setDaytime(b.dataset.time); }
    if (b.dataset.toggle) {
      const on = b.classList.toggle("on");
      if (b.dataset.toggle === "names") office.toggleNames(on);
      if (b.dataset.toggle === "lines") office.toggleLines(on);
      if (b.dataset.toggle === "birds") office.birdsEye(on);
    }
    return;
  }
  const row = e.target.closest("[data-emp],[data-task],[data-project]");
  if (row && (row.dataset.emp || row.dataset.task || row.dataset.project)) {
    selected = row.dataset.emp ? { type: "employee", id: row.dataset.emp } : row.dataset.task ? { type: "task", id: row.dataset.task } : { type: "project", id: row.dataset.project };
    office.focus(selected);
    if (selected.type !== "employee" || selected.id !== talking) closeTalk();
    if (selected.type === "employee" && state.talk.unread(selected.id)) openTalk(selected.id); else render();
  }
});
document.body.addEventListener("submit", (e) => {
  const f = e.target;
  if (f.dataset.reply) { e.preventDefault(); post("reply", { questionId: f.dataset.reply, text: new FormData(f).get("text") }); }
  if (f.dataset.plan) {
    e.preventDefault();
    const approved = e.submitter?.name === "approve";
    post("plan", { planId: f.dataset.plan, approved, note: new FormData(f).get("note"), gate: new FormData(f).get("gate") ?? undefined });
  }
});
