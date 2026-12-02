// A row of what is done by the clock: the words have a line of their own, as wide as the row.
// There is no browser here, so the page is read as it is served: what the row is made of, and the rules it is laid out by.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const page = readFileSync(fileURLToPath(new URL("../src/hub/office.html", import.meta.url)), "utf8");
const rule = (selector: string) => page.match(new RegExp(`^${selector.replace(/[.#>+*]/g, "\\$&")} \\{([^}]*)\\}`, "m"))?.[1] ?? "";

/** A stand-in for the page's `h`: what was asked for, as a tree. */
type Node = { tag: string; attrs: Record<string, unknown>; kids: (Node | string)[] };
const h = (tag: string, attrs: Record<string, unknown> | null, ...kids: unknown[]): Node => ({ tag, attrs: attrs ?? {}, kids: kids.flat(Infinity).filter((k) => k != null && k !== false) as (Node | string)[] });
const source = page.match(/^function routineRow\(r, where\) \{[\s\S]*?^\}$/m)?.[0] ?? "";
const routineRow = new Function("h", "toggle", "act", "api", "tr", `${source}; return routineRow;`)(
  h, (on: boolean, _set: unknown, text: string) => h("button", { class: "small" + (on ? " on" : "") }, text), () => {}, () => {}, (s: string) => s,
) as (r: object, where: boolean) => Node;
const classes = (n: Node) => String(n.attrs.class ?? "").split(" ");
const all = (n: Node): Node[] => [n, ...n.kids.flatMap((k) => (typeof k === "string" ? [] : all(k)))];
const text = (n: Node): string => n.kids.map((k) => (typeof k === "string" ? k : text(k))).join("");

const LONG = "看 LINE 從上次確認之後的新訊息，整理我需要注意的。通話不用理會。沒有需要我注意的就安靜結束。";
const row = routineRow({ id: "r1", enabled: true, name: "LINE", when: "every 30m 09:00-22:00", text: LONG, office: "Main" }, true);

test("a routine's row is of its own kind, and its words are not in the row of the name's box", () => {
  assert.deepEqual(classes(row), ["routine"], "not the row that does not break, which other lists still use");
  assert.equal(row.kids.length, 2);
  const [head, what] = row.kids as Node[];
  assert.ok(classes(head).includes("row"), "the switch, the name, the times and the buttons: a row that may break");
  assert.ok(classes(what).includes("what"));
  assert.equal(text(what), "Main: " + LONG);
  // In the head: everything but the words.
  assert.equal(all(head).filter((n) => n.tag === "input").length, 1);
  assert.equal(all(what).filter((n) => n.tag === "input" || n.tag === "button").length, 0);
  assert.ok(!text(head).includes(LONG));
  const name = all(head).find((n) => n.tag === "input")!;
  assert.ok(classes(name).includes("name"));
  assert.equal(name.attrs["data-k"], "routine-name-r1", "what is being typed into it survives a repaint, as before");
  assert.equal(name.attrs.value, "LINE");
  assert.equal(name.attrs.style, undefined, "its width is the rule's, not written on it");
  const when = all(head).find((n) => classes(n).includes("when"))!;
  assert.equal(text(when), "every 30m 09:00-22:00");
  const acts = all(head).find((n) => classes(n).includes("acts"))!;
  assert.deepEqual(acts.kids.map((k) => text(k as Node)), ["Run now", "Drop"]);
  assert.deepEqual(all(head).filter((n) => n.tag === "button").map((b) => text(b)), ["on", "Run now", "Drop"], "the switch first");
  assert.equal(text(routineRow({ id: "r2", enabled: false, when: "09:00", text: "x", office: "Main" }, false).kids[1] as Node), "x", "inside an office its name is not said again");
});

test("the rules: the name's box may get narrow, times and buttons stay on one line, the words take the width", () => {
  const name = rule(".routine .name");
  assert.match(name, /min-width: 0/, "without it a box of twenty letters is the least it will be: 197px of a row of 332px");
  assert.match(name, /flex: 0 1 90px; width: 90px/);
  assert.match(rule(".routine .when, .routine .acts, .routine button"), /white-space: nowrap/);
  assert.match(rule(".routine .acts"), /display: flex;[^}]*flex: none/, "the two buttons stay together");
  assert.match(rule(".routine .what"), /overflow-wrap: anywhere/);
  const box = rule(".routine");
  assert.doesNotMatch(box, /display:\s*flex/, "the head and the words stand one above the other");
  assert.match(box, /border-top: 1px solid var\(--line\)/);
  // The row the head is: it breaks, and what is in it may shrink.
  assert.match(rule(".row"), /display: flex;[^}]*flex-wrap: wrap/);
  assert.match(rule(".row > *"), /min-width: 0/);
});

test("the other rows of the old kind are as they were, and the boxes of a new routine may get narrow too", () => {
  assert.equal(rule(".line"), " display: flex; gap: 8px; align-items: baseline; padding: 6px 0; border-top: 1px solid var(--line); min-width: 0; ");
  assert.equal(rule(".line:first-of-type"), " border-top: 0; ");
  for (const key of ["routine-name", "here-name"]) assert.match(page, new RegExp(`field\\("${key}", h\\("input", \\{ style: "flex:0 1 90px;min-width:0"`));
  for (const key of ["routine-at", "here-at"]) assert.match(page, new RegExp(`field\\("${key}", h\\("input", \\{ style: "flex:0 1 190px;min-width:0"`));
  // Both places that list routines draw them with the one row.
  assert.equal(page.match(/\.map\(\(r\) => routineRow\(r, /g)?.length, 2);
});

test("a table in an answer is in a box of its own that scrolls sideways, so a wide one stays inside its bubble", () => {
  assert.match(page, /root\.append\(h\("div", \{ class: "tablewrap" \}, table\)\)/);
  assert.match(rule(".md .tablewrap"), /overflow-x: auto/);
  assert.match(rule(".msg .bubble"), /min-width: 0; max-width: 100%/);
});
