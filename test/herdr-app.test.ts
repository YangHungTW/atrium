import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore: a plain module, shared with the installer
import { withOpenplan } from "../herdr-app/layout.mjs";

test("the office layout gets Openplan beside the office, which keeps its height; nothing else changes", () => {
  const office = { id: "office", type: "block", size: { px: 250 }, min: 170, max: 520, content: { mod: "office" } };
  const layout = { id: "root", type: "row", titlebar: "none", children: [
    { id: "sidebar", type: "block", content: { mod: "spaces" } },
    { id: "work", type: "column", children: [{ id: "tabs", type: "block", content: { mod: "tabs" } }, office, { id: "main", type: "block", content: { tab: "active" } }] },
  ] };
  const out = withOpenplan(layout, { hub: "http://127.0.0.1:4800", width: 340 });
  assert.equal(out.titlebar, "none");
  assert.deepEqual(out.children[0], layout.children[0]);
  const [tabs, row, main] = out.children[1].children;
  assert.deepEqual([tabs, main], [layout.children[1].children[0], layout.children[1].children[2]]);
  assert.deepEqual(row, {
    id: "office-row", type: "row", size: { px: 250 }, min: 170, max: 520,
    children: [
      { id: "office", type: "block", content: { mod: "office" }, size: { weight: 1 } },
      { id: "openplan", type: "block", size: { px: 340 }, min: 220, max: 640, content: { mod: "openplan", props: { hub: "http://127.0.0.1:4800" } } },
    ],
  });
  assert.deepEqual(layout.children[1].children[1], office, "the given layout is left as it was");
});

test("a layout without the office mod is refused", () => {
  assert.throws(() => withOpenplan({ id: "root", type: "block", content: { mod: "tabs" } }, { hub: "x", width: 1 }), /no block showing the "office" mod/);
});

test("with a list of spaces in a column, Openplan goes under it and the office keeps its full width", () => {
  const office = { id: "office", type: "block", size: { px: 250 }, content: { mod: "office" } };
  const lists = { id: "lists", type: "column", children: [{ id: "spaces", type: "block", content: { mod: "spaces" }, size: { weight: 1 } }] };
  const layout = { id: "root", type: "row", children: [
    { id: "sidebar", type: "column", children: [{ id: "brand", type: "block", content: { mod: "chrome" } }, lists] },
    { id: "work", type: "column", children: [office, { id: "main", type: "block", content: { tab: "active" } }] },
  ] };
  const out = withOpenplan(layout, { hub: "http://127.0.0.1:4800", width: 340 });
  assert.deepEqual(out.children[0].children[1].children, [
    lists.children[0],
    { id: "openplan", type: "block", content: { mod: "openplan", props: { hub: "http://127.0.0.1:4800" } }, size: { weight: 1 }, min: 140 },
  ]);
  assert.deepEqual(out.children[1], layout.children[1], "the office is not touched");
  assert.equal(lists.children.length, 1, "the given layout is left as it was");
});
