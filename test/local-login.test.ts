import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CODE_MS, Login } from "../src/hub/login.ts";

const file = () => join(mkdtempSync(join(tmpdir(), "atrium-local-login-")), "login.json");
const DAY = 24 * 3600_000;

test("a one-time code signs this computer's browser in for 30 days, also after a restart, and the file holds only hashes", () => {
  const f = file();
  let now = 1_000_000;
  const l = new Login(f, () => now);
  assert.equal(l.someoneHere, false);
  const code = l.newCode();
  assert.equal(Buffer.from(code, "base64url").length, 32, "256 bits");
  const token = l.useCode(code)!;
  assert.ok(token);
  assert.equal(l.signedInHere(token), true);
  assert.equal(l.someoneHere, true);
  // The hub started again: the session is read back from the file.
  const again = new Login(f, () => now);
  assert.equal(again.signedInHere(token), true);
  assert.equal(again.someoneHere, true);
  const kept = readFileSync(f, "utf8");
  assert.ok(!kept.includes(token) && !kept.includes(code), "neither the cookie nor the code is written down");
  assert.equal(Object.keys(JSON.parse(kept).here).length, 1);
  assert.equal(statSync(f).mode & 0o777, 0o600);
  now += 30 * DAY - 1;
  assert.equal(again.signedInHere(token), true);
  now += 1;
  assert.equal(again.signedInHere(token), false, "30 days on, it no longer signs in");
  assert.equal(again.someoneHere, false);
});

test("a one-time code is used once, within 60 seconds, and only while it is the latest", () => {
  let now = 1_000_000;
  const l = new Login(file(), () => now);
  const once = l.newCode();
  assert.ok(l.useCode(once));
  assert.equal(l.useCode(once), undefined, "a second use fails");

  const late = l.newCode();
  now += CODE_MS;
  assert.equal(CODE_MS, 60_000);
  assert.equal(l.useCode(late), undefined, "60 seconds on, it fails");

  const old = l.newCode(), fresh = l.newCode();
  assert.equal(l.useCode(old), undefined, "a new code ends the one before it");
  assert.equal(l.useCode("not the code"), undefined);
  assert.equal(l.useCode(undefined), undefined);
  assert.ok(l.useCode(fresh), "a wrong guess does not use up the right code");
});

test("over loopback the password signs in although the network is not open; a wrong one does not", () => {
  let now = 1_000_000;
  const l = new Login(file(), () => now);
  assert.equal(l.signIn("correct horse", "127.0.0.1", { here: true }), undefined, "no password set: nothing to sign in with");
  l.setPassword("correct horse");
  assert.equal(l.open, false);
  assert.equal(l.signIn("correct horse", "10.0.0.2"), undefined, "from another computer it still needs the network open");
  assert.equal(l.signIn("wrong horse!!", "127.0.0.1", { here: true }), undefined);
  const token = l.signIn("correct horse", "127.0.0.1", { here: true })!;
  assert.ok(token);
  assert.equal(l.signedInHere(token), true);
  assert.equal(l.signedIn(token), false, "it is no session for another computer while the network is closed");
  // Five wrong passwords make loopback wait as well.
  for (let i = 0; i < 5; i++) assert.equal(l.signIn("guess number " + i, "::1", { here: true }), undefined);
  assert.equal(l.signIn("correct horse", "::1", { here: true }), undefined);
  now += 5 * 60_000 + 1;
  assert.ok(l.signIn("correct horse", "::1", { here: true }));
  // A new password signs out what the old one signed in; a code's session stays, it never knew the password.
  const byCode = l.useCode(l.newCode())!;
  l.setPassword("another horse");
  assert.equal(l.signedInHere(token), false);
  assert.equal(l.signedInHere(byCode), true);
});

test("a session of this computer's browser is no session for another computer, and signs out", () => {
  const l = new Login(file());
  l.setPassword("correct horse"); l.setOpen(true);
  const here = l.useCode(l.newCode())!;
  assert.equal(l.signedIn(here), false);
  assert.equal(l.signedInHere(undefined), false);
  assert.equal(l.signedInHere("something else"), false);
  l.signOut(here);
  assert.equal(l.signedInHere(here), false);
  assert.equal(l.someoneHere, false);
});
