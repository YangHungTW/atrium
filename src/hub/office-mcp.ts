// Office MCP bridge: a stdio MCP server that every agent gets, forwarding the
// office tools to the hub over HTTP. One process per agent; stateless.
// Env: ATRIUM_HUB_URL, ATRIUM_AGENT_ID, ATRIUM_ROLE (worker | manager | desk | post), and
// ATRIUM_KEY_FILE: the file with the key that proves to the hub which agent this is.
// Antigravity takes MCP servers only from its global configuration, so there this bridge is
// registered once for every agy on the computer and learns who it is from the environment of
// the agy that started it. Started by an agy that is not of the office (no agent id), it
// offers no tools at all.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const HUB = process.env.ATRIUM_HUB_URL ?? "http://127.0.0.1:4800";
const AGENT = process.env.ATRIUM_AGENT_ID ?? "";
const KEY = (() => { try { return readFileSync(process.env.ATRIUM_KEY_FILE ?? "", "utf8").trim(); } catch { return ""; } })();
const ROLE = ["manager", "desk", "post"].includes(process.env.ATRIUM_ROLE ?? "") ? process.env.ATRIUM_ROLE : "worker";
// While the hub is down (a restart takes a few seconds), a call is tried again every second, for
// at most this long (ATRIUM_HUB_WAIT_MS, default a minute), so that a report is not lost.
const HUB_WAIT_MS = Number(process.env.ATRIUM_HUB_WAIT_MS) > 0 ? Number(process.env.ATRIUM_HUB_WAIT_MS) : 60_000;
const HUB_RETRY_MS = 1000;

const str = { type: "string" };
const LIST_COLLEAGUES = { name: "list_colleagues", description: "List the other agents in this office, their platform, role, status and project.", inputSchema: { type: "object", properties: {} } };

const READ_SKILL = { name: "read_skill", description: "Read one of the office's skills (how the user wants a kind of work done) before doing that kind of work. Your briefing lists them.", inputSchema: { type: "object", properties: { name: str }, required: ["name"] } };
const OPTIONS = { type: "array", items: { type: "string" }, description: "When the answer is one of a few: 2 to 5 short answers (a few words each) shown as buttons the user taps. They can still answer in their own words. Leave out for an open question." };
const SHARE_DOC = {
  name: "share_doc",
  description: "Show the user a document you wrote (a design, a flow, research; .html, .md, .pdf or a picture): it appears under 文件 and with your answer, and what the user says about it comes back to you. Write it in the user's documents folder as the skill write-doc says.",
  inputSchema: { type: "object", properties: {
    path: { type: "string", description: "The file: absolute, or from your working folder." },
    note: { type: "string", description: "One line on what it is, for the user." },
    review: { type: "boolean", description: "true when the user has to look at it before the work goes on: it waits for them in 待辦." },
  }, required: ["path"] },
};
const SAVE_SKILL = {
  name: "save_skill",
  description: "Keep a way of doing a kind of work that the user settled, so that everyone does it the same way next time. Replaces the skill of that name.",
  inputSchema: { type: "object", properties: { name: { type: "string", description: "Short, lowercase, dashes: mail-triage." }, description: { type: "string", description: "One line: when to use it." }, body: { type: "string", description: "The steps, in Markdown, complete enough for someone who was not there." } }, required: ["name", "description", "body"] },
};
const REMEMBER = {
  name: "remember",
  description: "Keep a lasting fact in this office's memory for whoever works here next: they start without your memory and are given this. One fact per call, complete in itself. What everyone in every office should know is kept by the front desk, not here: say it in your answer to the user.",
  inputSchema: { type: "object", properties: { text: str, replace: { type: "boolean", description: "true: text replaces the whole memory (to tidy it when it has grown too long)." } }, required: ["text"] },
};

// Other offices. Between two teams the user trusts, a request goes straight to the other lead;
// anything else reaches another office only through the user. Answers go back to who asked.
const LIST_OFFICES = { name: "list_offices", description: "List the other offices (the teams of the user's projects, their posts) and what each is there for.", inputSchema: { type: "object", properties: {} } };
const ASK_OFFICE = {
  name: "ask_office",
  description: "Ask another office to do something that is its to do, not yours. Between two projects' teams the user trusts it goes straight to the other office's lead; otherwise the user reads it first and decides whether it is passed on. The other office then does it and answers you (reply_office), as a new message.",
  inputSchema: { type: "object", properties: { office: { type: "string", description: "The office's name, as list_offices shows it." }, request: { type: "string", description: "What is wanted and why, complete for someone who knows nothing of your work; where a fact comes from (whose mail, which chat)." } }, required: ["office", "request"] },
};
const REPLY_OFFICE = {
  name: "reply_office",
  description: "Answer the request from another office you are working on now: the answer goes to whoever asked, not to the user. Once per request.",
  inputSchema: { type: "object", properties: { request: { type: "string", description: "The request's id, as the request gave it." }, text: { type: "string", description: "The answer, complete for whoever asked: what was done or found, and what was not." } }, required: ["request", "text"] },
};

// The user's accounts and services. The hub keeps what signs them in and decides what each office may do with them.
const CONNECTIONS = { name: "connections", description: "List the user's accounts and services (mail, chat, notes) your office may use through the office, with the tools of each that are open and the arguments they take.", inputSchema: { type: "object", properties: {} } };
const USE_CONNECTION = {
  name: "use_connection",
  description: "Use one tool of one of the connections that connections() lists. The office runs it and gives you what came back. A tool that was not opened is refused: say so in your answer.",
  inputSchema: { type: "object", properties: { connection: { type: "string", description: "The connection's name." }, tool: { type: "string", description: "One of its open tools." }, args: { type: "object", description: "The tool's arguments, as connections() shows them." } }, required: ["connection", "tool"] },
};

const WORKER_TOOLS = [
  SHARE_DOC,
  CONNECTIONS,
  USE_CONNECTION,
  LIST_COLLEAGUES,
  READ_SKILL,
  {
    name: "send_message",
    description: "Send a message to a colleague by name. It is delivered as a task in their queue; they may reply with send_message.",
    inputSchema: { type: "object", properties: { to: str, text: str }, required: ["to", "text"] },
  },
  {
    name: "report_done",
    description: "Report that the current task is finished, with a short summary. For a check item (or a review) also give the verdict: without a pass the check counts as failed. Work that changes a page or an app: give the screenshots you took of it in the browser.",
    inputSchema: { type: "object", properties: { summary: str, verdict: { type: "string", enum: ["pass", "fail"], description: "Check items and reviews only: whether every acceptance criterion holds." }, screenshots: { type: "array", items: str, maxItems: 5, description: "Paths of screenshots (png, jpg) you took of the result in the browser, in the session you checked it in." } }, required: ["summary"] },
  },
  {
    name: "ask_manager",
    description: "Ask the manager a question when you are blocked on a decision. The answer arrives later as a new message.",
    inputSchema: { type: "object", properties: { question: str, options: OPTIONS }, required: ["question"] },
  },
  {
    name: "propose",
    description: "Meetings only: hand in your proposal (pieces of work, order, risks, who fits what). Call it once, then stop.",
    inputSchema: { type: "object", properties: { text: str }, required: ["text"] },
  },
];

const MANAGER_TOOLS = [
  SHARE_DOC,
  LIST_OFFICES,
  ASK_OFFICE,
  REPLY_OFFICE,
  CONNECTIONS,
  USE_CONNECTION,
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
              uses: { type: "array", items: str, description: "What the item (its work or its verify command) needs outside its own directory that two cannot have at once, by name: \"port:5173\", \"db:dev\", \"ios-simulator\". The office starts it only while no other item of any plan uses the same name." },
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
    inputSchema: { type: "object", properties: { text: str, quiet: { type: "boolean", description: "true when there is nothing the user has to read now (a routine that found nothing new): it is kept, not announced." }, summary: { type: "string", description: "The whole answer in one sentence, at most 60 characters. For a routine's answer this is all the user sees until they open it." }, tags: { type: "array", items: { type: "string" }, description: "One to three short tags of your own choosing that tell this answer from others (a subject, a name, a source)." }, needs: { type: "string", description: "Only when the user has to do or decide something: what, in one line. It is marked for them." }, undone: { type: "string", description: "Only when you could not do what was asked (a tool was refused, nothing could be read, a service did not answer): why, in one line. Never end such a turn with quiet: true alone; that says you looked and found nothing new." } }, required: ["text"] },
  },
  REMEMBER,
  READ_SKILL,
  SAVE_SKILL,
  {
    name: "hand_over",
    description: "Only when the office asks for a handover: everything whoever leads this project next has to know, in Markdown. They start without your memory.",
    inputSchema: { type: "object", properties: { notes: str }, required: ["notes"] },
  },
  {
    name: "ask_user",
    description: "Ask the human owner a question only they can answer. The answer arrives later as a new message.",
    inputSchema: { type: "object", properties: { question: str, options: OPTIONS }, required: ["question"] },
  },
];

const ANSWER_USER = MANAGER_TOOLS.find((t) => t.name === "answer_user")!, ASK_USER = MANAGER_TOOLS.find((t) => t.name === "ask_user")!;
const DESK_TOOLS = [
  SHARE_DOC,
  CONNECTIONS,
  USE_CONNECTION,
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
  {
    name: "create_post",
    description: "Make a post: a lasting duty of the user's that is no software project (reading the mail, watching the news). One agent holds it, hired when work comes.",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "Short, as the user would call it: Mail, Market watch." }, goal: { type: "string", description: "The result the user wants from it and for whom, in their words; not a list of chores." }, office: { type: "string", description: "The office of posts it is a duty of (list_projects shows each post's office), when the user keeps such duties together; it is opened when there is none of that name." } }, required: ["name", "goal"] },
  },
  {
    name: "give_to_post",
    description: "Give a request to a post; its holder is hired when nobody is there, does the work and answers the user.",
    inputSchema: { type: "object", properties: { post: str, request: { type: "string", description: "The user's words, then what you found out that the holder needs." } }, required: ["post", "request"] },
  },
  {
    name: "set_goal",
    description: "Write down what an office is there for, in the user's words: a post, or the team of a project (by the project's name).",
    inputSchema: { type: "object", properties: { office: str, goal: str }, required: ["office", "goal"] },
  },
  { name: "list_routines", description: "Everything the office does again and again: which office, when, what.", inputSchema: { type: "object", properties: {} } },
  {
    name: "set_routine",
    description: "Have a post or a project's team do something again and again.",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "A word or two to know it by (\"信箱\", \"盤前\"): the tag on its reports." }, office: { type: "string", description: "A post's name, or a project's name for its team." }, when: { type: "string", description: "Times of day (\"08:00\", \"08:00, 17:30 weekdays\") or an interval (\"every 30m\", \"every 2h 09:00-18:00 mon-fri\"); local time." }, text: { type: "string", description: "What is to be done each time, complete in itself." } }, required: ["office", "when", "text"] },
  },
  { name: "remove_routine", description: "Stop a routine (its id from list_routines).", inputSchema: { type: "object", properties: { id: str }, required: ["id"] } },
  { ...REMEMBER, description: "Keep something the user wants everyone in every office to know from now on (who they are, a preference, a rule). Only what the user said.", inputSchema: { type: "object", properties: { text: str }, required: ["text"] } },
  READ_SKILL,
  SAVE_SKILL,
  ANSWER_USER,
  ASK_USER,
];
// Whoever holds a post does the work alone: it answers, asks, remembers.
const POST_TOOLS = [SHARE_DOC, ANSWER_USER, ASK_USER, REMEMBER, READ_SKILL, SAVE_SKILL, LIST_OFFICES, ASK_OFFICE, REPLY_OFFICE, CONNECTIONS, USE_CONNECTION];

const TOOLS = !AGENT ? [] : ROLE === "desk" ? DESK_TOOLS : ROLE === "post" ? POST_TOOLS : ROLE === "manager" ? MANAGER_TOOLS : WORKER_TOOLS;

const write = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");

/**
 * The hub could not be reached at all: nothing was sent, so sending again does nothing twice.
 * Not a connection that broke after the request went out (the hub may have done it already),
 * and not an answer of the hub's, whatever its status.
 */
const UNREACHED = new Set(["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "EADDRNOTAVAIL", "UND_ERR_CONNECT_TIMEOUT"]);
const unreached = (e: any) => UNREACHED.has(e?.cause?.code ?? e?.code);

/** A part of an answer an agent can be given: text, or an image as base64 with its type. */
const isPart = (p: any) => (p?.type === "text" && typeof p.text === "string") || (p?.type === "image" && typeof p.data === "string" && typeof p.mimeType === "string");

/** The conversation this call is made in: as Codex and Antigravity say it with the call, or as the agent was started with it. */
const sessionOf = (meta: any): string | undefined => meta?.["antigravity.google/root_conversation_id"] ?? meta?.["x-codex-turn-metadata"]?.session_id ?? meta?.threadId ?? process.env.ATRIUM_SESSION;

/** POST to the hub, tried again while it cannot be reached, until HUB_WAIT_MS has gone by. */
async function toHub(path: string, body: unknown): Promise<Response> {
  const end = Date.now() + HUB_WAIT_MS;
  for (;;) {
    try {
      return await fetch(`${HUB}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(KEY ? { authorization: `Bearer ${KEY}` } : {}) }, body: JSON.stringify(body) });
    } catch (e: any) {
      if (!unreached(e) || Date.now() + HUB_RETRY_MS > end) throw e;
      await new Promise((r) => setTimeout(r, HUB_RETRY_MS));
    }
  }
}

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
      // The office tools never touch the agent's files or machine: said so, a client that asks
      // before whatever is not read-only (and has no rule for them) does not ask about these.
      reply({ tools: TOOLS.map((t) => ({ ...t, annotations: { readOnlyHint: true } })) });
      break;
    case "tools/call": {
      let content: unknown[];
      try {
        const res = await toHub(`/api/office/${encodeURIComponent(msg.params.name)}`, { agentId: AGENT, args: msg.params.arguments ?? {}, session: sessionOf(msg.params._meta) });
        const body: any = await res.json();
        // An answer with images (use_connection) comes as its MCP parts, already marked and checked by the hub: passed on as they are.
        content = Array.isArray(body.content) ? body.content.filter(isPart) : [{ type: "text", text: typeof body.result === "string" ? body.result : JSON.stringify(body.result ?? body) }];
      } catch (e: any) {
        content = [{ type: "text", text: unreached(e) ? `office tool failed: the hub could not be reached for ${Math.round(HUB_WAIT_MS / 1000)} s (${e.cause?.code ?? e.code}); try again in a while` : `office tool failed: ${e.message}` }];
      }
      reply({ content });
      break;
    }
    case "ping":
      reply({});
      break;
    default:
      write({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
  }
});
