import { test } from "node:test";
import assert from "node:assert/strict";
import { format } from "node:util";
import { LogLines, REPEAT_MS, keyOf, stamp } from "../src/hub/log.ts";

/** A LogLines on a clock the test moves, and what it wrote with the times taken off. */
function setup() {
  let now = new Date(2026, 11, 15, 9, 5, 7).getTime();
  const lines = new LogLines({ now: () => now }), written: string[] = [];
  const write = (s: string) => void written.push(s);
  return {
    lines, written,
    add: (m: string) => lines.add(m, write),
    later: (ms: number) => { now += ms; },
    plain: () => written.join("").split("\n").filter(Boolean).map((l) => l.replace(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d /, "")),
  };
}

const DECRYPT = '[connection line] [LINE] INFO e2ee.message.decrypt_failed chat="[redacted]" content_type=1 e2ee_version="2" error="Unsupported state or unable to authenticate data"';
const ENEE = "[connection line] [ENEE] Decryption failed: Unsupported state or unable to authenticate data";

test("a time is written local, as YYYY-MM-DD HH:MM:SS, in front of every line", () => {
  assert.equal(stamp(new Date(2026, 0, 2, 3, 4, 5)), "2026-01-02 03:04:05");
  const { add, written } = setup();
  add("Atrium hub listening\nsecond line");
  assert.equal(written.join(""), "2026-12-15 09:05:07 Atrium hub listening\n2026-12-15 09:05:07 second line\n");
});

test("two lines that alternate are each written once, then counted", () => {
  const { add, later, plain } = setup();
  for (let i = 0; i < 500; i++) { add(DECRYPT); later(100); add(ENEE); later(100); }
  assert.deepEqual(plain(), [DECRYPT, ENEE]);
  // A different line: the counts are said first, then it.
  add("[connection notion] signed in");
  assert.deepEqual(plain(), [DECRYPT, ENEE, `${DECRYPT} (repeated 499 times, the last at 09:06:46)`, `${ENEE} (repeated 499 times, the last at 09:06:46)`, "[connection notion] signed in"]);
});

test("while a line keeps coming its count is written every REPEAT_MS, and on the timer once it stops", () => {
  const { lines, add, later, plain } = setup();
  add(ENEE);
  for (let i = 0; i < 20; i++) { later(REPEAT_MS / 10); add(ENEE); }
  // Counted at 10 and 20 minutes, on the lines themselves.
  assert.deepEqual(plain(), [ENEE, `${ENEE} (repeated 10 times, the last at 09:15:07)`, `${ENEE} (repeated 10 times, the last at 09:25:07)`]);
  later(REPEAT_MS / 20);
  add(ENEE);
  lines.flush(false); // not due yet: nothing
  assert.equal(plain().length, 3);
  later(REPEAT_MS); // it stopped coming: the timer writes what is left, and lets it go
  lines.flush(false);
  assert.deepEqual(plain().at(-1), `${ENEE} (repeated 1 times, the last at 09:25:37)`);
  add(ENEE); // new again
  assert.deepEqual(plain().at(-1), ENEE);
  lines.flush(); // at shutdown: nothing more to say
  assert.equal(plain().length, 5);
});

test("a count not written yet is written at shutdown", () => {
  const { lines, add, plain } = setup();
  add(ENEE); add(ENEE); add(ENEE);
  lines.flush();
  assert.deepEqual(plain(), [ENEE, `${ENEE} (repeated 2 times, the last at 09:05:07)`]);
});

test("a process id does not make a line different", () => {
  assert.equal(keyOf("(node:123) Warning: x"), keyOf("(node:45678) Warning: x"));
  const { add, plain } = setup();
  add("[connection a] (node:1) Warning: something else"); add("[connection a] (node:2) Warning: something else");
  assert.deepEqual(plain(), ["[connection a] (node:1) Warning: something else"]);
});

test("Node's SQLite warning and its follower are left out, from the hub and from a connection; other warnings are not", () => {
  const { add, plain } = setup();
  add("(node:111) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n(Use `node --trace-warnings ...` to show where the warning was created)");
  add("[connection gmail] (node:222) ExperimentalWarning: SQLite is an experimental feature and might change at any time");
  add("[connection notion] something failed");
  add("[connection gmail] (Use `node --trace-warnings ...` to show where the warning was created)");
  add("(node:111) ExperimentalWarning: VM Modules is an experimental feature");
  add("(Use `node --trace-warnings ...` to show where the warning was created)");
  add("[connection x] (node:3) DeprecationWarning: punycode is deprecated");
  assert.deepEqual(plain(), [
    "[connection notion] something failed",
    "(node:111) ExperimentalWarning: VM Modules is an experimental feature",
    "(Use `node --trace-warnings ...` to show where the warning was created)",
    "[connection x] (node:3) DeprecationWarning: punycode is deprecated",
  ]);
});

test("an Error's stack comes through, every line of it", () => {
  const { add, written } = setup();
  const err = new Error("boom");
  add(format("sweep:", err));
  const out = written.join("");
  assert.match(out, /^2026-12-15 09:05:07 sweep: Error: boom\n/);
  assert.match(out, /\n2026-12-15 09:05:07 {5}at .*log\.test\.ts/);
  assert.equal(out.split("\n").filter(Boolean).length, err.stack!.split("\n").length);
});
