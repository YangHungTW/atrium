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
const { settle, listen } = new Function(`const does = new WeakMap(); ${["hear", "listen", "lineTo", "alike", "settle"].map(fn).join("\n")}; return { settle, listen };`)() as {
  settle(host: El, page: El, field: El | null, twin: El | null | undefined): boolean;
  listen(el: El, on: Record<string, (e: { type: string }) => void>): void;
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
  assert.match(page, /const stays = settle\(document\.getElementById\("app"\), page, twin \? active : null, twin\);/);
  assert.match(page, /const clear = \(key\) => \{ drafts\.delete\(key\); cleared\.add\(key\); \};/);
  // The focus and the cursor are only put back when the field could not stay.
  assert.match(page, /if \(key && !stays\) \{/);
});
