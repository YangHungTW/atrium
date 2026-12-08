// What an office's flow engine is to atrium, and atrium to the engine. The built-in engine is the
// hub's own plans; another engine (pi-atrium) is a command that answers in JSON, protocol 1, as
// docs/engine-protocol.md describes. Atrium stays the framework: it shows the stages, puts the
// engine's questions before the user, runs the gates it is asked to, and alone does what cannot
// be undone (push, pull requests, merge, land), only when the user presses for it.
import type { Plan } from "./types.ts";

/** The one protocol version atrium speaks; every output and every event line carries it. */
export const PROTOCOL = 1;

/** The kinds of stage a flow is made of, in pi-atrium's words (`engine info` → `stageKinds`). */
export const STAGE_KINDS = ["approve", "implement", "gate", "hook", "pr", "verify", "wait"] as const;
export type StageKind = (typeof STAGE_KINDS)[number];

/** One stage of a requirement's flow, in order: `index` from 0. */
export interface Stage {
  id: string;
  kind: StageKind;
  /** For the user to read. */
  name: string;
  index: number;
}

/** The stage a requirement is at now, as pi-atrium names it (`type` is a StageKind). */
export interface CurrentStage {
  id: string;
  name: string;
  type: StageKind;
  who: "person" | "owner";
}

export type ReqStatus =
  | "queued" | "planning" | "plan_review" | "implementing" | "verifying" | "in_pr"
  | "delivered" | "blocked" | "done" | "killed" | "cancelled";

/** A requirement on the engine's board: what `status`, `board` and `req get` share. */
export interface Requirement {
  project: string;
  id: string;
  kind: "requirement" | "task";
  title: string;
  status: ReqStatus;
  open: boolean;
  stage: CurrentStage | null;
  /** The whole flow, so the page can say "stage 3 of 8"; empty for a task. */
  stages: Stage[];
  /** Where in `stages` it is (equal to `total` once all are done); null without a flow or off it. */
  index: number | null;
  total: number;
  spec: Record<string, unknown> | null;
  /** By environment. */
  prs: Record<string, { url: string; base: string; opened: string; commit?: string }>;
  /** By environment: when the user said it works there. */
  verified: Record<string, string>;
  updated: string;
}

/** Why something waits on the user (atrium's own three; pi-atrium has others, see 待對齊). */
export type AwaitingKind = "verify" | "approve" | "answer";

export interface EngineInfo {
  protocol: 1;
  engine: string;
  version: string;
  /** What engines.lock.json holds it to, with `version` and `protocol`; null: it cannot be locked. */
  commit: string | null;
  protocols: number[];
  capabilities: string[];
  stageKinds: StageKind[];
}

export interface EngineStatus {
  protocol: 1;
  generatedAt: string;
  /** The last event's seq when the board was read: follow on from it with `events --since-seq`. */
  eventsSeq: number;
  awaiting: { count: number; limit: number | null; items: { project: string; id: string; kind: AwaitingKind; title: string; confirmId?: string }[] };
  attention: { kind: string; items: { project: string; id: string; title: string; detail: string }[] }[];
  requirements: Requirement[];
}

export interface EngineBoard { protocol: 1; generatedAt: string; requirements: Requirement[] }
export interface EngineReq { protocol: 1; requirement: Requirement; history: { ts: string; status: ReqStatus; note: string; by: string }[] }
export interface Dispatched { protocol: 1; project: string; id: string; owner: string }
/** What `decide`, `answer` and `report` give back: the requirement as it is after. */
export interface Decided { protocol: 1; ok: true; requirement: Requirement }
/** stderr of a command that failed (exit code not 0). */
export interface EngineFailure { protocol: 1; error: { kind: string; message: string } }

/** One choice of a confirmation the engine asks the user. */
export interface Choice { id: string; label: string; risk?: string; default?: boolean }

interface EventBase { seq: number; ts: string; project: string; id: string }
/**
 * One line of `events`. `seq` rises by one with every event and is what a reader resumes from;
 * `ts` may repeat. A `type` atrium does not know is skipped, not an error.
 */
export type EngineEvent = { protocol: 1 } & (
  | (EventBase & { type: "req.created"; title: string; kind: "requirement" | "task" })
  | (EventBase & { type: "req.status"; from: ReqStatus | null; to: ReqStatus; note: string })
  | (EventBase & { type: "req.stage"; stage: CurrentStage | null; index?: number | null; total?: number })
  | (EventBase & { type: "pr.opened"; env: string; url: string })
  | (EventBase & { type: "pr.verified"; env: string })
  | (Omit<EventBase, "project" | "id"> & { type: "awaiting.changed"; count: number; limit: number | null })
  | (EventBase & { type: "attention"; kind: string; title: string; detail?: string })
  /** The engine asks the user (one of pi's twelve confirmations): atrium shows it, `answer` replies. */
  | (EventBase & { type: "confirm.asked"; confirmId: string; kind: string; title: string; choices: Choice[] })
  | (EventBase & { type: "confirm.withdrawn"; confirmId: string })
  /** A branch is ready for a pull request; the engine pushed nothing and opened nothing. */
  | (EventBase & { type: "pr.prepared"; branch: string; base: string; env: string; review: { verdict: string; summary: string } })
  | (EventBase & { type: "merge.requested"; env: string; url?: string })
  | (Omit<EventBase, "project" | "id"> & Partial<Pick<EventBase, "project" | "id">> & { type: "usage"; model?: string; inputTokens: number; outputTokens: number; usd?: number })
);
export const EVENT_TYPES = [
  "req.created", "req.status", "req.stage", "pr.opened", "pr.verified", "awaiting.changed", "attention",
  "confirm.asked", "confirm.withdrawn", "pr.prepared", "merge.requested", "usage",
] as const satisfies readonly EngineEvent["type"][];

/** What the framework did and tells the engine with `report`. */
export type FrameworkReport =
  | { kind: "gate"; passed: boolean; command: string; output?: string }
  | { kind: "pr_opened"; env: string; url: string }
  | { kind: "pr_merged"; env: string; url: string }
  | { kind: "landed"; commit: string };

/**
 * An office's flow as atrium uses it. The built-in engine answers from the hub's own plans; a
 * command engine from its JSON. `decide` and `answer` carry the hub's token on the command's
 * stdin, never in its arguments or environment, and change only the engine's own state.
 */
export interface Engine {
  info(): Promise<EngineInfo>;
  status(opts?: { all?: boolean }): Promise<EngineStatus>;
  board(opts?: { project?: string; all?: boolean }): Promise<EngineBoard>;
  get(project: string, id: string): Promise<EngineReq>;
  /** The events after `sinceSeq`, and then each new one until `signal` aborts. */
  events(sinceSeq: number, opts?: { signal?: AbortSignal }): AsyncIterable<EngineEvent>;
  dispatch(project: string, text: string): Promise<Dispatched>;
  decide(what: "verify" | "approve" | "kill" | "accept", project: string, id: string, opts?: { env?: string; reason?: string }): Promise<Decided>;
  answer(project: string, id: string, confirmId: string, choice: string): Promise<Decided>;
  report(project: string, id: string, report: FrameworkReport): Promise<Decided>;
}

/** A requirement, wherever it is said which one. */
export interface ReqRef { project: string; id: string }

/**
 * What an engine's flow gets from atrium. Nothing here pushes, opens a pull request, merges or
 * lands: atrium does those itself when the user presses for them, and tells the engine with
 * `report`. What is offered here can be shown, asked and run again without harm.
 */
export interface Framework {
  /** Shows where a requirement is: its stages and which one it is at. */
  show(req: ReqRef, stages: Stage[], index: number | null): void;
  /** Puts the engine's confirmation before the user ("waiting on you"); the answer goes back with `answer`. */
  ask(req: ReqRef, confirm: { confirmId: string; kind: string; title: string; choices: Choice[] }): void;
  withdraw(req: ReqRef, confirmId: string): void;
  /**
   * Runs a gate's command in each directory, as the hub runs a plan's gate, and says how it went:
   * it stops at the first that fails, and when `signal` aborts (the run it cut short is not reported).
   * `commit` is the plan-branch commit a directory was run at, in worktree mode.
   */
  gate(req: ReqRef, command: string, dirs: string[], opts?: { signal?: AbortSignal }): Promise<{ passed: boolean; results: { dir: string; commit?: string; exitCode: number | null; timedOut: boolean; output: string }[] }>;
}

/**
 * The built-in engine's plan as a flow: the user approves it, each item is built (a work item)
 * or checked (a check item) in the order the plan lists them, the hub runs the plan's gate when
 * it has one, and the result is landed or sent as a pull request, which only the user starts.
 */
export function stagesOf(plan: Pick<Plan, "items" | "gate">): Stage[] {
  const stages: Omit<Stage, "index">[] = [{ id: "approve", kind: "approve", name: "Approve the plan" }];
  for (const item of plan.items) stages.push({ id: `item:${item.id}`, kind: item.kind === "check" ? "gate" : "implement", name: item.title });
  if (plan.gate?.trim()) stages.push({ id: "gate", kind: "gate", name: "Gate" });
  stages.push({ id: "deliver", kind: "pr", name: "Land or open a pull request" });
  return stages.map((s, index) => ({ ...s, index }));
}

// ---- reading what a command engine wrote ----

/** An engine's output that does not hold to the protocol: atrium does not use it. */
export class ContractError extends Error {}

type Kind = "string" | "number" | "boolean" | "array" | "object";
/** Required fields and their types; "|null" lets a field be null. */
type Shape = Record<string, Kind | `${Kind}|null`>;
type Json = Record<string, unknown>;

const kindOf = (v: unknown) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);
function need(v: unknown, shape: Shape, where: string): Json {
  if (kindOf(v) !== "object") throw new ContractError(`${where}: not an object`);
  const o = v as Json;
  for (const [key, want] of Object.entries(shape)) {
    const [type, nullable] = want.split("|");
    if (!(key in o)) throw new ContractError(`${where}: no ${key}`);
    if (o[key] === null && nullable) continue;
    if (kindOf(o[key]) !== type) throw new ContractError(`${where}: ${key} is not a ${want}`);
  }
  return o;
}
function protocolOf(v: unknown, where: string): Json {
  const o = need(v, {}, where);
  if (!("protocol" in o)) throw new ContractError(`${where}: no protocol`);
  if (o.protocol !== PROTOCOL) throw new ContractError(`${where}: protocol ${JSON.stringify(o.protocol)}, atrium speaks ${PROTOCOL}`);
  return o;
}
function stageKind(v: unknown, where: string): StageKind {
  if (!STAGE_KINDS.includes(v as StageKind)) throw new ContractError(`${where}: stage kind ${JSON.stringify(v)} is none of ${STAGE_KINDS.join(", ")}`);
  return v as StageKind;
}
function currentStage(v: unknown, where: string) {
  if (v === null) return;
  stageKind(need(v, { id: "string", name: "string", type: "string", who: "string" }, where).type, `${where}.type`);
}
function requirement(v: unknown, where: string) {
  const r = need(v, {
    project: "string", id: "string", kind: "string", title: "string", status: "string", open: "boolean", stage: "object|null",
    stages: "array", index: "number|null", total: "number", spec: "object|null", prs: "object", verified: "object", updated: "string",
  }, where);
  currentStage(r.stage, `${where}.stage`);
  (r.stages as unknown[]).forEach((s, i) => {
    const stage = need(s, { id: "string", kind: "string", name: "string", index: "number" }, `${where}.stages[${i}]`);
    stageKind(stage.kind, `${where}.stages[${i}].kind`);
    if (stage.index !== i) throw new ContractError(`${where}.stages[${i}]: index ${stage.index}`);
  });
  if (r.total !== (r.stages as unknown[]).length) throw new ContractError(`${where}: total ${r.total} for ${(r.stages as unknown[]).length} stages`);
}
const each = (o: Json, key: string, read: (v: unknown, where: string) => void, where: string) =>
  (o[key] as unknown[]).forEach((v, i) => read(v, `${where}.${key}[${i}]`));

const OUTPUTS = {
  info(o: Json) {
    need(o, { engine: "string", version: "string", commit: "string|null", protocols: "array", capabilities: "array", stageKinds: "array" }, "engine info");
    (o.stageKinds as unknown[]).forEach((k, i) => stageKind(k, `engine info.stageKinds[${i}]`));
  },
  status(o: Json) {
    need(o, { generatedAt: "string", eventsSeq: "number", awaiting: "object", attention: "array", requirements: "array" }, "status");
    const awaiting = need(o.awaiting, { count: "number", limit: "number|null", items: "array" }, "status.awaiting");
    each(awaiting, "items", (v, w) => need(v, { project: "string", id: "string", kind: "string", title: "string" }, w), "status.awaiting");
    each(o, "requirements", requirement, "status");
  },
  board(o: Json) {
    need(o, { generatedAt: "string", requirements: "array" }, "board");
    each(o, "requirements", requirement, "board");
  },
  req(o: Json) {
    need(o, { requirement: "object", history: "array" }, "req get");
    requirement(o.requirement, "req get.requirement");
  },
  dispatch(o: Json) { need(o, { project: "string", id: "string", owner: "string" }, "dispatch"); },
  decided(o: Json) {
    if (need(o, { ok: "boolean", requirement: "object" }, "decided").ok !== true) throw new ContractError("decided: ok is not true");
    requirement(o.requirement, "decided.requirement");
  },
  error(o: Json) { need(need(o, { error: "object" }, "error").error, { kind: "string", message: "string" }, "error.error"); },
};
interface Outputs { info: EngineInfo; status: EngineStatus; board: EngineBoard; req: EngineReq; dispatch: Dispatched; decided: Decided; error: EngineFailure }

/** A command's output, if it holds to the protocol; otherwise a ContractError says what is wrong. */
export function readOutput<K extends keyof Outputs>(what: K, value: unknown): Outputs[K] {
  const o = protocolOf(value, what);
  OUTPUTS[what](o);
  return o as unknown as Outputs[K];
}

const REQ: Shape = { project: "string", id: "string" };
const EVENTS: Record<EngineEvent["type"], Shape> = {
  "req.created": { ...REQ, title: "string", kind: "string" },
  "req.status": { ...REQ, from: "string|null", to: "string", note: "string" },
  "req.stage": { ...REQ, stage: "object|null" },
  "pr.opened": { ...REQ, env: "string", url: "string" },
  "pr.verified": { ...REQ, env: "string" },
  "awaiting.changed": { count: "number", limit: "number|null" },
  attention: { ...REQ, kind: "string", title: "string" },
  "confirm.asked": { ...REQ, confirmId: "string", kind: "string", title: "string", choices: "array" },
  "confirm.withdrawn": { ...REQ, confirmId: "string" },
  "pr.prepared": { ...REQ, branch: "string", base: "string", env: "string", review: "object" },
  "merge.requested": { ...REQ, env: "string" },
  usage: { inputTokens: "number", outputTokens: "number" },
};

/**
 * One line of `events`: the event, or null for a type atrium does not know (skipped, as the
 * protocol asks). A line without protocol 1, or with a stage kind not among the seven, is refused.
 */
export function readEvent(value: unknown): EngineEvent | null {
  const o = protocolOf(value, "event");
  need(o, { seq: "number", ts: "string", type: "string" }, "event");
  if (!Number.isInteger(o.seq) || (o.seq as number) < 1) throw new ContractError(`event: seq ${o.seq}`);
  const type = o.type as EngineEvent["type"];
  if (!Object.hasOwn(EVENTS, type)) return null;
  const where = `event ${type} #${o.seq}`;
  need(o, EVENTS[type], where);
  if (type === "req.stage") currentStage(o.stage, `${where}.stage`);
  if (type === "confirm.asked") each(o, "choices", (v, w) => need(v, { id: "string", label: "string" }, w), where);
  if (type === "pr.prepared") need(o.review, { verdict: "string", summary: "string" }, `${where}.review`);
  return o as unknown as EngineEvent;
}
