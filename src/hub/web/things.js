// Which matter every row of the front desk's conversation belongs to, worked out and not drawn. A matter
// (一件事) is a request the user began with and all that followed from it; what the user said in reply to
// something belongs to the matter that thing is of, and so does what follows from the reply. A function of
// what it is given and nothing of the browser's: a test asks it directly (test/web-front.test.ts).

/** How long a matter's name is at most (characters), how many colours they take turns in, and how many of those under way stand in the row over the conversation before 更多. */
export const THING_NAME = 20, THING_COLOURS = 6, THINGS_SHOWN = 8;
/** The kinds of card of 待辦 that are of a plan, by the plan's id after the colon. */
const OF_PLAN = /^(plan|land|pr|stuck|held):(.+)$/;

/**
 * Answers written before what the user said next: the task of each, and when that was said (ms). Kept by the task as the office
 * gave it, so that a row can ask of its own (front-item.js) without being handed the whole conversation; thingsOf() fills it.
 */
const LATE = new WeakMap();
/** When the user said the thing this answer was written before (see thingsOf's `late`); null: it was not. `t`: the answer's task. */
export const beforeSaid = (t) => (t && LATE.get(t)) || null;

/** A name as it is shown: the first line that has anything on it, as written, cut to THING_NAME characters (then it ends in …). */
export function thingName(text) {
  const line = String(text ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "", all = [...line];
  return all.length > THING_NAME ? `${all.slice(0, THING_NAME).join("")}…` : line;
}

/**
 * `pieces`: the conversation as conversation() of ui/talk.js gives it (every piece has `of`, the request it stands under).
 * `state`: GET /api/state (tasks, plans, employees). `needs`: the cards of 待辦.
 * Answers { things, by, group }: `things`, first to last, each { id, no, name, colour, going, waits, last: { task, name } };
 * `by`: the matter's id for a piece's key; `group(of)`: the matter's id for a request's id (a row that folds has only that).
 * `id` is the id of the request the matter began with; `no` counts from 1 in the order they began; `going`: someone is still
 * at work on it, or it waits on the user; `waits`: how many cards of 待辦 are of it; `last`: its newest answer (else what
 * it began with) and who gave it: what a reply to the matter replies to; `planned`: it is named by its plan, not by its first words.
 * `late`: for the id of an answer's task, when the user said the thing it was written before: the answer was begun (the task's
 * createdAt) before the user said something more of the same matter, and came (updatedAt) after that. Where two such things were
 * said, the later. By the times and the matter alone: a task has no time it was begun to be read at, so an answer to what waited
 * its turn through such words is marked too.
 */
export function thingsOf(pieces, state, needs = []) {
  const tasks = new Map((state?.tasks ?? []).map((t) => [t.id, t])), list = Array.isArray(pieces) ? pieces : [];
  // Every task that is a row, and the request it stands under; a task that is no row is under whatever it follows from.
  const under = new Map();
  for (const p of list) if (p.of && p.t?.id && p.kind !== "question") under.set(p.t.id, p.of);
  const requestOf = (id) => { for (let t = id, i = 0; t && i < 50; i++, t = tasks.get(t)?.forTask) if (under.has(t)) return under.get(t); return null; };
  // A request said in reply to something is of the matter that thing is of; one that replies to nothing begins a matter.
  const matter = new Map();
  const matterOf = (of, seen = new Set()) => {
    if (matter.has(of)) return matter.get(of);
    const r = tasks.get(of)?.replyTo, to = r && r.kind !== "question" && typeof r.id === "string" ? requestOf(r.id) : null;
    const is = to && to !== of && !seen.has(of) ? matterOf(to, seen.add(of)) : of;
    matter.set(of, is);
    return is;
  };
  const things = new Map(), by = new Map(), said = new Map(), answers = [];
  const thing = (id) => {
    if (!things.has(id)) things.set(id, { id, no: things.size + 1, name: "", colour: things.size % THING_COLOURS, going: false, waits: 0, last: null });
    return things.get(id);
  };
  const emps = new Map((state?.employees ?? []).map((e) => [e.id, e]));
  for (const p of list) {
    // A question is of the matter its asker is at work on, when that is one of these.
    const of = p.of ?? (p.kind === "question" ? requestOf(emps.get(p.q?.employeeId ?? p.t?.assigneeId)?.currentTaskId) : null);
    if (!of) continue;
    const x = thing(matterOf(of));
    by.set(p.key, x.id);
    if (p.kind === "going" || p.kind === "question" || p.t?.status === "queued" || p.t?.status === "running") x.going = true;
    if (p.kind === "question") x.waits++;
    if (p.kind === "asked" && p.t.id === x.id) { x.name = thingName(p.text) || thingName(p.t.title); x.last = { task: p.t.id, name: p.name }; }
    if (p.kind === "passed" && p.t.id === x.id && !x.name) x.name = thingName(p.t.title);
    if (p.kind === "asked" && Number.isFinite(p.t.createdAt)) said.set(x.id, [...(said.get(x.id) ?? []), p.t]);
    if (p.kind === "answer") answers.push([p.t, x.id]);
    if (p.kind === "answer") x.last = { task: p.t.id, name: (p.t.report?.relayOf && tasks.get(p.t.report.relayOf)?.assigneeName) || p.name };
  }
  // A matter that has a plan is named by the plan (the newest of them); and a card of 待辦 that is of its plan is one that waits.
  const cards = new Map();
  for (const n of Array.isArray(needs) ? needs : []) { const m = OF_PLAN.exec(String(n?.id ?? "")); if (m) cards.set(m[2], (cards.get(m[2]) ?? 0) + 1); }
  for (const plan of [...(state?.plans ?? [])].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))) {
    const of = plan?.forTask ? requestOf(plan.forTask) : null, x = of ? things.get(matterOf(of)) : null;
    if (!x) continue;
    if (thingName(plan.title)) { x.name = thingName(plan.title); x.planned = true; }
    const n = cards.get(plan.id) ?? 0;
    if (n) { x.waits += n; x.going = true; }
  }
  for (const x of things.values()) if (!x.name) x.name = `第 ${x.no} 件事`;
  const late = new Map();
  for (const [t, id] of answers) {
    const at = Math.max(0, ...(said.get(id) ?? []).filter((s) => s.id !== t.id && t.createdAt < s.createdAt && s.createdAt < t.updatedAt).map((s) => s.createdAt));
    if (at) { late.set(t.id, at); LATE.set(t, at); } else LATE.delete(t);
  }
  const group = (of) => (matter.has(of) && things.has(matter.get(of)) ? matter.get(of) : null);
  // `of(taskId)`: the matter a task is of, whether it is a row or follows from one (a plan's, a report's).
  return { things: [...things.values()], by, group, late, of: (taskId) => { const r = requestOf(taskId); return r ? things.get(group(r) ?? matterOf(r)) ?? null : null; } };
}

// ---- what waits on the user, and which of it what is written can reply to ----

/** How many of what waits are offered at once when the user is asked which they mean, before 更多. */
export const WAITING_SHOWN = 5;
const first = (text) => String(text ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
/**
 * What waits on the user: the cards of 待辦 that are theirs to decide (`needs`, already only those), and the reports marked as
 * wanting an answer (`reports`: those owed). `sorted`: thingsOf()'s; `state`: GET /api/state.
 * Answers { all, items, rest }: `all`, how many wait; `items`, those what is written can reply to, as the office takes a reply now,
 * each { key, title, line, reply: { task | question, line, name } }: a question by its own id; a card of a plan, and a report,
 * by the newest row of the matter they are of. `rest`: how many cannot be replied to from here (they are answered under 待辦).
 * Two that would reply to the same row are one. A report of an answer written before what the user said next (`sorted.late`) does not wait.
 */
export function waitingOf({ needs = [], reports = [], sorted = null, state = null } = {}) {
  const items = [], seen = new Set(), emps = new Map((state?.employees ?? []).map((e) => [e.id, e]));
  let all = 0, rest = 0;
  const add = (key, title, line, reply) => { if (seen.has(key)) return; seen.add(key); items.push({ key, title: thingName(title), line: first(line), reply }); };
  const ofThing = (x, line) => (x?.last ? add(`task:${x.last.task}`, x.name, line, { task: x.last.task, line: x.name, name: x.last.name }) : rest++);
  for (const n of Array.isArray(needs) ? needs : []) {
    all++;
    const id = String(n?.id ?? ""), plan = OF_PLAN.exec(id);
    if (n?.kind === "question" && id.startsWith("question:")) {
      const q = (state?.questions ?? []).find((x) => x.id === id.slice(9)), name = emps.get(q?.employeeId)?.name ?? "";
      if (q && name) add(id, `${name} 問你`, q.text, { question: q.id, line: `${name} 問你：${first(q.text)}`, name }); else rest++;
    } else if (plan) ofThing(sorted?.of((state?.plans ?? []).find((p) => p.id === plan[2])?.forTask), n.title);
    else rest++;
  }
  for (const r of Array.isArray(reports) ? reports : []) {
    if (!r?.owed || sorted?.late?.has(r.taskId)) continue;
    all++;
    ofThing(typeof r.taskId === "string" ? sorted?.of(r.taskId) : null, r.needs || r.gist);
  }
  return { all, items, rest };
}
/**
 * What the box says of whom what is written is for, with nothing chosen: "new" (nothing waits: a new matter), "one" (one thing
 * waits and can be replied to: it is taken for the one meant, `item`), "pick" (two or more can be: the user is asked which when
 * they send), or "none" (something waits, and nothing is there to choose among: sent as it is, the front desk tells what it is about).
 */
export function unchosenOf(waiting) {
  if (!waiting?.all) return { is: "new" };
  if (waiting.all === 1 && waiting.items.length === 1) return { is: "one", item: waiting.items[0] };
  return waiting.items.length >= 2 ? { is: "pick", n: waiting.all } : { is: "none", n: waiting.all };
}

/** What a matter's mark says: its number and its name, so that two are told apart by words and not by colour alone. */
export const thingText = (x) => `${x.no}・${x.name}`;
/** The names of the row over the conversation. */
export const ALL_THINGS = "全部", MORE_THINGS = "更多", waitsText = (n) => `等你 ${n}`;

/** The matters under way (and the one chosen, whatever became of it): what the row over the conversation is of. */
export const underWay = (things, chosen = null) => (things ?? []).filter((x) => x.going || x.id === chosen);
/**
 * The row over the conversation: `shown`, the matters under way that stand in it (THINGS_SHOWN at most; the one chosen is always
 * among them), and `more`, how many more there are. `all`: 更多 was pressed, so every one of them stands there.
 */
export function thingTabs(things, { chosen = null, all = false } = {}) {
  const going = underWay(things, chosen);
  if (all || going.length <= THINGS_SHOWN) return { shown: going, more: 0 };
  const first = going.slice(-THINGS_SHOWN), has = first.some((x) => x.id === chosen) || !going.some((x) => x.id === chosen);
  const shown = has ? first : [going.find((x) => x.id === chosen), ...first.slice(1)];
  return { shown, more: going.length - shown.length };
}
/** Whether a row is shown under what was chosen: null, all of them; "waits", those of a matter that waits on the user; else that matter's alone. */
export function inThing(id, chosen, things) {
  if (!chosen) return true;
  if (chosen === "waits") return !!id && (things.find((x) => x.id === id)?.waits ?? 0) > 0;
  return id === chosen;
}
