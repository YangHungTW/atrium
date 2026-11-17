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
`OPENPLAN_PROJECTS` (the folder your projects live in; default: the first that exists of
`~/Projects`, `~/projects`, `~/code`, `~/src`, `~/dev`, `~/Developer`, `~/workspace`, else your
home folder; see [Finding the project](#finding-the-project)), `OPENPLAN_MAX_WORKERS` (how
many workers the office may hold before the manager stops hiring by itself; default 8),
`OPENPLAN_CLAUDE_BIN` / `OPENPLAN_CODEX_BIN` / `OPENPLAN_AGY_BIN` to point at a specific binary,
`OPENPLAN_WORKTREES=0` to let everyone work in the project directory itself (see
[Worktrees and landing](#worktrees-and-landing)), `OPENPLAN_GATE_TIMEOUT` (seconds, default 600)
for a plan's gate command (see [Acceptance criteria and the gate](#acceptance-criteria-and-the-gate)),
`OPENPLAN_PRICES` (a JSON file of your own token prices; see [What it costs](#what-it-costs)),
`OPENPLAN_ACCOUNTS=0` to stop the hub asking the CLIs whether they are signed in (see
[Accounts and limits](#accounts-and-limits)).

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
served at `/list.html`. Every person and every team carries what they have spent so far, in
the panel and on their nameplate on the map (see [What it costs](#what-it-costs)). Under
the panel's title three lights say whether each vendor's CLI is signed in and how its usage
limits stand (see [Accounts and limits](#accounts-and-limits)).

**Seeing who is doing what, and what they said.** Someone who is working stands at a desk
and types, with a "…" bubble over their head; under the manager chat a line says what the
manager is doing right now (the last tool it used). When someone says something meant for
you, an orange speech bubble appears over their head, with a count when there is more than
one message, and the same count sits next to their name in the Team list and in the browser
tab's title. Click the bubble (or the count, or the person) and a balloon opens next to them
with the exchange so far and a box to answer in: for the manager that is a new instruction,
for a worker it is the same as "Say". Esc or × closes it.

"Meant for you" is everything the manager says, and what a worker says while it works on
something you gave it or said to it yourself. What a worker says while working for the
manager goes to the log and the balloon, without a bubble; the manager is the one who
reports on that.

The hub keeps what was said (the agents' messages and what you typed to them) in the
`said` table of the SQLite file in the data folder, so the conversation is still there after
a reload or a restart: the newest 300 messages of the whole office, each cut at 20,000
characters, and a person's messages are deleted when they are fired. Which messages you
have opened is remembered by the browser (`localStorage`), not by the hub, so another
browser shows them as new again.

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
  Tasks are persisted in SQLite; employees are restarted on the next run. In git projects it
  also owns every worker's worktree and is the only one that commits and merges
  (`src/hub/git.ts`).
- **Office MCP bridge** (`src/hub/office-mcp.ts`) is injected into every agent session.
  Workers get `list_colleagues`, `send_message`, `report_done`, `ask_manager` and `propose`;
  the manager gets `list_colleagues`, `assign_task`, `convene_meeting`, `submit_plan`,
  `retry_item`, `cancel_plan`, `answer_question` and `ask_user`. A message to a
  colleague becomes a task in their queue, so cross-vendor collaboration goes through the hub,
  where it is visible and rate-limited.

## The manager

Hire one employee with role `manager` (any platform): with nobody hired, the Manager section
offers one button per platform. It needs no folder: it is started in your projects folder,
in that vendor's read-only mode (Codex `read-only` sandbox, Claude Code `plan`, agy `plan`),
so it can read your projects but not change them. Then type what you want in the Manager box:

1. Your instruction becomes a task for the manager, who reads the code if needed and calls
   `assign_task` once per piece of work. Each call queues a task for a worker.
2. The manager ends its turn. When a worker finishes (`report_done` or end of turn), the hub
   queues a "Report from …" task for the manager, who decides whether follow-up is needed.
3. A worker's `ask_manager` goes to the manager (as a "Question from …" task, answered with
   `answer_question`); the manager's own `ask_user` goes to you. Permission requests always
   go to you.

Without a manager, you assign tasks to workers directly and `ask_manager` questions come
to you.

### Finding the project

You do not pick a project for the manager, and you do not type paths. Say "add a `--shout`
flag to the greeting CLI" and the manager works out which folder that is:

- `list_projects` gives it the projects under `OPENPLAN_PROJECTS`: every folder holding a
  `.git` up to two levels down (so `clients/acme/site` is found, a project's submodules are
  not), plus top-level folders without a repository, each with its last activity and the
  workers already there. Hidden folders, `node_modules` and the like, and symlinks are
  skipped. The manager may also read the folders themselves when a name does not settle it,
  and asks you (`ask_user`) only when several projects fit or none does.
- If nobody works in that project yet, it calls `hire_worker(platform, project, name,
  reason)` and the hub hires that worker at once: you are not asked. The agent starts in
  that folder under your own account, the manager gets the worker's name back from the call
  and assigns the work in the same turn, and the log shows "hired by <manager>: <reason>".
  What you still decide is everything after the hire: the worker's permission requests
  come to you as before, and in a git checkout its work stays in its own worktree until you
  land it (in a folder that is not a git checkout there is no worktree: it edits the files
  in place).
- What keeps the manager's hiring in bounds is the hub, not the manager's judgement:
  it hires only in folders inside `OPENPLAN_PROJECTS` (not the folder itself, and not a
  path elsewhere on the disk: for those it has to ask you); it cannot hire on a
  platform that is signed out or out of quota (see [Accounts and limits](#accounts-and-limits));
  it cannot grow the office past `OPENPLAN_MAX_WORKERS` workers (default 8, counting the ones you hired; your own
  hires through the form are not limited); and it is refused a hire where a worker of that
  platform already sits in that folder with nothing queued or running. A name is given
  out once (people are addressed by it), so a hire under a name someone already has is
  refused, for the manager and in the form alike. Fire workers you no longer need: nothing
  fires them automatically, and each one is a running agent process.
- The hire form takes the same names: type `openplan` (it completes from the list) or a
  path. A name that matches nothing, or more than one project, is refused with the
  candidates rather than guessed.

The manager's read-only mode is the vendor's, not a sandbox of ours: it can read whatever
your account can read under the folder it starts in, and what it reads goes to that vendor
as model input, like any file an agent opens. Point `OPENPLAN_PROJECTS` at a narrower
folder if your projects folder holds things you would not show an agent.

Checked with real agents on 2026-11-12 (a Codex manager over a folder of three projects): an
instruction that named no folder and asked for two small changes ("the notes site project"
and "the blog drafts project") led to `list_projects`, two hires and two assignments in the
manager's first turn, 18 seconds after the instruction, with nothing for the user to
answer; both reports were back 50 seconds after the instruction. The git project's checkout
stayed untouched (the change sat on the worker's branch); the other folder is not a git
checkout, so its new file was written in place.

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
3. The manager merges them and calls `submit_plan(title, items, gate)`. The plan shows up under
   "Needs you" with one line per task, each task's acceptance criteria and the gate command;
   nothing is assigned until you approve it. A rejection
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
  with one. What it verifies, and what makes a plan `done`, is described under
  [Acceptance criteria and the gate](#acceptance-criteria-and-the-gate).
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

### Worktrees and landing

Two agents editing one directory overwrite each other and run tests against half-finished
work, so a worker hired in a git project does not work in your checkout. It gets its own
linked worktree under `<data>/worktrees/` and the hub does all the git:

- **Plan items.** A plan gets a branch `openplan/plan-<id>` (created from your current HEAD
  when its first item starts). Each item starts on its own branch cut from the plan branch, so
  it already contains every item finished before it. When the worker's turn ends the hub
  commits what it left and merges the item into the plan branch (with `git merge-tree`, so no
  checkout is touched). The item counts as `done` only after that merge; `report_done` alone
  just records the summary. A check item therefore runs on the integrated result, not on one
  worker's copy.
- **Conflicts.** If the merge conflicts with work integrated meanwhile, nothing is merged and
  the item goes back to the same worker once: the integrated work is merged into their
  worktree, the conflict markers are left in the files, and the instruction names those files.
  A second conflict, or markers still present at the end of that turn, fails the item (its
  dependents block and the manager hears as usual). A failed item keeps its work on its item
  branch and a retry continues from there.
- **Other tasks** (direct assignments, messages) are committed on the worker's own branch
  `openplan/desk-<name>-<id>`, which restarts from your HEAD whenever it holds nothing unlanded.
- **Landing is yours.** Nothing reaches your checkout by itself. A finished plan shows its
  branch and a **Land** button in the Plans section; a worker with unlanded commits shows one
  in the Team section. Land runs a normal `git merge` of that branch into whatever you have
  checked out; if git refuses (conflicts with your own changes, a dirty file in the way) the
  merge is aborted and you see the error. A stuck or cancelled plan cannot be landed from the
  UI; its branch stays in the repository for you to inspect or merge by hand.

Things to know:

- The hub's commits on `openplan/*` branches are made with `--no-verify` and without GPG
  signing (nobody is there to answer a hook or a passphrase prompt), under your git identity
  (or `Openplan <openplan@localhost>` when none is configured). The Land merge itself is an
  ordinary merge in your repository: your hooks and signing settings apply.
- A fresh worktree has only tracked files. `node_modules`, `.env` and build output are not
  there; a worker that needs them has to install or build first.
- Workers are told not to commit, switch branches or push. Whatever they leave uncommitted is
  committed for them, so nothing is lost when a turn fails or a worker is fired (firing removes
  the worktree; branches that still hold work stay).
- The manager stays in the project directory, read-only. It reads unlanded work with
  `git diff HEAD...<branch>`.
- A project that is not a git repository (or has no commit yet) works as before: everyone
  shares the directory and `report_done` closes the task immediately. The demo mode never
  uses worktrees.
- Git calls are synchronous, so the hub pauses for a moment (well under a second per finished
  turn on a small repository) while it commits and merges.

Verified end to end on 2026-11-12 with a Codex manager, an agy worker and a Codex worker: two
parallel items each added a CLI flag to the same three files. The first to finish was merged;
the second conflicted, went back to its worker with the markers in place, was resolved and
merged about three minutes later; the check then ran on the merged result (30 tests) and
passed. The project's checkout did not move until Land was pressed.

### Acceptance criteria and the gate

A worker saying "done" and a checker saying "PASS" are both reports. In the first real run of
the plan loop a check item reported PASS although the two commands it was asked to run had
exited 1. Three things now stand between a report and a finished plan:

- **Acceptance criteria.** Every work item in `submit_plan` must carry `accept`: a list of
  observable conditions ("`greet --limit 2` prints two names and exits 0"). A plan without
  them is rejected back to the manager. You see them on the plan before you approve it, the
  worker gets them with the task, and a check item gets the criteria of everything it depends
  on (also transitively) to go through one by one.
- **Verdicts are explicit.** A check item is `done` only if its report starts with PASS (or
  `report_done` is called with `verdict: "pass"`). FAIL, or no clear verdict, fails the item,
  which blocks the plan and wakes the manager like any other failure. The check is told that a
  command that errors where a criterion expects success is a FAIL.
- **The gate.** A plan can carry one shell command, typically the project's real test or build
  command. When every item is done the hub runs it itself and the plan becomes `done` only if
  it exits 0. No agent is involved in that decision.

How the gate runs:

- The manager proposes the command in `submit_plan`; it is shown in the approval form, where
  you can edit it, add one, or clear it. **The hub runs it through your shell with your
  permissions and without a permission prompt; approving the plan is approving that command.**
  Read it like you would read a command an agent asks to run. A plan with no gate still
  works; it is marked "no gate: rests on the workers' own reports" and the manager is told to
  say so.
- In a git project it runs in a throwaway checkout of the plan branch (under
  `<data>/worktrees/gate-*`, removed afterwards), so it tests the integrated result and never
  your checkout. That checkout has only tracked files: no `node_modules`, no `.env`, no build
  output, so the command has to include its own setup (`npm ci && npm test`). Without
  worktrees it runs in the project directory itself.
- `CI=1` is set, stdin is closed, and the command is killed with everything it started after
  `OPENPLAN_GATE_TIMEOUT` seconds (default 600). The last 8000 characters of output are kept.
- While it runs the plan is `gating`. A failure (non-zero exit, time limit, could not start)
  leaves the plan `blocked`, and a blocked plan cannot be landed. The manager gets the command, the exit code
  and the end of the output, and can `retry_item(plan_id, item_id, note)` on the item that
  caused it (a `done` item can be reopened only in this situation; its worker continues from
  the integrated result and gets the gate output), `retry_item(plan_id, "gate")` when the
  failure was transient, cancel, or ask you. In the Plans section you see the result and the
  output, and **Re-run** lets you run it again or correct the command.
- A hub restart while the gate is running starts the gate over.

What this does not do yet: nothing stops the manager from giving the check to the same worker
who wrote the code (it is only told not to), criteria are checked by an agent rather than
turned into commands, the gate is one command per plan, not per item, and reopening a done
item after a failed gate does not re-run the check items that depend on it (the gate itself
runs again).

Verified end to end on 2026-11-12 with a Codex manager, an agy worker and a Codex worker. The
manager proposed two parallel items and a check, each with concrete criteria, and the gate
`npm test`; at approval the gate was edited to also require CHANGELOG entries that the plan
did not cover. Both items and the check finished (36 tests, PASS), the hub ran the gate on the
plan branch and it exited 2, and the plan was `blocked`. Eight seconds later the manager had
read the output ("the gate failed because `CHANGELOG.md` is missing") and reopened one item
with `retry_item`; its worker added the file on top of the integrated result, the gate ran
again and passed, and only then could the plan be landed.

## What it costs

After each person's name stands what they have used since they were hired, in US dollars;
each project's team (the workers on one island) has the sum, and the top of the panel has the
office's. Hover a figure for the tokens behind it. The numbers are kept in SQLite: they
survive a restart, and someone you fire stays in their team's total ("≈$0.03 of it by Ken,
who left"). The manager is counted on its own row and in the office total, not in any team.

Where a figure comes from decides how it is written:

| Shown | Meaning | Who |
|---|---|---|
| `$0.47` | the agent's own CLI reported this amount | Claude Code (`total_cost_usd`, at API list prices) |
| `≈$0.02` | the CLI reported only tokens; the hub priced them from a list | Codex, agy |
| `45k tok` | tokens of a model the price list does not know: counted, never priced by guessing | e.g. a Claude or open model run through agy |
| `≈$2.00+` | an amount, plus some tokens that could not be priced | mixed |

**These are API list prices, not your bill.** On a ChatGPT, Google AI or Claude subscription
you pay a flat fee and nothing per token; the figure is what the same work would have cost on
the vendor's API. It is there to compare people, teams and vendors with one yardstick, and to
see where the tokens go. It also only counts what went through the office: what you do in the
same CLIs yourself is not in it.

The built-in list (`src/hub/prices.ts`), in US dollars per million tokens, as read from the
vendors' pricing pages on 2026-11-12:

| Model | Input | Cached input | Output | Source |
|---|---|---|---|---|
| `gpt-6.1-sol` (Codex default) | 2.00 | 0.10 | 10.00 | [OpenAI](https://developers.openai.com/api/docs/pricing) |
| `gemini-4-argon` (agy default) | 2.00 | 0.10 | 10.00 until 2026-11-30, then 4.00 / 0.20 / 20.00 | [Google](https://aistudio.google.com/docs/pricing) |
| `gemini-3.8-flash` | 0.75 | 0.075 | 3.75 until 2026-12-31, then 1.50 / 0.15 / 7.50 | [Google](https://aistudio.google.com/docs/pricing) |

Prices change and this list will go stale. To correct it or to add a model, point
`OPENPLAN_PRICES` at a JSON file; an entry there replaces the built-in one of the same name,
and a list of entries with `from` dates describes a price that changes on a day:

```json
{
  "gpt-6.1-sol": { "input": 2, "cached": 0.1, "output": 10 },
  "claude-opus-5-5": [
    { "input": 5, "cached": 0.5, "output": 25 },
    { "from": "2027-01-01", "input": 6, "cached": 0.6, "output": 30 }
  ]
}
```

(The numbers in this example are placeholders, not anyone's real prices.) A model id is
matched exactly, or without the thinking level some vendors append (`gemini-4-argon-medium` →
`gemini-4-argon`). The file is read at start; a malformed one stops the hub with the reason.

What the estimate leaves out: OpenAI's higher rate for requests over 272K input tokens, batch
and priority tiers, and cache-write surcharges (cache writes are priced as plain input). Each
turn is priced at the price of the day it ran. Spend is kept per person, not yet per task or
per plan.

Checked on 2026-11-12 with one real worker per vendor doing two trivial turns each: Codex's
running thread totals and Claude Code's running session cost were both turned into per-turn
additions without double counting (Claude Code: $0.470 for the first turn, $0.028 for the
second, $0.498 on the row), and agy's two turns added up to the 10.6k input / 6.3k cached /
120 output tokens its results reported.

## Accounts and limits

The top of the panel has one light per vendor, and `/list.html` has the same in one line:

| Light | Meaning |
|---|---|
| green | the CLI is signed in on this machine |
| amber | signed in, and a usage window is nearly used up (Codex: 80% or more; Claude Code: when it warns) |
| red | signed out, or a usage window is used up: no more work on that account until it starts over |
| grey | the CLI is not installed, the check failed, or it has not come back yet |

Next to it stand the plan and the windows ("ChatGPT Plus · 5h 37% · week 86% used"); hover
for when each window starts over and when the answer was read. The hub asks at start, every
five minutes, and when you press ↻.

What is asked, and of whom. The hub runs the vendors' own CLIs with your account, the way
you would in a terminal, and keeps what they answer in memory only:

| Vendor | Signed in? | Limits |
|---|---|---|
| Claude Code | `claude auth status` | none on request. A running agent's stream says how the five-hour and weekly windows stand (`rate_limit_event`: allowed, warning, rejected, and when the window starts over), without a percentage. So Claude Code shows a plan only until one of its agents has worked. |
| Codex | `codex app-server`: `account/read` | `account/rateLimits/read`: percent used and reset time of the five-hour and weekly windows; also `account/rateLimits/updated` while an agent runs |
| agy | `agy models` (lists models when signed in, asks to sign in otherwise) | none: the CLI does not report them |

The hub does not read the CLIs' credential files or the keychain, never sees a token, and
drops the e-mail address and organisation the CLIs include in their answers: a row holds the
state, the plan's name ("Claude Max", "ChatGPT Plus", "API key") and the windows. It also
signs nobody in or out. A red light's tooltip names the command to run in a terminal
(`claude auth login`, `codex login`, `agy`); press ↻ afterwards. `agy models` asks Google for
the model list, so that check needs the network; `OPENPLAN_ACCOUNTS=0` turns all three off.

Hiring goes by the same answers:

- Nobody is hired on a CLI that is signed out or not installed, by you or by the manager. The
  hub first asks that CLI once more, so after signing in you just hire again; the refusal
  names the command to run.
- The manager is also refused a platform whose usage window is used up, and is told which
  platforms can work, so it hires there instead (or asks you when none can). Your own hires
  are not held back by a window: you know your account (credits, a reset) better than a
  number does.
- A check that failed (grey light) holds nobody back, and with `OPENPLAN_ACCOUNTS=0` nothing
  is checked at all.

What this does not do yet: work already given to someone is not moved when their account's
window runs out mid-plan (the turn fails with the vendor's own error and the plan blocks as
for any failure), and the manager does not choose a platform by how much room its account has
left. A window that has started over is dropped from the display, since what was heard about
it says nothing about now. The limits are the account's, not the office's: what you use in
the same CLIs yourself counts toward them too.

Checked on 2026-11-13 against Claude Code 2.1.319, codex-cli 0.167.0 and agy 1.5.3: all three
signed in (Codex answered 0% of five hours and 2% of the week), all three signed out (by
pointing the CLIs at empty config folders, not by signing out), and one trivial real turn on
Claude Code and on Codex, after which the hub held Claude Code's five-hour window and Codex's
refreshed windows. Hiring was refused for all three while signed out and went through while
signed in. A used-up window is covered by tests only: the real accounts were nowhere near one.

## Running on Herdr (work in progress, branch `herdr`)

With `OPENPLAN_RUNTIME=herdr` every agent runs as the vendor's own interactive CLI in a real
terminal under [Herdr](https://herdr.dev), and you meet the office in
[Herdr World](https://github.com/IvoryHeart/herdr-world) instead of this page:

- Each employee gets its own Herdr workspace (the manager's is labelled `HQ`). You can watch
  it, type to it and answer its permission questions in Herdr or World. The office tools still
  reach it through the office MCP bridge, passed on its command line.
- You talk to the manager directly in its terminal (World's Chat). A new manager is briefed
  once so that it knows the office before your first word.
- What needs you becomes a card at World's reception: a plan to approve (answer `approve`,
  `gate: <command>` to approve with another gate, or anything else to send it back with that
  reason), a finished plan to land (`land`), a worker's question. The hub reads the answers.
- A running task labels its worker's desk; every finished plan item leaves a result in World.
- Agents outlive the hub: after a restart it picks them up and follows a running turn to its end.

Settings: `OPENPLAN_HERDR_SESSION` (a named Herdr session), `HERDR_WORLD_URL` (World's address
when it is not the default one), `OPENPLAN_WORLD=0` (no cards). Herdr's integrations for Claude
Code and Codex (`herdr integration install claude|codex`) make its state readings reliable.

Limits so far: Antigravity cannot be hired (it reads MCP servers only from its global
configuration). On macOS World cannot verify which pane a caller runs in, so the hub cannot
withdraw a card it no longer needs: dismiss it at reception. Claude Code asks once per new
folder whether to trust it; answer it in the terminal. Spend and account lights are not
collected in this mode (World shows its own).

## Running on the Herdr app (work in progress, branch `herdr-app`)

With `OPENPLAN_RUNTIME=hc` every agent runs as the vendor's own interactive CLI in a terminal of
[herdr-core](https://github.com/herdrdev/herdr-core) (`hc`), the runtime under the
[Herdr app](https://herdr.dev). It shows up in the app's window like an agent you started there:
one space per project (the manager's is `HQ`), one tab per agent. In an office layout such as
[Office for Herdr](https://github.com/DustyPolk/herdr-office) each one is a coworker at a desk.

- The agents are started with `hc run --keep` and the app's `herdr.space` / `herdr.tab` labels,
  with the office tools on their command line. They outlive the hub, which picks them up again.
- herdr-core refuses to type into a question on an agent's screen, so a task waits until you have
  answered it there.
- What needs you (a plan to approve, a finished plan to land, a worker's question) is shown by the
  `openplan` mod in the app's window, beside the office: open a row to read it, answer with a
  button or in your own words (`gate: <command>`, a reason for sending a plan back, a reply).
  The mod reads `GET /api/needs` on the hub and posts to `/api/needs/answer` and
  `/api/needs/dismiss`; it reaches nothing else.
- `OPENPLAN_HC_SESSION` names an hc session apart from your own core.

Set it up once the Herdr app and the office layout are installed:

```sh
node herdr-app/install.mjs            # --hub http://127.0.0.1:4800 --base office --width 340
herdr-app do layout.switch --name openplan-office
OPENPLAN_RUNTIME=hc npm start
```

The installer copies the mod to `~/.config/herdr-app/mods/openplan` and writes the layout
`openplan-office`: your installed `office` layout with the mod to the right of the office.

Run for real with herdr-core 0.1.21 and the Herdr app 0.1.16: a Codex worker and a Claude manager
start, report their state, show up in the office, and a plan goes from approval to a passed gate.
The mod's buttons have been looked at in the window but not yet clicked.

## Commands

| Action | Claude Code | Codex | agy |
|---|---|---|---|
| assign / say | user message on stdin | `turn/start`, `turn/steer` while running | `session/prompt`, queued while running |
| interrupt | `control_request` interrupt | `turn/interrupt` | `session/cancel` |
| approve / deny | `control_response` | `requestApproval` / `elicitation` replies | `session/request_permission` reply |
| done | `result` | `turn/completed` | `stopReason` |
| usage | `result`: this turn's tokens, the session's running cost | `thread/tokenUsage/updated`: the thread's running token totals | `session/prompt` result: this turn's tokens |
| limits | `rate_limit_event` | `account/rateLimits/updated` | not reported |

## Known behaviour differences

- Codex asks approval for every office tool call under the `untrusted` policy; the hub
  auto-approves office tools for all vendors. agy does not gate MCP tools in default mode.
- After a denial Codex and Claude Code explain themselves; agy ends the turn silently.
- Claude Code loads the user's global settings and skills, which makes even a trivial turn
  cost roughly 90k (mostly cached) tokens. `--setting-sources project` is passed but does not
  remove all of it yet. A worker's first turn writes about 22k tokens to the cache, which is
  why it shows around $0.47 at list price before it has done anything; the next turn of the
  same kind was $0.03.
- Codex text is emitted once per completed message, not per token delta.
- Tasks that were running when the hub stopped are marked failed on restart; employees are
  restarted but their conversation history is not restored.

## License

MIT
