// /app's skills and plugins (src/hub/ui/library.js): what would be added from a plugin, and that
// the page wires every view to the hub's own endpoints, in words i18n.js has.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { skillNameFor, skillNameProblem, skillPicks, isGithub, usableHere } from "../src/hub/ui/library.js";

const file = (name: string) => readFileSync(new URL(`../src/hub/${name}`, import.meta.url), "utf8");
const LIB = file("ui/library.js"), APP = file("app.html");
const skill = (name: string, more = {}) => ({ path: `skills/${name}/SKILL.md`, name, usable: true, ...more });

test("a plugin's skill is offered its own name, or the plugin's with it when that is taken or not a name the office takes", () => {
  assert.equal(skillNameFor("demo", skill("notes"), []), "notes");
  assert.equal(skillNameFor("demo", skill("notes"), ["notes"]), "demo-notes");
  assert.equal(skillNameFor("Demo Kit", skill("My Notes"), []), "demo-kit-my-notes");
  assert.equal(skillNameFor("demo", skill("My Notes", { suggested: "my-notes" }), []), "my-notes");
  assert.equal(skillNameProblem("notes", []), null);
  assert.match(skillNameProblem("notes", ["notes"])!, /already used/);
  assert.match(skillNameProblem("Notes!", [])!, /Lowercase/);
});

test("no skill of a plugin is added unless ticked; one that cannot be used, has a taken name, or shares a name with another ticked one is held back", () => {
  const p = { name: "demo", skills: [skill("a"), skill("b"), skill("c", { usable: false })] }, drafts = new Map<string, unknown>();
  assert.deepEqual(skillPicks(p, [], drafts).picks, []);
  for (const s of p.skills) drafts.set(`skill:${s.path}`, true);
  assert.deepEqual(skillPicks(p, [], drafts).picks, [{ path: "skills/a/SKILL.md", name: "a" }, { path: "skills/b/SKILL.md", name: "b" }]);
  drafts.set("skill-name:skills/b/SKILL.md", "a");
  assert.deepEqual(skillPicks(p, [], drafts).picks, []);
  assert.deepEqual(skillPicks(p, [], drafts).rows.map((r: { twice: boolean }) => r.twice), [true, true, false]);
  drafts.set("skill-name:skills/b/SKILL.md", "mine");
  assert.deepEqual(skillPicks(p, ["mine"], drafts).picks, [{ path: "skills/a/SKILL.md", name: "a" }]);
});

test("a GitHub address is told from a folder; only a plugin with an MCP server or skills is usable here", () => {
  for (const yes of ["https://github.com/cursor/plugins", "github.com/a/b"]) assert.ok(isGithub(yes), yes);
  for (const no of ["/Users/me/github.com/x", "https://evil.example/github.com/a"]) assert.ok(!isGithub(no), no);
  assert.ok(usableHere({ parts: ["rules", "skills"] }));
  assert.ok(!usableHere({ parts: ["rules", "hooks"] }));
  assert.ok(!usableHere({}));
});

test("/app has the skills and Market: each change posted to the hub, dropping asked in place, third-party words as text; no plugin is kept or managed", () => {
  for (const api of ["/api/skills", "/api/skills/remove", "/api/market/github-preview", "/api/market/preview", "/api/market/add"]) assert.ok(LIB.includes(`"${api}"`), api);
  assert.doesNotMatch(LIB + APP, /\/api\/plugins|openPlugin|pluginSkills|C\.conns\?\.plugins/);
  assert.doesNotMatch(LIB, /cursor\/plugins/, "Cursor's list is not offered");
  assert.match(LIB, /confirmIn\(f, `drop:\$\{k\.name\}`/);
  assert.doesNotMatch(LIB, /innerHTML|insertAdjacentHTML|\bconfirm\(/);
  // a key typed for one entry is gone once another is read
  assert.match(LIB, /async function read\([^)]*\) \{[\s\S]{0,300}N\.clear\(\)/);
  assert.match(APP, /import \{ library \} from "\/ui\/library\.js"/);
  assert.match(APP, /memory: "\/api\/memory"/);
  for (const open of ["L.openSkills()", "L.openMarket"]) assert.ok(APP.includes(open), open);
  // what is being read or ticked there is not drawn again when only the office's state changed
  assert.match(APP, /dataOnly && \(OWN_DATA\.has\(S\.focus\?\.kind\)/);
  // nothing sends the user off to the old pages for it
  assert.doesNotMatch(APP, /href: "\/(skills|connect)"|assign\("\/connect"\)/);
});

test("the fixed English the views put through tr is in i18n.js", () => {
  const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
  I18N.lang = "zh-TW";
  const said = [...LIB.matchAll(/\btr\("((?:[^"\\]|\\.)+)"\)/g)].map((m) => JSON.parse(`"${m[1]}"`) as string);
  assert.ok(said.length > 40, String(said.length));
  assert.deepEqual(said.filter((t) => I18N.tr(t) === t && true), []);
});

test("a skill or connection the office comes with is turned off on the page, never removed there", () => {
  const builtin = LIB.slice(LIB.indexOf("function builtinSkill("), LIB.indexOf("function ownSkill("));
  assert.match(builtin, /\/api\/skills\/off/);
  assert.doesNotMatch(builtin, /\/api\/skills\/remove|tr\("Edit"\)/, "no edit, no drop");
  assert.match(LIB, /if \(k\.builtin\) return builtinSkill\(f, k\);/);
  assert.match(APP, /c\.builtin \? null : h\("button", \{ class: "btn sm danger", disabled: busy, onclick: \(\) => askImpact\("disconnect"\) \}/);
  assert.match(APP, /c\.builtin \? h\("div", \{ class: "note" \}, "Atrium 內建：不能刪除，只能關掉。"\)\n\s*: h\("div", \{ class: "line" \}, ask\("remove"/);
});
