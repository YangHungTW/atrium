// HTTP front door: serves the UI, streams hub events over SSE, accepts commands.
// Binds to 127.0.0.1 only; there is no authentication.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { Hub } from "./hub.ts";
import { Store } from "./store.ts";
import { defaultProjectsRoot } from "./projects.ts";
import { loadPrices } from "./prices.ts";
import { checkAccount } from "./accounts.ts";
import { ClaudeAdapter } from "../adapters/claude.ts";
import { CodexAdapter } from "../adapters/codex.ts";
import { AgyAdapter } from "../adapters/agy.ts";
import { DemoAdapter, demoAccount } from "../adapters/demo.ts";
import { HerdrAdapter, herdrCli, herdrName } from "../adapters/herdr.ts";
import { HcAdapter } from "../adapters/hc.ts";
import { answerNeed, needs } from "./needs.ts";
import { WorldBridge } from "./world.ts";
import type { Platform } from "../core/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.OPENPLAN_PORT ?? 4800);
const DEMO = process.env.OPENPLAN_DEMO === "1"; // fake agents, no vendor CLIs, no tokens
const DATA_DIR = resolve(process.env.OPENPLAN_DATA ?? join(here, DEMO ? "../../data-demo" : "../../data"));
mkdirSync(DATA_DIR, { recursive: true });
// Whether to ask the vendors' CLIs if they are signed in and what their limits are, and how often.
const ACCOUNTS = process.env.OPENPLAN_ACCOUNTS !== "0";
const ACCOUNTS_EVERY_MS = 5 * 60_000;
// Where the user's projects live: the manager starts here and projects can be named instead of typed as paths.
const PROJECTS = process.env.OPENPLAN_PROJECTS ? resolve(process.env.OPENPLAN_PROJECTS.replace(/^~(?=\/|$)/, homedir())) : defaultProjectsRoot();

// "herdr": every agent runs in its own terminal under Herdr, and the user meets the office in
// Herdr World (cards at its reception) instead of this page. OPENPLAN_HERDR_SESSION names a Herdr session.
const HERDR = process.env.OPENPLAN_RUNTIME === "herdr";
// "hc": the same in herdr-core, the runtime under the Herdr app, where the agents show up in the
// app's window and what needs the user is shown by the Openplan mod (herdr-app/ in this repository).
// OPENPLAN_HC_SESSION names an hc session of its own, apart from the user's core.
const HC = process.env.OPENPLAN_RUNTIME === "hc";
/** Agents run in terminals that are the user's to watch and answer, and that outlive the hub. */
const TERMINALS = HERDR || HC;
const HERDR_SESSION = process.env.OPENPLAN_HERDR_SESSION || undefined;
const herdr = herdrCli({ session: HERDR_SESSION });

const hubUrl = `http://127.0.0.1:${PORT}`;
const hub = new Hub({
  store: new Store(join(DATA_DIR, "openplan.sqlite")),
  hubUrl,
  officeScript: join(here, "office-mcp.ts"),
  createAdapter: (platform: Platform) =>
    DEMO ? new DemoAdapter(platform)
      : HERDR ? new HerdrAdapter(platform, { session: HERDR_SESSION, dir: join(DATA_DIR, "herdr") })
      : HC ? new HcAdapter(platform, { session: process.env.OPENPLAN_HC_SESSION || undefined, dir: join(DATA_DIR, "hc") })
      : platform === "claude" ? new ClaudeAdapter() : platform === "codex" ? new CodexAdapter() : new AgyAdapter(),
  // Fake agents write nothing, so the demo needs no worktrees.
  worktreeRoot: DEMO || process.env.OPENPLAN_WORKTREES === "0" ? undefined : join(DATA_DIR, "worktrees"),
  // Seconds a plan's gate command may run before it is killed and counts as failed.
  gateTimeoutMs: Number(process.env.OPENPLAN_GATE_TIMEOUT) > 0 ? Number(process.env.OPENPLAN_GATE_TIMEOUT) * 1000 : undefined,
  projectsRoot: PROJECTS,
  // API prices for the vendors that report tokens but no money; a file of your own overrides the built-in list.
  prices: loadPrices(process.env.OPENPLAN_PRICES ? resolve(process.env.OPENPLAN_PRICES.replace(/^~(?=\/|$)/, homedir())) : undefined),
  // The manager hires by itself; this is how large it may let the office grow.
  maxWorkers: Number(process.env.OPENPLAN_MAX_WORKERS) > 0 ? Number(process.env.OPENPLAN_MAX_WORKERS) : undefined,
  checkAccount: !ACCOUNTS ? undefined : DEMO ? demoAccount : checkAccount,
  briefManager: TERMINALS,
  turnsSurviveRestart: TERMINALS,
  // Antigravity reads MCP servers only from its own global configuration, so in a terminal it would have no office tools.
  unsupported: TERMINALS ? { agy: "Antigravity in Herdr gets no office tools yet (it reads MCP servers only from its global configuration)." } : undefined,
});
const world = HERDR && process.env.OPENPLAN_WORLD !== "0"
  ? new WorldBridge(hub, {
      session: HERDR_SESSION,
      file: join(DATA_DIR, "world-cards.json"),
      paneOf: async (e) => (await herdr(["agent", "get", herdrName(e.name, e.id)])).agent?.pane_id,
      log: (m) => console.error(m),
    })
  : undefined;

/** Needs the user put aside (a plan left on its branch): not shown again while the hub runs. */
const dismissed = new Set<string>();

const clients = new Set<ServerResponse>();
hub.on((event) => {
  const line = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(line);
});
// An SSE comment every 25s: a quiet office otherwise looks like a dead connection to clients
// with a body timeout (Node's fetch gives up after 5 idle minutes) and to proxies.
setInterval(() => { for (const res of clients) res.write(": ping\n\n"); }, 25_000).unref();

async function readJson(req: IncomingMessage): Promise<any> {
  let body = "";
  for await (const chunk of req) body += chunk;
  return body ? JSON.parse(body) : {};
}

function json(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(data ?? { ok: true }));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", hubUrl);
  try {
    if (req.method === "GET" && (url.pathname === "/" || /^\/[\w.-]+\.(html|js|css)$/.test(url.pathname))) {
      const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      const type = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html";
      try {
        const body = readFileSync(join(here, "../ui", file));
        res.writeHead(200, { "content-type": `${type}; charset=utf-8` });
        res.end(body);
      } catch {
        json(res, 404, { error: "not found" });
      }
      return;
    }
    if (req.method === "GET" && url.pathname === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      res.write(`data: ${JSON.stringify(hub.snapshot())}\n\n`);
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/needs") return json(res, 200, { needs: needs(hub, dismissed) });
    if (req.method === "GET" && url.pathname === "/api/projects") return json(res, 200, { root: hub.projectsRoot, projects: hub.listProjects() });
    if (req.method !== "POST") return json(res, 404, { error: "not found" });
    const body = await readJson(req);
    const [, api, name, id] = url.pathname.split("/");
    if (api !== "api") return json(res, 404, { error: "not found" });

    if (name === "needs" && id === "answer") { await answerNeed(hub, String(body.id ?? ""), String(body.text ?? "")); return json(res, 200, { ok: true }); }
    if (name === "needs" && id === "dismiss") { dismissed.add(String(body.id ?? "")); return json(res, 200, { ok: true }); }
    if (name === "accounts") return json(res, 200, { accounts: await hub.refreshAccounts() });
    if (name === "office") return json(res, 200, { result: await officeTool(id, body) });
    if (name === "hire") return json(res, 200, await hub.hire({ platform: body.platform, cwd: typeof body.cwd === "string" ? body.cwd : undefined, model: body.model || undefined, name: body.name, role: body.role }));
    if (name === "instruct") return json(res, 200, hub.instruct(body.text));
    if (name === "fire") return json(res, 200, await hub.fire(body.id));
    if (name === "assign") return json(res, 200, hub.assign({ assigneeId: body.assigneeId, title: body.title, body: body.body }));
    if (name === "say") return json(res, 200, await hub.say(body.employeeId, body.text));
    if (name === "interrupt") return json(res, 200, await hub.interrupt(body.employeeId));
    if (name === "answer") return json(res, 200, hub.answer(body.permissionId, body.decision));
    if (name === "reply") return json(res, 200, await hub.reply(body.questionId, body.text));
    if (name === "plan") return json(res, 200, hub.resolvePlan(body.planId, Boolean(body.approved), body.note, typeof body.gate === "string" ? body.gate : undefined));
    if (name === "gate") return json(res, 200, hub.rerunGate(body.planId, typeof body.gate === "string" ? body.gate : undefined));
    if (name === "cancel_plan") return json(res, 200, hub.cancelPlan(body.planId));
    if (name === "land") return json(res, 200, body.planId ? hub.landPlan(body.planId) : hub.landDesk(body.employeeId));
    return json(res, 404, { error: "unknown command" });
  } catch (e: any) {
    json(res, 400, { error: e.message });
  }
});

function officeTool(tool: string, body: { agentId: string; args: any }): unknown {
  const { agentId, args } = body;
  switch (tool) {
    case "list_colleagues": return hub.listColleagues(agentId);
    case "list_projects": return hub.listProjectsFor(agentId);
    case "hire_worker": return hub.hireWorker(agentId, String(args.platform ?? ""), String(args.project ?? ""), args.name ? String(args.name) : undefined, args.reason ? String(args.reason) : undefined);
    case "send_message": return hub.sendMessage(agentId, String(args.to ?? ""), String(args.text ?? ""));
    case "report_done": return hub.reportDone(agentId, String(args.summary ?? ""), args.verdict ? String(args.verdict) : undefined);
    case "ask_manager": return hub.askManager(agentId, String(args.question ?? ""));
    case "assign_task": return hub.assignTask(agentId, String(args.to ?? ""), String(args.title ?? ""), String(args.body ?? ""));
    case "answer_question": return hub.answerQuestion(agentId, String(args.question_id ?? ""), String(args.text ?? ""));
    case "ask_user": return hub.askManager(agentId, String(args.question ?? ""));
    case "convene_meeting": return hub.conveneMeeting(agentId, String(args.topic ?? ""), String(args.brief ?? ""));
    case "propose": return hub.propose(agentId, String(args.text ?? ""));
    case "submit_plan": return hub.submitPlan(agentId, String(args.title ?? ""), Array.isArray(args.items) ? args.items : [], args.gate ? String(args.gate) : undefined);
    case "retry_item": return hub.retryItem(agentId, String(args.plan_id ?? ""), String(args.item_id ?? ""), args.note ? String(args.note) : undefined);
    case "cancel_plan": return hub.cancelPlanByManager(agentId, String(args.plan_id ?? ""));
    default: return `unknown office tool ${tool}`;
  }
}

server.listen(PORT, "127.0.0.1", async () => {
  console.log(`Openplan hub listening on ${hubUrl} (data: ${DATA_DIR}, projects: ${PROJECTS}${DEMO ? ", DEMO mode" : ""})`);
  void hub.refreshAccounts();
  setInterval(() => void hub.refreshAccounts(), ACCOUNTS_EVERY_MS).unref();
  await hub.restore();
  world?.start();
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    world?.stop();
    await hub.shutdown();
    server.close();
    process.exit(0);
  });
}
