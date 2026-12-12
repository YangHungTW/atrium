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
    { kind: "tool", text: "Bash(ls)\na.txt\n   b.txt" },
    { kind: "note", text: "✻ Churned for 7s" },
    { kind: "status", text: "plan mode on · update installed" },
  ]);
});

test("a choice it waits for is kept, with its answers, and is nobody's words; nothing on the screen is nothing", () => {
  const got = readable(["⏺ Do it?", "", "❯ 1. Yes", "  2. No"].join("\n"));
  assert.deepEqual(got.map((p: any) => p.kind), ["said"]);
  assert.match(got[0].text, /❯ 1\. Yes\n2\. No/);
  assert.deepEqual(readable(""), []);
  assert.deepEqual(readable(["⏺ a", rule, "❯ not sent yet", rule, "  ok"].join("\n")).at(-1), { kind: "status", text: "還沒送出：not sent yet\nok" });
});

test("/app: a front desk at work is no quiet office, and nothing is written out as null", () => {
  const b = buildBoard({ state: { employees: [{ id: "d", name: "Ines", role: "desk", status: "working", platform: "claude" }], tasks: [], offices: [{ id: "main", name: "Main" }], plans: [] } });
  assert.deepEqual([b.desk[0].state, b.offices.length], ["working", 0], "the desk is in no office of the board");
  assert.match(APP, /if \(!b\.offices\.length && !desk\)/);
  assert.match(APP, /viewFocus\(\)\.flat\(Infinity\)\.filter\(\(x\) => x != null && x !== false\)/);
});

test("Antigravity: its \u25cf is what it did, what it says has no mark, and the hub's briefing is not shown", () => {
  const screen = [
    "   ▄▀▀▄     Antigravity CLI", "  ▀▀▀▀▀▀    someone", "", rule,
    '> You are Vera. You hold the post "LINE".', "  The goal of this post.", "  # Not the request", "  - a rule", "",
    "  # Request from the user (through the front desk)", "  看一下訊息", "", "  現在就看。", "",
    "  Connections (the user's own accounts): line.", "", "  Language: the user reads Chinese.", "",
    "○ Thought for 3s (…)", "● Explored 5 files", "● Called 1 MCP tool (office/connections)", "", "  看完了，已經回報。", "",
    rule, ">", rule, "? for shortcuts        auto",
  ].join("\n");
  assert.deepEqual(readable(screen, "agy"), [
    { kind: "you", text: "看一下訊息\n\n現在就看。" },
    { kind: "note", text: "○ Thought for 3s (…)" },
    { kind: "tool", text: "Explored 5 files\nCalled 1 MCP tool (office/connections)" },
    { kind: "said", text: "看完了，已經回報。" },
    { kind: "status", text: "? for shortcuts · auto" },
  ]);
  assert.match(readable(["> You are Vera.", "  Do this.", "", "  # Routine (every 30m)", "  看新訊息"].join("\n"), "agy")[0].text, /^# Routine \(every 30m\)\n看新訊息$/);
});
