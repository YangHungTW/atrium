// Office MCP bridge: a stdio MCP server that every agent gets, forwarding the
// office tools to the hub over HTTP. One process per agent; stateless.
// Env: OPENPLAN_HUB_URL, OPENPLAN_AGENT_ID, OPENPLAN_ROLE (worker | manager).
// Antigravity takes MCP servers only from its global configuration, so there this bridge is
// registered once for every agy on the computer and learns who it is from the environment of
// the agy that started it. Started by an agy that is not of the office (no agent id), it
// offers no tools at all.
import { createInterface } from "node:readline";

const HUB = process.env.OPENPLAN_HUB_URL ?? "http://127.0.0.1:4800";
const AGENT = process.env.OPENPLAN_AGENT_ID ?? "";
const ROLE = process.env.OPENPLAN_ROLE === "manager" ? "manager" : process.env.OPENPLAN_ROLE === "desk" ? "desk" : "worker";

const str = { type: "string" };
const LIST_COLLEAGUES = { name: "list_colleagues", description: "List the other agents in this office, their platform, role, status and project.", inputSchema: { type: "object", properties: {} } };

const WORKER_TOOLS = [
  LIST_COLLEAGUES,
  {
    name: "send_message",
    description: "Send a message to a colleague by name. It is delivered as a task in their queue; they may reply with send_message.",
    inputSchema: { type: "object", properties: { to: str, text: str }, required: ["to", "text"] },
  },
  {
    name: "report_done",
    description: "Report that the current task is finished, with a short summary. For a check item also give the verdict: without a pass the check counts as failed.",
    inputSchema: { type: "object", properties: { summary: str, verdict: { type: "string", enum: ["pass", "fail"], description: "Check items only: whether every acceptance criterion holds." } }, required: ["summary"] },
  },
  {
    name: "ask_manager",
    description: "Ask the manager a question when you are blocked on a decision. The answer arrives later as a new message.",
    inputSchema: { type: "object", properties: { question: str }, required: ["question"] },
  },
  {
    name: "propose",
    description: "Meetings only: hand in your proposal (pieces of work, order, risks, who fits what). Call it once, then stop.",
    inputSchema: { type: "object", properties: { text: str }, required: ["text"] },
  },
];

const MANAGER_TOOLS = [
  LIST_COLLEAGUES,
  {
    name: "list_projects",
    description: "List the user's projects (folders under their projects root): name, path, whether it is a git checkout, when it was last active and which workers sit there. Use it to work out which project the user means.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "hire_worker",
    description: "Hire a worker in a project that has nobody (or not enough people) yet. The user is not asked: the call returns the new worker's name and you can assign to them right away. Refused outside the user's projects folder, when the office is full, or when a worker of that platform already sits there with nothing to do.",
    inputSchema: {
      type: "object",
      properties: {
        platform: { type: "string", enum: ["claude", "codex", "agy"], description: "Which agent: claude (Claude Code), codex (Codex) or agy (Antigravity)." },
        project: { type: "string", description: "A project name from list_projects, or an absolute path." },
        name: { type: "string", description: "A first name for the worker (optional; one is picked otherwise)." },
        reason: { type: "string", description: "One line for the office log: what this worker is needed for." },
      },
      required: ["platform", "project"],
    },
  },
  {
    name: "assign_task",
    description: "Assign a task to a worker by name. It is queued and run in their project; you are told when it is done. The body must contain everything the worker needs.",
    inputSchema: { type: "object", properties: { to: str, title: str, body: str }, required: ["to", "title", "body"] },
  },
  {
    name: "convene_meeting",
    description: "Ask every available worker for a proposal in parallel before planning large or unclear work. Their proposals come back to you as one message.",
    inputSchema: { type: "object", properties: { topic: str, brief: str }, required: ["topic", "brief"] },
  },
  {
    name: "submit_plan",
    description:
      "Submit a plan for the user to approve. Each item is one task for one worker; nothing is assigned until the user approves. " +
      "After approval the office schedules the plan itself: items run as soon as their depends_on items are done (independent items in parallel), a failed item blocks its dependents, and you hear once when the plan finishes or is stuck. " +
      "Every work item needs accept (its acceptance criteria). End with a check item (check: true, depends_on the work) that verifies them on the whole result. " +
      "With a gate, the office itself runs that command on the integrated result when every item is done, and the plan is done only if it exits 0.",
    inputSchema: {
      type: "object",
      properties: {
        title: str,
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Short unique id such as t1, t2 (default: position)." },
              to: str, title: str, body: str,
              depends_on: { type: "array", items: str, description: "Ids of items that must be done before this one starts." },
              accept: { type: "array", items: str, description: "Acceptance criteria: statements someone else can check, e.g. a command and what it must print or exit with. Required for work items." },
              verify: { type: "string", description: "Work items: ONE shell command that proves this item (a test file, a build, a lint), which the office runs itself in the worker's directory when the turn ends; the item is done only if it exits 0. Include the setup it needs (e.g. \"npm ci && npm test -- notes\"). Leave out only when nothing runnable proves the item." },
              check: { type: "boolean", description: "This item verifies the items it depends on instead of building something." },
            },
            required: ["to", "title", "body"],
          },
        },
        gate: { type: "string", description: "One shell command that proves the whole result, normally the project's own test or build command (look it up, do not invent it). It runs in a clean checkout, so include setup such as 'npm ci && npm test'. The user sees and may change it when approving." },
      },
      required: ["title", "items"],
    },
  },
  {
    name: "retry_item",
    description: "Re-run a failed item of a stuck plan with a fresh instruction (its blocked dependents resume by themselves). After a failed gate: reopen the done item whose work causes the failure, or pass item_id \"gate\" to run the gate again. plan_id and item ids come from the plan message.",
    inputSchema: { type: "object", properties: { plan_id: str, item_id: str, note: { type: "string", description: "What to do differently this time." } }, required: ["plan_id", "item_id"] },
  },
  {
    name: "cancel_plan",
    description: "Stop a running or stuck plan: nothing else from it is assigned; items already running finish.",
    inputSchema: { type: "object", properties: { plan_id: str }, required: ["plan_id"] },
  },
  {
    name: "answer_question",
    description: "Answer a question a worker asked you (question_id comes from the question message).",
    inputSchema: { type: "object", properties: { question_id: str, text: str }, required: ["question_id", "text"] },
  },
  {
    name: "answer_user",
    description: "What you have to say to the user about their instruction: the answer, who got what, or why you cannot. They read it on the office page, rendered from Markdown. Conclusion first, short; call it once, at the end of your turn.",
    inputSchema: { type: "object", properties: { text: str }, required: ["text"] },
  },
  {
    name: "hand_over",
    description: "Only when the office asks for a handover: everything whoever leads this project next has to know, in Markdown. They start without your memory.",
    inputSchema: { type: "object", properties: { notes: str }, required: ["notes"] },
  },
  {
    name: "ask_user",
    description: "Ask the human owner a question only they can answer. The answer arrives later as a new message.",
    inputSchema: { type: "object", properties: { question: str }, required: ["question"] },
  },
];

const ANSWER_USER = MANAGER_TOOLS.find((t) => t.name === "answer_user")!, ASK_USER = MANAGER_TOOLS.find((t) => t.name === "ask_user")!;
const DESK_TOOLS = [
  {
    name: "list_projects",
    description: "Every project of the user: name, path, last activity, and the team that has it (lead, workers, plans under way).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_project",
    description: "Make a new project: a folder under the projects folder, as a git repository with a first commit. github: true only when the user asked for a GitHub repository (it is made private, under their account).",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "The folder's name: short, lowercase, letters, digits and dashes." }, github: { type: "boolean" } }, required: ["name"] },
  },
  {
    name: "give_to_team",
    description: "Give a request to the team of a project. The team is made and its lead hired when there is none. The lead plans, staffs, verifies and reports to the user.",
    inputSchema: { type: "object", properties: { project: { type: "string", description: "A project name from list_projects or create_project." }, request: { type: "string", description: "The user's words, then everything you found out that the team needs: the text behind a link, the link, what is expected at the end." } }, required: ["project", "request"] },
  },
  ANSWER_USER,
  ASK_USER,
];

const TOOLS = !AGENT ? [] : ROLE === "desk" ? DESK_TOOLS : ROLE === "manager" ? MANAGER_TOOLS : WORKER_TOOLS;

const write = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");

createInterface({ input: process.stdin }).on("line", async (line) => {
  let msg: any;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id === undefined) return;
  const reply = (result: unknown) => write({ jsonrpc: "2.0", id: msg.id, result });
  switch (msg.method) {
    case "initialize":
      reply({ protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "office", version: "0.0.1" } });
      break;
    case "tools/list":
      // The office tools never touch the agent's files or machine. Said so, Claude Code runs them
      // in plan mode without a question (allow rules do not reach MCP tools there).
      reply({ tools: TOOLS.map((t) => ({ ...t, annotations: { readOnlyHint: true } })) });
      break;
    case "tools/call": {
      let text: string;
      try {
        const res = await fetch(`${HUB}/api/office/${encodeURIComponent(msg.params.name)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ agentId: AGENT, args: msg.params.arguments ?? {} }),
        });
        const body: any = await res.json();
        text = typeof body.result === "string" ? body.result : JSON.stringify(body.result ?? body);
      } catch (e: any) {
        text = `office tool failed: ${e.message}`;
      }
      reply({ content: [{ type: "text", text }] });
      break;
    }
    case "ping":
      reply({});
      break;
    default:
      write({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
  }
});
