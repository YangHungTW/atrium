// Who may say yes to deleting: a worker its own work's files, its lead more of the project
// folder, the user alone what is of high risk. Both are told the same list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const HUB = readFileSync(new URL("../src/hub/hub.ts", import.meta.url), "utf8");

test("a worker asks its lead before it deletes more than its own; high risk is the user's, in the same words for both", () => {
  const risk = HUB.match(/const HIGH_RISK = "([^"]+)"/)![1];
  for (const what of ["outside the project folder", ".git", "databases", ".env"]) assert.ok(risk.includes(what), what);
  assert.equal(HUB.split("${HIGH_RISK}").length - 1, 2);
  assert.match(HUB, /Deleting files: [^\n]*call ask_manager with the exact paths[^\n]*needs the user's yes/);
  assert.match(HUB, /asks whether it may delete something \(answer_question\)[^\n]*is the user's \(ask_user\), never yours/);
  assert.match(HUB, /full literal paths[^\n]*do not try it another way/);
});
