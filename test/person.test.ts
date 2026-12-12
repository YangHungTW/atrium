// What passed between the user and one person (src/hub/person.ts), shown on a phone in place of their terminal.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { turnsWith } from "../src/hub/person.ts";
// @ts-ignore: plain JavaScript, served to the page as it is
import { doingNow } from "../src/hub/ui/screen.js";

const APP = readFileSync(new URL("../src/hub/app.html", import.meta.url), "utf8");
const task = (id: string, at: number, more: object = {}) => ({ id, title: `title ${id}`, body: "briefing", createdBy: "routine", assigneeId: "v", status: "done", createdAt: at, updatedAt: at + 5, summary: `answer ${id}`, ...more });

test("what they were given, what they answered, and what was said besides, each once and in order", () => {
  const { turns, more } = turnsWith({
    tasks: [
      task("a", 10, { title: "Routine: 看 LINE", quiet: true }),
      task("b", 20, { createdBy: "desk1", body: "# Request from the user (through the front desk)\n看一下訊息\n\n現在就看" }),
      task("c", 30, { status: "failed", summary: "(no report; the end of its screen)\n⏺ Bash(ls)" }),
      task("d", 40, { status: "running", createdBy: "lead", summary: undefined }),
      task("x", 1, { assigneeId: "somebody else" }), task("y", 2, { status: "cancelled" }),
    ],
    said: [
      { employeeId: "v", text: "answer b", at: 24, taskId: "b", toUser: true }, { employeeId: "v", text: "in between", at: 22, taskId: "b", toUser: true },
      { employeeId: "v", text: "你在嗎", at: 50, toUser: false, fromUser: true }, { employeeId: "v", text: "在", at: 51, toUser: true },
      { employeeId: "v", text: "⏺ Bash(ls)\n  ⎿  a", at: 52, toUser: true }, { employeeId: "other", text: "no", at: 53, toUser: true },
    ],
  } as never, "v");
  assert.equal(more, false);
  assert.deepEqual(turns, [
    { kind: "asked", at: 10, from: "routine", text: "看 LINE" }, { kind: "answer", at: 15, text: "answer a", quiet: true },
    { kind: "asked", at: 20, from: "user", text: "看一下訊息\n\n現在就看" }, { kind: "said", at: 22, text: "in between" }, { kind: "answer", at: 25, text: "answer b" },
    { kind: "asked", at: 30, from: "routine", text: "title c" }, { kind: "answer", at: 35, text: "", failed: true },
    { kind: "asked", at: 40, from: "office", text: "title d" },
    { kind: "you", at: 50, text: "你在嗎" }, { kind: "said", at: 51, text: "在" },
  ]);
  assert.equal(turnsWith({ tasks: Array.from({ length: 50 }, (_, i) => task(`t${i}`, i * 10)), said: [] } as never, "v").turns.length, 40);
});

test("what they are doing now is the last of what their program says since they were last spoken to", () => {
  assert.deepEqual(doingNow("> before\n\n● Old step\n\n> 看一下\n\n● Explored 5 files\n● Called 1 MCP tool\n", "agy"), ["Explored 5 files", "Called 1 MCP tool"]);
  assert.deepEqual(doingNow("", "agy"), []);
});

test("/app: a person opens on the conversation on a phone, and nothing is drawn again under the reader's finger", () => {
  assert.match(APP, /talk: phone\.matches/);
  assert.match(APP, /if \(f\?\.kind === "person" && S\.state\)/, "a person's view is drawn again only when what stands above changed");
  assert.match(APP, /\n    drawScreen\(\); drawTurns\(\);\n/, "on a line of its own");
});
