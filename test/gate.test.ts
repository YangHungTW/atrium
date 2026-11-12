import { test } from "node:test";
import assert from "node:assert/strict";
import { runCommand } from "../src/hub/gate.ts";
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
