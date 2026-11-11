// Office MCP bridge: a stdio MCP server that every agent gets, forwarding the
// office tools to the hub over HTTP. One process per agent; stateless.
// Env: OPENPLAN_HUB_URL, OPENPLAN_AGENT_ID, OPENPLAN_ROLE (worker | manager).
import { createInterface } from "node:readline";

const HUB = process.env.OPENPLAN_HUB_URL ?? "http://127.0.0.1:4800";
const AGENT = process.env.OPENPLAN_AGENT_ID ?? "";
const ROLE = process.env.OPENPLAN_ROLE === "manager" ? "manager" : "worker";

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
    description: "Report that the current task is finished, with a short summary.",
    inputSchema: { type: "object", properties: { summary: str }, required: ["summary"] },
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
    description: "Submit a plan for the user to approve. Each item is one task for one worker; nothing is assigned until the user approves.",
    inputSchema: {
      type: "object",
      properties: { title: str, items: { type: "array", items: { type: "object", properties: { to: str, title: str, body: str }, required: ["to", "title", "body"] } } },
      required: ["title", "items"],
    },
  },
  {
    name: "answer_question",
    description: "Answer a question a worker asked you (question_id comes from the question message).",
    inputSchema: { type: "object", properties: { question_id: str, text: str }, required: ["question_id", "text"] },
  },
  {
    name: "ask_user",
    description: "Ask the human owner a question only they can answer. The answer arrives later as a new message.",
    inputSchema: { type: "object", properties: { question: str }, required: ["question"] },
  },
];

const TOOLS = ROLE === "manager" ? MANAGER_TOOLS : WORKER_TOOLS;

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
      reply({ tools: TOOLS });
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
