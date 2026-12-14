/** The list of spaces: the `spaces` mod (DustyPolk's office), or a part of the sidebar mod that
 * shows it (Herdr's own `main` layout: `sheet-side` with `part: "spaces"`). */
export const isSpaces = (node) => node?.type === "block" && (node.content?.mod === "spaces" || node.content?.props?.part === "spaces");

/**
 * The layout with Atrium in it. It goes under the list of spaces when the layout has one:
 * that column is always in view and mostly empty, and the office keeps its full width (beside
 * it, the office's desks were cut off as soon as there were more than two). A layout without
 * such a list gets it to the right of the office picture, or, without one either (Herdr's
 * `terminals`), to the right of the work area, `width` wide.
 */
export function withAtrium(layout, { hub, width }) {
  const block = (extra) => ({ id: "atrium", type: "block", content: { mod: "atrium", props: { hub } }, ...extra });
  const find = (node, ok) => (ok(node) ? node : Array.isArray(node?.children) ? node.children.map((c) => find(c, ok)).find(Boolean) : undefined);
  const office = (node) => node?.type === "block" && node.content?.mod === "office";
  const work = (node) => node?.type === "block" && node.content?.tab === "active";
  const beside = find(layout, office) ? office : work;
  let done = false;
  const map = (node, change) => {
    if (!node || typeof node !== "object") return node;
    const next = done ? node : change(node);
    return next === node && Array.isArray(node.children) ? { ...node, children: node.children.map((c) => map(c, change)) } : next;
  };
  // Under the spaces: the column that holds the list is shared, half each.
  const out = map(layout, (node) => {
    const at = node.type === "column" && Array.isArray(node.children) ? node.children.findIndex(isSpaces) : -1;
    if (at < 0) return node;
    done = true;
    const children = [...node.children];
    children.splice(at + 1, 0, block({ size: { weight: 1 }, min: 140 }));
    return { ...node, children };
  });
  if (done) return out;
  const next = map(layout, (node) => {
    if (!beside(node)) return node;
    done = true;
    const { size, min, max, hidden, ...office } = node;
    return {
      id: `${node.id ?? "office"}-row`, type: "row", ...(size ? { size } : {}), ...(min ? { min } : {}), ...(max ? { max } : {}), ...(hidden ? { hidden } : {}),
      children: [{ ...office, size: { weight: 1 } }, block({ size: { px: width }, min: 220, max: 640 })],
    };
  });
  if (!done) throw new Error(`the layout has no list of spaces, office picture or work area to put Atrium beside`);
  return next;
}

/**
 * The board layout (`atrium-board`), made from the same base as `atrium-office`: the Atrium
 * board where the list of spaces was, what needs you at the top of the right panel, and the
 * work area (the active tab) left as it is. When the base hides its right panel, the needs go
 * under the board instead. The office picture is left out: with more than a
 * few offices it no longer reads. The list of spaces stays in the layout, hidden, for
 * `layout.toggle {"id": "spaces"}`. A base without a right panel gets the needs under the board.
 */
export function withBoard(layout, { hub, width = 340 }) {
  const out = structuredClone(layout);
  const isMod = (node, mod) => node?.type === "block" && node.content?.mod === mod;
  const walk = (node, visit, parent = null) => {
    if (!node || typeof node !== "object") return;
    visit(node, parent);
    if (Array.isArray(node.children)) for (const c of [...node.children]) walk(c, visit, node);
  };
  const block = (id, mod, extra) => ({ id, type: "block", content: { mod, props: { hub } }, ...extra });

  // Out: the office picture, and the panel of atrium-office if the base already had one.
  walk(out, (node, parent) => {
    if (parent && (isMod(node, "office") || isMod(node, "atrium"))) parent.children = parent.children.filter((c) => c !== node);
  });

  let column = null;
  walk(out, (node) => { if (!column && Array.isArray(node.children) && node.children.some(isSpaces)) column = node; });
  if (!column) throw new Error(`the layout has no list of spaces`);
  const at = column.children.findIndex(isSpaces);
  column.children[at] = { ...column.children[at], hidden: true };
  column.children.splice(at, 0, block("board", "atrium-board", { size: { weight: 1 }, min: 200 }));

  walk(out, (node) => { if (node.id === "sidebar" && node.size?.px) node.size = { ...node.size, px: width }; });

  let panel = null;
  walk(out, (node) => { if (!panel && node.id === "panel" && Array.isArray(node.children)) panel = node; });
  // A panel the base hides (DustyPolk's office does, for files and changes) would hide the needs too.
  if (panel && !panel.hidden) {
    panel.children = [block("atrium", "atrium", { size: { weight: 1 }, min: 140 }), ...panel.children.map((c) => (c.size ? c : { ...c, size: { weight: 1 } }))];
  } else {
    column.children[at] = { ...column.children[at], size: { weight: 2 } };
    column.children.splice(at + 2, 0, block("atrium", "atrium", { size: { weight: 1 }, min: 140 }));
  }
  delete out.preview;
  return out;
}
