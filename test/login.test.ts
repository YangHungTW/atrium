import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Login, cookieOf, isLoopback } from "../src/hub/login.ts";

const file = () => join(mkdtempSync(join(tmpdir(), "atrium-login-")), "login.json");

test("nobody is let in before there is a password and the network is opened", () => {
  const l = new Login(file());
  assert.equal(l.open, false);
  assert.throws(() => l.setOpen(true), /password first/);
  assert.throws(() => l.setPassword("short"), /at least 10/);
  l.setPassword("correct horse");
  assert.equal(l.open, false);
  assert.equal(l.signIn("correct horse"), undefined);
  l.setOpen(true);
  assert.equal(l.open, true);
});

test("the right password opens a session that lasts, survives a restart and can be ended", () => {
  const f = file();
  let now = 1_000_000;
  const l = new Login(f, () => now);
  l.setPassword("correct horse"); l.setOpen(true);
  assert.equal(l.signIn("wrong horse!!"), undefined);
  const token = l.signIn("correct horse")!;
  assert.ok(token);
  assert.equal(l.signedIn(token), true);
  assert.equal(l.signedIn("something else"), false);
  assert.equal(new Login(f, () => now).signedIn(token), true);
  // The file holds neither the password nor the session itself, and only the user reads it.
  const kept = readFileSync(f, "utf8");
  assert.ok(!kept.includes("correct horse") && !kept.includes(token));
  assert.equal(statSync(f).mode & 0o777, 0o600);
  now += 31 * 24 * 3600_000;
  assert.equal(l.signedIn(token), false);
  now -= 31 * 24 * 3600_000;
  l.signOut(token);
  assert.equal(l.signedIn(token), false);
});

test("a new password, or closing the network, signs everyone out", () => {
  const l = new Login(file());
  l.setPassword("correct horse"); l.setOpen(true);
  const a = l.signIn("correct horse")!;
  l.setPassword("another horse");
  assert.equal(l.signedIn(a), false);
  const b = l.signIn("another horse")!;
  l.setOpen(false);
  l.setOpen(true);
  assert.equal(l.signedIn(b), false);
});

const MIN = 60_000;

test("wrong passwords are counted for the account, whatever address they come from: then even the right one waits", () => {
  let now = 1_000_000;
  const l = new Login(file(), () => now);
  l.setPassword("correct horse"); l.setOpen(true);
  // Every request from outside reaches the hub from the NAS: the same address or another, it is one count.
  for (let i = 0; i < 4; i++) assert.equal(l.signIn("guess number " + i), undefined);
  assert.equal(l.mustWait(), 0, "four in a row do not make it wait yet");
  assert.equal(l.signIn("guess number 4"), undefined);
  assert.equal(l.mustWait(), 5 * 60);
  assert.equal(l.signIn("correct horse"), undefined, "while it waits, the right password is refused like a wrong one");
  assert.equal(l.mustWait(), 5 * 60, "and that does not make it wait longer");
  now += 5 * MIN;
  assert.equal(l.mustWait(), 0);
  assert.ok(l.signIn("correct horse"));
});

test("the wrong passwords are written to login.json under the account, readable by the user alone, and a restart keeps them", () => {
  const f = file();
  let now = 1_000_000;
  const l = new Login(f, () => now);
  l.setPassword("correct horse"); l.setOpen(true);
  for (let i = 0; i < 3; i++) l.signIn("guess number " + i);
  const kept = JSON.parse(readFileSync(f, "utf8"));
  assert.deepEqual(Object.keys(kept.tries), ["owner"]);
  assert.deepEqual(kept.tries.owner.away, { wrong: 3, locks: 0, until: 0, last: now });
  assert.equal(kept.tries.owner.here, undefined, "this computer's count is apart, and untouched");
  assert.ok(!readFileSync(f, "utf8").includes("guess number"), "what was guessed is not written down");
  assert.equal(statSync(f).mode & 0o777, 0o600);
  // The hub started again: the two after it make five in a row.
  const again = new Login(f, () => now);
  again.signIn("guess number 3"); again.signIn("guess number 4");
  assert.equal(again.mustWait(), 5 * 60);
  assert.equal(new Login(f, () => now).mustWait(), 5 * 60, "a wait under way holds after a restart too");
  assert.equal(new Login(f, () => now).signIn("correct horse"), undefined);
});

test("each wait is twice the one before, up to an hour; the right password, or a quiet day, starts afresh", () => {
  let now = 1_000_000;
  const l = new Login(file(), () => now);
  l.setPassword("correct horse"); l.setOpen(true);
  const lockOut = () => { for (let i = 0; i < 5; i++) assert.equal(l.signIn("guess number " + i), undefined); return l.mustWait(); };
  const waits: number[] = [];
  for (let n = 0; n < 6; n++) { const w = lockOut(); waits.push(w / 60); now += w * 1000; }
  assert.deepEqual(waits, [5, 10, 20, 40, 60, 60]);
  // Signed in with the right password: the next wait is the first again.
  assert.ok(l.signIn("correct horse"));
  assert.equal(lockOut(), 5 * 60);
  now += 5 * MIN;
  assert.equal(lockOut(), 10 * 60);
  // A day without a wrong password forgets them, and how long the waits had grown.
  now += 10 * MIN + 24 * 3600_000;
  for (let i = 0; i < 4; i++) l.signIn("guess number " + i);
  assert.equal(l.mustWait(), 0, "the ones of a day ago no longer count toward five");
  l.signIn("guess number 4");
  assert.equal(l.mustWait(), 5 * 60);
});

test("other computers and this one are counted apart: guessing from outside never locks this computer out", () => {
  let now = 1_000_000;
  const l = new Login(file(), () => now);
  l.setPassword("correct horse"); l.setOpen(true);
  for (let i = 0; i < 5; i++) l.signIn("guess number " + i);
  assert.ok(l.mustWait() > 0);
  assert.equal(l.mustWait({ here: true }), 0);
  assert.ok(l.signIn("correct horse", { here: true }), "over loopback the right password signs in");
  assert.ok(l.mustWait() > 0, "and other computers still wait");
  for (let i = 0; i < 5; i++) l.signIn("guess number " + i, { here: true });
  assert.equal(l.mustWait({ here: true }), 5 * 60, "this computer is made to wait by its own wrong passwords alone");
});

test("loopback and cookies", () => {
  assert.ok(isLoopback("127.0.0.1") && isLoopback("::1") && isLoopback("::ffff:127.0.0.1"));
  assert.ok(!isLoopback("10.0.1.3") && !isLoopback(undefined) && !isLoopback("::ffff:10.0.1.3"));
  assert.equal(cookieOf("a=1; atrium_session=abc; b=2", "atrium_session"), "abc");
  assert.equal(cookieOf(undefined, "atrium_session"), undefined);
});

test("closing the network signs out the other computers, not this computer's browser", () => {
  const l = new Login(file());
  l.setPassword("correct horse"); l.setOpen(true);
  const away = l.signIn("correct horse")!;
  const here = l.useCode(l.newCode())!;
  l.setOpen(false);
  assert.equal(l.signedIn(away), false);
  assert.equal(l.signedInHere(away), false);
  assert.equal(l.signedInHere(here), true);
});
