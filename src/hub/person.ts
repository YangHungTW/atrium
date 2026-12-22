// What passed between the user and one person of the office, for a page that shows it without
// their terminal (GET /api/person/<id>): what they were given to do, what they answered, and what
// was said to them and by them besides. Worked out from what the hub keeps; nothing is read from a screen.
import type { Said } from "../core/types.ts";
import type { Hub } from "./hub.ts";
import { noReport, looksLikeScreen } from "./reports.ts";

type Snapshot = ReturnType<Hub["snapshot"]>;
export interface Turn {
  /** asked: work given to them. you: said to them by the user. answer: their report of a piece of work. said: their words besides. */
  kind: "asked" | "you" | "answer" | "said";
  at: number;
  text: string;
  /** Of "asked": who gave it. */
  from?: "user" | "routine" | "office";
  /** Of "answer": the work did not get done, or there was nothing new to say. */
  failed?: true;
  quiet?: true;
}

const KEEP = 100, MOST = 1000, HEAD = /^# (?:Instruction|Request) from the user[^\n]*\n/;

/** How many turns are given: as asked (`?turns=` of GET /api/person/<id>) when that is a whole number from 1 on, at most MOST; else KEEP. */
export function keepOf(asked: unknown): number {
  const n = Number(asked);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, MOST) : KEEP;
}

/** The last `keep` turns with `id`, oldest first; `more` when there were earlier ones. */
export function turnsWith(s: Pick<Snapshot, "tasks" | "said">, id: string, keep = KEEP): { turns: Turn[]; more: boolean } {
  const all: Turn[] = [], answers = new Map<string, string>();
  for (const t of s.tasks) {
    if (t.assigneeId !== id || t.status === "cancelled") continue;
    const own = HEAD.test(t.body);
    all.push({ kind: "asked", at: t.createdAt, from: own || t.createdBy === "user" ? "user" : t.createdBy === "routine" ? "routine" : "office", text: (own ? t.body.replace(HEAD, "").trim() : "") || t.title.replace(/^Routine:\s*/, "") });
    if (t.status !== "done" && t.status !== "failed") continue;
    const text = noReport(t.summary) ? "" : t.summary!.trim();
    answers.set(t.id, text);
    all.push({ kind: "answer", at: t.updatedAt, text, ...(t.status === "failed" ? { failed: true as const } : {}), ...(t.quiet ? { quiet: true as const } : {}) });
  }
  // An answer is kept among the words too: it is told once.
  const told = (w: Said) => Boolean(w.taskId && answers.get(w.taskId) === w.text.trim());
  for (const w of s.said) {
    if (w.employeeId !== id || looksLikeScreen(w.text) || /^\(no report/.test(w.text) || told(w)) continue;
    all.push({ kind: w.fromUser ? "you" : "said", at: w.at, text: w.text });
  }
  all.sort((a, b) => a.at - b.at);
  return { turns: all.slice(-keep), more: all.length > keep };
}
