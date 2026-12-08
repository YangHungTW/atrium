// Files sent along with a message, on the office page: what the page refuses before it sends
// anything up is what the hub would refuse, every word about it has a Chinese text, and the
// ways to attach are there. The rules are the page's own, taken out of it as it is served.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ALLOWED_EXTENSIONS, DEFAULT_UPLOAD_LIMITS, INLINE_IMAGE_MIMES, SUPPORTED_TYPES_SUMMARY } from "../src/hub/uploads.ts";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const line = (start: string) => page.split("\n").find((l) => l.startsWith(start)) ?? assert.fail(`${start} is in the page`);
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}$|^function ${name}\\(.*\\}$`, "m"))?.[0] ?? assert.fail(`${name} is in the page`);
const consts = ["FILE_TYPES", "FILE_BYTES", "PICTURES", "PICTURE_KINDS", "SHOWN_KINDS", "REFUSALS", "NOT_THIS_HUB", "NO_FILES_YET"];
const fns = ["fileRules", "sizeText", "kindOf", "nameOf", "shown", "unfit", "refusal"];
type FileLike = { name: string; type: string; size: number };
type Rules = { able: boolean; types: string[]; bytes: number; count: number };
const rules = new Function(`${consts.map((c) => line(`const ${c} = `)).join("\n")}\n${fns.map(fn).join("\n")}; return { ${consts.join(", ")}, FILE_COUNT, ${fns.join(", ")} };`)() as {
  FILE_TYPES: string[]; FILE_BYTES: number; FILE_COUNT: number; PICTURES: string[]; PICTURE_KINDS: Record<string, string>; SHOWN_KINDS: string[]; NOT_THIS_HUB: string; NO_FILES_YET: string;
  fileRules(hub: unknown): Rules; sizeText(n: number): string; kindOf(name: string): string; nameOf(f: FileLike): string; shown(f: FileLike): boolean;
  unfit(f: FileLike, already: number, rules: Rules): string | null; refusal(status: number, error: unknown): string;
};
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
/** What a hub says of itself with the office's state, as src/hub/server.ts builds it. */
const said = (over: object = {}) => ({ stale: false, uploads: { enabled: true, maxFileBytes: DEFAULT_UPLOAD_LIMITS.maxFileBytes, maxPerMessage: DEFAULT_UPLOAD_LIMITS.maxPerMessage, extensions: [...ALLOWED_EXTENSIONS].sort(), ...over } });
const hubs = rules.fileRules(said());
const f = (name: string, type = "", size = 1200): FileLike => ({ name, type, size });

test("without word from the hub the page takes the kinds, the size and the number of files a hub takes; with it, the hub's own", () => {
  assert.deepEqual([...rules.FILE_TYPES].sort(), [...ALLOWED_EXTENSIONS].sort());
  assert.equal(rules.FILE_BYTES, DEFAULT_UPLOAD_LIMITS.maxFileBytes);
  assert.equal(rules.FILE_COUNT, DEFAULT_UPLOAD_LIMITS.maxPerMessage);
  // Shown as a picture: exactly what the hub hands out to be shown, never SVG.
  assert.deepEqual([...rules.PICTURES].sort(), [...INLINE_IMAGE_MIMES].sort());
  // What a phone may call a picture is only what the hub takes as one, under a kind the hub takes.
  for (const [type, kind] of Object.entries(rules.PICTURE_KINDS)) { assert.match(type, /^image\/(png|jpeg|gif|webp|heic|heif)$/); assert.ok(ALLOWED_EXTENSIONS.has(kind), kind); }
  for (const kind of rules.SHOWN_KINDS) assert.ok(ALLOWED_EXTENSIONS.has(kind), kind);

  // A hub that says nothing of itself is one from before files could be sent.
  for (const old of [undefined, null, {}, { stale: true }, { uploads: { enabled: false } }]) assert.equal(rules.fileRules(old).able, false);
  assert.deepEqual(rules.fileRules(undefined), { able: false, types: rules.FILE_TYPES, bytes: rules.FILE_BYTES, count: rules.FILE_COUNT });
  assert.deepEqual(hubs, { able: true, types: [...ALLOWED_EXTENSIONS].sort(), bytes: DEFAULT_UPLOAD_LIMITS.maxFileBytes, count: DEFAULT_UPLOAD_LIMITS.maxPerMessage });
  // A hub set up for other sizes and kinds is believed.
  const small = rules.fileRules(said({ maxFileBytes: 1000, maxPerMessage: 2, extensions: ["png", "PDF"] }));
  assert.deepEqual(small, { able: true, types: ["png", "pdf"], bytes: 1000, count: 2 });
  assert.equal(rules.unfit(f("a.png", "image/png", 1001), 0, small), "Too large, 1000 B at most: a.png");
  assert.equal(rules.unfit(f("a.png", "image/png", 10), 2, small), "At most 2 files go with one message.");
  assert.equal(rules.unfit(f("a.txt", "text/plain", 10), 0, small), "This kind of file cannot be sent along: a.txt. These can: png, pdf");
  assert.match(page, /const taken = \(\) => fileRules\(D\?\.state\?\.hub\);/);
  assert.match(page, /const rules = taken\(\);[\s\S]{0,400}unfit\(file, files\.length, rules\)/);
});

test("what a phone hands over is taken: no kind in the name, no name, capitals, heif, jfif, nothing said of its kind", () => {
  const { unfit, nameOf, shown } = rules;
  const takes: [FileLike, string, boolean][] = [
    [f("IMG_2026", "image/png"), "IMG_2026.png", true], // from the photos, no kind in its name
    [f("", "image/png"), "image.png", true], // a picture on the clipboard, without a name
    [f("   ", "image/jpeg"), "image.jpg", true],
    [f("IMG_1234.PNG", "image/png"), "IMG_1234.PNG", true],
    [f("IMG_1234.PNG", ""), "IMG_1234.PNG", true],
    [f("photo.HEIF", "image/heif"), "photo.HEIF", false], // no browser draws it: a paper with its name
    [f("photo.HEIF", ""), "photo.HEIF", false],
    [f("IMG_0001", "image/heic"), "IMG_0001.heic", false],
    [f("scan.jfif", "image/jpeg"), "scan.jfif", true],
    [f("holiday.jpg", ""), "holiday.jpg", true], // the phone says nothing of its kind: the name does
    [f(" spaced.JPG ", ""), "spaced.JPG", true],
    [f("clip", "image/webp"), "clip.webp", true],
    [f("Report.PDF", "application/pdf"), "Report.PDF", false],
    [f("notes.txt", ""), "notes.txt", false],
  ];
  for (const [file, name, picture] of takes) {
    assert.equal(unfit(file, 0, hubs), null, JSON.stringify(file));
    assert.equal(nameOf(file), name);
    assert.equal(shown(file), picture, name);
    assert.ok(ALLOWED_EXTENSIONS.has(rules.kindOf(name)), name);
  }
  assert.equal(unfit(f("Report.PDF", "application/pdf", rules.FILE_BYTES), 9, hubs), null);
  // Its name on the page and to the hub is the one with the kind, and the picture is drawn from the file itself.
  assert.match(page, /name: nameOf\(file\), size: file\.size, url: shown\(file\) \? URL\.createObjectURL\(file\) : null/);
  assert.match(page, /x\.setRequestHeader\("X-Filename", encodeURIComponent\(f\.name\)\);/);
  // One the browser cannot draw after all becomes a paper, not a broken picture.
  assert.match(page, /h\("img", \{ src: f\.url, alt: "", onerror: \(\) => \{ URL\.revokeObjectURL\(f\.url\); f\.url = null; showFiles\(\); \} \}\)/);
});

test("a file is refused before it is sent up: too many, the wrong kind, too large, empty; and the user reads which kinds can go", () => {
  const { unfit, FILE_BYTES } = rules, can = ". These can: " + hubs.types.join(", ");
  assert.equal(unfit(f("shot.png", "image/png"), 10, hubs), "At most 10 files go with one message.");
  assert.equal(unfit(f("drawing.svg", "image/svg+xml"), 0, hubs), "This kind of file cannot be sent along: drawing.svg" + can);
  assert.equal(unfit(f("drawing.SVG", ""), 0, hubs), "This kind of file cannot be sent along: drawing.SVG" + can);
  assert.equal(unfit(f("page.html", "text/html"), 0, hubs), "This kind of file cannot be sent along: page.html" + can);
  assert.equal(unfit(f("tool.exe", "application/x-msdownload"), 0, hubs), "This kind of file cannot be sent along: tool.exe" + can);
  // What it is called does not get a kind past its name; a picture of a kind the hub does not take is none.
  assert.equal(unfit(f("tool.exe", "image/png"), 0, hubs), "This kind of file cannot be sent along: tool.exe" + can);
  assert.equal(unfit(f("new.avif", "image/avif"), 0, hubs), "This kind of file cannot be sent along: new.avif" + can);
  assert.equal(unfit(f("drawing", "image/svg+xml"), 0, hubs), "This kind of file cannot be sent along: drawing" + can);
  assert.equal(unfit(f("Makefile", ""), 0, hubs), "This kind of file cannot be sent along: Makefile" + can);
  assert.equal(unfit(f("", ""), 0, hubs), "This kind of file cannot be sent along: ?" + can);
  assert.equal(unfit(f("film.txt", "text/plain", FILE_BYTES + 1), 0, hubs), "Too large, 25.0 MB at most: film.txt");
  assert.equal(unfit(f("nothing.txt", "text/plain", 0), 0, hubs), "This file is empty: nothing.txt");
  assert.equal(unfit(f("", "image/png", 0), 0, hubs), "This file is empty: image.png");
  assert.equal(rules.kindOf("a.b.TAR.Gz"), "gz");
  assert.equal(rules.kindOf(".png"), "", "as the hub reads it: a name that is only a kind has none");
  assert.deepEqual([0, 900, 1024, 150_000, 1_048_576, 3_500_000].map(rules.sizeText), ["0 B", "900 B", "1 KB", "146 KB", "1.0 MB", "3.3 MB"]);
  I18N.lang = "zh-TW";
  for (const name of ["drawing.svg", "page.html", "tool.exe"]) assert.equal(I18N.tr(unfit(f(name), 0, hubs)!), `不支援這種檔案類型：${name}。可以附的格式：${hubs.types.join(", ")}`);
  I18N.lang = "en";
});

test("a hub from before files could be sent is sent none: the user is told to start it again, in their language", () => {
  // The page's own `attach`, with what it reaches for stood in: what is put up to the hub is what `upload` is given.
  const run = (hub: unknown, list: FileLike[]) => {
    const toasts: [string, boolean][] = [], up: unknown[] = [], files: unknown[] = [];
    new Function("taken", "toast", "upload", "showFiles", "files", "unfit", "nameOf", "shown", "URL", `let fileNo = 0; ${line("const NO_FILES_YET = ")}\n${fn("attach")}; return attach;`)(
      () => rules.fileRules(hub), (text: string, bad: boolean) => toasts.push([text, bad]), (x: unknown) => up.push(x), () => {}, files, rules.unfit, rules.nameOf, rules.shown, { createObjectURL: () => "blob:x" })(list);
    return { toasts, up, files };
  };
  const shot = f("IMG_2026", "image/png");
  for (const old of [undefined, {}, { stale: true }]) assert.deepEqual(run(old, [shot, f("a.pdf")]), { toasts: [[rules.NO_FILES_YET, true]], up: [], files: [] });
  assert.deepEqual(run(undefined, []).toasts, [], "nothing chosen, nothing said");
  const now = run(said(), [shot, f("tool.exe")]);
  assert.equal(now.up.length, 1);
  assert.equal((now.up[0] as { name: string }).name, "IMG_2026.png");
  assert.equal(now.toasts.length, 1, "the one that cannot go is said, the other goes");
  // The button asks before it opens anything to choose from, and offers the hub's kinds (pictures first: a phone then offers its photos).
  assert.match(page, /function pick\(\) \{ const rules = taken\(\); if \(!rules\.able\) return toast\(NO_FILES_YET, true\); picker\.accept = accepts\(rules\.types\); picker\.click\(\); \}/);
  assert.match(page, /const accepts = \(types\) => "image\/\*," \+ types\.map\(\(t\) => "\." \+ t\)\.join\(","\);/);

  // An answer that is not about the file (an older hub read the picture as a message; a route that is not there) is not shown as it came.
  const { refusal, NOT_THIS_HUB } = rules;
  assert.equal(refusal(400, "Unexpected token '\ufffd', \"\ufffdPNG\r\n\"... is not valid JSON"), NOT_THIS_HUB);
  assert.equal(refusal(404, "unknown command"), NOT_THIS_HUB);
  assert.equal(refusal(404, "not found"), NOT_THIS_HUB);
  assert.equal(refusal(200, undefined), NOT_THIS_HUB);
  assert.equal(refusal(502, undefined), "the hub refused (502)");
  for (const own of ["file is empty", "file exceeds the 25.0 MB limit", "file content does not match .png", "uploads storage limit (2.0 GB) is full", "upload timed out",
    `file type "avif" is not allowed (supported: ${SUPPORTED_TYPES_SUMMARY})`, `file has no extension and its content is not a recognized image (supported: ${SUPPORTED_TYPES_SUMMARY})`]) {
    assert.equal(refusal(own.includes("full") ? 507 : 415, own), own);
  }
  assert.match(page, /return failed\(refusal\(x\.status, j\?\.error\)\);/);
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr(rules.NO_FILES_YET), "hub 需要重新啟動才能附檔。");
  assert.equal(I18N.tr(NOT_THIS_HUB), "hub 的版本和這個頁面不符，請重新啟動 hub。");
  assert.equal(I18N.tr("Not sent up: a.png (" + I18N.tr(NOT_THIS_HUB) + ")"), "上傳失敗：a.png（hub 的版本和這個頁面不符，請重新啟動 hub。）");
  I18N.lang = "en";
});

test("a hub that runs an older program than the one on the disk is said so under the header, and the page is painted for it", () => {
  const notices = new Function("D", "h", `${fn("notices")}; return notices();`) as (D: unknown, h: unknown) => { tag: string; attrs: Record<string, string>; text: string }[];
  const h = (tag: string, attrs: object, text: string) => ({ tag, attrs, text });
  assert.deepEqual(notices({ state: { hub: said() } }, h), []);
  assert.deepEqual(notices({ state: {} }, h), [], "an older hub says nothing of itself: that is the other notice's");
  assert.deepEqual(notices(null, h), []);
  const [note] = notices({ state: { hub: { ...said(), stale: true } } }, h);
  assert.deepEqual([note.tag, note.attrs.class, note.attrs.role], ["div", "stale", "status"]);
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr(note.text), "hub 的程式已更新，重新啟動後才會生效。");
  I18N.lang = "en";
  // It is part of the header's place: everything below is measured from there, and the header is drawn anew by itself, apart from the box in use.
  assert.match(page, /document\.getElementById\("top"\)\.replaceChildren\(top, \.\.\.reminderBanner\(\), \.\.\.notices\(\)\);/);
  assert.match(page, /JSON\.stringify\(\[D && \[D\.needs, D\.pending, pendingOpen, D\.office, stateNo, D\.settings,/, "what the hub says of itself comes with the office's state, and the page is painted when that is another");
  assert.match(page, /const top = document\.getElementById\("top"\);[\s\S]{0,80}document\.documentElement\.style\.setProperty\("--top", top\.offsetHeight \+ "px"\);/);
});

test("what is said about files has a Chinese text, also what the hub answers", () => {
  I18N.lang = "zh-TW";
  const said = [
    "Attach files", "Try again", "Remove", "Download", "Close", "Show the picture", "Drop the files here to send them along", "Wait until the files are up.",
    "Try the file that was not sent up again, or remove it.", "Attachment expired", "This file is no longer kept.",
    rules.unfit(f("a.png"), 10, hubs)!, rules.unfit(f("a.exe"), 0, hubs)!, rules.unfit(f("a.txt", "", rules.FILE_BYTES + 1), 0, hubs)!, rules.unfit(f("a.txt", "", 0), 0, hubs)!,
    rules.NO_FILES_YET, rules.NOT_THIS_HUB, "The hub's program has been updated. It takes effect once the hub is started again.",
    "Not sent up: a.png (the connection was lost)", "the connection was lost", "the hub refused (500)",
    // The hub's own words (src/hub/uploads.ts, server.ts).
    "file is empty", "file type \"exe\" is not allowed", `file type "avif" is not allowed (supported: ${SUPPORTED_TYPES_SUMMARY})`,
    `file has no extension and its content is not a recognized image (supported: ${SUPPORTED_TYPES_SUMMARY})`, "upload timed out", "file exceeds the 25.0 MB limit", "file content does not match .png", "uploads storage limit (2.0 GB) is full",
    "at most 10 attachments per message", "say what you want or attach a file",
  ];
  for (const text of said) assert.notEqual(I18N.tr(text), text, text);
  assert.equal(I18N.tr("Too large, 25.0 MB at most: film.txt"), "檔案太大（上限 25.0 MB）：film.txt");
  I18N.lang = "en";
  // And the hub still says them that way.
  const hub = file("uploads.ts");
  for (const piece of ["file is empty", "is not allowed (supported: ", "file has no extension and its content is not a recognized image (supported: ", "file exceeds the ", "file content does not match .", "uploads storage limit (", "attachments per message"]) assert.ok(hub.includes(piece), piece);
});

test("the ways to attach: a named mark beside the box, pasting, dropping; names are put on the page as they are", () => {
  assert.match(page, /h\("button", \{ class: "attach", title: "Attach files", "aria-label": "Attach files", onclick: pick \}, clip\(\)\)/);
  // The phone itself offers the camera, the photos and the files: nothing is asked of it.
  assert.match(page, /type: "file", multiple: true, hidden: true, accept: accepts\(FILE_TYPES\) \}/);
  assert.doesNotMatch(page, /capture/);
  assert.match(page, /box\.addEventListener\("paste"/);
  assert.match(page, /section\.addEventListener\("drop"/);
  assert.match(page, /withFiles\(chat\(\)\)/);
  // Sending waits for what is going up, and sends what the hub called the files.
  assert.match(page, /if \(uploading\(\)\) return toast\("Wait until the files are up\.", true\);/);
  assert.match(page, /api\("\/api\/instruct", \{ text, attachmentIds, replyTo \}\)/);
  // A file's name goes on the page as a piece of text: never read as markup, never looked up in the other language.
  assert.match(page, /const plain = \(text\) => document\.createTextNode\(text\);/);
  for (const use of ["plain(f.name)", "plain(a.name)", "plain(a.name + "]) assert.ok(page.includes(use), use);
  assert.doesNotMatch(page, /insertAdjacentHTML|outerHTML|innerHTML = /);
});
