// The reports column of /app: what the leads, the posts and the front desk said to the user, and
// how the routines' runs ended, newest first. A worker's words stay in that person's activity (its report_done is the answer
// to its task, read where the task is), so they are not reports.
//
// Each report has a few tags, worked out here from what the hub already knows, never asked of
// the agent: its office (or post), the routine it ran for, and the plan or request it is about.

import type { Employee, MissingReport, Office, PublicPlan, PublicTask, RoutineLast, Said } from "../core/types.ts";
import { persona } from "./persona.ts";

export interface ReportLine {
  /** `said:<at>` (`at` is unique: later words carry a later time), or the task's id for a routine's run. */
  id: string;
  at: number;
  employeeId: string;
  name: string;
  role: Employee["role"];
  seed: number;
  /** Absent for a run by someone who left and whose words are not kept. */
  platform?: Employee["platform"];
  gender: Employee["gender"];
  office?: string;
  officeId?: string;
  text: string;
  taskId?: string;
  tags: string[];
  read: boolean;
  /** What POST /api/read is given once it was read: also its task, so that the office page has it read too. */
  marks: string[];
  /** How a routine's run ended (`id` is then the task's): its one sentence, what the user has to do and whether that still waits, and what went wrong. */
  run?: true;
  gist?: string;
  needs?: string;
  owed?: boolean;
  /** Documents shared with it (share_doc): shown as cards to open. */
  docs?: { root: string; path: string }[];
  trouble?: Pick<RoutineLast, "kind" | "officeLabel" | "notGiven" | "spent" | "cannotWork" | "refused" | "undone" | "connError">;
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
export function tagsOf(s: Said, e: Pick<Employee, "role" | "officeId">, input: Pick<ReportsInput, "tasks" | "plans" | "offices">, byId = new Map(input.tasks.map((t) => [t.id, t]))): string[] {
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

type Speaker = Pick<Employee, "name" | "role" | "seed" | "platform" | "gender" | "officeId">;

const ended = (t: PublicTask) => t.status === "done" || t.status === "failed";
/** A turn that ended without a report leaves the end of its screen as its summary: that is not read out. */
export const noReport = (text: string | undefined) => !text?.trim() || /^\(no report/.test(text) || looksLikeScreen(text);

/**
 * Why a turn that ended without a report did (Report.missing), from its last words: a plan file
 * written in Claude Code's plan mode, an interruption, else nothing the hub can tell. The usage
 * used up (quota.ts) and the office's time limit are known otherwise and come first.
 */
export function missingReport(last: string | undefined, known: { spent?: boolean; timedOut?: boolean } = {}): MissingReport {
  if (known.spent) return "spent";
  if (known.timedOut) return "timeout";
  const text = last ?? "";
  if (/\.claude\/plans\/|\/plan to preview|\bUpdated plan\b|\bExitPlanMode\b|\bplan mode on\b/i.test(text)) return "plan-mode";
  if (/\bInterrupted\b|User declined|Request (?:was )?(?:aborted|cancell?ed)/.test(text.slice(-800))) return "cancelled";
  return "none";
}

/** What a routine's run came to, when it did not do its work, in the terms of Routine.last: the page says it in words. */
function trouble(t: PublicTask, offices: Map<string, Office>): ReportLine["trouble"] {
  const r = t.report ?? {}, o = offices.get(t.officeId ?? "main"), group = o?.within ? offices.get(o.within) : undefined;
  const kind = r.notGiven ? "not_given" : r.spent ? "spent" : r.refused ? "refused" : r.undone ? "conn_error" : t.status === "failed" ? "failed" : undefined;
  if (!kind) return undefined;
  return {
    kind, officeLabel: group && o ? `${group.name} · ${o.name}` : o?.name ?? "",
    ...(r.notGiven ? { notGiven: r.notGiven } : {}), ...(r.spent ? { spent: r.spent } : {}), ...(r.refused ? { refused: r.refused } : {}),
    ...(r.undone ? { undone: r.undone } : {}), ...(r.connError ? { connError: r.connError } : {}),
    ...(r.cannotWork ? { cannotWork: r.cannotWork } : {}),
  };
}

/**
 * The reports, newest first, `limit` of them from before `before` (an `at`), and whether there are more.
 *
 * Two things are reports: what was said to the user, and how each run of a routine ended, also one
 * that failed or was never given to anyone. A run and the words said in it are one report, the
 * run's; one that ended quietly (nothing new) is none, nor are its words. Whoever left is still named.
 */
export function reportsOf(input: ReportsInput, opts: { before?: number; limit?: number; words?: boolean } = {}): { reports: ReportLine[]; more: boolean; unread: number } {
  const limit = Math.min(Math.max(Math.floor(Number(opts.limit) || LIMIT), 1), LIMIT_MAX);
  const people = new Map<string, Speaker>(input.employees.map((e) => [e.id, e])), byId = new Map(input.tasks.map((t) => [t.id, t])), read = new Set(input.read);
  const offices = new Map(input.offices.map((o) => [o.id, o]));
  for (const s of input.said) if (s.by && !people.has(s.employeeId)) people.set(s.employeeId, s.by);
  const isRead = (s: Said) => read.has(`said:${s.at}`) || s.at <= input.readBefore || Boolean(s.taskId && read.has(s.taskId));

  const isRun = (t: PublicTask | undefined): t is PublicTask => Boolean(t && t.createdBy === "routine" && (t.assigneeRole ?? people.get(t.assigneeId)?.role) !== "worker" && ended(t));
  const words = input.said.filter((s) => s.toUser && !s.fromUser && people.has(s.employeeId) && people.get(s.employeeId)!.role !== "worker" && !looksLikeScreen(s.text));
  const ofRun = new Map<string, Said[]>(), lastOf = new Map<string, number>();
  const said = words.filter((s) => {
    if (s.taskId) lastOf.set(s.taskId, Math.max(lastOf.get(s.taskId) ?? 0, s.at));
    if (!s.taskId || !isRun(byId.get(s.taskId))) return true;
    ofRun.set(s.taskId, [...(ofRun.get(s.taskId) ?? []), s]);
    return false;
  });

  type Entry = { at: number; read: boolean; line: () => ReportLine };
  const lineOf = (id: string, at: number, employeeId: string, e: Speaker, text: string, taskId: string | undefined, tags: string[], wasRead: boolean, marks: string[]): ReportLine => {
    // The front desk sits in the lobby, in no office.
    const o = e.role === "desk" ? undefined : offices.get(e.officeId ?? "main"), docs = taskId ? byId.get(taskId)?.report?.docs : undefined;
    return {
      ...(docs?.length ? { docs } : {}),
      id, at, employeeId, name: e.name, role: e.role, seed: e.seed, platform: e.platform, gender: e.gender,
      ...(o ? { office: o.name, officeId: o.id } : {}), text, ...(taskId ? { taskId } : {}), tags, read: wasRead, marks,
    };
  };
  // What the leads, the posts and the front desk answered is in the conversation with the front desk;
  // the reports are what the routines brought back.
  const all: Entry[] = [];
  if (opts.words) all.push(...said.map((s) => {
    const wasRead = isRead(s), t = s.taskId ? byId.get(s.taskId) : undefined;
    // The last word of an ended task is its answer on the office page: reading one reads the other.
    const marks = [`said:${s.at}`, ...(t && ended(t) && lastOf.get(t.id) === s.at ? [t.id] : [])];
    return { at: s.at, read: wasRead, line: () => { const e = people.get(s.employeeId)!; return lineOf(`said:${s.at}`, s.at, s.employeeId, e, s.text, s.taskId, tagsOf(s, e, input, byId), wasRead, marks); } };
  }));
  for (const t of input.tasks) {
    if (!isRun(t) || t.quiet) continue;
    const told = (ofRun.get(t.id) ?? []).sort((a, b) => a.at - b.at);
    const wasRead = read.has(t.id) || t.updatedAt <= input.readBefore || (told.length > 0 && told.every(isRead));
    all.push({ at: t.updatedAt, read: wasRead, line: () => {
      const r = t.report ?? {}, known = people.get(t.assigneeId), wrong = trouble(t, offices), several = input.offices.length > 1;
      // Their face and gender come from their id, so whoever left looks as they did; the platform they were on is not kept.
      const { seed, gender } = persona(t.assigneeId);
      const e = { seed, gender, platform: undefined, ...known, name: t.assigneeName || known?.name || r.from || "", role: t.assigneeRole ?? known?.role ?? "manager", officeId: t.officeId } as Speaker;
      const office = offices.get(t.officeId ?? "main");
      const tags = [...new Set([...(several && e.role !== "desk" && office ? [office.name] : []), ...(r.from ? [r.from] : []), ...(r.tags ?? [])].map(short).filter(Boolean))].slice(0, TAGS + 1);
      return {
        ...lineOf(t.id, t.updatedAt, t.assigneeId, e, noReport(t.summary) ? told.at(-1)?.text ?? "" : t.summary!, t.id, tags, wasRead, [t.id]),
        run: true, ...(r.summary ? { gist: r.summary } : {}), ...(wrong ? { trouble: wrong } : {}),
        // Read is not done: what the user has to do stays marked until they say it is dealt with.
        ...(r.needs ? { needs: r.needs, owed: !read.has(`did:${t.id}`) } : {}),
      };
    } });
  }

  const older = all.filter((x) => opts.before === undefined || x.at < opts.before).sort((a, b) => b.at - a.at);
  return { reports: older.slice(0, limit).map((x) => x.line()), more: older.length > limit, unread: all.filter((x) => !x.read).length };
}
