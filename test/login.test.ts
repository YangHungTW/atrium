import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKUP_CODES, Login, cookieOf, isLoopback, totp, unbase32 } from "../src/hub/login.ts";
import { bindTwoStep } from "./two-step.ts";

const file = () => join(mkdtempSync(join(tmpdir(), "atrium-login-")), "login.json");

/** A login with a password, opened to the network, two-step verification bound: `code()` gives a code of the app not used yet. */
function opened(f = file(), now: () => number = Date.now) {
  const l = new Login(f, now);
  l.setPassword("correct horse"); l.setOpen(true);
  return { l, ...bindTwoStep(l, now) };
}

test("nobody is let in before there is a password and the network is opened", () => {
  const l = new Login(file());
  assert.equal(l.open, false);
  assert.throws(() => l.setOpen(true), /password first/);
  assert.throws(() => l.setPassword("short"), /at least 10/);
  l.setPassword("correct horse");
  assert.equal(l.open, false);
  assert.equal(l.signIn("correct horse"), undefined);
  l.setOpen(true);
  assert.equal(l.open, false, "not before two-step verification is bound");
  assert.equal(l.waitsForTwoStep, true);
  assert.equal(l.signIn("wrong horse!!"), undefined);
  // Before two-step verification is bound, the password alone gives a session that may only bind it.
  const first = l.signIn("correct horse")!;
  assert.ok(first);
  assert.equal(l.inSetup(first), true);
  assert.equal(l.signedIn(first), false, "it lets nothing else in");
  bindTwoStep(l);
  assert.equal(l.open, true);
  assert.equal(l.waitsForTwoStep, false);
  assert.equal(l.inSetup(first), false);
  assert.equal(l.signedIn(first), false, "bound by someone else: it is signed out");
});

test("the setup session that binds two-step verification stays signed in, now as a full one; everyone else elsewhere is signed out", () => {
  const l = new Login(file());
  l.setPassword("correct horse");
  l.setOpen(true);
  const mine = l.signIn("correct horse")!, other = l.signIn("correct horse")!, here = l.useCode(l.newCode())!;
  assert.equal(l.inSetup(mine), true);
  const { secret } = l.startTwoStep();
  const key = unbase32(secret);
  assert.ok(l.finishTwoStep(totp(key, Date.now()), mine));
  assert.equal(l.signedIn(mine), true, "the session that bound it goes on");
  assert.equal(l.passedTwoStep(mine), true);
  assert.equal(l.signedIn(other), false);
  assert.equal(l.inSetup(other), false);
  assert.equal(l.signedInHere(here), true, "this computer's browser stays signed in");
  // From now on the password alone gives nothing.
  assert.equal(l.signIn("correct horse"), undefined);
});

test("the right password opens a session that lasts, survives a restart and can be ended", () => {
  const f = file();
  let now = 1_000_000;
  const { l, code } = opened(f, () => now);
  assert.equal(l.signIn("wrong horse!!"), undefined);
  const token = l.signIn("correct horse", { code: code() })!;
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

const DAY = 24 * 3600_000;

test("a session signed in by the password holds 7 days; this computer's browser, signed in by a code, 30", () => {
  const f = file();
  let now = 1_000_000;
  const { l, code } = opened(f, () => now);
  const away = l.signIn("correct horse", { code: code() })!, byPassword = l.signIn("correct horse", { here: true })!, byCode = l.useCode(l.newCode())!;
  const kept = JSON.parse(readFileSync(f, "utf8"));
  assert.deepEqual(Object.values(kept.sessions), [{ until: now + 7 * DAY, via: "two-step" }, { until: now + 7 * DAY, via: "here-password" }], "the hub keeps when each ends and how it was signed in, not the cookie alone");
  assert.deepEqual(Object.values(kept.here), [{ until: now + 30 * DAY, via: "here-code" }]);
  now += 7 * DAY - 1;
  assert.equal(l.signedIn(away), true, "until 7 days on, it holds");
  now += 1 + 1000;
  assert.equal(l.signedIn(away), false, "7 days and a second on, it no longer does");
  assert.equal(new Login(f, () => now).signedIn(away), false, "nor after a restart");
  assert.equal(l.signedInHere(byPassword), false, "the password's session over loopback holds a week too: it is also what another computer would hold");
  assert.equal(l.signedInHere(byCode), true, "this computer's browser is still signed in");
  now = 1_000_000 + 30 * DAY - 1;
  assert.equal(l.signedInHere(byCode), true, "until 30 days on");
  now += 1;
  assert.equal(l.signedInHere(byCode), false);
});

test("a session given when the password's held 30 days holds a week from the restart at most, and restarting again never lengthens it", () => {
  const f = file();
  let now = 1_000_000;
  const { l: before, code } = opened(f, () => now);
  const token = before.signIn("correct horse", { code: code() })!;
  // As a hub before this change wrote it: 30 days.
  const kept = JSON.parse(readFileSync(f, "utf8"));
  for (const key of Object.keys(kept.sessions)) kept.sessions[key].until = now + 30 * DAY;
  writeFileSync(f, JSON.stringify(kept));
  now += DAY;
  assert.equal(new Login(f, () => now).signedIn(token), true);
  now += 3 * DAY;
  assert.equal(new Login(f, () => now).signedIn(token), true, "restarted again three days later");
  now += 4 * DAY + 1;
  assert.equal(new Login(f, () => now).signedIn(token), false, "a week after the first restart, it ends");
  assert.equal(statSync(f).mode & 0o777, 0o600);
});

test("each session says how it was signed in: from another computer with two-step verification, on this one by the password or a code; only the first lets another computer in", () => {
  const f = file();
  const { l, code } = opened(f);
  const away = l.signIn("correct horse", { code: code() })!, byPassword = l.signIn("correct horse", { here: true })!, byCode = l.useCode(l.newCode())!;
  const kept = JSON.parse(readFileSync(f, "utf8"));
  assert.deepEqual(Object.values(kept.sessions).map((s: any) => s.via), ["two-step", "here-password"]);
  assert.deepEqual(Object.values(kept.here).map((s: any) => s.via), ["here-code"]);
  assert.equal(l.signedIn(away), true);
  assert.equal(l.passedTwoStep(away), true);
  for (const [what, token] of [["the password on this computer", byPassword], ["a one-time code", byCode]] as const) {
    assert.equal(l.signedIn(token), false, `${what}: no session for another computer`);
    assert.equal(l.passedTwoStep(token), false, what);
    assert.equal(l.signedInHere(token), true, `${what}: still one on this computer`);
  }
  assert.equal(l.passedTwoStep(undefined), false);
  assert.equal(l.passedTwoStep("made-up"), false);
  assert.equal(statSync(f).mode & 0o777, 0o600);
});

test("a session written before sessions said how (only until when) is read as the password on this computer, or a code: never let in from another computer, and the file stays 0600", () => {
  const f = file();
  let now = 1_000_000;
  const { l, code } = opened(f, () => now);
  const away = l.signIn("correct horse", { code: code() })!, byCode = l.useCode(l.newCode())!;
  const kept = JSON.parse(readFileSync(f, "utf8"));
  for (const table of ["sessions", "here"]) for (const key of Object.keys(kept[table])) kept[table][key] = kept[table][key].until;
  writeFileSync(f, JSON.stringify(kept));
  chmodSync(f, 0o644);
  const again = new Login(f, () => now);
  assert.equal(again.signedIn(away), false, "the old session is no session for another computer");
  assert.equal(again.passedTwoStep(away), false);
  assert.equal(again.signedInHere(away), true, "on this computer it still holds, as the password's would");
  assert.equal(again.signedInHere(byCode), true);
  const read = JSON.parse(readFileSync(f, "utf8"));
  assert.deepEqual(Object.values(read.sessions).map((s: any) => s.via), ["here-password"], "written down as such");
  assert.deepEqual(Object.values(read.here).map((s: any) => s.via), ["here-code"]);
  assert.equal(statSync(f).mode & 0o777, 0o600);
});

test("a new password, or closing the network, signs everyone out", () => {
  const { l, code } = opened(file());
  const a = l.signIn("correct horse", { code: code() })!;
  l.setPassword("another horse");
  assert.equal(l.signedIn(a), false);
  const b = l.signIn("another horse", { code: code() })!;
  l.setOpen(false);
  l.setOpen(true);
  assert.equal(l.signedIn(b), false);
});

const MIN = 60_000;

test("wrong passwords are counted for the account, whatever address they come from: then even the right one waits", () => {
  let now = 1_000_000;
  const { l, code } = opened(file(), () => now);
  // Every request from outside reaches the hub from the NAS: the same address or another, it is one count.
  for (let i = 0; i < 4; i++) assert.equal(l.signIn("guess number " + i), undefined);
  assert.equal(l.mustWait(), 0, "four in a row do not make it wait yet");
  assert.equal(l.signIn("guess number 4"), undefined);
  assert.equal(l.mustWait(), 5 * 60);
  assert.equal(l.signIn("correct horse", { code: code() }), undefined, "while it waits, the right password is refused like a wrong one");
  assert.equal(l.mustWait(), 5 * 60, "and that does not make it wait longer");
  now += 5 * MIN;
  assert.equal(l.mustWait(), 0);
  assert.ok(l.signIn("correct horse", { code: code() }));
});

test("the wrong passwords are written to login.json under the account, readable by the user alone, and a restart keeps them", () => {
  const f = file();
  let now = 1_000_000;
  const { l, code } = opened(f, () => now);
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
  assert.equal(new Login(f, () => now).signIn("correct horse", { code: code() }), undefined);
});

test("each wait is twice the one before, up to an hour; the right password, or a quiet day, starts afresh", () => {
  let now = 1_000_000;
  const { l, code } = opened(file(), () => now);
  const lockOut = () => { for (let i = 0; i < 5; i++) assert.equal(l.signIn("guess number " + i), undefined); return l.mustWait(); };
  const waits: number[] = [];
  for (let n = 0; n < 6; n++) { const w = lockOut(); waits.push(w / 60); now += w * 1000; }
  assert.deepEqual(waits, [5, 10, 20, 40, 60, 60]);
  // Signed in with the right password: the next wait is the first again.
  assert.ok(l.signIn("correct horse", { code: code() }));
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
  const { l } = opened(file(), () => now);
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
  const { l, code } = opened(file());
  const away = l.signIn("correct horse", { code: code() })!;
  const here = l.useCode(l.newCode())!;
  l.setOpen(false);
  assert.equal(l.signedIn(away), false);
  assert.equal(l.signedInHere(away), false);
  assert.equal(l.signedInHere(here), true);
});

// ---- two-step verification ----------------------------------------------------------------

test("TOTP gives RFC 6238's own test vectors (Appendix B), for SHA-1, SHA-256 and SHA-512", () => {
  const seed = (n: number) => Buffer.from("1234567890".repeat(7).slice(0, n));
  const vectors: [number, string, string, string][] = [
    [59, "94287082", "46119246", "90693936"],
    [1111111109, "07081804", "68084774", "25091201"],
    [1111111111, "14050471", "67062674", "99943326"],
    [1234567890, "89005924", "91819424", "93441116"],
    [2000000000, "69279037", "90698825", "38618901"],
    [20000000000, "65353130", "77737706", "47863826"],
  ];
  for (const [t, sha1, sha256, sha512] of vectors) {
    assert.equal(totp(seed(20), t * 1000, { digits: 8 }), sha1, `SHA-1 at ${t}`);
    assert.equal(totp(seed(32), t * 1000, { digits: 8, algorithm: "sha256" }), sha256, `SHA-256 at ${t}`);
    assert.equal(totp(seed(64), t * 1000, { digits: 8, algorithm: "sha512" }), sha512, `SHA-512 at ${t}`);
  }
  // What the app shows: the last 6 digits of the same number.
  assert.equal(totp(seed(20), 59_000), "287082");
});

test("binding: a secret for the app, bound only once a code of it is confirmed; the backup codes are given once and only their hashes kept", () => {
  const f = file();
  let now = 1_000_000_000;
  const l = new Login(f, () => now);
  l.setPassword("correct horse"); l.setOpen(true);
  const { secret, uri } = l.startTwoStep("studio");
  assert.match(secret, /^[A-Z2-7]{32}$/, "160 bits, as base32");
  assert.equal(uri, `otpauth://totp/Atrium%3Astudio?secret=${secret}&issuer=Atrium&algorithm=SHA1&digits=6&period=30`);
  assert.ok(!readFileSync(f, "utf8").includes(secret), "not written down before it is confirmed");
  assert.equal(l.twoStep, false);
  const key = unbase32(secret);
  assert.equal(l.finishTwoStep(totp(key, now) === "000000" ? "111111" : "000000"), undefined, "a wrong code binds nothing");
  assert.equal(l.twoStep, false);
  const backup = l.finishTwoStep(totp(key, now))!;
  assert.equal(backup.length, BACKUP_CODES);
  assert.equal(BACKUP_CODES, 10);
  for (const c of backup) assert.match(c, /^[a-z2-7]{4}-[a-z2-7]{4}$/);
  assert.equal(new Set(backup).size, 10);
  assert.equal(l.twoStep, true);
  assert.equal(l.open, true);
  const text = readFileSync(f, "utf8"), kept = JSON.parse(text).twoStep;
  assert.equal(kept.secret, secret, "the secret is kept, in login.json");
  assert.equal(kept.backup.length, 10);
  for (const c of backup) assert.ok(!text.includes(c) && !text.includes(c.replace("-", "")), "a backup code is never written down, only its hash");
  assert.equal(statSync(f).mode & 0o777, 0o600);
  assert.equal(l.finishTwoStep(totp(key, now)), undefined, "a binding is confirmed once");
  // A binding begun waits 10 minutes for its code.
  const late = l.startTwoStep();
  now += 10 * MIN;
  assert.equal(l.finishTwoStep(totp(unbase32(late.secret), now)), undefined);
  assert.equal(JSON.parse(readFileSync(f, "utf8")).twoStep.secret, secret, "and the one bound stays");
});

test("bound: from another computer the password alone is refused; with the app's code it signs in, once per code, within 30 seconds either way", () => {
  const f = file();
  let now = 1_000_000_000;
  const { l, secret } = opened(f, () => now);
  const key = unbase32(secret), at = (ms: number) => totp(key, ms);
  now += 5 * MIN;
  assert.equal(l.signIn("correct horse"), undefined, "the password alone is refused");
  assert.equal(l.signIn("correct horse", { code: "" }), undefined);
  const token = l.signIn("correct horse", { code: at(now) });
  assert.ok(token);
  assert.equal(l.signedIn(token), true);
  assert.equal(l.signIn("correct horse", { code: at(now) }), undefined, "the same code a second time is refused");
  assert.ok(l.signIn("correct horse", { code: at(now - 30_000) }), "the code of 30 seconds before is taken");
  assert.ok(l.signIn("correct horse", { code: at(now + 30_000) }), "and the code of 30 seconds after");
  assert.equal(l.signIn("correct horse", { code: at(now - 60_000) }), undefined, "60 seconds before is refused");
  assert.equal(l.signIn("correct horse", { code: at(now + 60_000) }), undefined, "60 seconds after is refused");
  // A right code with a wrong password is not used up by it.
  now += MIN;
  assert.equal(l.signIn("wrong horse!!", { code: at(now) }), undefined);
  assert.ok(l.signIn("correct horse", { code: at(now) }));
  // A restart keeps which codes were used.
  assert.equal(new Login(f, () => now).signIn("correct horse", { code: at(now) }), undefined);
  // Over loopback the password signs in as before, without a code.
  assert.ok(l.signIn("correct horse", { here: true }));
});

test("backup codes: each signs in once in place of the app's code, however it is typed", () => {
  const f = file();
  const { l, backup } = opened(f);
  const [first, second] = backup;
  assert.ok(l.signIn("correct horse", { code: first }));
  assert.equal(l.signIn("correct horse", { code: first }), undefined, "used once, it no longer signs in");
  assert.equal(new Login(f).signIn("correct horse", { code: first }), undefined, "nor after a restart");
  assert.ok(l.signIn("correct horse", { code: ` ${second.toUpperCase().replace("-", " ")} ` }), "spaces, a dash or capitals are all one");
  assert.equal(JSON.parse(readFileSync(f, "utf8")).twoStep.backup.length, 8);
  assert.equal(l.signIn("correct horse", { code: "abcd-efgh" }), undefined, "one that was never given is refused");
});

test("a wrong or missing code counts as a wrong password: five lock other computers out, even with the right password", () => {
  let now = 1_000_000_000;
  const { l, code, secret } = opened(file(), () => now);
  const window = [-1, 0, 1].map((n) => totp(unbase32(secret), now + n * 30_000));
  const wrong = ["000000", "111111", "222222", "333333"].find((c) => !window.includes(c))!;
  for (let i = 0; i < 4; i++) assert.equal(l.signIn("correct horse", { code: wrong }), undefined);
  assert.equal(l.signIn("correct horse"), undefined, "no code at all");
  assert.equal(l.mustWait(), 5 * 60);
  now += 5 * MIN;
  assert.ok(l.signIn("correct horse", { code: code() }));
});

test("binding again or unbinding signs out everyone signed in from elsewhere; unbound, other computers may only bind it again", () => {
  const { l, code } = opened();
  const away = l.signIn("correct horse", { code: code() })!, here = l.useCode(l.newCode())!;
  bindTwoStep(l);
  assert.equal(l.signedIn(away), false, "a new binding signs out who signed in before it");
  const again = bindTwoStep(l);
  const next = l.signIn("correct horse", { code: again.code() })!;
  l.dropTwoStep();
  assert.equal(l.twoStep, false);
  assert.equal(l.open, false);
  assert.equal(l.waitsForTwoStep, true);
  assert.equal(l.signedIn(next), false);
  const setup = l.signIn("correct horse", { code: again.code() })!;
  assert.equal(l.signedIn(setup), false, "unbound, the password gives only a session that may bind it again");
  assert.equal(l.inSetup(setup), true);
  assert.equal(l.signedInHere(here), true, "this computer's browser stays signed in");
});
