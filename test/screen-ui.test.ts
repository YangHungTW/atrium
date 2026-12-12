// The terminal on a phone (src/hub/ui/screen.js): what an agent's program drew for a wide window, put together to be read.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildBoard } from "../herdr-app/mods/atrium-board/model.js";
// @ts-ignore: plain JavaScript, served to the page as it is
import { readable } from "../src/hub/ui/screen.js";

const APP = readFileSync(new URL("../src/hub/app.html", import.meta.url), "utf8");
const rule = "─".repeat(60);

test("lines broken for a wide terminal are put together, frames go, and who speaks is told apart", () => {
  const screen = [
    "  - a rule of the briefing that the hub sent before the request itself",
    "  # Request from the user",
    "  幫我看一下訊息",
    "",
    "  Language: the user reads Chinese.",
    "",
    "⏺ I could not pass this on, because the hub does not know me and",
    "  refused it. Two things:",
    "  - the first one is long enough to be broken at the very end of",
    "    its line",
    "  - the second",
    "",
    "⏺ Bash(ls)",
    "  ⎿  a.txt",
    "     b.txt",
    "",
    "✻ Churned for 7s",
    "",
    rule, "❯ ", rule,
    "  plan mode on      update installed",
  ].join("\n");
  assert.deepEqual(readable(screen), [
    { kind: "you", text: "幫我看一下訊息" },
    { kind: "said", text: "I could not pass this on, because the hub does not know me and refused it. Two things:\n- the first one is long enough to be broken at the very end of its line\n- the second" },
    { kind: "said", text: "Bash(ls)" },
    { kind: "tool", text: "a.txt\n   b.txt" },
    { kind: "note", text: "✻ Churned for 7s" },
    { kind: "note", text: "plan mode on · update installed" },
  ]);
});

test("a choice it waits for is kept, with its answers, and is nobody's words; nothing on the screen is nothing", () => {
  const got = readable(["⏺ Do it?", "", "❯ 1. Yes", "  2. No"].join("\n"));
  assert.deepEqual(got.map((p: any) => p.kind), ["said"]);
  assert.match(got[0].text, /❯ 1\. Yes\n2\. No/);
  assert.deepEqual(readable(""), []);
  assert.deepEqual(readable(["⏺ a", rule, "❯ not sent yet", rule, "  ok"].join("\n")).at(-1), { kind: "note", text: "還沒送出：not sent yet\nok" });
});

test("/app: a front desk at work is no quiet office, and nothing is written out as null", () => {
  const b = buildBoard({ state: { employees: [{ id: "d", name: "Ines", role: "desk", status: "working", platform: "claude" }], tasks: [], offices: [{ id: "main", name: "Main" }], plans: [] } });
  assert.deepEqual([b.desk[0].state, b.offices.length], ["working", 0], "the desk is in no office of the board");
  assert.match(APP, /if \(!b\.offices\.length && !desk\)/);
  assert.match(APP, /viewFocus\(\)\.flat\(Infinity\)\.filter\(\(x\) => x != null && x !== false\)/);
});
