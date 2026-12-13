// The conversation of /app, worked out from GET /api/state: what the user asked the front desk and
// the leads, every answer to it (also the ones given later, once handed-on work came back), and
// who is still at work on it. Nothing is drawn here.

/** What the hub puts above the user's own words; a request without it was passed on by someone else. */
const OWN = /^# (Instruction|Request) from the user\n/;

const going = (t) => t.status === "running" || t.status === "queued" || t.status === "assigned";

/**
 * The conversation with everyone, or with one office (`office`, its id): the latest `shown` requests.
 * `offices`: those there is a conversation with, for choosing one. `more`: there are earlier requests.
 * A piece is { key, kind: "asked" | "passed" | "answer" | "relayed" | "going" | "question", t (its task), at, name, officeId, about? };
 * a question still open (asked of the user, not of a lead) also has `q`, and its `t` names only who asks.
 */
export function conversation(state, { office = null, shown = 30 } = {}) {
  const emps = new Map((state.employees ?? []).map((e) => [e.id, e])), rooms = new Map((state.offices ?? []).map((o) => [o.id, o]));
  const holder = (t) => emps.get(t.assigneeId);
  // Who left is still named, and still belongs where they worked: the task says both.
  const nameOf = (t) => t.assigneeName || holder(t)?.name || "已離開的人";
  const officeOf = (t) => { const id = (t.assigneeRole ? t.officeId : holder(t)?.officeId) ?? "main"; return rooms.get(id)?.within ?? id; };
  const worker = (t) => (t.assigneeRole ?? holder(t)?.role) === "worker";

  const tasks = (state.tasks ?? []).filter((t) => t.status !== "cancelled"), after = new Map();
  for (const t of tasks) if (t.forTask) after.set(t.forTask, [...(after.get(t.forTask) ?? []), t]);

  const asked = tasks.filter((t) => t.createdBy === "user" && !worker(t));
  const offices = [...new Set(asked.map(officeOf))].map((id) => rooms.get(id)).filter(Boolean).map(({ id, name }) => ({ id, name }));
  const list = asked.filter((t) => !office || officeOf(t) === office).sort((a, b) => a.createdAt - b.createdAt);

  const pieces = [];
  const add = (kind, t, at, more) => pieces.push({ key: `${kind}:${t.id}`, kind, t, at, name: nameOf(t), officeId: officeOf(t), ...more });
  // Who is at work stands at the end, whenever they began.
  // An answer the front desk passed on in its own words is a line here: the desk's words are the answer.
  const reply = (t, about) => (going(t) ? add("going", t, Infinity) : add(t.report?.relayed ? "relayed" : "answer", t, t.updatedAt, about ? { about } : undefined));
  for (const t of list.slice(-shown)) {
    if (OWN.test(t.body ?? "")) add("asked", t, t.createdAt, { text: t.body.replace(OWN, "") }); else add("passed", t, t.createdAt);
    // The user's answer to an agent's question is kept as done with no report: nobody answers it.
    if (!(t.replyTo?.kind === "question" && t.status === "done" && !t.summary)) reply(t);
    for (const f of after.get(t.id) ?? []) {
      if (worker(f)) { add("passed", f, f.createdAt); if (going(f)) add("going", f, Infinity); }
      else if (f.createdBy === "hub") reply(f, t.title);
    }
  }
  // What an agent asks the user and nobody has answered yet: in the conversation, with its answers as buttons.
  for (const q of state.questions ?? []) {
    const e = emps.get(q.employeeId);
    if (q.forManager || !e) continue;
    const officeId = rooms.get(e.officeId ?? "main")?.within ?? e.officeId ?? "main";
    if (office && officeId !== office) continue;
    pieces.push({ key: `question:${q.id}`, kind: "question", q, t: { id: q.id, assigneeId: e.id }, at: q.createdAt, name: e.name, officeId });
  }
  return { offices, more: list.length > shown, pieces: pieces.map((p, i) => [p, i]).sort((a, b) => (a[0].at === b[0].at ? a[1] - b[1] : a[0].at - b[0].at)).map(([p]) => p) };
}
