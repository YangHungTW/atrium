// The reports column of /app: what the leads, the posts and the front desk said to the user,
// newest first. A worker's words stay in that person's activity (its report_done is the answer
// to its task, read where the task is), so they are not reports.
//
// Each report has a few tags, worked out here from what the hub already knows, never asked of
// the agent: its office (or post), the routine it ran for, and the plan or request it is about.

import type { Employee, Office, PublicPlan, PublicTask, Said } from "../core/types.ts";

export interface ReportLine {
  /** `said:<at>`: what POST /api/read is given once the user opened it. `at` is unique (later words carry a later time). */
  id: string;
  at: number;
  employeeId: string;
  name: string;
  role: Employee["role"];
  seed: number;
  platform: Employee["platform"];
  gender: Employee["gender"];
  office?: string;
  officeId?: string;
  text: string;
  taskId?: string;
  tags: string[];
  read: boolean;
}

export interface ReportsInput {
  said: Said[];
  employees: Employee[];
  tasks: PublicTask[];
  plans: PublicPlan[];
  offices: Office[];
  read: string[];
  readBefore: number;
}

const TAG_MAX = 24, TAGS = 3, LIMIT = 30, LIMIT_MAX = 100;

const short = (s: string) => {
  const one = s.replace(/\s+/g, " ").trim().replace(/^Routine:\s*/, "");
  return one.length > TAG_MAX ? `${one.slice(0, TAG_MAX - 1)}…` : one;
};

/**
 * Words that are a piece of the agent's terminal, not something it said: Claude Code's marks for a
 * tool call (⏺ at a line's start, ⎿ under it, "(ctrl+o to expand)"). Some kept words are a scrape of
 * the screen at the end of a turn; they stay kept, but they are no report.
 */
export const looksLikeScreen = (text: string): boolean => /^\s*⏺ |⎿|\(ctrl\+o to expand\)/m.test(text);

/** The request a task follows from: up `forTask` to the one the user (or a routine) gave. */
function rootOf(t: PublicTask | undefined, byId: Map<string, PublicTask>): PublicTask | undefined {
  const seen = new Set<string>();
  while (t?.forTask && !seen.has(t.id)) {
    seen.add(t.id);
    const up = byId.get(t.forTask);
    if (!up) break;
    t = up;
  }
  return t;
}

/** A report's tags: office, routine, then the plan, else the request it is about. */
export function tagsOf(s: Said, e: Employee, input: Pick<ReportsInput, "tasks" | "plans" | "offices">, byId = new Map(input.tasks.map((t) => [t.id, t]))): string[] {
  const out: string[] = [];
  const office = input.offices.find((o) => o.id === (e.officeId ?? "main"));
  if (e.role !== "desk" && office && input.offices.length > 1) out.push(office.name);
  const task = s.taskId ? byId.get(s.taskId) : undefined, root = rootOf(task, byId);
  const routine = root?.createdBy === "routine" ? root.report?.from : undefined;
  if (routine) out.push(routine);
  const plan = (task?.planId && input.plans.find((p) => p.id === task.planId)) || (root && input.plans.find((p) => p.forTask === root.id));
  if (plan) out.push(plan.title);
  else if (root && !routine && root.createdBy === "user") out.push(root.title);
  return [...new Set(out.map(short).filter(Boolean))].slice(0, TAGS);
}

/** The reports, newest first, `limit` of them from before `before` (an `at`), and whether there are more. */
export function reportsOf(input: ReportsInput, opts: { before?: number; limit?: number } = {}): { reports: ReportLine[]; more: boolean; unread: number } {
  const limit = Math.min(Math.max(Math.floor(Number(opts.limit) || LIMIT), 1), LIMIT_MAX);
  const people = new Map(input.employees.map((e) => [e.id, e])), byId = new Map(input.tasks.map((t) => [t.id, t])), read = new Set(input.read);
  const offices = new Map(input.offices.map((o) => [o.id, o]));
  const isRead = (s: Said) => read.has(`said:${s.at}`) || s.at <= input.readBefore;
  const all = input.said.filter((s) => s.toUser && !s.fromUser && people.get(s.employeeId) && people.get(s.employeeId)!.role !== "worker" && !looksLikeScreen(s.text));
  const unread = all.filter((s) => !isRead(s)).length;
  const older = all.filter((s) => opts.before === undefined || s.at < opts.before).sort((a, b) => b.at - a.at);
  const reports = older.slice(0, limit).map((s): ReportLine => {
    // The front desk sits in the lobby, in no office.
    const e = people.get(s.employeeId)!, o = e.role === "desk" ? undefined : offices.get(e.officeId ?? "main");
    return {
      id: `said:${s.at}`, at: s.at, employeeId: e.id, name: e.name, role: e.role, seed: e.seed, platform: e.platform, gender: e.gender,
      ...(o ? { office: o.name, officeId: o.id } : {}), text: s.text, ...(s.taskId ? { taskId: s.taskId } : {}),
      tags: tagsOf(s, e, input, byId), read: isRead(s),
    };
  });
  return { reports, more: older.length > limit, unread };
}
