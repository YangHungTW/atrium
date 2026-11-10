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

Status: early. The hub, the three adapters and a plain list UI work end to end; the
pixel-art office is not built yet.

## Requirements

- Node.js 25+ (uses native TypeScript execution and `node:sqlite`; no npm dependencies)
- The vendor CLIs you want to use, installed and logged in: `claude`, `codex`, `agy`

## Run

```sh
npm start            # http://127.0.0.1:4800
npm test
```

Environment variables: `OPENPLAN_PORT` (default 4800), `OPENPLAN_DATA` (default `./data`),
`OPENPLAN_CLAUDE_BIN` / `OPENPLAN_CODEX_BIN` / `OPENPLAN_AGY_BIN` to point at a specific binary.

The hub binds to localhost only and has no authentication.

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
- **Office MCP bridge** (`src/hub/office-mcp.ts`) is injected into every agent session and
  exposes `list_colleagues`, `send_message`, `report_done` and `ask_manager`. A message to a
  colleague becomes a task in their queue, so cross-vendor collaboration goes through the hub,
  where it is visible and rate-limited.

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

## License

MIT
