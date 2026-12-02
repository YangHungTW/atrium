// Files sent along with a message, on the office page: what the page refuses before it sends
// anything up is what the hub would refuse, every word about it has a Chinese text, and the
// ways to attach are there. The rules are the page's own, taken out of it as it is served.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ALLOWED_EXTENSIONS, DEFAULT_UPLOAD_LIMITS, INLINE_IMAGE_MIMES } from "../src/hub/uploads.ts";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const line = (start: string) => page.split("\n").find((l) => l.startsWith(start)) ?? assert.fail(`${start} is in the page`);
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}$|^function ${name}\\(.*\\}$`, "m"))?.[0] ?? assert.fail(`${name} is in the page`);
const rules = new Function(`${line("const FILE_TYPES = ")}\n${line("const FILE_BYTES = ")}\n${line("const PICTURES = ")}\n${["sizeText", "kindOf", "unfit"].map(fn).join("\n")}; return { FILE_TYPES, FILE_BYTES, FILE_COUNT, PICTURES, sizeText, kindOf, unfit };`)() as {
  FILE_TYPES: string[]; FILE_BYTES: number; FILE_COUNT: number; PICTURES: string[];
  sizeText(n: number): string; kindOf(name: string): string; unfit(name: string, size: number, already: number): string | null;
};
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

test("the page takes the kinds, the size and the number of files the hub takes", () => {
  // Every extension the page allows is accepted by the hub (the hub also accepts mobile aliases like heif/jfif; u2 syncs the page to /api/state).
  for (const ext of rules.FILE_TYPES) assert.ok(ALLOWED_EXTENSIONS.has(ext), ext);
  assert.equal(rules.FILE_BYTES, DEFAULT_UPLOAD_LIMITS.maxFileBytes);
  assert.equal(rules.FILE_COUNT, DEFAULT_UPLOAD_LIMITS.maxPerMessage);
  // Shown as a picture: exactly what the hub hands out to be shown, never SVG.
  assert.deepEqual([...rules.PICTURES].sort(), [...INLINE_IMAGE_MIMES].sort());
});

test("a file is refused before it is sent up: too many, the wrong kind, too large, empty", () => {
  const { unfit, FILE_BYTES } = rules;
  assert.equal(unfit("shot.png", 1200, 0), null);
  assert.equal(unfit("Report.PDF", FILE_BYTES, 9), null);
  assert.equal(unfit("shot.png", 1200, 10), "At most 10 files go with one message.");
  assert.equal(unfit("tool.exe", 10, 0), "This kind of file cannot be sent along: tool.exe");
  assert.equal(unfit("page.html", 10, 0), "This kind of file cannot be sent along: page.html");
  assert.equal(unfit("drawing.svg", 10, 0), "This kind of file cannot be sent along: drawing.svg");
  assert.equal(unfit("Makefile", 10, 0), "This kind of file cannot be sent along: Makefile");
  assert.equal(unfit("film.txt", FILE_BYTES + 1, 0), "Too large, 25.0 MB at most: film.txt");
  assert.equal(unfit("nothing.txt", 0, 0), "This file is empty: nothing.txt");
  assert.equal(rules.kindOf("a.b.TAR.Gz"), "gz");
  assert.deepEqual([0, 900, 1024, 150_000, 1_048_576, 3_500_000].map(rules.sizeText), ["0 B", "900 B", "1 KB", "146 KB", "1.0 MB", "3.3 MB"]);
});

test("what is said about files has a Chinese text, also what the hub answers", () => {
  I18N.lang = "zh-TW";
  const said = [
    "Attach files", "Try again", "Remove", "Download", "Close", "Show the picture", "Drop the files here to send them along", "Wait until the files are up.",
    "Try the file that was not sent up again, or remove it.", "Attachment expired", "This file is no longer kept.",
    rules.unfit("a.png", 1, 10)!, rules.unfit("a.exe", 1, 0)!, rules.unfit("a.txt", rules.FILE_BYTES + 1, 0)!, rules.unfit("a.txt", 0, 0)!,
    "Not sent up: a.png (the connection was lost)", "the connection was lost", "the hub refused (500)",
    // The hub's own words (src/hub/uploads.ts, server.ts).
    "file is empty", "file type \"exe\" is not allowed", "file exceeds the 25.0 MB limit", "file content does not match .png", "uploads storage limit (2.0 GB) is full",
    "at most 10 attachments per message", "say what you want or attach a file",
  ];
  for (const text of said) assert.notEqual(I18N.tr(text), text, text);
  assert.equal(I18N.tr("Too large, 25.0 MB at most: film.txt"), "檔案太大（上限 25.0 MB）：film.txt");
  I18N.lang = "en";
  // And the hub still says them that way.
  const hub = file("uploads.ts");
  for (const piece of ["file is empty", "is not allowed", "file exceeds the ", "file content does not match .", "uploads storage limit (", "attachments per message"]) assert.ok(hub.includes(piece), piece);
});

test("the ways to attach: a named mark beside the box, pasting, dropping; names are put on the page as they are", () => {
  assert.match(page, /h\("button", \{ class: "attach", title: "Attach files", "aria-label": "Attach files", onclick: \(\) => picker\.click\(\) \}, clip\(\)\)/);
  // The phone itself offers the camera, the photos and the files: nothing is asked of it.
  assert.match(page, /type: "file", multiple: true, hidden: true, accept: "image\/\*," \+/);
  assert.doesNotMatch(page, /capture/);
  assert.match(page, /box\.addEventListener\("paste"/);
  assert.match(page, /section\.addEventListener\("drop"/);
  assert.match(page, /withFiles\(chat\(\)\)/);
  // Sending waits for what is going up, and sends what the hub called the files.
  assert.match(page, /if \(uploading\(\)\) return toast\("Wait until the files are up\.", true\);/);
  assert.match(page, /api\("\/api\/instruct", \{ text, attachmentIds \}\)/);
  // A file's name goes on the page as a piece of text: never read as markup, never looked up in the other language.
  assert.match(page, /const plain = \(text\) => document\.createTextNode\(text\);/);
  for (const use of ["plain(f.name)", "plain(a.name)", "plain(a.name + "]) assert.ok(page.includes(use), use);
  assert.doesNotMatch(page, /insertAdjacentHTML|outerHTML|innerHTML = /);
});
