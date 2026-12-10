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
  assert.equal(l.signIn("correct horse", "10.0.0.2"), undefined);
  l.setOpen(true);
  assert.equal(l.open, true);
});

test("the right password opens a session that lasts, survives a restart and can be ended", () => {
  const f = file();
  let now = 1_000_000;
  const l = new Login(f, () => now);
  l.setPassword("correct horse"); l.setOpen(true);
  assert.equal(l.signIn("wrong horse!!", "10.0.0.2"), undefined);
  const token = l.signIn("correct horse", "10.0.0.2")!;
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
  const a = l.signIn("correct horse", "10.0.0.2")!;
  l.setPassword("another horse");
  assert.equal(l.signedIn(a), false);
  const b = l.signIn("another horse", "10.0.0.2")!;
  l.setOpen(false);
  l.setOpen(true);
  assert.equal(l.signedIn(b), false);
});

test("an address that keeps guessing must wait, and then even the right password is refused", () => {
  let now = 1_000_000;
  const l = new Login(file(), () => now);
  l.setPassword("correct horse"); l.setOpen(true);
  for (let i = 0; i < 5; i++) assert.equal(l.signIn("guess number " + i, "10.0.0.9"), undefined);
  assert.ok(l.mustWait("10.0.0.9") > 0);
  assert.equal(l.signIn("correct horse", "10.0.0.9"), undefined);
  assert.ok(l.signIn("correct horse", "10.0.0.2"), "another address is not held up");
  now += 5 * 60_000 + 1;
  assert.equal(l.mustWait("10.0.0.9"), 0);
  assert.ok(l.signIn("correct horse", "10.0.0.9"));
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
  const away = l.signIn("correct horse", "10.0.0.2")!;
  const here = l.useCode(l.newCode())!;
  l.setOpen(false);
  assert.equal(l.signedIn(away), false);
  assert.equal(l.signedInHere(away), false);
  assert.equal(l.signedInHere(here), true);
});
