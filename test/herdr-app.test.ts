import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// @ts-ignore: a plain module, shared with the installer
import { placeOf, withAtrium } from "../herdr-app/layout.mjs";
import { tmp } from "./repo.ts";

test("the office layout gets Atrium beside the office, which keeps its height; nothing else changes", () => {
  const office = { id: "office", type: "block", size: { px: 250 }, min: 170, max: 520, content: { mod: "office" } };
  const layout = { id: "root", type: "row", titlebar: "none", children: [
    { id: "sidebar", type: "block", content: { mod: "spaces" } },
    { id: "work", type: "column", children: [{ id: "tabs", type: "block", content: { mod: "tabs" } }, office, { id: "main", type: "block", content: { tab: "active" } }] },
  ] };
  const out = withAtrium(layout, { hub: "http://127.0.0.1:4800", width: 340 });
  assert.equal(out.titlebar, "none");
  assert.deepEqual(out.children[0], layout.children[0]);
  const [tabs, row, main] = out.children[1].children;
  assert.deepEqual([tabs, main], [layout.children[1].children[0], layout.children[1].children[2]]);
  assert.deepEqual(row, {
    id: "office-row", type: "row", size: { px: 250 }, min: 170, max: 520,
    children: [
      { id: "office", type: "block", content: { mod: "office" }, size: { weight: 1 } },
      { id: "atrium", type: "block", size: { px: 340 }, min: 220, max: 640, content: { mod: "atrium", props: { hub: "http://127.0.0.1:4800" } } },
    ],
  });
  assert.deepEqual(layout.children[1].children[1], office, "the given layout is left as it was");
});


test("with a list of spaces in a column, Atrium goes under it and the office keeps its full width", () => {
  const office = { id: "office", type: "block", size: { px: 250 }, content: { mod: "office" } };
  const lists = { id: "lists", type: "column", children: [{ id: "spaces", type: "block", content: { mod: "spaces" }, size: { weight: 1 } }] };
  const layout = { id: "root", type: "row", children: [
    { id: "sidebar", type: "column", children: [{ id: "brand", type: "block", content: { mod: "chrome" } }, lists] },
    { id: "work", type: "column", children: [office, { id: "main", type: "block", content: { tab: "active" } }] },
  ] };
  const out = withAtrium(layout, { hub: "http://127.0.0.1:4800", width: 340 });
  assert.deepEqual(out.children[0].children[1].children, [
    lists.children[0],
    { id: "atrium", type: "block", content: { mod: "atrium", props: { hub: "http://127.0.0.1:4800" } }, size: { weight: 1 }, min: 140 },
  ]);
  assert.deepEqual(out.children[1], layout.children[1], "the office is not touched");
  assert.equal(lists.children.length, 1, "the given layout is left as it was");
});

// Layouts from herdr.dev with neither a list of spaces nor the office (2026-12-07: "layout 能不能隨時換成
// herdr 上其他的"). Board: a column at the top, a bar over a board of stacks. Threads: a row at the top.
const BOARD = { id: "root", type: "column", titlebar: "none", traffic_lights: [12, 16], theme: "paper", font_size: 13, preview: "layouts/board.svg", background: "canvas", gap: 6, children: [
  { id: "bar", type: "block", size: { px: 40 }, content: { mod: "board-bar" }, window_drag: true },
  { id: "board", type: "row", children: [{ id: "todo", type: "stack", active: "t1", children: [{ id: "t1", type: "block", content: { tab: "active" } }] }, { id: "doing", type: "block", content: { agent: "focused" } }] },
] };
const THREADS = { id: "root", type: "row", titlebar: "none", divider: { width: 1, color: "border" }, children: [
  { id: "threads", type: "block", size: { px: 280 }, content: { mod: "threads" } },
  { id: "thread", type: "block", content: { tab: "active" } },
] };
const ATRIUM = { id: "atrium", type: "block", size: { px: 300 }, min: 220, max: 640, content: { mod: "atrium", props: { hub: "http://127.0.0.1:4800" } } };
const count = (node: any): number => (node?.content?.mod === "atrium" ? 1 : 0) + (node?.children ?? []).reduce((n: number, c: any) => n + count(c), 0);

test("a layout with neither spaces nor the office (Board): Atrium is a column at the window's right edge, and the window's own settings stay on the root", () => {
  const before = structuredClone(BOARD);
  const out = withAtrium(BOARD, { hub: "http://127.0.0.1:4800", width: 300 });
  assert.equal(placeOf(BOARD), "edge");
  assert.equal(count(out), 1);
  assert.deepEqual(out, {
    titlebar: "none", traffic_lights: [12, 16], theme: "paper", font_size: 13, preview: "layouts/board.svg", background: "canvas",
    id: "atrium-root", type: "row",
    children: [{ id: "root", type: "column", background: "canvas", gap: 6, children: BOARD.children, size: { weight: 1 } }, ATRIUM],
  });
  assert.deepEqual(BOARD, before, "the given layout is left as it was");
});

test("a layout whose root is a row (Threads): Atrium is one more child on its right, nothing else changes", () => {
  const before = structuredClone(THREADS);
  const out = withAtrium(THREADS, { hub: "http://127.0.0.1:4800", width: 300 });
  assert.deepEqual(out, { ...THREADS, children: [...THREADS.children, ATRIUM] });
  assert.equal(count(out), 1);
  assert.deepEqual(THREADS, before, "the given layout is left as it was");
});

test("whatever the layout, Atrium is in it once: a layout that has it already is given back as it is", () => {
  const office = { id: "root", type: "row", children: [{ id: "office", type: "block", content: { mod: "office" } }] };
  const spaces = { id: "root", type: "row", children: [{ id: "side", type: "column", children: [{ id: "spaces", type: "block", content: { mod: "spaces" } }] }, { id: "office", type: "block", content: { mod: "office" } }] };
  for (const [layout, where] of [[spaces, "spaces"], [office, "office"], [BOARD, "edge"], [THREADS, "edge"]] as const) {
    assert.equal(placeOf(layout), where);
    const once = withAtrium(layout, { hub: "x", width: 300 });
    assert.equal(count(once), 1, where);
    assert.equal(placeOf(once), "atrium");
    assert.equal(withAtrium(once, { hub: "x", width: 300 }), once, "not added twice");
  }
});

/** The installer run on a Herdr app home of the test's own, never the person's. */
function install(home: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "../herdr-app/install.mjs"), ...args], { encoding: "utf8", env: { ...process.env, HERDR_APP_HOME: home } });
  return { status: r.status, out: r.stdout, err: r.stderr };
}
const OFFICE = { id: "root", type: "row", titlebar: "none", children: [
  { id: "sidebar", type: "column", children: [{ id: "spaces", type: "block", content: { mod: "spaces" }, size: { weight: 1 } }] },
  { id: "work", type: "column", children: [{ id: "office", type: "block", size: { px: 250 }, content: { mod: "office" } }, { id: "main", type: "block", content: { tab: "active" } }] },
] };
function home() {
  const dir = tmp("atrium-herdr-");
  mkdirSync(join(dir, "layouts"));
  for (const [name, layout] of Object.entries({ office: OFFICE, board: BOARD, threads: THREADS })) writeFileSync(join(dir, "layouts", `${name}.json`), JSON.stringify(layout, null, 2) + "\n");
  return dir;
}
const read = (dir: string, name: string) => JSON.parse(readFileSync(join(dir, "layouts", `${name}.json`), "utf8"));

test("the installer with no arguments does what it always did: atrium-office from office, Atrium under the spaces", () => {
  const dir = home();
  const r = install(dir);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, `Atrium mod: ${join(dir, "mods/atrium")}\nLayout: ${join(dir, "layouts/atrium-office.json")} (hub http://127.0.0.1:4800)\nShow it: herdr-app do layout.switch --name atrium-office\n`);
  assert.deepEqual(read(dir, "atrium-office"), { ...OFFICE, children: [
    { ...OFFICE.children[0], children: [...OFFICE.children[0].children, { id: "atrium", type: "block", content: { mod: "atrium", props: { hub: "http://127.0.0.1:4800" } }, size: { weight: 1 }, min: 140 }] },
    OFFICE.children[1],
  ] });
  assert.equal(readFileSync(join(dir, "layouts/atrium-office.json"), "utf8").endsWith("}\n"), true);
  assert.deepEqual(read(dir, "office"), OFFICE, "the layout it starts from is only read");
});

test("another layout, by name or by file, any time: only atrium-<name> is written, the others stay as they were", () => {
  const dir = home(), elsewhere = join(tmp("atrium-layout-"), "Threads.json");
  writeFileSync(elsewhere, JSON.stringify(THREADS));
  const before = Object.fromEntries(readdirSync(join(dir, "layouts")).map((f) => [f, readFileSync(join(dir, "layouts", f), "utf8")]));
  let r = install(dir, "--layout", "board", "--width", "300");
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /layout\.switch --name atrium-board\n$/);
  assert.deepEqual(read(dir, "atrium-board"), withAtrium(BOARD, { hub: "http://127.0.0.1:4800", width: 300 }));
  r = install(dir, "--layout", elsewhere, "--width", "300");
  assert.equal(r.status, 0, r.err);
  assert.deepEqual(read(dir, "atrium-Threads"), { ...THREADS, children: [...THREADS.children, ATRIUM] });
  assert.equal(readFileSync(elsewhere, "utf8"), JSON.stringify(THREADS), "the file given is only read");
  for (const [f, text] of Object.entries(before)) assert.equal(readFileSync(join(dir, "layouts", f), "utf8"), text, `${f} is left as it was`);
  assert.deepEqual(readdirSync(join(dir, "layouts")).sort(), ["atrium-Threads.json", "atrium-board.json", "board.json", "office.json", "threads.json"]);
  r = install(dir, "--layout", "atrium-board");
  assert.equal(r.status, 1, "a layout the installer made is not a layout to start from");
  assert.match(r.err, /give the one it was made from \(board\)/);
  assert.equal(install(dir, "--layout", "nope").status, 1);
});

test("--list says which layouts there are and where Atrium would go, and writes nothing", () => {
  const dir = home();
  writeFileSync(join(dir, "layouts", "atrium-office.json"), JSON.stringify(withAtrium(OFFICE, { hub: "x", width: 300 })));
  const files = () => readdirSync(dir, { recursive: true }).sort();
  const before = files();
  const r = install(dir, "--list");
  assert.equal(r.status, 0, r.err);
  assert.deepEqual(r.out.split("\n").slice(0, 4).map((l) => l.replace(/\s+/g, " ")), [
    "atrium-office has Atrium already (made by this installer)",
    "board at the right edge",
    "office under the list of spaces",
    "threads at the right edge",
  ]);
  assert.deepEqual(files(), before, "nothing is written, not even the mod");
});
