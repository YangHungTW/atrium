// /app's memory and routines (src/hub/ui/duties.js): when a routine runs and how its last run
// went, in the same words as the office page; every change goes to the hub's own endpoints.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { whenZh, lastSaid, at } from "../src/hub/ui/duties.js";
import { parseWhen } from "../src/hub/routines.ts";

const file = (name: string) => readFileSync(new URL(`../src/hub/${name}`, import.meta.url), "utf8");
const OFFICE = file("office.html"), DUTIES = file("ui/duties.js"), APP = file("app.html");
const fnOf = (name: string) => { const i = OFFICE.indexOf(`\nfunction ${name}(`); assert.ok(i >= 0, name); return OFFICE.slice(i, OFFICE.indexOf("\n}\n", i) + 2); };
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
I18N.lang = "zh-TW";

test("when a routine runs, in Chinese", () => {
  const zh = (text: string) => whenZh(parseWhen(text));
  assert.equal(zh("08:00"), "每天 08:00");
  assert.equal(zh("08:30, 21:30 weekdays"), "平日 08:30、21:30");
  assert.equal(zh("10:00 weekends"), "週末 10:00");
  assert.equal(zh("09:00 mon,thu"), "每週一、四 09:00");
  assert.equal(zh("every 30m 09:00-18:00"), "每天 09:00–18:00 每 30 分鐘");
  assert.equal(zh("every 2h"), "每天 每 2 小時");
  // the examples one press fills in are ones the hub takes
  const examples = [...DUTIES.match(/const WHEN = \[(.*)\];/)![1].matchAll(/\["[^"]+", "([^"]+)"\]/g)].map((m) => m[1]);
  assert.ok(examples.length >= 3);
  for (const e of examples) assert.doesNotThrow(() => parseWhen(e), e);
});

test("each kind of last run is said as the office page says it, and all of it is in i18n.js", () => {
  const office = new Function("clock", "label", `${["spentText", "whyUndone", "signedOut", "lastSaid"].map(fnOf).join("\n")}\nreturn lastSaid;`)((ms: number) => at(ms), (id: string) => id) as (r: object) => Record<string, unknown>;
  const lasts = [
    undefined, { kind: "none" }, { kind: "running" }, { kind: "quiet", read: { line: 3, x: 0 } }, { kind: "quiet" }, { kind: "quiet_unread" }, { kind: "reported", taskId: "t1" },
    { kind: "refused", refused: { connection: "line" } }, { kind: "refused", refused: { connection: "line", noTools: true } }, { kind: "refused", refused: {} },
    ...["revoked", "expired", "missing"].flatMap((kind) => ["line", "Notion"].map((connection) => ({ kind: "logged_out", authError: { connection, kind } }))),
    { kind: "conn_error", connError: "line", undone: "壞了" }, { kind: "conn_error", undone: "壞了" }, { kind: "failed" },
    { kind: "not_given", notGiven: { kind: "no-manager" } }, { kind: "not_given", notGiven: { kind: "away", who: "Ann", status: "error" } }, { kind: "not_given", notGiven: { kind: "away", who: "Ann", status: "offline" } },
    { kind: "not_given", notGiven: { kind: "nobody" } }, { kind: "not_given", notGiven: { kind: "staffing" } },
    { kind: "spent", spent: { platform: "claude", model: "opus", until: Date.now() + 36e5 } }, { kind: "spent", spent: { platform: "claude" } },
  ];
  const plain = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== false));
  for (const last of lasts) {
    const r = { office: "LINE", last: last && { officeLabel: "助理 · LINE", ...last } }, mine = plain(lastSaid(r));
    assert.deepEqual(mine, plain(office(r)), JSON.stringify(last));
    for (const k of ["status", "why", "todo"]) if (mine[k]) assert.match(I18N.tr(String(mine[k])), /[一-鿿]/, String(mine[k]));
  }
});

test("what the hub says of a time or a memory it cannot take is said in Chinese", () => {
  for (const wrong of ["soon", "", "08:00 every 30m", "08:00 09:00-10:00", "every 1m"]) {
    let said = "";
    try { parseWhen(wrong); } catch (e) { said = (e as Error).message; }
    assert.ok(said, wrong);
    assert.match(I18N.tr(said), /[一-鿿]/, said);
    assert.doesNotMatch(I18N.tr(said), /write when/, said);
  }
  assert.equal(I18N.tr("a memory holds at most 12000 characters; this is 12001"), "一份記憶最多 12000 字，現在有 12001 字");
});

test("/app has the memory and the routines: saved to the hub, never over what an agent wrote meanwhile, dropping asked in place", () => {
  for (const api of ["/api/memory", "/api/routines", "/api/routines/run", "/api/routines/remove"]) assert.ok(DUTIES.includes(`"${api}"`), api);
  // the memory is read again before it is saved, and what changed since is shown instead of written over
  assert.match(DUTIES, /await fetch\("\/api\/memory"\)[\s\S]{0,500}there !== \(over \? f\.clash : started\)[\s\S]{0,160}return render\(\)/);
  assert.match(DUTIES, /confirmIn\(f, "drop", /);
  assert.doesNotMatch(DUTIES + file("ui/focus.js"), /innerHTML|insertAdjacentHTML|\bconfirm\(/);
  assert.match(APP, /out\.push\(\.\.\.W\.groups\(row, grp\)\)/);
  assert.match(APP, /routines: "\/api\/routines"/);
  // the limits it shows are the hub's
  assert.match(DUTIES, /MEMORY_MAX = 12_000, TEXT_MAX = 2000, NAME_MAX = 20/);
  const hub = file("hub.ts");
  assert.match(hub, /const MEMORY_MAX = 12_000;/);
  assert.match(hub, /next\.text = [^\n]*slice\(0, 2000\)/);
  assert.match(hub, /next\.name = [^\n]*slice\(0, 20\)/);
});
