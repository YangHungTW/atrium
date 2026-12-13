// What the board shows, worked out from the hub's state and Herdr's live agents. No Herdr or
// GPUI here, so it can be tested with plain node: main.js draws what this returns.
//
// The board is the office as a tree: the front desk, then one card per office (a project's
// team, or a group of posts), each with its lead first and its people under it. Every person
// says what they are doing for the plan: "開發 #2" is the second item of the running plan,
// "檢查 #3" a check item, "開發 · 臨時" work given outside any plan.

/** The hub's name for an agent's terminal (src/adapters/launch.ts terminalName): the board finds the terminal by it. */
export function terminalName(name, id) {
  const base = String(name).toLowerCase().normalize("NFKD").replace(/[^a-z0-9-]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 20) || "agent";
  return `${base}-${String(id).replace(/[^a-z0-9]/gi, "").slice(0, 6).toLowerCase()}`;
}

/** Plans still under way, newest first: what an office card says it is working on. */
const LIVE_PLAN = new Set(["proposed", "running", "gating", "blocked"]);
/** How urgent a person is: lower comes first. */
const RANK = { waiting: 0, error: 1, working: 2, idle: 3, offline: 4 };

/** A person's state on the board: the hub's word, made waiting when Herdr sees the agent stuck at a question. */
function stateOf(employee, agent) {
  if (agent?.status === "blocked" || employee.status === "waiting") return "waiting";
  if (employee.status === "error") return "error";
  if (employee.status === "working" || employee.status === "starting" || agent?.status === "working") return "working";
  if (employee.status === "offline") return "offline";
  return "idle";
}

/** What the person is doing, in one line: the terminal's title when the agent sets one, else its task's title. */
function activityOf(agent, task, terminal) {
  const title = (agent?.title ?? "").trim();
  if (title && title !== terminal && !/^(pi|claude|codex|agy|zsh|bash)$/i.test(title)) return title;
  return task?.title ?? "";
}

/**
 * The board.
 * @param {object} input
 * @param {object} input.state  the hub's GET /api/state
 * @param {Array}  [input.needs] the hub's GET /api/needs `needs`
 * @param {Array}  [input.agents] Herdr's agents() (address, status, title, tab)
 * @param {Array}  [input.terminals] Herdr's terminals() (address, name, state)
 * @param {Array}  [input.spaces] Herdr's spaces() (tabs with working_since)
 * @param {number} [input.now]
 */
export function buildBoard({ state, needs = [], agents = [], terminals = [], spaces = [], now = Date.now() }) {
  const employees = state?.employees ?? [];
  const tasks = new Map((state?.tasks ?? []).map((t) => [t.id, t]));
  const offices = state?.offices ?? [];
  const plans = (state?.plans ?? []).filter((p) => LIVE_PLAN.has(p.status)).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const byName = new Map(terminals.filter((t) => t.state !== "finished").map((t) => [t.name, t]));
  const agentAt = new Map(agents.map((a) => [a.address, a]));
  const tabSince = new Map(spaces.flatMap((s) => s.tabs ?? []).map((t) => [t.id, t.working_since]));

  const person = (e) => {
    const name = terminalName(e.name, e.id);
    const terminal = byName.get(name);
    const agent = terminal ? agentAt.get(terminal.address) : undefined;
    const task = e.currentTaskId ? tasks.get(e.currentTaskId) : undefined;
    const st = stateOf(e, agent);
    const since = st === "working" ? (agent && tabSince.get(agent.tab)) ?? task?.updatedAt ?? null : st === "waiting" ? task?.updatedAt ?? null : null;
    return {
      id: e.id, name: e.name, seed: e.seed ?? e.id, platform: e.platform, model: e.model ?? null, state: st,
      role: e.role, tag: "", item: null,
      since: since ?? null,
      minutes: since ? Math.max(0, Math.floor((now - since) / 60000)) : null,
      activity: activityOf(agent, task, name),
      task, terminal: terminal?.address ?? null, terminalName: name,
    };
  };

  /** "開發 #n" / "檢查 #n" for an item of the plan, "開發 · 臨時" for work outside it, "lead" for the manager. */
  const tag = (p, plan) => {
    if (p.role === "manager") return "lead";
    if (p.role === "desk") return "前台";
    if (!p.task) return "";
    const items = plan?.items ?? [];
    const at = items.findIndex((i) => (p.task.itemId && i.id === p.task.itemId && p.task.planId === plan.id) || (i.taskId && i.taskId === p.task.id));
    if (at >= 0) { p.item = at + 1; return `${items[at].kind === "check" ? "檢查" : "開發"} #${at + 1}`; }
    return "開發 · 臨時";
  };

  /**
   * Free in their terminal, while the office works on what they handed in: the plan's gate (for its
   * lead), their item's verify command, or their turn's work being checked and integrated. Not idle.
   */
  const checkingOf = (p, plan) => {
    if (p.state !== "idle") return null;
    if (p.role === "manager" && plan?.gateRun?.status === "running") return { what: `跑關卡：${plan.gateRun.command}`, since: plan.gateRun.startedAt ?? null };
    const item = p.item ? plan?.items?.[p.item - 1] : undefined;
    if (item?.verifyRun?.status === "running") return { what: "跑驗收指令", since: item.verifyRun.at ?? null };
    if (p.task?.status === "running") return { what: "檢查、整合交出的工作", since: p.task.updatedAt ?? null };
    return null;
  };

  const officeIdOf = (e) => e.officeId ?? (e.role === "desk" ? null : "main");
  const desk = employees.filter((e) => e.role === "desk").map((e) => ({ ...person(e), tag: "前台" }));
  const needsOf = (name) => needs.filter((n) => !n.office || n.office === name).length;

  const card = (office, members, extra = {}) => {
    const plan = plans.find((p) => (p.officeId ?? "main") === office.id) ?? null;
    for (const m of members) { m.tag = tag(m, plan); m.checking = checkingOf(m, plan); if (m.checking) m.activity = m.checking.what; }
    members.sort((a, b) => (a.role === "manager" ? -1 : b.role === "manager" ? 1 : 0) || RANK[a.state] - RANK[b.state] || (a.item ?? 99) - (b.item ?? 99) || a.name.localeCompare(b.name));
    const waiting = members.filter((m) => m.state === "waiting").length;
    const working = members.filter((m) => m.state === "working").length;
    return {
      id: office.id, name: office.name, kind: extra.kind ?? "team", project: office.projects?.[0] ?? null,
      plan: plan ? { id: plan.id, title: plan.title, status: plan.status, done: (plan.items ?? []).filter((i) => i.status === "done").length, total: (plan.items ?? []).length,
        items: (plan.items ?? []).map((i) => ({ status: i.status ?? null, taskId: i.taskId ?? null })) } : null,
      members, waiting, working, needs: needsOf(office.name),
      attention: waiting ? "waiting" : working || plan?.status === "running" || plan?.status === "gating" ? "working" : plan ? "plan" : "quiet",
    };
  };

  // A group (助理) holds posts (信箱, LINE…): one card for the group, its posts' holders in it, tagged with the post.
  const groups = offices.filter((o) => o.group);
  const postsIn = (g) => offices.filter((o) => o.standing && o.within === g.id);
  const inGroup = new Set(groups.flatMap((g) => postsIn(g).map((o) => o.id)));
  const cards = [];
  for (const o of offices) {
    if (o.group || inGroup.has(o.id)) continue;
    cards.push(card(o, employees.filter((e) => officeIdOf(e) === o.id).map(person), { kind: o.standing ? "post" : o.id === "main" ? "main" : "team" }));
  }
  for (const g of groups) {
    const posts = postsIn(g);
    const members = posts.flatMap((p) => employees.filter((e) => officeIdOf(e) === p.id).map((e) => ({ ...person(e), post: p.name })));
    const c = card(g, members, { kind: "group" });
    for (const m of c.members) m.tag = `值班 · ${m.post}`;
    c.posts = posts.map((p) => p.name);
    cards.push(c);
  }

  const ORDER = { waiting: 0, working: 1, plan: 2, quiet: 3 };
  cards.sort((a, b) => ORDER[a.attention] - ORDER[b.attention] || b.needs - a.needs || a.name.localeCompare(b.name));
  const all = [...desk, ...cards.flatMap((c) => c.members)];
  return {
    desk,
    offices: cards.filter((c) => c.attention !== "quiet"),
    quiet: cards.filter((c) => c.attention === "quiet"),
    counts: { working: all.filter((m) => m.state === "working").length, waiting: all.filter((m) => m.state === "waiting").length, needs: needs.length },
    /** Herdr's agent.next / agent.prev follow the board's order. */
    order: all.map((m) => m.terminal).filter(Boolean),
  };
}
