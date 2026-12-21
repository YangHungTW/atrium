// Shared vocabulary between the hub, the adapters and the UI.
// Every vendor adapter translates its native protocol into AgentEvent, and
// accepts the same small set of commands, so the office never sees a vendor.

import type { Stage } from "./engine.ts";

export type Platform = "claude" | "codex" | "agy" | "pi";

export type AgentStatus = "starting" | "idle" | "working" | "waiting" | "error" | "offline";

/** Workers change code; the (single) manager runs read-only, plans and delegates. */
/** "desk": the front desk, the one the user talks to; it sends each request to the team of its project. */
export type Role = "worker" | "manager" | "desk";

export type AgentEvent =
  | { type: "status"; status: AgentStatus; detail?: string }
  /** What the agent said; `for` as on done: the tag of the prompt whose turn it is, when the adapter knows it. */
  | { type: "text"; text: string; for?: string }
  | { type: "tool"; name: string; title?: string; state: "started" | "completed" | "failed" }
  | { type: "permission"; requestId: string; title: string; detail?: string }
  /**
   * A turn ended. `for`: the tag given with the prompt that started it; absent for a prompt
   * without one, or when the adapter does not say: then it is the turn of the latest prompt.
   */
  | { type: "done"; stopReason: string; for?: string }
  /**
   * What the agent used since its previous usage event (one turn or one model call), never a
   * running total. `inputTokens` leaves out what was read from the cache (`cachedInputTokens`);
   * `outputTokens` includes thinking. `costUsd` is set only when the vendor reports money.
   */
  | { type: "usage"; inputTokens: number; cachedInputTokens: number; outputTokens: number; costUsd?: number; model?: string }
  /** What the vendor just said about the account's usage windows; only the windows it mentions. */
  | { type: "limits"; limits: Limit[] }
  | { type: "log"; message: string };

/** One usage window of a vendor account (five hours, a week), as that vendor's CLI reports it. */
export interface Limit {
  /** The window's length in minutes: 300 is five hours, 10080 a week. Absent when the vendor names none. */
  windowMins?: number;
  /** The vendor's own name for the window when its length does not say it all ("opus"). */
  label?: string;
  /** 0 to 100. Absent when the vendor reports a state but no number. */
  usedPercent?: number;
  /** "reached": no more work on this account until the window starts over. */
  state: "ok" | "warning" | "reached";
  /** When the window starts over, in milliseconds since the epoch. */
  resetsAt?: number;
}

/**
 * Whether a vendor's CLI is signed in on this machine and how much of the account's usage
 * windows is used. Read from the CLI, never from its credential files, and it holds no
 * e-mail address, account id or token.
 */
export interface Account {
  platform: Platform;
  /** "in": signed in. "out": signed out. "missing": the CLI was not found. "unknown": the check itself failed (see `detail`). */
  state: "in" | "out" | "missing" | "unknown";
  /** How it is signed in, in the vendor's words made readable: "ChatGPT Plus", "Claude Max", "API key". */
  plan?: string;
  /** For "unknown": what the CLI said. */
  detail?: string;
  limits: Limit[];
  /** When `limits` was last heard, which may be later than `checkedAt`: running agents report limits too. */
  limitsAt?: number;
  checkedAt: number;
}

export type Decision = "allow" | "deny";

export interface OfficeMcpConfig {
  /** Absolute path to the office MCP bridge script. */
  script: string;
  hubUrl: string;
  agentId: string;
  /** Decides which office tools the bridge exposes. "post": the one who holds a lasting duty and does it alone. */
  role: Role | "post";
  /** What proves to the hub that a call of an office tool is this agent's (hub/keys.ts). */
  key?: string;
}

export interface StartOptions {
  cwd: string;
  model?: string;
  /** Go on with this conversation (Employee.session) in place of a new one. */
  resume?: string;
  /**
   * The id the new conversation takes, where the CLI is told one (Claude Code's --session-id): chosen by
   * the hub, which so knows the conversation from its start. None: the adapter makes one up, as before.
   */
  session?: string;
  office: OfficeMcpConfig;
  /** When true the agent may read but not change anything (manager mode). */
  readOnly?: boolean;
  /** What the agent may use without asking besides the office tools, as its CLI names permissions (Claude Code's rules). */
  allow?: string[];
  /** Extra directories the agent may read (never write), such as uploaded user attachments. */
  readDirs?: string[];
  /**
   * Claude Code only: its commands (Bash, and what they start) run in Claude Code's sandbox. They
   * write only in `writeDirs` (and the sandbox's own temp folder) and reach only these hosts;
   * a command is never run outside it, and none runs when the sandbox cannot start.
   */
  sandbox?: { domains: string[] };
  /**
   * The only folders the agent's file tools may write in, read-only or not: its office's own
   * documents folder (and a post's holder its post's folder). Claude Code: a hook decides each
   * Edit and Write by where the file really lands (adapters/docs-hook.ts), no rule names them.
   */
  writeDirs?: string[];
  /** The agent may read the user's own browser, where the vendor's CLI can (Claude Code). */
  chrome?: boolean;
  /** The employee's name, for runtimes that show agents by name (Herdr). */
  name?: string;
  /** A short label for where the agent works, for runtimes that show one (Herdr's workspace label). */
  label?: string;
  /** The project the agent works in ("HQ" for the manager), for runtimes that group agents by one (a Herdr app space). */
  space?: string;
}

export interface AgentAdapter {
  readonly platform: Platform;
  start(opts: StartOptions): Promise<void>;
  /**
   * Send an instruction. While a turn is running the adapter queues or steers, vendor permitting.
   * `tag` (a task's id) comes back as `for` on the done event of the turn it starts.
   */
  prompt(text: string, tag?: string): Promise<void>;
  /** A prompt with this tag that has not gone in yet never will: its prompt() rejects with PromptDropped. */
  drop?(tag: string): void;
  interrupt(): Promise<void>;
  answer(requestId: string, decision: Decision): void;
  stop(): Promise<void>;
  /** The hub is stopping but the agent may keep running (Herdr); absent: the hub stops it. */
  detach?(): void;
  /** After a hub restart: the agent was given a turn before, which may still be running; report its end. */
  resumeTurn?(tag?: string): void;
  /** What the agent's terminal shows now, with some of what scrolled off above it, as text; absent: it has no terminal. */
  screen?(history?: number): Promise<string>;
  /** Press a key in the agent's terminal ("1", "enter"): how a choice its CLI waits on is answered from the office page. */
  press?(key: string): Promise<void>;
  /** The command, and what to add to its environment, that puts a terminal on the agent's own (keys go in, its screen comes out). */
  attach?(): { argv: string[]; env: Record<string, string> };
  /** The terminal's name where it runs (in herdr-core), to find it there. */
  readonly name?: string;
  on(listener: (event: AgentEvent) => void): () => void;
}

/**
 * What one employee has used since they were hired. The row outlives the employee, so that
 * a team's total still counts the people who were fired from it.
 */
export interface Spend {
  employeeId: string;
  name: string;
  platform: Platform;
  role: Role;
  /** The project folder the work was for (for the manager: the folder it was started in). */
  project: string;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  /** US dollars: what the vendor reported plus what the price list makes of the tokens. */
  usd: number;
  /** Part of `usd` was worked out from the price list rather than reported by the vendor. */
  estimated: boolean;
  /** Tokens of a model the price list does not know: in the token counts, not in `usd`. */
  unpricedTokens: number;
  /** The model last seen. */
  model?: string;
  updatedAt: number;
}

export interface Employee {
  id: string;
  name: string;
  platform: Platform;
  role: Role;
  gender: "f" | "m";
  seed: number;
  cwd: string;
  model?: string;
  /** The model it goes on with once its work in hand is done; "": its platform's own default. Absent: none is waiting. */
  nextModel?: string;
  /** Its conversation, as its CLI names it: heard with its office tools. With it, it can be started again on another model and still know what was said. */
  session?: string;
  status: AgentStatus;
  /** The office this employee belongs to; absent: the main office. */
  officeId?: string;
  currentTaskId?: string;
  /** Set while the employee is attending a meeting (they gather at HQ). */
  meetingId?: string;
  /**
   * A worker in a git project works in its own linked worktree, not in the project
   * directory (`cwd`), so colleagues never edit the same files on disk. `branch` is the
   * worker's own branch for work outside plans; `unlanded` counts its commits the project's
   * checkout does not have yet.
   */
  worktree?: string;
  /** Hired by the hub to review a branch: it works in a throwaway checkout of it, and leaves once it has said. */
  reviews?: { root: string; branch: string; commit: string; path: string };
  branch?: string;
  unlanded?: number;
  createdAt: number;
}

export type TaskStatus = "queued" | "running" | "done" | "failed" | "cancelled";

/**
 * Something said in words in the office, kept so that it can still be read after the moment
 * has passed: what an employee said (not its tool calls), or what the user said to one.
 */
export interface Said {
  /** Who said it, or with `fromUser` whom the user said it to. */
  employeeId: string;
  text: string;
  /** Hub time; later words always carry a later time, so "read up to here" is a single number. */
  at: number;
  /** The task the employee was on, when there was one. */
  taskId?: string;
  /** Meant for the user to read: the manager's words, and a worker's once the user gave it work or spoke to it. */
  toUser: boolean;
  /** The user's own words to this employee (Say…, or an answer to its question). */
  fromUser?: true;
  /** Who said it, as they were when they left the office: their reports are still read after that. */
  by?: Pick<Employee, "name" | "role" | "seed" | "platform" | "gender" | "officeId">;
}

/** A file uploaded by the user and attached to a request; kept under the hub's uploads folder, outside any project repository. */
export interface Attachment {
  /** 16-char lowercase hex identifier assigned by the hub. */
  id: string;
  /** Original filename as the user sent it (for display). */
  name: string;
  mime: string;
  size: number;
  /** Absolute path on this computer so agents on any platform can read it directly. */
  path: string;
}

/** Browser-facing attachment metadata (never includes the local filesystem path). */
export type PublicAttachment = Omit<Attachment, "path">;

/** Browser-facing task shape returned in snapshots and HTTP responses. */
export type PublicTask = Omit<Task, "attachments"> & { attachments?: PublicAttachment[] };

/** Browser-facing plan shape returned in snapshots. */
export type PublicPlan = Omit<Plan, "attachments"> & {
  attachments?: PublicAttachment[];
  /**
   * Where it is in its flow, for its card (src/core/stages.ts): the stages, the index of the one
   * it is at (their count once landed; null when rejected or cancelled), and the index of the next
   * one that waits on the user. Given by the page's state, not kept.
   */
  stages?: Stage[];
  stageIndex?: number | null;
  waitingFor?: number | null;
};

/** Stored metadata for an uploaded file, before and after a task claims it. */
export interface UploadRecord {
  id: string;
  name: string;
  safeName: string;
  mime: string;
  size: number;
  /** Path relative to the uploads root: `<id>/<safeName>`. */
  relPath: string;
  createdAt: number;
  attachedTaskId?: string;
}

export interface Task {
  id: string;
  title: string;
  body: string;
  assigneeId: string;
  status: TaskStatus;
  createdBy: string; // "user", "routine" (the user's own, given by the clock), "hub" or an employee id
  cwd: string;
  summary?: string;
  meetingId?: string;
  /** Who it was given to, kept with the task: it is still read after they have left. Absent office: the main one. */
  assigneeName?: string;
  assigneeRole?: Role;
  officeId?: string;
  /** The answer holds nothing the user has to read now (a routine that found nothing new): shown, not announced. */
  quiet?: boolean;
  /** How its answer is shown among the reports: where it comes from, and what the one who answered said about it. */
  report?: Report;
  /** Files attached to this request (or inherited from the request it follows from). */
  attachments?: Attachment[];
  /**
   * The user's request (a task they or a routine gave) this one follows from: work a manager
   * handed on while answering it, and the reports that come back. It is how a later answer
   * ("the worker is done, and here is what it found") reaches the conversation it belongs to.
   */
  forTask?: string;
  /** The message in the conversation the user replied to with this one, as it was when they did. */
  replyTo?: ReplyTo;
  /**
   * Given by another office (a Handoff): which one, so that it is answered with reply_office.
   * `outside`: it came from beyond the trusted teams (a post, an office the user does not trust),
   * so what follows from it goes through the user again. `reply`: it is itself the answer.
   */
  handoff?: { id: string; thread: string; round: number; fromOfficeId: string; fromId: string; fromName: string; outside?: boolean; reply?: boolean; replied?: boolean; forTask?: string };
  /** Set when the task is one item of a scheduled plan. */
  planId?: string;
  itemId?: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * What a reply quotes, kept with the reply as it was when the user sent it: the quoted message
 * may be gone later (an answered question) or long, and the reply still reads the same.
 */
export interface ReplyTo {
  /** The user's own earlier message, an answer to it, or a question asked with ask_user. */
  kind: "ask" | "answer" | "question";
  /** The task's id, or the question's. */
  id: string;
  /** Which of its questions, counted from 1, when it asked several. */
  part?: number;
  /** The office the quoted message belongs to. Absent: the main one. */
  officeId?: string;
  /** Who said it, by name then. */
  from: string;
  /** When it was said (hub time). */
  at: number;
  /** For the page: one line, at most 200 characters. */
  excerpt: string;
  /** For whoever gets the reply: at most 2000 characters, longer ones kept at their first 1500 and last 300. */
  text: string;
  /** The title of the request the quoted message answers, when it answers one. */
  about?: string;
}

export interface PendingPermission {
  id: string;
  employeeId: string;
  title: string;
  detail?: string;
  createdAt: number;
}

/** A manager-convened meeting: attendees propose in parallel, the manager merges. */
export interface Meeting {
  id: string;
  topic: string;
  brief: string;
  convenedBy: string;
  attendees: string[];
  proposals: { employeeId: string; text: string }[];
  status: "collecting" | "merging" | "done";
  createdAt: number;
}

export type PlanItemStatus = "planned" | "queued" | "running" | "done" | "failed" | "blocked" | "cancelled";

/** One task in a plan. `dependsOn` lists item ids that must be done first; only `done` satisfies a dependency. */
export interface PlanItem {
  id: string;
  to: string;
  title: string;
  body: string;
  dependsOn: string[];
  /** A check verifies the items it depends on (tests, review) instead of building something. */
  kind: "work" | "check";
  /**
   * Acceptance criteria: observable statements that must hold for the item to count as done.
   * The user sees them when approving the plan; the worker and the check items get them.
   */
  accept?: string[];
  /**
   * What the item uses outside its own working directory that two cannot use at once, by name
   * (a port, a local database, a simulator: "port:5173"). The office starts it only while no
   * other item, of any plan, that names one of them is queued or running.
   */
  uses?: string[];
  /** The names in `uses` another item held when this one was last looked at: why it has not started. */
  waitsOn?: string[];
  status: PlanItemStatus;
  taskId?: string;
  summary?: string;
  /** Worktree mode: the item's own branch while it is being worked on or after it failed. */
  branch?: string;
  /** Worktree mode: the commit on the plan branch that contains this item. */
  commit?: string;
  /**
   * Worktree mode: every time the item was integrated, the plan branch before (`base`) and
   * after (`commit`). The difference between the two is what that round added, which is what
   * a review of the item shows. More than one entry: the item was sent back and redone.
   */
  rounds?: { base: string; commit: string }[];
  /** Files that conflicted with already integrated work; the worker is asked to resolve them. */
  conflicts?: string[];
  /** How many times the hub sent the item back by itself to resolve conflicts. */
  reworks?: number;
  /**
   * A shell command that proves this item, approved by the user with the plan. The hub runs
   * it itself on the worker's result when the turn ends: only exit code 0 lets the item be
   * integrated, so "done" does not rest on the worker saying so.
   */
  verify?: string;
  /** The last run of `verify`: `output` is the tail of stdout and stderr. */
  verifyRun?: { status: "running" | "passed" | "failed"; exitCode: number | null; timedOut: boolean; output: string; at: number; queued?: boolean };
  /** How many times the hub sent the item back by itself because `verify` failed. */
  verifyReworks?: number;
  /** On a check: how many times its FAIL sent the work it checked back by itself. */
  checkReworks?: number;
}

/** One run of a plan's gate command by the hub itself, once per project directory of the plan. */
export interface GateRun {
  status: "running" | "passed" | "failed" | "cancelled";
  command: string;
  startedAt: number;
  endedAt?: number;
  /** Waiting for its turn behind another command the hub runs: nothing of it has started yet. */
  queued?: boolean;
  /** `output` is the tail of stdout+stderr; `commit` is the plan-branch commit that was tested (worktree mode). */
  results: { dir: string; commit?: string; exitCode: number | null; timedOut: boolean; output: string }[];
}

/**
 * A plan the manager submits. Nothing is assigned until the user approves it; after that the
 * hub schedules it: items whose dependencies are done are assigned (up to a cap in flight), a
 * failed item blocks its dependents, and the manager hears about the whole plan once, when it
 * is finished or stuck. With a `gate`, "finished" is decided by the hub: when every item is
 * done it runs the command on the result itself, and only exit code 0 makes the plan done.
 */
/**
 * An office: one manager and the projects it runs. The hub holds several, so that each
 * manager plans for its own projects with its own workers while the user still has one list
 * of what waits for them and one limit on how much runs at once. A project belongs to one
 * office; the main office has every project that no other office was given.
 */
export interface Office {
  id: string;
  name: string;
  /** Absolute paths of its projects. Empty for the main office: it has the rest. */
  projects: string[];
  /** How many of its workers may be on a turn at once; absent: only the hub's own limits. */
  maxConcurrent?: number;
  /** Made by the front desk for one project: staffed when work comes, let go when it has been quiet. */
  team?: boolean;
  /** What the lead who left last wrote for whoever leads this office next. */
  handover?: { at: number; by: string; text: string };
  /**
   * What the office is there for, in the user's words: the result it is to bring about, not a
   * list of chores. The front desk sends work by it; whoever works there is told it first.
   */
  goal?: string;
  /** Whom the user wants leading it (its manager, a post's holder; the main office's: the front desk). Absent: the first platform that may. */
  lead?: Choice;
  /** Whom the user wants working in it, whatever its manager asks for. Absent: the manager chooses the platform. */
  staff?: Choice;
  /**
   * A post: a lasting duty that is no project (reading the mail, watching the news). One
   * agent holds it and does the work itself, in a folder of the post's own; like a team it is
   * staffed when work comes (a request, a routine) and let go when quiet. It has no projects.
   */
  standing?: boolean;
  /**
   * Standing only: what its holder may use without being asked, as Claude Code names
   * permissions ("WebSearch", "mcp__gmail-personal__gmail_search"). Everything else is refused: it works
   * while nobody is there to ask.
   */
  allow?: string[];
  /**
   * Standing only: its holder's commands (Bash, and what they start) run in Claude Code's own
   * sandbox: they write only in the post's folders and reach only `sandboxDomains`. Off unless
   * the user turns it on; a holder on another platform is started as before.
   */
  sandbox?: boolean;
  /** Standing only: the hosts its holder's commands may reach while `sandbox` is on (plain host names; none: no network for them). */
  sandboxDomains?: string[];
  /** Standing only: its holder may read the user's browser, when the settings let Claude Code agents at all. Off unless the user turns it on: a post reads what strangers wrote. */
  chrome?: boolean;
  /**
   * Standing only, from before connections: the names of the hub's MCP file (postServers) this
   * post's holder was started with. Read once, when the file is moved to connections (each
   * becomes a connection open to the posts that named it); no agent is started with them.
   */
  servers?: string[];
  /**
   * An office of posts ("Assistant"): a room for duties that belong together. It has no manager
   * and no projects; the posts whose `within` is its id are its desks. Its goal, when it has
   * one, is told to whoever holds any of them.
   */
  group?: boolean;
  /**
   * Standing only: the office of posts this one is a duty of. It is shown there, as one of its
   * desks; its goal, what it may use, its folder, its memory and its routines stay its own.
   */
  within?: string;
  /** The team is being let go: its lead was asked for the handover (that task) at this time. */
  leaving?: { at: number; taskId: string; noted?: boolean };
}

export interface PullRequest {
  /** The repository (its checkout on this computer) it was opened from. */
  repo: string;
  url: string;
  number: number;
  state: "open" | "merged" | "closed";
  checks: "none" | "pending" | "passing" | "failing";
  review: "none" | "approved" | "changes_requested";
  /** Whether it merges into its base as things are; null while GitHub has not worked it out. */
  mergeable: boolean | null;
  checkedAt: number;
  /** How many times the office sent work back because of what the pull request showed. */
  fixes: number;
  /** What was last acted on, so that the same finding is not sent back twice. */
  handled?: string;
  /** Why the office stopped following up by itself, for the user. */
  stuck?: string;
}

export interface PlanEvent {
  at: number;
  what: "verify_failed" | "check_failed" | "item_failed" | "gate_failed" | "conflict" | "sent_back" | "pr_failed";
  item?: string;
  /** The finding itself, cut short: a command's last output, a checker's verdict, the user's review. */
  text?: string;
}

/**
 * Something the user wants done again and again: an instruction given to an office's manager
 * at times of day, or every so many minutes.
 */
/** What goes on the card of a report, beside the answer itself. Everything in it is optional. */
export type MissingReport = "plan-mode" | "spent" | "timeout" | "cancelled" | "none";

export interface Report {
  /** On the front desk's relay: the team's answer it passes on (a reply to it goes to that team). */
  relayOf?: string;
  /** The routine it was made for, and that routine's name then. */
  routineId?: string;
  from?: string;
  /** The answer in one sentence: all that is shown until the card is opened. */
  summary?: string;
  /** A few words of the answerer's own choosing, to tell reports apart at a glance. */
  tags?: string[];
  /** What the user has to do or decide, in one line; absent when it is only to be read. */
  needs?: string;
  /**
   * Why the run did not do what it was for, in one line: said by the one who answered, or
   * noted by the hub itself when a connection was refused. Such a run looked at nothing,
   * which is not "nothing new", however quietly it ended.
   */
  undone?: string;
  /** Given to the front desk, which told the user in its own words: the answer itself is kept here, not shown as the answer. */
  relayed?: boolean;
  /** Documents shared with the user while on it (share_doc): a document's root and path, shown as cards with the answer. */
  docs?: { root: string; path: string }[];
  /** The hub's own note of that: the connection that is not open to the office (or has no tools opened: `noTools`), or none when nothing is open to it at all. */
  refused?: { connection?: string; noTools?: boolean };
  /**
   * It ended without a report because the account's (or a specific model's) usage was used up:
   * on which platform, which model if named, and when that starts over if readable.
   */
  spent?: { platform: Platform; model?: string; until?: number };
  /**
   * It ended without a report and its platform is held to be unable to work for a while, though
   * no usage limit was hit: `signin`, its last words say the account must be signed in again;
   * `silent`, several turns in a row on it failed within a minute without a word. Routines are
   * not given to it until `until`, or until a turn on it ends with a report again.
   */
  cannotWork?: { platform: Platform; reason: "signin" | "silent"; until: number };
  /**
   * It ended without a report (no answer_user, hand_over, submit_plan, report_done and the like),
   * and why, as far as the hub can tell: it stayed in Claude Code's plan mode and only wrote a plan,
   * its usage was used up, the office stopped it after the time limit, it was interrupted, or none of these.
   */
  missing?: MissingReport;
  /** The user ran it by hand ("Run now"), not the clock: its answer is shown even when it is quiet. */
  manual?: boolean;
  /** Run by hand and answered quietly (nothing new): shown, said to be done, asking nothing of the user. */
  quietly?: boolean;
  /**
   * Run by hand and not even given to anyone, and why, for the page to say in its own language:
   * the office has no manager; its manager or holder is offline or in error (`who`, `status`);
   * nobody could be hired for it (`detail`: what hiring said); or it is being staffed already.
   */
  notGiven?: NotGiven;
  /**
   * A routine's run made since the hub counts what it read: absent on older runs, whose quiet
   * end is taken at its word. With it, a quiet run that read no connection is told apart.
   */
  counted?: boolean;
  /** What a routine's run read: each connection's name and how many of its tool calls came back without an error. */
  read?: Record<string, number>;
  /** The connection whose tool returned an error or could not be run in this run (the first one). */
  connError?: string;
}

/**
 * Why a routine was not given to anyone: the office has no manager; its manager or holder is
 * offline or in error (`who`, `status`); nobody could be hired for it (`detail`: what hiring
 * said); or it is being staffed already.
 */
export interface NotGiven { kind: "no-manager" | "away" | "nobody" | "staffing"; office: string; who?: string; status?: "offline" | "error"; detail?: string }

/**
 * How a routine's last run went, said by the hub from its runs (never stored):
 * running; quiet (it looked and found nothing new); quiet_unread (it ended quietly but read
 * none of the connections open to it); reported; refused (a connection was shut to it);
 * logged_out (a connection it uses says it is not signed in now: `authError`); conn_error (a
 * connection's tool failed, or the answer said it could not be done); failed
 * (ended without its work and without saying why: no report, timed out); not_given (it was
 * not given to anyone); spent (the usage was used up); none (no run on record).
 */
export interface RoutineLast {
  kind: "running" | "quiet" | "quiet_unread" | "reported" | "refused" | "logged_out" | "conn_error" | "failed" | "not_given" | "spent" | "none";
  /** When that was (the run's end, or its start while it runs); with none, when it last ran by the clock if known. */
  at?: number;
  /** Today's runs that ended quietly, and that did not do their work. */
  todayQuiet: number;
  todayUndone: number;
  /** The office's name, with its group's before it when it is a post in one ("助理 · LINE"). */
  officeLabel: string;
  taskId?: string;
  summary?: string;
  undone?: string;
  refused?: Report["refused"];
  connError?: string;
  /** With logged_out: the connection, why it is not signed in (revoked, expired, missing) and since when. */
  authError?: { connection: string; kind: "revoked" | "expired" | "missing"; at: number };
  notGiven?: NotGiven;
  spent?: Report["spent"];
  /** With failed: its platform was found unable to work (signed out, or silent), as Report["cannotWork"]. */
  cannotWork?: Report["cannotWork"];
  read?: Record<string, number>;
}

export interface Routine {
  id: string;
  /** A word or two to know it by ("信箱", "盤前"): the tag on its reports. */
  name?: string;
  /** What the manager is told, as if the user had typed it. */
  text: string;
  /** Local times of day, "HH:MM", several separated by commas. Empty with `every`. */
  at: string;
  /** Instead of times of day: every this many minutes, inside `from`–`to` when those are set. */
  every?: number;
  from?: string;
  to?: string;
  /** The days of the week it runs on, 0 (Sunday) to 6; absent: every day. */
  days?: number[];
  /** With `every`: when it last ran. */
  lastAt?: number;
  /** The office whose manager gets it; absent: the main office. */
  officeId?: string;
  enabled: boolean;
  /** The time of day it last ran for, as "YYYY-MM-DD HH:MM" (older: only the date): each time once. */
  lastRun?: string;
  /**
   * It was left out since `at`, because the platform (or specific `model` on it) it would run
   * on has used up its usage until `until`, or (`reason`) cannot work then for another reason
   * (see Report["cannotWork"]). Gone when it is next given.
   */
  skipped?: { platform: Platform; model?: string; until: number; at: number; reason?: "signin" | "silent" };
  /** The office it was moved here from, kept until the user has read which of that office's connections this one lacks. */
  movedFrom?: string;
  /**
   * By the clock, it could not be given to anyone (see NotGiven), since `at`: no run and no
   * card is made of it, nobody is told; gone when it is next given.
   */
  lastIssue?: NotGiven & { at: number };
}

export interface Plan {
  id: string;
  title: string;
  proposedBy: string;
  /** The user's request the plan follows from, see Task.forTask. */
  forTask?: string;
  /** User attachments carried from the originating request into every scheduled item. */
  attachments?: Attachment[];
  /** The office of the manager who proposed it; absent: the main office. */
  officeId?: string;
  /**
   * What went wrong on the way, in order: the office's own findings (a command that failed,
   * a check that said FAIL, a gate that failed, a conflict) and the user's (an item sent back
   * with a review). The record of how much a plan needed before it was right; later plans in
   * the same projects are given the lessons.
   */
  history?: PlanEvent[];
  /**
   * The pull request the plan's branch was pushed as, when the user chose that instead of
   * landing it here. The office follows it: failing checks, requested changes and conflicts
   * go back to a worker, and the user is asked to merge once it is green.
   */
  pr?: PullRequest;
  items: PlanItem[];
  status: "proposed" | "running" | "gating" | "done" | "blocked" | "rejected" | "cancelled";
  /**
   * A shell command proposed by the manager and approved (or edited) by the user with the
   * plan. The hub runs it, not an agent, so no agent's word is needed to call the plan done.
   */
  gate?: string;
  gateRun?: GateRun;
  /** The project directories of the workers that got items; the gate runs once for each. */
  dirs?: string[];
  /**
   * Worktree mode: finished items are merged into this branch (one per repository in
   * `repos`), never into the user's checkout. The user lands it when the plan is done.
   */
  branch?: string;
  repos?: string[];
  landed?: { at: number; commits: Record<string, string> };
  /**
   * Cancelled, and yet what it did is in the project's checkout (its branch and every finished
   * item's commit are there: merged by hand, or by a team resolving a conflict). Noted when the
   * hub sees it, so the page says so rather than what failed on the way.
   */
  inMain?: { at: number };
  createdAt: number;
  updatedAt: number;
}

/** Who is to be hired for a place in the office: on which platform, and with which model (absent: that platform's default). */
export interface Choice { platform: Platform; model?: string }

/** What one vendor's CLI may be used for in the office. Changed while the office runs. */
export interface PlatformSettings {
  /** Off: nobody is hired on it and its workers get no new work. */
  enabled: boolean;
  /** May be hired as the manager, as a worker, and be given check items. */
  manager: boolean;
  worker: boolean;
  checker: boolean;
  /** The model a new hire gets when none is named. */
  model?: string;
  /** New hires may read the user's own browser (Claude Code's Chrome extension; that platform only). */
  chrome?: boolean;
  /** How many of its workers may be on a turn at once. */
  maxConcurrent: number;
}

/** The office's rules that the user sets while it runs; kept in the store. */
export interface Settings {
  platforms: Record<Platform, PlatformSettings>;
  /** How many workers of the whole office may be on a turn at once. */
  maxConcurrent: number;
  /** A task still running after this many minutes (time spent waiting for the user not counted) is stopped and fails. 0: never. */
  taskTimeoutMin: number;
  /** An agent waiting in its terminal for this many minutes is listed among what needs the user. */
  waitingAlertMin: number;
  /** A check item may not be given to someone who wrote the work it checks. */
  independentChecks: boolean;
  /**
   * Who reviews work done outside a plan before it is landed: a fresh agent of this platform
   * ("off": nobody), for a branch whose check passed and that changes at least `minLines` lines
   * (or weakens the tests, whatever its size).
   */
  reviewer: { platform: Platform | "off"; minLines: number };
  /** A plan inside one project that has a gate starts without the user's approval; any other still waits for it. */
  autoApprove: boolean;
  /** A project's team with nothing to do for this many minutes hands over and is let go. 0: never. */
  teamIdleMin: number;
  /** Say on this computer (a macOS notification) that something waits on the user. */
  notify: boolean;
  /** What the screens are written in, and what the agents write to the user in. */
  language: Language;
  /** When to remind the user that things wait on them. A reminder never holds any work back. */
  reminders: ReminderSettings;
  /**
   * The offices (by id; only projects' teams) whose leads hand work to each other without the
   * user passing it on. Absent: the teams named in DEFAULT_TRUST (src/hub/hub.ts).
   */
  officeTrust?: string[];
  /**
   * Which page /app is: absent, the page as it was (src/hub/app.html, always at /app1); "new", the one
   * written again in React (src/hub/app2.html, always at /app2). Read at each request.
   */
  appPage?: "new";
}

export interface ReminderSettings {
  /** Remind when what waits on the user reaches any of these counts. None: never for the count. */
  thresholds: number[];
  /** Remind when anything has waited this many hours. 0: never for age. */
  staleHours: number;
  /** The same count is reminded of at most once in this many hours. */
  repeatHours: number;
  /** Hours of this computer's clock ("HH:MM") with no reminders; `from` after `to` runs past midnight. null: none. */
  quiet: { from: string; to: string } | null;
  /** Show a banner on the office page. */
  banner: boolean;
  /** Say it in a macOS notification (only while `notify` is on too). */
  mac: boolean;
}

export type Language = "en" | "zh-TW";

/** Something one office asks of another. It reaches the other office only when the user passes it on. */
export interface Referral {
  id: string;
  fromOfficeId: string;
  /** Who asked, by id and by name (they may be gone when the user answers). */
  fromId: string;
  fromName: string;
  toOfficeId: string;
  text: string;
  /** User attachments carried from the asking office's task into the receiving office's task. */
  attachments?: Attachment[];
  createdAt: number;
  /** The matter it belongs to (Handoff.thread) and which ask of it this is, from 1. Absent on one kept from before. */
  thread?: string;
  round?: number;
  /** A reply to this request (its id) rather than a request of its own. */
  replyTo?: string;
  /** Why it waits on the user rather than going straight to the other office. */
  why?: HandoffWhy;
  /** The user's request the asker was answering, which a reply comes back to. */
  forTask?: string;
}

/**
 * Why a hand-off between offices waits on the user (a Referral) instead of going straight to the
 * other lead: one of the offices is not a trusted team, it carries the user's files, the matter
 * has gone back and forth too often or the two offices too often this hour, what is passed on
 * came from outside the trusted teams, or nobody could be staffed to take it.
 */
export interface HandoffWhy {
  code: "untrusted" | "attachments" | "thread" | "hour" | "outside" | "no-lead";
  /** thread: which ask of the matter this is. */
  round?: number;
  /** thread, hour: the limit that was reached. */
  limit?: number;
  /** hour: how many went straight between the two offices in the last hour. */
  count?: number;
  /** hour: when the oldest of those leaves the hour (hub time). */
  until?: number;
  /** untrusted: the office that is not trusted, by name. */
  office?: string;
}

/**
 * One hand-off between offices, as the user reads it afterwards: who gave what to whom and when,
 * whether it went straight (two trusted teams) or through the user, and what became of it.
 */
export interface Handoff {
  id: string;
  at: number;
  kind: "ask" | "reply";
  via: "direct" | "card";
  status: "delivered" | "waiting" | "declined" | "failed";
  why?: HandoffWhy;
  /** The matter it belongs to: an ask made while working on a hand-off carries that one's on. */
  thread: string;
  /** Which ask of the thread this is (a reply has the round of the ask it answers), from 1. */
  round: number;
  /** A reply: the ask it answers. */
  requestId?: string;
  fromOfficeId: string;
  fromOffice: string;
  fromName: string;
  toOfficeId: string;
  toOffice: string;
  /** The lead it was given to, once it was. */
  toName?: string;
  /** What was asked or answered, secrets blanked out. */
  text: string;
  /** How many of the user's files went with it. */
  attachments?: number;
}

/**
 * Something the holder of a post tried and was refused, because the user had not allowed it:
 * kept so that the user can allow it for the next time. One per office and command.
 */
export interface Refusal {
  id: string;
  officeId: string;
  tool: string;
  /** What was tried: the shell command, or the tool's name. */
  show: string;
  /** The rules that would let it through (the office's `allow` takes them as they are). None: no rule short of every shell command would. */
  rules: string[];
  /** A loop or the like: refused as a whole even when its programs are allowed. */
  shaped: boolean;
  /**
   * A command that only reads, of a folder that can be given no rule: `wide` (the root, the home
   * folder or above, above its own folder), `pattern` (its path holds what a rule takes as a
   * pattern), `unresolved` (not written out: ~, a variable, a way up). Allowing `rules` alone
   * would not let it through.
   */
  noRule?: "wide" | "pattern" | "unresolved";
  /** Who tried last, how often it was tried, and when last. */
  by: string;
  count: number;
  at: number;
}

export interface Question {
  id: string;
  employeeId: string;
  text: string;
  /** Routed to the manager agent; the user may still answer it. */
  forManager?: boolean;
  /** Answers offered as buttons (2 to 5, short); any other words are an answer too. */
  options?: string[];
  createdAt: number;
}

/** How the user wants a kind of work done, written down once and given to whoever does it next. */
export interface Skill {
  /** Short, lowercase, dashes: how it is asked for. */
  name: string;
  /** One line: when to use it. */
  description: string;
  /** The steps, in Markdown. */
  body: string;
  by: string;
  at: number;
  /** One the office comes with (builtin-tools.ts): kept in no store, never removed or rewritten, only turned off. */
  builtin?: boolean;
  /** Turned off by the user: agents are not told it exists, and read_skill does not give it. */
  off?: boolean;
  /**
   * Added from Market: a third party's text, and where it came from. Agents are given it marked as
   * such; rewritten by the user, it is the user's own and this goes.
   */
  from?: { name: string; sha: string; path: string; url: string };
}
