// The conversation of /app, worked out from GET /api/state: what the user asked the front desk and
// the leads, every answer to it (also the ones given later, once handed-on work came back), and
// who is still at work on it. Nothing is drawn here.

/** What the hub puts above the user's own words; a request without it was passed on by someone else. */
const OWN = /^# (Instruction|Request) from the user\n/;

const going = (t) => t.status === "running" || t.status === "queued" || t.status === "assigned";

/**
 * The conversation with everyone, or with one office (`office`, its id): the latest `shown` requests in the user's own
 * words, and all that was asked since the first of them (what the front desk passed on takes none of the `shown`).
 * `offices`: those there is a conversation with, for choosing one. `more`: there are earlier requests.
 * A piece is { key, kind: "asked" | "passed" | "answer" | "relayed" | "going" | "question", t (its task), at, name, officeId, of?, about?, cancelled? };
 * `of`: the request of the user it follows from (see fold). A question still open (asked of the user, not of a lead)
 * also has `q`, and its `t` names only who asks; it follows from no request. Who is at work has one "going" under a request,
 * however much of it they have: the one they are on (else the first that waits), with `also`, how many more of theirs wait there.
 */
export function conversation(state, { office = null, shown = 30 } = {}) {
  const emps = new Map((state.employees ?? []).map((e) => [e.id, e])), rooms = new Map((state.offices ?? []).map((o) => [o.id, o]));
  const holder = (t) => emps.get(t.assigneeId);
  // Who left is still named, and still belongs where they worked: the task says both.
  const nameOf = (t) => t.assigneeName || holder(t)?.name || "已離開的人";
  const officeOf = (t) => { const id = (t.assigneeRole ? t.officeId : holder(t)?.officeId) ?? "main"; return rooms.get(id)?.within ?? id; };
  const worker = (t) => (t.assigneeRole ?? holder(t)?.role) === "worker";

  // What was cancelled is not drawn: nobody did it. But for what the user said in their own words (whoever it was said to left
  // before it was done): that stays where it was said, and says so (`cancelled`), with no answer and nobody at work under it.
  const said = (t) => t.createdBy === "user" && OWN.test(t.body ?? "");
  const tasks = (state.tasks ?? []).filter((t) => t.status !== "cancelled" || said(t)), after = new Map();
  for (const t of tasks) if (t.forTask) after.set(t.forTask, [...(after.get(t.forTask) ?? []), t]);

  const asked = tasks.filter((t) => t.createdBy === "user" && !worker(t));
  const offices = [...new Set(asked.map(officeOf))].map((id) => rooms.get(id)).filter(Boolean).map(({ id, name }) => ({ id, name }));
  const list = asked.filter((t) => !office || officeOf(t) === office).sort((a, b) => a.createdAt - b.createdAt);

  // What the front desk passed on to a lead (a request with no words of the user's own) belongs to the user's request
  // the desk was on: for sure once its answer came back (the desk's relay names both), before that by when the desk was on it.
  // With no words of the user's at all (an office that only ever got what the desk passed on): the latest `shown` of what there is.
  const own = list.filter((t) => OWN.test(t.body ?? "")), first = own.length > shown ? list.indexOf(own.at(-shown)) : own.length ? 0 : Math.max(0, list.length - shown);
  const shownList = list.slice(first), shownIds = new Set(shownList.map((t) => t.id)), relayFor = new Map();
  for (const t of tasks) if (t.report?.relayOf && t.forTask) relayFor.set(t.report.relayOf, t.forTask);
  const desk = shownList.filter((t) => OWN.test(t.body ?? "") && (t.assigneeRole ?? holder(t)?.role) === "desk");
  const rootOf = (t) => {
    if (OWN.test(t.body ?? "")) return t.id;
    const sure = relayFor.get(t.id) ?? (after.get(t.id) ?? []).map((f) => relayFor.get(f.id)).find(Boolean);
    const was = sure ?? desk.filter((q) => q.createdAt <= t.createdAt && (going(q) || t.createdAt <= q.updatedAt)).at(-1)?.id;
    return was && was !== t.id && shownIds.has(was) ? was : t.id;
  };

  const pieces = [];
  let of = null;
  const add = (kind, t, at, more) => pieces.push({ key: `${kind}:${t.id}`, kind, t, at, name: nameOf(t), officeId: officeOf(t), of, ...more });
  // Who is at work stands at the end, whenever they began.
  // An answer the front desk passed on in its own words is a line here: the desk's words are the answer.
  const reply = (t, about) => (going(t) ? add("going", t, Infinity) : add(t.report?.relayed ? "relayed" : "answer", t, t.updatedAt, about ? { about } : undefined));
  for (const t of shownList) {
    of = rootOf(t);
    const cancelled = t.status === "cancelled";
    if (OWN.test(t.body ?? "")) add("asked", t, t.createdAt, { text: t.body.replace(OWN, ""), ...(cancelled ? { cancelled } : {}) }); else add("passed", t, t.createdAt);
    // The user's answer to an agent's question is kept as done with no report: nobody answers it.
    if (!cancelled && !(t.replyTo?.kind === "question" && t.status === "done" && !t.summary)) reply(t);
    for (const f of after.get(t.id) ?? []) {
      if (worker(f)) { add("passed", f, f.createdAt); if (going(f)) add("going", f, Infinity); }
      else if (f.createdBy === "hub") reply(f, t.title);
    }
  }
  of = null;
  // What an agent asks the user and nobody has answered yet: in the conversation, with its answers as buttons.
  for (const q of state.questions ?? []) {
    const e = emps.get(q.employeeId);
    if (q.forManager || !e) continue;
    const officeId = rooms.get(e.officeId ?? "main")?.within ?? e.officeId ?? "main";
    if (office && officeId !== office) continue;
    pieces.push({ key: `question:${q.id}`, kind: "question", q, t: { id: q.id, assigneeId: e.id }, at: q.createdAt, name: e.name, officeId });
  }
  const atWork = new Map();
  for (const p of pieces) if (p.kind === "going") atWork.set(`${p.of}\n${p.t.assigneeId ?? p.name}`, [...(atWork.get(`${p.of}\n${p.t.assigneeId ?? p.name}`) ?? []), p]);
  for (const all of atWork.values()) {
    if (all.length < 2) continue;
    const one = all.find((p) => p.t.status === "running") ?? all[0];
    one.also = all.length - 1;
    for (const p of all) if (p !== one) pieces.splice(pieces.indexOf(p), 1);
  }
  return { offices, more: first > 0, pieces: pieces.map((p, i) => [p, i]).sort((a, b) => (a[0].at === b[0].at ? a[1] - b[1] : a[0].at - b[0].at)).map(([p]) => p) };
}

/** What follows from a request and is news of it: the latest of these, and what came after it, is never folded. */
const NEWS = new Set(["answer", "relayed"]);

/** An answer short enough to be a word of progress ("passed on to the shop's team"): one line of at most this many characters. */
const A_LINE = 60;
/** An answer that says something to the user: more than a line of progress. It is never folded, whatever comes after it. */
const says = (p) => { const s = (p.t.summary ?? "").trim(); return p.kind === "answer" && (s.includes("\n") || s.length > A_LINE); };

/**
 * The conversation as it is drawn: each request of the user with all that followed from it under it (its answers,
 * whom it was passed to, their reports), a request at a time in the order the user said them: what was said last
 * stays last, whatever comes later of an earlier request (that is under its own request). Of what followed, the newest answer and
 * what came after it are shown; two or more before it are one row, { kind: "earlier", key, of, n, open }, followed
 * by them when its request is in `open`. Never folded: an answer that wants something of the user (report.needs),
 * who is still at work, what `keep` names (the answer being replied to), and an answer that says something (`says`: a list
 * the desk passed on is not hidden by a word that came after it). Folded are whom it was passed to, the report the desk
 * put in its own words, and a line of progress.
 */
export function fold(pieces, { open = new Set(), keep = () => false } = {}) {
  const groups = new Map(), rows = [];
  for (const p of pieces) {
    if (!p.of) { rows.push({ at: p.at, list: [p] }); continue; }
    let g = groups.get(p.of);
    if (!g) groups.set(p.of, (g = { at: p.at, list: [] })), rows.push(g);
    g.list.push(p);
  }
  return rows.map((g, i) => [g, i]).sort((a, b) => (a[0].at === b[0].at ? a[1] - b[1] : a[0].at - b[0].at)).flatMap(([{ list }]) => {
    // The newest answer in words; the report the desk put in its own words is the newest only where there is no answer.
    // (That report is marked when the desk has answered: it may come after the desk's answer, and is no news then.)
    const [head, ...rest] = list, said = rest.findLastIndex((p) => p.kind === "answer"), last = said < 0 ? rest.findLastIndex((p) => NEWS.has(p.kind)) : said;
    if (!head.of || last < 1) return list;
    const held = (p) => p.kind === "going" || p.kind === "question" || !!p.t.report?.needs || says(p) || keep(p);
    const hidden = new Set([...rest.slice(0, last).filter((p) => !held(p)), ...(said < 0 ? [] : rest.slice(last + 1).filter((p) => p.kind === "relayed" && !keep(p)))]);
    if (hidden.size < 2) return list;
    const row = { key: `earlier:${head.of}`, kind: "earlier", of: head.of, n: hidden.size, open: open.has(head.of), at: head.at };
    return row.open ? [head, row, ...rest] : [head, row, ...rest.filter((p) => !hidden.has(p))];
  });
}
