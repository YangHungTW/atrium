// Signing in to LINE from the Connect page, with a stand-in for Yomi's `login`. (2026-12-07: a
// sign-in ran out on the phone and the page looked stuck: "timeout 也不能動了".) Whatever Yomi
// does, the page is told how it ended and why, the PIN and LINE's deadline are there to count
// down to, Cancel really ends Yomi's sign-in, and nothing is left "running" for ever.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Connections, LINE_PIN_MS, kinds, type Kind } from "../src/hub/connect.ts";
import { tmp } from "./repo.ts";

/** A data folder whose Yomi is `body`, run as `yomi login`; it writes its pid to pid.txt. */
function withYomi(body: string): { data: string; pidFile: string } {
  const data = tmp("atrium-data-"), dir = join(data, "tools/yomi/node_modules/@rikaidev/yomi");
  mkdirSync(dir, { recursive: true });
  const pidFile = join(data, "pid.txt");
  writeFileSync(join(dir, "run.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid));\n${body}\n`);
  return { data, pidFile };
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// A minute: with other test runs going at once, starting a program here can take seconds (macOS checks
// every program that is not its own as it starts), and many seconds when many start together.
const until = async (ok: () => boolean, ms = 60_000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); assert.ok(ok(), "it did not get there"); };
function connections(data: string, signInMs?: number) {
  const kept = new Map<string, unknown>();
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  const line = kinds(data).find((k) => k.id === "line") as Kind;
  const c = new Connections({ store, file: () => ({}), kinds: [line], signInMs });
  return { c, now: () => c.catalog[0].signIn!.now };
}
const PIN = `console.log("[Yomi] Starting passwordless login. Enter the PIN on your primary phone within about 3 minutes");
console.log("[Yomi] PIN: 623083");
console.log("[Yomi] Enter this PIN in the LINE app on your primary phone, then approve the new device.");`;

test("LINE's PIN ran out on the phone: the page is told it ended, why (timeout), and nothing is left to count down", async () => {
  const { data } = withYomi(`${PIN}\nsetTimeout(() => { console.error("[Yomi] service error: PIN verification failed or timed out"); console.error("[Yomi] Login failed: PIN verification failed or timed out"); process.exit(1); }, 300);`);
  const { c, now } = connections(data);
  try {
    c.signIn({ source: "kind:line" });
    await until(() => Boolean(now()?.pin));
    const going = now()!;
    assert.deepEqual([going.state, going.step, going.pin], ["running", "pin", "623083"]);
    assert.ok(Math.abs(going.until! - (Date.now() + LINE_PIN_MS)) < 2000, "counts down to LINE's own 3 minutes, not 'about a minute'");
    assert.match(going.lines[0], /within 3 minutes/);
    assert.doesNotMatch(going.lines.join("\n"), /Keep LINE open|about a minute/);
    await until(() => now()!.state === "failed");
    const ended = now()!;
    assert.equal(ended.why, "timeout");
    assert.equal(ended.pin, undefined);
    assert.equal(ended.until, undefined);
    assert.ok(ended.ended);
    assert.match(ended.lines.at(-1)!, /PIN verification failed or timed out/);
    // Tried again: a new sign-in starts, not "under way".
    c.signIn({ source: "kind:line" });
    assert.equal(now()!.state, "running");
    c.cancelSignIn({ source: "kind:line" });
  } finally { c.close(); }
});

test("Cancel ends Yomi's sign-in on this computer, says so at once, and what happened stays until the next sign-in starts", async () => {
  const { data, pidFile } = withYomi(`${PIN}\nsetInterval(() => {}, 1000);`);
  const { c, now } = connections(data);
  try {
    c.signIn({ source: "kind:line" });
    await until(() => Boolean(now()?.pin) && existsSync(pidFile));
    const pid = Number(readFileSync(pidFile, "utf8"));
    assert.ok(alive(pid));
    c.cancelSignIn({ source: "kind:line" });
    assert.deepEqual([now()!.state, now()!.why], ["failed", "cancelled"], "told at once, not when Yomi gets round to ending");
    await until(() => !alive(pid));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(now()!.why, "cancelled", "Yomi's end does not say otherwise");
    const kept = structuredClone(now());
    c.cancelSignIn({ source: "kind:line" });
    assert.deepEqual(now(), kept, "pressed again, an ended sign-in is kept as it ended: what it said, and why");
    assert.match(kept!.lines.join("\n"), /PIN: 623083[\s\S]*the sign-in was cancelled/);
    // Only the next sign-in replaces it.
    c.signIn({ source: "kind:line" });
    assert.deepEqual([now()!.state, now()!.why, now()!.lines.some((l) => /cancelled/.test(l))], ["running", undefined, false]);
    c.cancelSignIn({ source: "kind:line" });
  } finally { c.close(); }
});

test("a Yomi that never ends is stopped by the office's own limit: the page is never left on 'signing in'", async () => {
  const { data, pidFile } = withYomi(`console.log("[Yomi] Starting passwordless login.");\nprocess.on("SIGTERM", () => {});\nsetInterval(() => {}, 1000);`);
  // Long enough that Yomi is surely running (its pid written) when the limit stops it, even with the whole suite running at once
  // and other runs beside it: starting it can take many seconds then.
  const { c, now } = connections(data, 30_000);
  try {
    c.signIn({ source: "kind:line" });
    await until(() => existsSync(pidFile), 29_000);
    const pid = Number(readFileSync(pidFile, "utf8"));
    assert.equal(now()!.state, "running");
    await until(() => now()!.state === "failed");
    assert.equal(now()!.why, "timeout");
    await until(() => !alive(pid), 60_000);
  } finally { c.close(); }
});

test("the hub's route: Cancel is asked of /api/connections/signin-cancel, on this computer only like signing in", () => {
  const server = readFileSync(new URL("../src/hub/server.ts", import.meta.url), "utf8");
  assert.match(server, /id === "signin-cancel"\) deps\.connections\.cancelSignIn\(body\)/);
  assert.match(server, /req\.method === "POST" && url\.pathname\.startsWith\("\/api\/connections"\) && !FROM_AFAR\.has\(url\.pathname\)/, "every POST but update, disconnect and reconnect is refused from afar");
  assert.doesNotMatch(server.match(/const FROM_AFAR = [^\n]*/)![0], /signin/, "signing in, or cancelling it, is not among them");
});
