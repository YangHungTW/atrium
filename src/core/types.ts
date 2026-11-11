// Shared vocabulary between the hub, the adapters and the UI.
// Every vendor adapter translates its native protocol into AgentEvent, and
// accepts the same small set of commands, so the office never sees a vendor.

export type Platform = "claude" | "codex" | "agy";

export type AgentStatus = "starting" | "idle" | "working" | "waiting" | "error" | "offline";

/** Workers change code; the (single) manager runs read-only, plans and delegates. */
export type Role = "worker" | "manager";

export type AgentEvent =
  | { type: "status"; status: AgentStatus; detail?: string }
  | { type: "text"; text: string }
  | { type: "tool"; name: string; title?: string; state: "started" | "completed" | "failed" }
  | { type: "permission"; requestId: string; title: string; detail?: string }
  | { type: "done"; stopReason: string }
  | { type: "usage"; totalTokens?: number; costUsd?: number }
  | { type: "log"; message: string };

export type Decision = "allow" | "deny";

export interface OfficeMcpConfig {
  /** Absolute path to the office MCP bridge script. */
  script: string;
  hubUrl: string;
  agentId: string;
  /** Decides which office tools the bridge exposes. */
  role: Role;
}

export interface StartOptions {
  cwd: string;
  model?: string;
  office: OfficeMcpConfig;
  /** When true the agent may read but not change anything (manager mode). */
  readOnly?: boolean;
}

export interface AgentAdapter {
  readonly platform: Platform;
  start(opts: StartOptions): Promise<void>;
  /** Send an instruction. While a turn is running the adapter queues or steers, vendor permitting. */
  prompt(text: string): Promise<void>;
  interrupt(): Promise<void>;
  answer(requestId: string, decision: Decision): void;
  stop(): Promise<void>;
  on(listener: (event: AgentEvent) => void): () => void;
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
  status: AgentStatus;
  currentTaskId?: string;
  /** Set while the employee is attending a meeting (they gather at HQ). */
  meetingId?: string;
  createdAt: number;
}

export type TaskStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export interface Task {
  id: string;
  title: string;
  body: string;
  assigneeId: string;
  status: TaskStatus;
  createdBy: string; // "user" or an employee id
  cwd: string;
  summary?: string;
  meetingId?: string;
  createdAt: number;
  updatedAt: number;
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

/** A plan the manager submits; nothing is assigned until the user approves it. */
export interface Plan {
  id: string;
  title: string;
  proposedBy: string;
  items: { to: string; title: string; body: string }[];
  createdAt: number;
}

export interface Question {
  id: string;
  employeeId: string;
  text: string;
  /** Routed to the manager agent; the user may still answer it. */
  forManager?: boolean;
  createdAt: number;
}
