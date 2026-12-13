// A choice a CLI waits on in its terminal, read off its screen to be answered from the office page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { choiceOf } from "../src/hub/choices.ts";

test("choices: Claude Code's permission menu, framed, with its hint under it", () => {
  const screen = [
    "⏺ I'll run the tests.",
    "╭──────────────────────────────────────────╮",
    "│ Bash command                             │",
    "│                                          │",
    "│   npm test                               │",
    "│                                          │",
    "│ Do you want to proceed?                  │",
    "│ ❯ 1. Yes                                 │",
    "│   2. Yes, and don't ask again for npm    │",
    "│      commands in /Users/me/shop          │",
    "│   3. No, and tell Claude what to do      │",
    "│      differently (esc)                   │",
    "╰──────────────────────────────────────────╯",
    "  Esc to cancel",
  ].join("\n");
  const c = choiceOf(screen)!;
  assert.equal(c.question, "Do you want to proceed?");
  assert.deepEqual(c.choices.map((x) => x.key), ["1", "2", "3"]);
  assert.equal(c.choices[0].label, "Yes");
  assert.match(c.choices[1].label, /^Yes, and don't ask again for npm/);
});

test("choices: a folder trust question with no frame", () => {
  const c = choiceOf("Do you trust the files in this folder?\n\n/Users/me/shop\n\n› 1. Yes, proceed\n  2. No, exit\n\nPress enter to confirm")!;
  assert.equal(c.question, "/Users/me/shop");
  assert.deepEqual(c.choices.map((x) => [x.key, x.label]), [["1", "Yes, proceed"], ["2", "No, exit"]]);
});

test("choices: a numbered list in an answer, or words after it, is no menu", () => {
  assert.equal(choiceOf("Steps:\n1. build\n2. test\n\nDone. Anything else?"), undefined, "the agent went on after it");
  assert.equal(choiceOf("Pick:\n2. b\n3. c"), undefined, "not from 1");
  assert.equal(choiceOf("only\n1. one"), undefined, "one is no choice");
  assert.equal(choiceOf("nothing here"), undefined);
});

test("choices: a waiting agent's choice is a card at once, its answers as buttons; the pick is its key, pressed in the terminal", async () => {
  const { Hub } = await import("../src/hub/hub.ts"), { Store } = await import("../src/hub/store.ts"), { emitter } = await import("../src/adapters/jsonrpc.ts");
  const { needs, answerNeed } = await import("../src/hub/needs.ts");
  const pressed: string[] = [];
  let screen = "Do you want to proceed?\n❯ 1. Yes\n  2. No\n\nEsc to cancel";
  const events = emitter<any>();
  const adapter: any = { platform: "claude", on: (l: any) => events.on(l), start: async () => events.emit({ type: "status", status: "idle" }), prompt: async () => {}, interrupt: async () => {}, answer() {}, stop: async () => {},
    screen: async () => screen, press: async (k: string) => { pressed.push(k); screen = "⏺ ok"; } };
  const { tmp } = await import("./repo.ts");
  const hub = new Hub({ store: new Store(":memory:"), projectsRoot: tmp("atrium-choice-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: () => adapter });
  const e = await hub.hire({ platform: "claude", role: "desk", name: "Kai" });
  events.emit({ type: "status", status: "waiting" });
  await new Promise((r) => setTimeout(r, 900));
  const card = needs(hub).find((n) => n.kind === "waiting")!;
  assert.ok(card, "at once, not after minutes");
  assert.deepEqual([card.text.split("\n")[0], card.options], ["Do you want to proceed?", ["Yes", "No"]]);
  await assert.rejects(answerNeed(hub, card.id, "maybe"), /answer one of: Yes \/ No/);
  await answerNeed(hub, card.id, "Yes");
  assert.deepEqual(pressed, ["1"]);
  assert.equal(needs(hub).filter((n) => n.kind === "waiting").length, 0, "answered, gone");
  assert.equal(e.name, "Kai");
});

test("choices: a menu picked with the arrow keys, no numbers: each answer is so many steps from the cursor, then Enter", () => {
  const screen = [
    "Which model should the gate use?",
    "",
    "  ○ npm test",
    "      the whole suite (about 100 s)",
    "❯ ● npm run test:fast",
    "      only what changed",
    "  ○ none",
    "",
    "↑/↓ to select · Enter to confirm",
  ].join("\n");
  const c = choiceOf(screen)!;
  assert.equal(c.question, "Which model should the gate use?");
  assert.deepEqual(c.choices.map((x) => [x.label, x.key]), [["npm test", "up enter"], ["npm run test:fast", "enter"], ["none", "down enter"]]);
});

test("choices: an input box with words above it is no menu", () => {
  assert.equal(choiceOf("⏺ Done.\n  the tests pass\n❯ next please\n  ? for shortcuts"), undefined);
  assert.equal(choiceOf("❯ only one"), undefined);
});
