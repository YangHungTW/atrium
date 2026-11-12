# Openplan

A virtual office for managing AI coding agents from different vendors side by side.
Each agent is an employee with a name, a gender and a desk; you hand out tasks, answer
their permission requests, and they can message each other across vendors.

Supported today, each through its own native entry point (no third-party adapters):

| Platform | Entry point | Verified version |
|---|---|---|
| Claude Code | `claude -p` in bidirectional stream-json mode | 2.1.319 |
| Codex | `codex app-server` (JSON-RPC over stdio) | 0.167.0 |
| Antigravity CLI (`agy`) | `agy acp` (Agent Client Protocol) | 1.5.3 |

Status: early. The hub, the three adapters, a manager agent that delegates, and a first
version of the 3D office work end to end.

## Requirements

- Node.js 25+ (uses native TypeScript execution and `node:sqlite`; no npm dependencies)
- The vendor CLIs you want to use, installed and logged in: `claude`, `codex`, `agy`
- A browser with WebGL; the UI loads three.js from jsdelivr at runtime (the only third-party
  code in the project)

## Run

```sh
npm start                  # http://127.0.0.1:4800
OPENPLAN_DEMO=1 npm start  # fake agents, no vendor CLIs, no tokens (for UI work)
npm test
```

Environment variables: `OPENPLAN_PORT` (default 4800), `OPENPLAN_DATA` (default `./data`),
`OPENPLAN_CLAUDE_BIN` / `OPENPLAN_CODEX_BIN` / `OPENPLAN_AGY_BIN` to point at a specific binary.

The hub binds to localhost only and has no authentication.

## The office

The UI (`src/ui`) is a low-poly archipelago drawn with three.js primitives; there are no art
assets. One hex island per project directory, workers stand on their project's island, the
manager stands at HQ in the middle. Tasks are buildings on the island (grey = queued, yellow
= running, green = done, red = failed); a dashed arc links the agent who created a task to
the one doing it, and a card flies along it when work is handed over. A red "!" over
someone's head means they are waiting for you. Click a person, building or island to see it
in the panel; click a panel row to fly to it. The right panel holds the manager chat, the
things that need you, the team, tasks with search, and a live log. The old list UI is still
served at `/list.html`.

## How it works

```
browser UI  ──HTTP/SSE──▶  hub (src/hub)  ──stdio──▶  one adapter per employee (src/adapters)
                              ▲                              │
                              └──HTTP── office MCP bridge ◀──┘  (tools every agent gets)
```

- **Adapters** translate each vendor's protocol into one event stream (`status`, `text`,
  `tool`, `permission`, `done`, `usage`) and accept the same commands (`prompt`,
  `interrupt`, `answer`, `stop`). See `src/core/types.ts`.
- **Hub** owns employees, the per-employee task queue, pending permissions and questions.
  Tasks are persisted in SQLite; employees are restarted on the next run.
- **Office MCP bridge** (`src/hub/office-mcp.ts`) is injected into every agent session.
  Workers get `list_colleagues`, `send_message`, `report_done`, `ask_manager` and `propose`;
  the manager gets `list_colleagues`, `assign_task`, `convene_meeting`, `submit_plan`,
  `retry_item`, `cancel_plan`, `answer_question` and `ask_user`. A message to a
  colleague becomes a task in their queue, so cross-vendor collaboration goes through the hub,
  where it is visible and rate-limited.

## The manager

Hire one employee with role `manager` (any platform). It is started in that vendor's
read-only mode (Codex `read-only` sandbox, Claude Code `plan`, agy `plan`), so it can read
the code but not change it. Then type what you want in the Manager box:

1. Your instruction becomes a task for the manager, who reads the code if needed and calls
   `assign_task` once per piece of work. Each call queues a task for a worker.
2. The manager ends its turn. When a worker finishes (`report_done` or end of turn), the hub
   queues a "Report from …" task for the manager, who decides whether follow-up is needed.
3. A worker's `ask_manager` goes to the manager (as a "Question from …" task, answered with
   `answer_question`); the manager's own `ask_user` goes to you. Permission requests always
   go to you.

Without a manager, you assign tasks to workers directly and `ask_manager` questions come
to you.

**Voice.** The microphone button next to Send (or holding the space bar anywhere outside a
text field) dictates into the manager box with the browser's Web Speech API; Enter sends,
Shift+Enter is a newline, and "auto-send" sends as soon as you stop talking. Language is
picked from the browser and remembered. Chrome, Edge and Safari support it on localhost;
Chrome sends the audio to Google for recognition, so skip it if that matters to you.
Firefox shows no button.

### Triage and meetings

The manager triages every instruction. Small, clear work is assigned directly. Large or
unclear work goes through a meeting:

1. `convene_meeting(topic, brief)` gives every available worker (up to 4) a "Meeting" task:
   read the code, call `propose(text)` once, change nothing. Attendees gather at HQ on the map.
2. When every attendee has proposed or ended their turn, the manager gets one "Meeting
   results" message with all proposals.
3. The manager merges them and calls `submit_plan(title, items)`. The plan shows up under
   "Needs you" with one line per task; nothing is assigned until you approve it. A rejection
   (with an optional reason) goes back to the manager as a message.

Verified end to end on 2026-11-11 with a Codex manager, an agy worker and a Codex worker: the
manager chose to convene, both workers proposed, the merged plan split file ownership between
them, and after approval they built a small CLI with 18 passing tests, coordinating through
`send_message`.

### The plan loop

Once you approve a plan, the hub runs it; the manager is not in the loop. The scheduling
rules (persisted
status is the authority, dependencies gate dispatch, a failure blocks its dependents, the
coordinator hears once):

- Every item has an `id`, a worker, and `depends_on` (other item ids). An item is assigned as
  soon as all its dependencies are `done`; independent items run in parallel, at most 4 of
  one plan in flight at a time.
- Only `done` satisfies a dependency. A `failed` (or cancelled) item marks everything
  downstream `blocked`; items that do not depend on it keep going.
- An item with `check: true` is a checkpoint: its body says what to verify and the worker is
  told to report PASS or FAIL with findings, not to extend the work. Plans are expected to end
  with one.
- When every item is terminal the manager gets ONE message listing each item's result. A
  finished plan is summarised to you; a stuck plan is the manager's call: `retry_item(plan_id,
  item_id, note)` re-runs a failed item with a fresh instruction (its blocked dependents
  resume), `cancel_plan(plan_id)` stops it, or `ask_user`. You can also cancel from the Plans
  section.
- A worker that ends its turn without `report_done` gets its last message recorded as the
  summary ("no report; last words …"), so the plan report is never empty.
- Plans and item status are persisted. After a hub restart an item that was running is
  re-assigned with a fresh instruction and the plan continues.

Verified end to end on 2026-11-12 with the same team (Codex manager, agy and Codex workers):
after a meeting the manager submitted two parallel items plus a check depending on both; once
approved, the hub ran all three with no worker-to-worker messages and woke the manager exactly
once, with the check's PASS and the 24 passing tests in the report.

## Commands

| Action | Claude Code | Codex | agy |
|---|---|---|---|
| assign / say | user message on stdin | `turn/start`, `turn/steer` while running | `session/prompt`, queued while running |
| interrupt | `control_request` interrupt | `turn/interrupt` | `session/cancel` |
| approve / deny | `control_response` | `requestApproval` / `elicitation` replies | `session/request_permission` reply |
| done | `result` | `turn/completed` | `stopReason` |

## Known behaviour differences

- Codex asks approval for every office tool call under the `untrusted` policy; the hub
  auto-approves office tools for all vendors. agy does not gate MCP tools in default mode.
- After a denial Codex and Claude Code explain themselves; agy ends the turn silently.
- Claude Code loads the user's global settings and skills, which makes even a trivial turn
  cost roughly 90k (mostly cached) tokens. `--setting-sources project` is passed but does not
  remove all of it yet.
- Codex text is emitted once per completed message, not per token delta.
- Tasks that were running when the hub stopped are marked failed on restart; employees are
  restarted but their conversation history is not restored.

## License

MIT
