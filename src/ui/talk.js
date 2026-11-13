// What was said in the office, per person, and how much of it the user has not opened yet.
// The rows come from the hub (`Said` in src/core/types.ts). "Read" is this browser's own
// note (one time per person: read up to here); the hub does not know what you have looked at.

const KEEP = 100; // per person, in the browser

/**
 * @param readAt employeeId -> the hub time of the last words the user opened. It is changed
 *   in place by `read` and `forget`; the caller keeps it wherever it likes.
 */
export function createTalk(readAt = {}) {
  const by = new Map();
  const of = (id) => by.get(id) ?? [];
  const add = (s) => {
    const list = by.get(s.employeeId) ?? by.set(s.employeeId, []).get(s.employeeId);
    list.push(s);
    if (list.length > KEEP) list.splice(0, list.length - KEEP);
  };
  return {
    readAt,
    add,
    /** Start over from a snapshot. */
    load(all) { by.clear(); for (const s of all) add(s); },
    forget(id) { by.delete(id); delete readAt[id]; },
    /** Everything kept about one person, oldest first: their words and the user's words to them. */
    of,
    /** How many things this person said to the user that the user has not opened. */
    unread: (id) => of(id).filter((s) => s.toUser && !s.fromUser && s.at > (readAt[id] ?? 0)).length,
    /** Everyone's unopened words together. */
    unreadTotal() { let n = 0; for (const id of by.keys()) n += this.unread(id); return n; },
    /** The user opened this person's words. Returns whether that changed anything. */
    read(id) {
      const last = of(id).at(-1);
      if (!last || (readAt[id] ?? 0) >= last.at) return false;
      readAt[id] = last.at;
      return true;
    },
  };
}

const INSTRUCTION = /^# Instruction from the user\n/;

/**
 * The exchange between the user and one employee, oldest first: the work the user gave them
 * (an instruction to the manager, a task assigned to a worker), what the user said to them,
 * and what they said. Each line is { who: "you" | "them", text, at, taskId?, unread? }.
 */
export function conversation(tasks, talk, employeeId) {
  const readAt = talk.readAt[employeeId] ?? 0;
  const lines = [];
  for (const t of tasks) if (t.assigneeId === employeeId && t.createdBy === "user") lines.push({ who: "you", text: t.body.replace(INSTRUCTION, ""), at: t.createdAt, taskId: t.id });
  for (const s of talk.of(employeeId)) lines.push(s.fromUser ? { who: "you", text: s.text, at: s.at } : { who: "them", text: s.text, at: s.at, taskId: s.taskId, unread: s.toUser && s.at > readAt });
  return lines.sort((a, b) => a.at - b.at);
}

/** One line for a place too small for the whole thing. */
export function snippet(text, max = 120) {
  const line = String(text ?? "").trim().split(/\s*\n\s*/).filter(Boolean).join(" ⏎ ");
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** What goes on the bubble over someone's head: nothing, the count, or "9+". */
export const badge = (n) => (n <= 0 ? "" : n > 9 ? "9+" : String(n));
