import { test } from "node:test";
import assert from "node:assert/strict";
import { runCommand, Turns } from "../src/hub/gate.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmp } from "./repo.ts";

test("runCommand reports the exit code and the tail of stdout and stderr", async () => {
  const dir = tmp();
  const ok = await runCommand(`echo out; echo err >&2; echo "ci=$CI"; pwd`, dir, { timeoutMs: 5000 });
  assert.equal(ok.exitCode, 0);
  assert.equal(ok.timedOut, false);
  assert.match(ok.output, /out/);
  assert.match(ok.output, /err/);
  assert.match(ok.output, /ci=1/, "test runners must not go into watch mode");
  assert.ok(ok.output.includes(dir), "runs in the given directory"); // stderr is a second pipe, so "err" may arrive after it

  const bad = await runCommand(`echo nope; exit 3`, dir, { timeoutMs: 5000 });
  assert.deepEqual(bad, { exitCode: 3, timedOut: false, output: "nope" });

  const long = await runCommand(`head -c 20000 /dev/zero | tr '\\0' x; echo END`, dir, { timeoutMs: 5000 });
  assert.ok(long.output.length > 7900 && long.output.length <= 8000, "only the tail is kept");
  assert.ok(long.output.endsWith("END"));
});

test("runCommand kills the whole command on timeout and on abort, and never rejects", async () => {
  const dir = tmp();
  const started = Date.now();
  const slow = await runCommand(`(sleep 20; echo late) & sleep 20`, dir, { timeoutMs: 150 });
  assert.equal(slow.timedOut, true);
  assert.equal(slow.exitCode, null);
  assert.ok(Date.now() - started < 5000, "children holding the pipes are killed too");

  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 100);
  const aborted = await runCommand(`sleep 20`, dir, { timeoutMs: 10_000, signal: ctl.signal });
  assert.equal(aborted.exitCode, null);
  assert.equal(aborted.timedOut, false);

  const nowhere = await runCommand(`echo hi`, "/definitely/not/here", { timeoutMs: 5000 });
  assert.equal(nowhere.exitCode, null);
  assert.match(nowhere.output, /ENOENT/);
});

test("Turns: two commands asked for at once run one after the other, first come first served", async () => {
  const dir = tmp(), marks = join(dir, "marks"), turns = new Turns();
  const one = (n: number) => turns.run(`echo start${n} >> marks; sleep 0.3; echo end${n} >> marks`, dir, { timeoutMs: 10_000 });
  const [a, b] = await Promise.all([one(1), one(2)]);
  assert.equal(a.exitCode, 0);
  assert.equal(b.exitCode, 0);
  assert.deepEqual(readFileSync(marks, "utf8").trim().split("\n"), ["start1", "end1", "start2", "end2"], "they do not overlap");
  // Two wide: both at once.
  const wide = new Turns(2), both = join(dir, "both");
  await Promise.all([1, 2].map((n) => wide.run(`echo start${n} >> both; sleep 0.3; echo end${n} >> both`, dir, { timeoutMs: 10_000 })));
  assert.deepEqual(readFileSync(both, "utf8").trim().split("\n").slice(0, 2).sort(), ["start1", "start2"]);
});

test("Turns: aborted while it waits, a command settles as killed and never starts; the next one still gets its turn", async () => {
  const dir = tmp(), turns = new Turns(), ctl = new AbortController();
  const first = turns.run(`sleep 0.4`, dir, { timeoutMs: 10_000 });
  let started = false;
  const second = turns.run(`touch second`, dir, { timeoutMs: 10_000, signal: ctl.signal, onStart: () => { started = true; } });
  const third = turns.run(`touch third`, dir, { timeoutMs: 10_000 });
  assert.equal(turns.full, true);
  setTimeout(() => ctl.abort(), 50);
  assert.deepEqual(await second, { exitCode: null, timedOut: false, output: "" });
  assert.equal(started, false);
  assert.equal((await first).exitCode, 0);
  assert.equal((await third).exitCode, 0);
  assert.equal(existsSync(join(dir, "second")), false, "never started");
  assert.equal(existsSync(join(dir, "third")), true);
  assert.equal(turns.full, false, "every turn was handed back");
  // Already aborted: not even queued.
  const gone = new AbortController();
  gone.abort();
  assert.deepEqual(await turns.run(`touch never`, dir, { timeoutMs: 10_000, signal: gone.signal }), { exitCode: null, timedOut: false, output: "" });
  assert.equal(existsSync(join(dir, "never")), false);
});

test("Turns: the time limit counts from when the command starts, not while it waits", async () => {
  const dir = tmp(), turns = new Turns();
  const first = turns.run(`sleep 2.5`, dir, { timeoutMs: 20_000 });
  // Waits about 2.5 s for its turn, longer than its whole limit of 2 s, then needs a moment of its own: in time only if the wait is not counted.
  const second = turns.run(`echo ok`, dir, { timeoutMs: 2000 });
  assert.equal((await first).exitCode, 0);
  const r = await second;
  assert.equal(r.timedOut, false);
  assert.equal(r.exitCode, 0);
  assert.equal(r.output, "ok");
});
