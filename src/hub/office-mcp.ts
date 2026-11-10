// Office MCP bridge: a stdio MCP server that every agent gets, forwarding the
// office tools to the hub over HTTP. One process per agent; stateless.
// Env: OPENPLAN_HUB_URL, OPENPLAN_AGENT_ID.
import { createInterface } from "node:readline";

const HUB = process.env.OPENPLAN_HUB_URL ?? "http://127.0.0.1:4800";
const AGENT = process.env.OPENPLAN_AGENT_ID ?? "";

const TOOLS = [
  { name: "list_colleagues", description: "List the other agents in this office, their platform, status and project.", inputSchema: { type: "object", properties: {} } },
  {
    name: "send_message",
    description: "Send a message to a colleague by name. It is delivered as a task in their queue; they may reply with send_message.",
    inputSchema: { type: "object", properties: { to: { type: "string" }, text: { type: "string" } }, required: ["to", "text"] },
  },
  {
    name: "report_done",
    description: "Report that the current task is finished, with a short summary.",
    inputSchema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] },
  },
  {
    name: "ask_manager",
    description: "Ask the human manager a question when you are blocked on a decision. The answer arrives later as a new message.",
    inputSchema: { type: "object", properties: { question: { type: "string" } }, required: ["question"] },
  },
];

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
