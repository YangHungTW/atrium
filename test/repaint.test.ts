// The office page repaints when the office changes. The field that is being written in is not
// taken off the page for it: it would lose the cursor and the word being composed (Chinese
// input). The rule is the page's own; it is taken out of the page as it is served and run on
// a small stand-in for the browser's elements.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const page = readFileSync(fileURLToPath(new URL("../src/hub/office.html", import.meta.url)), "utf8");
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}$`, "m"))?.[0] ?? assert.fail(`${name} is in the page`);
type Item = { key: string; v: string; make(): El; fresh?: string | null };
const { settle, listen, mend, flag } = new Function("h", "pill", `const does = new WeakMap(); ${["hear", "listen", "lineTo", "alike", "settle", "knit", "mend", "flag"].map(fn).join("\n")}; return { settle, listen, mend, flag };`)(
  (tag: string, attrs: Record<string, string>, ...kids: El[]) => new El(tag, attrs, ...kids), (text: string) => new El("span", { class: "pill", text }),
) as {
  settle(host: El, page: El, field: El | null, twin: El | null | undefined, more?: [El, El][]): boolean;
  listen(el: El, on: Record<string, (e: { type: string }) => void>): void;
  mend(el: El, items: Item[], kept?: Map<string, El> | null, mark?: (node: El, item: Item) => void, gone?: (node: El) => void): Map<string, El>;
  flag(el: El, id: string | null): boolean;
};

/** As much of an element as the rule uses. */
class El {
  parentNode: El | null = null;
  childNodes: El[] = [];
  value = "";
  #attrs = new Map<string, string>();
  #heard = new Map<string, Set<(this: El, e: { type: string }) => void>>();
  tagName: string;
  constructor(tag: string, attrs: Record<string, string> = {}, ...kids: El[]) {
    this.tagName = tag.toUpperCase();
    for (const [k, v] of Object.entries(attrs)) this.#attrs.set(k, v);
    this.#put(this.childNodes.length, kids);
  }
  #put(at: number, kids: El[]) { for (const k of kids) k.remove(); this.childNodes.splice(at, 0, ...kids); for (const k of kids) k.parentNode = this; }
  remove() { const p = this.parentNode; if (p) p.childNodes.splice(p.childNodes.indexOf(this), 1); this.parentNode = null; }
  before(...kids: El[]) { const p = this.parentNode!; for (const k of kids) k.remove(); p.#put(p.childNodes.indexOf(this), kids); }
  after(...kids: El[]) { const p = this.parentNode!; for (const k of kids) k.remove(); p.#put(p.childNodes.indexOf(this) + 1, kids); }
  replaceChildren(...kids: El[]) { for (const c of [...this.childNodes]) c.remove(); this.#put(0, kids); }
  getAttributeNames() { return [...this.#attrs.keys()]; }
  hasAttribute(n: string) { return this.#attrs.has(n); }
  getAttribute(n: string) { return this.#attrs.get(n) ?? null; }
  setAttribute(n: string, v: string) { this.#attrs.set(n, v); }
  removeAttribute(n: string) { this.#attrs.delete(n); }
  addEventListener(type: string, f: (this: El, e: { type: string }) => void) { if (!this.#heard.has(type)) this.#heard.set(type, new Set()); this.#heard.get(type)!.add(f); }
  happen(type: string) { for (const f of this.#heard.get(type) ?? []) f.call(this, { type }); }
  get shape(): string { return this.tagName.toLowerCase() + (this.getAttribute("id") ? "#" + this.getAttribute("id") : "") + (this.childNodes.length ? "(" + this.childNodes.map((c) => c.shape).join(" ") + ")" : ""); }
}
const el = (tag: string, attrs?: Record<string, string>, ...kids: El[]) => new El(tag, attrs, ...kids);

/** The office as drawn: a conversation with the box to write in, and what waits on the user beside it. */
function drawing(waiting: string[], said: string[], on: Record<string, (e: { type: string }) => void> = {}) {
  const field = el("textarea", { "data-k": "tell", rows: "2", placeholder: `Tell the desk (${said.length} said)` });
  listen(field, on);
  const chat = el("section", { id: "chat", class: said.length ? "card busy" : "card" }, el("div", { id: "thread" }, ...said.map((s) => el("p", { id: s }))), el("div", { class: "composer" }, field, el("button", { id: "send" })), el("small"));
  const root = el("div", {}, ...waiting.map((w) => el("section", { id: w })), el("div", { class: "page" }, chat, el("aside", { id: "work" })));
  return { root, field, chat };
}

test("a repaint leaves the field that is written in where it is, and draws the rest anew", () => {
  const host = el("main"), keys: string[] = [];
  const old = drawing([], ["a"], { keydown: () => keys.push("old") });
  host.replaceChildren(old.root);
  old.field.value = "half a sent";
  old.field.setAttribute("style", "height: 120px"); // as high as its text: set by the page
  const thread = old.chat.childNodes[0], send = old.chat.childNodes[1].childNodes[1];

  const next = drawing(["need-1", "need-2"], ["a", "b"], { keydown: () => keys.push("new") });
  assert.equal(settle(host, next.root, old.field, next.field), true);

  // The same element, with what was typed and its own height.
  const field = host.childNodes[0].childNodes[2].childNodes[0].childNodes[1].childNodes[0];
  assert.equal(field, old.field);
  assert.equal(field.value, "half a sent");
  assert.equal(field.getAttribute("style"), "height: 120px");
  // Everything beside it is the new drawing, in its order.
  assert.equal(host.shape, "main(div(section#need-1 section#need-2 div(section#chat(div#thread(p#a p#b) div(textarea button#send) small) aside#work)))");
  assert.notEqual(old.chat.childNodes[0], thread);
  assert.notEqual(old.chat.childNodes[1].childNodes[1], send);
  assert.equal(thread.parentNode, null);
  // What stayed looks and acts like the new: its attributes, and what a key does.
  assert.equal(field.getAttribute("placeholder"), "Tell the desk (2 said)");
  assert.equal(old.chat.getAttribute("class"), "card busy");
  field.happen("keydown");
  assert.deepEqual(keys, ["new"]);
});

test("over many repaints it stays the same field, and attributes that are gone are taken off", () => {
  const host = el("main"), first = drawing([], ["a"]);
  host.replaceChildren(first.root);
  first.field.value = "typed";
  for (let i = 0; i < 5; i++) { const next = drawing(Array.from({ length: i }, (_, k) => "need-" + k), i % 2 ? ["a"] : []); assert.equal(settle(host, next.root, first.field, next.field), true); }
  assert.equal(first.field.parentNode?.parentNode, first.chat);
  assert.equal(first.field.value, "typed");
  assert.equal(first.chat.getAttribute("class"), "card");
  const bare = drawing([], []);
  bare.chat.removeAttribute("class");
  settle(host, bare.root, first.field, bare.field);
  assert.equal(first.chat.hasAttribute("class"), false);
  assert.equal(host.childNodes.length, 1);
});

test("without a field in use, or when the new drawing has it in another kind of place, the whole drawing is exchanged", () => {
  const host = el("main"), old = drawing([], ["a"]);
  host.replaceChildren(old.root);
  const next = drawing(["need-1"], ["a"]);
  assert.equal(settle(host, next.root, null, null), false);
  assert.equal(host.childNodes[0], next.root);
  assert.equal(old.root.parentNode, null);

  // The field is gone from the new drawing.
  const gone = el("div", {}, el("p"));
  assert.equal(settle(host, gone, next.field, undefined), false);
  assert.equal(host.childNodes[0], gone);

  // The same field, but one level deeper, and inside something else.
  const a = drawing([], []), deeper = el("textarea", { "data-k": "tell" }), b = el("div", {}, el("div", {}, el("section", {}, el("div", {}, el("p", {}, deeper)))));
  host.replaceChildren(a.root);
  assert.equal(settle(host, b, a.field, deeper), false);
  assert.equal(host.childNodes[0], b);
  const c = drawing([], []), other = el("textarea", { "data-k": "tell" }), d = el("div", {}, el("div", {}, el("form", {}, el("div", {}, other))));
  host.replaceChildren(c.root);
  assert.equal(settle(host, d, c.field, other), false);
  assert.equal(host.childNodes[0], d);
});

test("the page repaints through this, and a field that was just sent is a new one", () => {
  assert.match(page, /const twin = key && !cleared\.has\(key\) \?/);
  assert.match(page, /const stays = settle\(document\.getElementById\("app"\), page, twin \? active : null, twin, thread && next \? \[\[thread, next\], /);
  assert.match(page, /const clear = \(key\) => \{\n  drafts\.delete\(key\); cleared\.add\(key\);/);
  // And what was sent is gone from its box at once: it does not wait for the page to be drawn, so it cannot be sent twice.
  assert.match(page, /if \(el\.dataset\.k === key && el\.value\) \{ el\.value = ""; if \(el\.dataset\.grow !== undefined\) grow\(el\); \}/);
  // The focus and the cursor are only put back when the field could not stay.
  assert.match(page, /if \(key && !stays\) \{/);
});

// ---- the conversation stays the element it is, and is mended piece by piece ------------------
test("the conversation stays on the page with the field, or without one; beside both stands the new drawing", () => {
  const host = el("main"), old = drawing(["need-0"], ["a", "b"]);
  host.replaceChildren(old.root);
  const thread = old.chat.childNodes[0], pieces = [...thread.childNodes], heard: string[] = [];
  old.field.value = "half";
  const next = drawing(["need-1", "need-2"], ["x"]), twin = next.chat.childNodes[0];
  twin.setAttribute("class", "thread wide");
  listen(twin, { scroll: () => heard.push("new") });
  assert.equal(settle(host, next.root, old.field, next.field, [[thread, twin]]), true);
  assert.equal(old.chat.childNodes[0], thread, "the same element: it keeps how far it was scrolled");
  assert.deepEqual(thread.childNodes, pieces, "what is in it is its own: mended afterwards, not exchanged here");
  assert.equal(thread.getAttribute("class"), "thread wide");
  thread.happen("scroll");
  assert.deepEqual(heard, ["new"]);
  assert.equal(old.field.value, "half");
  assert.equal(host.shape, "main(div(section#need-1 section#need-2 div(section#chat(div#thread(p#a p#b) div(textarea button#send) small) aside#work)))");
  assert.equal(twin.parentNode, next.chat, "its stand-in is left behind with the drawing it came in");

  // No field in use: the conversation alone stays.
  const third = drawing([], ["y"]), twin3 = third.chat.childNodes[0];
  assert.equal(settle(host, third.root, null, null, [[thread, twin3]]), false, "no field stayed");
  assert.equal(old.chat.childNodes[0], thread);
  assert.notEqual(old.chat.childNodes[1].childNodes[0], old.field, "the box is the new one");
  assert.equal(host.childNodes[0], old.root, "the page around it was not exchanged");
  assert.equal(host.shape, "main(div(div(section#chat(div#thread(p#a p#b) div(textarea button#send) small) aside#work)))");

  // The new drawing has no conversation, or has it in another kind of place: all is exchanged.
  const bare = el("div", {}, el("p"));
  assert.equal(settle(host, bare, null, null, []), false);
  assert.equal(host.childNodes[0], bare);
  const a = drawing([], ["a"]), moved = el("div", { id: "thread" }), b = el("div", {}, el("section", {}, moved));
  host.replaceChildren(a.root);
  settle(host, b, null, null, [[a.chat.childNodes[0], moved]]);
  assert.equal(host.childNodes[0], b);
});

const piece = (key: string, v = "1", made: string[] = []): Item => ({ key, v, make: () => { made.push(key); return el("div", { class: "msg" }, el("div", { class: "who" }, el("span", { text: key })), el("div", { class: "bubble", text: key + v })); } });
const keys = (thread: El) => thread.childNodes.map((c) => c.getAttribute("data-key") + "@" + c.getAttribute("data-v"));

test("mending the conversation: a piece that has not changed stays the element it is, in its place", () => {
  const thread = el("div", { id: "thread" }), made: string[] = [];
  let kept = mend(thread, ["q:1", "a:1", "q:2", "a:2"].map((k) => piece(k, "1", made)));
  assert.deepEqual(keys(thread), ["q:1@1", "a:1@1", "q:2@1", "a:2@1"]);
  assert.deepEqual(made, ["q:1", "a:1", "q:2", "a:2"]);
  const [q1, a1, q2, a2] = thread.childNodes;

  // Nothing new: nothing is made, nothing is moved.
  made.length = 0;
  kept = mend(thread, ["q:1", "a:1", "q:2", "a:2"].map((k) => piece(k, "1", made)), kept);
  assert.deepEqual(made, []);
  assert.deepEqual(thread.childNodes, [q1, a1, q2, a2]);

  // An answer changes, a request comes at the end, a piece goes in between the old ones: only those are made.
  const gone: El[] = [];
  kept = mend(thread, [piece("q:1", "1", made), piece("a:1", "2", made), piece("p:9", "1", made), piece("q:2", "1", made), piece("a:2", "1", made), piece("q:3", "1", made)], kept, undefined, (n) => gone.push(n));
  assert.deepEqual(made, ["a:1", "p:9", "q:3"]);
  assert.deepEqual(keys(thread), ["q:1@1", "a:1@2", "p:9@1", "q:2@1", "a:2@1", "q:3@1"]);
  assert.equal(thread.childNodes[0], q1);
  assert.notEqual(thread.childNodes[1], a1);
  assert.equal(thread.childNodes[3], q2);
  assert.equal(thread.childNodes[4], a2);
  assert.deepEqual(gone, [a1], "the one that was replaced is told to be gone, and is off the page");
  assert.equal(a1.parentNode, null);

  // The oldest go out of what is drawn, an answer moves to its later time: no piece twice, none left over.
  made.length = 0; gone.length = 0;
  const p9 = thread.childNodes[2];
  kept = mend(thread, [piece("q:2", "1", made), piece("p:9", "1", made), piece("q:3", "1", made), piece("a:2", "1", made), piece("q:3", "1", made)], kept, undefined, (n) => gone.push(n));
  assert.deepEqual(made, []);
  assert.deepEqual(keys(thread), ["q:2@1", "p:9@1", "q:3@1", "a:2@1"], "said twice is drawn once");
  assert.equal(thread.childNodes[0], q2);
  assert.equal(thread.childNodes[1], p9);
  assert.equal(thread.childNodes[3], a2);
  assert.equal(gone.length, 2);
  assert.deepEqual([...kept.keys()], ["q:2", "p:9", "q:3", "a:2"]);

  // What is on the page and is no piece (left from another drawing) is taken off.
  thread.childNodes[0].before(el("p", { id: "stray" }));
  kept = mend(thread, [piece("q:2", "1", made)], kept);
  assert.deepEqual(keys(thread), ["q:2@1"]);
  assert.equal(thread.childNodes[0], q2);
});

test("a conversation that had to be a new element gets back the pieces drawn before", () => {
  const first = el("div", { id: "thread" }), made: string[] = [];
  const kept = mend(first, ["q:1", "a:1"].map((k) => piece(k, "1", made)));
  const [q1, a1] = first.childNodes;
  const second = el("div", { id: "thread" });
  made.length = 0;
  mend(second, [piece("q:1", "1", made), piece("a:1", "7", made), piece("q:2", "1", made)], kept);
  assert.deepEqual(made, ["a:1", "q:2"], "the one whose words changed is made anew, the other is the element it was");
  assert.equal(second.childNodes[0], q1);
  assert.notEqual(second.childNodes[1], a1);
  assert.deepEqual(keys(second), ["q:1@1", "a:1@7", "q:2@1"]);
  assert.deepEqual(first.childNodes, [a1], "taken out of the old one, not copied");
});

test("reading an answer changes its mark and nothing else of it", () => {
  const thread = el("div", { id: "thread" });
  const marks: string[] = [];
  const draw = (fresh: string[]) => mend(thread, ["q:1", "a:1", "a:2"].map((k) => ({ ...piece(k), fresh: fresh.includes(k.slice(2)) && k[0] === "a" ? k.slice(2) : null })), null, (node, item) => { if (item.key[0] === "a" && flag(node, item.fresh ?? null)) marks.push(item.key + (item.fresh ? "+" : "-")); });
  draw(["1", "2"]);
  const [q1, a1, a2] = thread.childNodes, bubble = a1.childNodes[1];
  assert.deepEqual(marks, ["a:1+", "a:2+"]);
  assert.equal(a1.getAttribute("class"), "msg fresh");
  assert.equal(a1.getAttribute("data-fresh"), "1");
  assert.equal(a1.childNodes[0].shape, "div(span span(span))", "the word new stands after the author");
  assert.equal(q1.getAttribute("class"), "msg");

  // Read: the mark goes, the piece and what it says are the elements they were.
  marks.length = 0;
  assert.equal(flag(a1, null), true);
  assert.equal(a1.getAttribute("class"), "msg");
  assert.equal(a1.hasAttribute("data-fresh"), false);
  assert.equal(a1.childNodes[0].shape, "div(span span(span))", "the word new keeps its place in the line (the styles hide it): the line is not laid out anew");
  assert.equal(a1.childNodes[1], bubble);
  assert.equal(flag(a1, null), false, "said again, nothing is touched");
  // Not read again (it was read on another screen by mistake, say): the word that is there is the one shown.
  const word = a1.childNodes[0].childNodes[1];
  assert.equal(flag(a1, "1"), true);
  assert.equal(a1.childNodes[0].shape, "div(span span(span))");
  assert.equal(a1.childNodes[0].childNodes[1], word);
  assert.equal(flag(a1, null), true);
  // Drawn again from what the hub says now: no piece is made, and only what differs is marked.
  draw(["2"]);
  assert.deepEqual(marks, []);
  assert.deepEqual(thread.childNodes, [q1, a1, a2]);
  draw([]);
  assert.deepEqual(marks, ["a:2-"]);
  assert.equal(a2.getAttribute("class"), "msg");
  marks.length = 0;
  draw(["1"]);
  assert.deepEqual(marks, ["a:1+"]);
  assert.equal(a1.childNodes[0].shape, "div(span span(span))");
  assert.equal(a1.childNodes[1], bubble);
});

test("the page mends the conversation that is there, and marks what was read without drawing", () => {
  assert.match(page, /const thread = document\.getElementById\("thread"\), place = chatPlace\(thread\);/);
  assert.match(page, /mendChat\(\);/);
  assert.match(page, /settleChat\(place\);\n  dodge\(\);/);
  // Its pieces are not part of the drawing: the drawing has an empty conversation, which the one on the page stands in for.
  assert.match(page, /fingers\(h\("div", \{ class: "thread", id: "thread", onscroll: scrolled \}\)\),/);
  // Reading: the marks and the counts, then the page counts as drawn for it.
  assert.match(page, /if \(calm\) \{ unmark\(ids\); paintedRead = readStamp\(\); \}/);
  assert.doesNotMatch(fn("unmark"), /scrollTop|paint\(\)|replaceChildren\(page\)|mend/);
  assert.match(fn("unmark"), /place = chatPlace\(el, true\);[\s\S]*settleChat\(place\);/, "the count and its button go from above the conversation with the last one: what is looked at is put back");
  assert.doesNotMatch(fn("settleChat"), /scrollTop = (?!el\.scrollHeight)/, "where it is scrolled to is only moved by what moved, or to the end");
  // One watcher for the conversation that is on the page.
  assert.equal(page.match(/new IntersectionObserver\(/g)?.length, 1);
  assert.match(fn("seeing"), /if \(seen && seenIn === el\) return seen;\n  seen\?\.disconnect\(\);/);
});
