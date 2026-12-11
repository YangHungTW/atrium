// The settings' "Direct hand-offs between offices": which offices' leads give work to each other
// without a card for the user. Only a project's team can be ticked; one that cannot says why and
// what to do under it, as words on the screen (on a phone too), not in a tooltip.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const fn = (name: string) => page.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}$`, "m"))?.[0] ?? assert.fail(`${name} is in the page`);
const constant = (name: string) => page.match(new RegExp(`^const ${name} = (?:\\{\\n[\\s\\S]*?^\\};|.*;)$`, "m"))?.[0] ?? assert.fail(`${name} is in the page`);
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

type Node = { tag: string; attrs: Record<string, any>; kids: any[] };
const textOf = (n: any): string => (n == null || n === false ? "" : typeof n === "string" ? n : Array.isArray(n) ? n.map(textOf).join("") : textOf(n.kids));
const all = (n: any, out: Node[] = []): Node[] => {
  if (Array.isArray(n)) n.forEach((x) => all(x, out));
  else if (n && typeof n === "object") { out.push(n); all(n.kids, out); }
  return out;
};

/** The user's offices as they are: three teams, the assistant's office of posts with its three posts, and Main. */
const OFFICES = [
  { id: "main", name: "Main", kind: "office", trustable: false, trusted: false, why: "office" },
  { id: "a1", name: "atrium", kind: "team", trustable: true, trusted: true },
  { id: "p1", name: "pi-atrium", kind: "team", trustable: true, trusted: true },
  { id: "y1", name: "yxr-nas", kind: "team", trustable: true, trusted: false },
  { id: "g1", name: "助理", kind: "group", trustable: false, trusted: false, why: "group" },
  { id: "m1", name: "信箱", kind: "post", trustable: false, trusted: false, why: "post" },
  { id: "l1", name: "LINE", kind: "post", trustable: false, trusted: false, why: "post" },
  { id: "k1", name: "市場", kind: "post", trustable: false, trusted: false, why: "post" },
];

/** trustList() as the page runs it, with h() making plain nodes and every API call recorded. */
function shown(trust: object, remote = false) {
  const sent: unknown[] = [];
  const out = new Function("D", "sent", `
    const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false) });
    const api = async (path, body) => { sent.push([path, body]); return {}; };
    const act = (fn) => fn();
    ${constant("TRUST_WHY")}
    ${constant("TRUST_KIND")}
    ${fn("trustList")}
    return trustList();`)({ trust, login: { remote } }, sent);
  const boxes = all(out).filter((n) => n.tag === "input" && n.attrs.type === "checkbox");
  const box = (id: string) => all(out).find((n) => n.attrs["data-trust"] === id)!.kids.find((k: any) => k.tag === "input") as Node;
  const why = (id: string) => all(out).find((n) => n.attrs.id === "trust-why-" + id);
  return { out, sent, boxes, box, why, text: textOf(out) };
}

test("by default atrium and pi-atrium are ticked and yxr-nas is not; the posts, the office of posts and Main cannot be ticked, with why and what to do under each", () => {
  const s = shown({ custom: false, perThread: 6, perHour: 10, offices: OFFICES });
  assert.equal(s.boxes.length, 8);
  assert.deepEqual(OFFICES.map((o) => [o.name, Boolean(s.box(o.id).attrs.checked), Boolean(s.box(o.id).attrs.disabled)]), [
    ["Main", false, true], ["atrium", true, false], ["pi-atrium", true, false], ["yxr-nas", false, false],
    ["助理", false, true], ["信箱", false, true], ["LINE", false, true], ["市場", false, true],
  ]);
  for (const o of OFFICES) {
    const why = s.why(o.id);
    if (o.trustable) { assert.equal(why, undefined, o.name); continue; }
    // A line of its own under the box, that the box points to: not a title.
    assert.ok(why, o.name);
    assert.equal(why.tag, "div");
    assert.match(why.attrs.class, /\btrust-why\b/);
    assert.equal(s.box(o.id).attrs["aria-describedby"], "trust-why-" + o.id);
    assert.equal(s.box(o.id).attrs.title, undefined);
  }
  assert.match(textOf(s.why("m1")), /^A post reads mail, LINE messages or web pages: .*To give one of its requests to a team, approve its card\.$/);
  assert.match(textOf(s.why("g1")), /^An office of posts does no work itself\./);
  // Why, then what to do on a line of its own.
  assert.deepEqual(s.why("main")!.kids.map(textOf), ["This office is no project's team, so it does not write code.", "Give it its projects in Offices above first; then it can be ticked."]);
  assert.equal(s.why("main")!.kids[1].attrs.class, "todo");
  // The limits are the hub's numbers; nothing to go back to while the default is in use.
  assert.match(s.text, /at most 6 times, and at most 10 hand-offs an hour/);
  assert.ok(!s.text.includes("Back to the default"));
  // Placed in the settings, after the offices.
  assert.match(fn("settings"), /D\.office\.offices\.map\(officeSetup\),\n\n\s*trustList\(\),/);
});

test("unticking sends officeTrust without that office; ticking adds it; back to the default sends null", async () => {
  const s = shown({ custom: false, perThread: 6, perHour: 10, offices: OFFICES });
  await s.box("p1").attrs.onchange({ target: { checked: false } });
  await s.box("y1").attrs.onchange({ target: { checked: true } });
  assert.deepEqual(s.sent, [["/api/settings", { officeTrust: ["a1"] }], ["/api/settings", { officeTrust: ["a1", "p1", "y1"] }]]);

  const custom = shown({ custom: true, perThread: 6, perHour: 10, offices: OFFICES.map((o) => (o.id === "p1" ? { ...o, trusted: false } : o)) });
  const back = all(custom.out).find((n) => n.tag === "button" && textOf(n) === "Back to the default")!;
  await back.attrs.onclick();
  assert.deepEqual(custom.sent, [["/api/settings", { officeTrust: null }]]);
  assert.match(custom.text, /Tick at least two/, "one office ticked trusts nobody: said so");
});

test("signed in from another computer, the list is the same as here: a new tick is offered, and taking one away works", async () => {
  const s = shown({ custom: false, perThread: 6, perHour: 10, offices: OFFICES }, true);
  assert.ok(!s.box("y1").attrs.disabled);
  assert.equal(s.box("y1").attrs["aria-describedby"], null);
  assert.ok(!all(s.out).some((n) => n.attrs.id === "trust-away"));
  await s.box("y1").attrs.onchange({ target: { checked: true } });
  await s.box("a1").attrs.onchange({ target: { checked: false } });
  assert.deepEqual(s.sent, [["/api/settings", { officeTrust: ["a1", "p1", "y1"] }], ["/api/settings", { officeTrust: ["p1"] }]]);
});

test("on a phone: each line is at least 40px high and the reasons wrap; nothing hides them", () => {
  const css = (sel: string) => page.match(new RegExp(`^${sel.replace(/\./g, "\\.")} \\{([^}]*)\\}`, "m"))?.[1] ?? assert.fail(sel);
  assert.match(css(".trust"), /min-height: 40px/);
  assert.match(css(".trust"), /flex-wrap: wrap/);
  assert.match(css(".trust-why"), /overflow-wrap: anywhere/);
  assert.match(css(".trust-why .todo"), /display: block/);
  assert.doesNotMatch(page, /\.trust[^{]*\{[^}]*display: none/);
  // The page keeps what the hub says of trust, and repaints when it changes.
  assert.match(page, /trust: settings\.trust \|\| null/);
  assert.match(page, /D\.settings, D\.trust, D\.platforms/);
});

test("every new text is said in Chinese, the limits with the hub's numbers", () => {
  I18N.lang = "zh-TW";
  const s = shown({ custom: true, perThread: 6, perHour: 10, offices: OFFICES }, true);
  const texts = new Set<string>();
  for (const n of all(s.out)) for (const k of n.kids) if (typeof k === "string" && k.trim() && !OFFICES.some((o) => o.name === k)) texts.add(k);
  for (const t of texts) assert.notEqual(I18N.tr(t), t, t);
  assert.match(I18N.tr([...texts].find((t) => t.startsWith("The leads"))!), /最多來回 6 次、每小時最多交辦 10 次/);
  assert.equal(I18N.tr("offices are trusted only on the computer the office runs on"), "新增信任的 office 只能在跑 Atrium 的那台電腦上操作");
  I18N.lang = "en";
});
