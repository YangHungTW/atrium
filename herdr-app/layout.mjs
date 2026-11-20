/**
 * The layout with Openplan in it. It goes under the list of spaces when the layout has one:
 * that column is always in view and mostly empty, and the office keeps its full width (beside
 * it, the office's desks were cut off as soon as there were more than two). A layout without
 * such a list gets it to the right of the office instead, `width` wide.
 */
export function withOpenplan(layout, { hub, width }) {
  const block = (extra) => ({ id: "openplan", type: "block", content: { mod: "openplan", props: { hub } }, ...extra });
  const has = (node, mod) => node?.content?.mod === mod || (Array.isArray(node?.children) && node.children.some((c) => has(c, mod)));
  if (!has(layout, "office")) throw new Error(`the layout has no block showing the "office" mod`);
  let done = false;
  const map = (node, change) => {
    if (!node || typeof node !== "object") return node;
    const next = done ? node : change(node);
    return next === node && Array.isArray(node.children) ? { ...node, children: node.children.map((c) => map(c, change)) } : next;
  };
  // Under the spaces: the column that holds the list is shared, half each.
  const out = map(layout, (node) => {
    const at = node.type === "column" && Array.isArray(node.children) ? node.children.findIndex((c) => c.type === "block" && c.content?.mod === "spaces") : -1;
    if (at < 0) return node;
    done = true;
    const children = [...node.children];
    children.splice(at + 1, 0, block({ size: { weight: 1 }, min: 140 }));
    return { ...node, children };
  });
  if (done) return out;
  return map(layout, (node) => {
    if (node.type !== "block" || node.content?.mod !== "office") return node;
    done = true;
    const { size, min, max, hidden, ...office } = node;
    return {
      id: "office-row", type: "row", ...(size ? { size } : {}), ...(min ? { min } : {}), ...(max ? { max } : {}), ...(hidden ? { hidden } : {}),
      children: [{ ...office, size: { weight: 1 } }, block({ size: { px: width }, min: 220, max: 640 })],
    };
  });
}
