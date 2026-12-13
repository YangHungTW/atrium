// Files sent along with a message: what the hub says when it refuses one has a Chinese text.
// (/app's own handling of files is in test/app-talk-ui.test.ts.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SUPPORTED_TYPES_SUMMARY } from "../src/hub/uploads.ts";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

test("what the hub says about files has a Chinese text", () => {
  I18N.lang = "zh-TW";
  const said = [
    // The hub's own words (src/hub/uploads.ts, server.ts).
    "file is empty", "file type \"exe\" is not allowed", `file type "avif" is not allowed (supported: ${SUPPORTED_TYPES_SUMMARY})`,
    `file has no extension and its content is not a recognized image (supported: ${SUPPORTED_TYPES_SUMMARY})`, "upload timed out", "file exceeds the 25.0 MB limit", "file content does not match .png", "uploads storage limit (2.0 GB) is full",
    "at most 10 attachments per message", "say what you want or attach a file",
  ];
  for (const text of said) assert.notEqual(I18N.tr(text), text, text);
  I18N.lang = "en";
  // And the hub still says them that way.
  const hub = file("uploads.ts");
  for (const piece of ["file is empty", "is not allowed (supported: ", "file has no extension and its content is not a recognized image (supported: ", "file exceeds the ", "file content does not match .", "uploads storage limit (", "attachments per message"]) assert.ok(hub.includes(piece), piece);
});
