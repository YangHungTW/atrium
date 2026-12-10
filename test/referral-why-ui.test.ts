// A pass-on card between offices says why it waits on the user this time instead of going
// straight (an office not trusted, the limits, the user's files, something from outside), and
// what can be done: tick an office that could be trusted, or read the matter's hand-offs.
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

const TRUST = { perThread: 6, perHour: 10, custom: false, offices: [
  { id: "a1", name: "atrium", kind: "team", trustable: true, trusted: true },
  { id: "y1", name: "yxr-nas", kind: "team", trustable: true, trusted: false },
  { id: "m1", name: "信箱", kind: "post", trustable: false, trusted: false, why: "post" },
] };
// Today at 15:20, whatever day the tests run: the page says a time from today as hours and minutes only.
const TODAY = new Date();
const UNTIL = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate(), 15, 20).getTime();

/** need() as the page runs it, with h() making plain nodes, and where its buttons lead recorded. */
function card(n: object) {
  const went: unknown[] = [];
  const out = new Function("n", "went", "TRUST", `
    const D = { trust: TRUST, state: { employees: [], plans: [] } };
    let inside = null, handoffFor = null, handoffThread = null;
    const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false) });
    const pill = (text, kind) => h("span", { class: "pill " + (kind || "") }, text);
    const act = () => {}, api = () => {}, clear = () => {}, ask = async () => true, many = () => false, stageLine = () => null, waitingPerson = () => null;
    const field = (k, el) => el, grows = (el) => el, typed = () => "", sendButton = () => h("button", {}, "Send"), openTerminal = () => {}, replyQuestion = () => {};
    const toSettings = () => went.push("settings"), toHandoffs = () => went.push(["handoffs", handoffThread]);
    const setTimeout = () => {};
    ${page.match(/^const clock = .*$/m)![0]}
    ${constant("KIND")}
    ${constant("HINT")}
    ${constant("NO_WORDS")}
    ${constant("TRUST_WHY")}
    ${fn("whyText")}
    ${fn("waitsWhy")}
    ${fn("toMatter")}
    ${fn("toTrust")}
    ${fn("need")}
    return need(n);`)(n, went, TRUST);
  const note = all(out).find((x) => x.attrs.class === "note warn waits-why");
  const button = (text: string) => all(out).find((x) => x.tag === "button" && textOf(x) === text);
  return { out, went, note, button };
}
const referral = (why?: object, more: object = {}) => ({ id: "referral:r1", kind: "referral", title: "Pass on to atrium: look", text: "Atrium: …\n\nlook at this", options: ["approve", "reject"], office: "pi-atrium", ...(why ? { why } : {}), ...more });

test("each reason is said on the card, above what was written, with its numbers and the office's name, in Chinese", () => {
  I18N.lang = "zh-TW";
  const cases: [object, string][] = [
    [{ code: "thread", round: 7, limit: 6 }, "這件事已經來回 7 次（上限 6 次），可能在原地打轉，所以先等你看過。"],
    [{ code: "hour", count: 10, limit: 10 }, "這兩間 office 這一小時已經互相交辦 10 次（上限每小時 10 次），所以先等你看過。"],
    [{ code: "hour", count: 10, limit: 10, until: UNTIL }, "這兩間 office 這一小時已經互相交辦 10 次（上限每小時 10 次），所以先等你看過。15:20 之後恢復直接交辦。"],
    [{ code: "untrusted", office: "yxr-nas" }, "yxr-nas 不在直接交辦的信任清單裡，所以先等你看過。"],
    [{ code: "attachments" }, "它帶了附件，要你先看過。"],
    [{ code: "outside" }, "這件事的源頭來自信件或 LINE 等外部內容（信任清單以外），要你先看過。"],
    [{ code: "no-lead" }, "對方 office 現在沒有負責人可以接，所以先等你看過。"],
    [{ code: "something-new" }, "這次要你先看過再決定。"],
  ];
  for (const [why, zh] of cases) {
    const c = card(referral(why));
    assert.ok(c.note, JSON.stringify(why));
    const [title, said] = c.note!.kids as Node[];
    assert.equal(I18N.tr(textOf(title)), "為什麼這次要你按");
    assert.equal(I18N.tr(textOf(said)), zh, JSON.stringify(why));
    // Above the text of the card, under its title.
    const kids = c.out.kids as Node[];
    assert.ok(kids.indexOf(c.note!) < kids.findIndex((k) => k.tag === "pre"), "the reason comes before what was written");
  }
  I18N.lang = "en";
});

test("an office that could be trusted is one press from its tick; a post gets no button, and says why it never can be", async () => {
  const team = card(referral({ code: "untrusted", office: "yxr-nas" }, { thread: "t9" }));
  const tick = team.button("Tick it in the settings");
  assert.ok(tick);
  tick!.attrs.onclick();
  assert.deepEqual(team.went, ["settings"]);
  assert.match(fn("toTrust"), /getElementById\("trust"\)\?\.scrollIntoView/);
  assert.match(fn("trustList"), /h\("h3", \{ style: "margin-top:16px", id: "trust" \}, "Direct hand-offs between offices"\)/);

  const post = card(referral({ code: "untrusted", office: "信箱" }));
  assert.equal(post.button("Tick it in the settings"), undefined);
  assert.match(textOf(post.note), /A post reads mail, LINE messages or web pages: .*To give one of its requests to a team, approve its card\./);
  // Already trusted by now, or not an office the page knows: nothing to tick.
  assert.equal(card(referral({ code: "untrusted", office: "atrium" })).button("Tick it in the settings"), undefined);
  assert.equal(card(referral({ code: "untrusted", office: "gone" })).button("Tick it in the settings"), undefined);
  assert.equal(card(referral({ code: "thread", round: 7, limit: 6 })).button("Tick it in the settings"), undefined);
});

test("the matter's hand-offs are one press away, shown alone", () => {
  const c = card(referral({ code: "thread", round: 7, limit: 6 }, { thread: "t9" }));
  c.button("See this matter's hand-offs")!.attrs.onclick();
  assert.deepEqual(c.went, [["handoffs", "t9"]]);
  // One kept from before the matters were known has no thread: no button.
  assert.equal(card(referral({ code: "attachments" })).button("See this matter's hand-offs"), undefined);
  // The hub gives the card its matter.
  assert.match(file("../hub/needs.ts"), /\.\.\.\(r\.thread \? \{ thread: r\.thread \} : \{\}\)/);
});

test("a card without a reason is as it was; the buttons and the box are the same with one", () => {
  const plain = card(referral());
  assert.equal(plain.note, undefined);
  assert.ok(!all(plain.out).some((x) => /waits-why/.test(x.attrs.class ?? "")));
  const why = card(referral({ code: "attachments" }, { thread: "t1" }));
  const answers = (c: ReturnType<typeof card>) => all(c.out).filter((x) => x.tag === "button" && !c.note?.kids.flat().includes(x) && !all(c.note).includes(x)).map(textOf);
  assert.deepEqual(answers(why), answers(plain));
  assert.deepEqual(answers(plain), ["Approve", "Reject", "Dismiss", "Send"]);
  const hint = (c: ReturnType<typeof card>) => all(c.out).find((x) => x.tag === "textarea")?.attrs.placeholder;
  assert.equal(hint(why), "or say why not (it is not passed on)");
  assert.equal(hint(plain), hint(why));
  // Only a pass-on card has it: a plan's card with a why of any sort is left alone.
  assert.equal(card({ ...referral({ code: "attachments" }), kind: "plan", id: "plan:p1" }).note, undefined);
});

test("on a phone: the reason wraps and its buttons are 40px", () => {
  const css = (sel: string) => page.match(new RegExp(`^${sel.replace(/[.]/g, "\\.")} \\{([^}]*)\\}`, "m"))?.[1] ?? assert.fail(sel);
  assert.match(page, /^\.note \{[^}]*overflow-wrap: anywhere;/m);
  assert.match(css(".waits-why .row"), /flex-wrap: wrap/);
  assert.match(css(".waits-why button"), /min-height: 40px/);
  assert.doesNotMatch(page, /\.waits-why[^{]*\{[^}]*(display: none|white-space: nowrap)/);
});

test("every new text is said in Chinese", () => {
  I18N.lang = "zh-TW";
  for (const t of ["Why this waits for you", "Tick it in the settings", "See this matter's hand-offs"]) assert.notEqual(I18N.tr(t), t, t);
  assert.equal(I18N.tr("Tick it in the settings"), "到設定勾選");
  assert.equal(I18N.tr("See this matter's hand-offs"), "看這件事的交辦紀錄");
  I18N.lang = "en";
});
