/**
 * What a node keeps for itself when a layout's root is put inside a new one: what draws and sizes
 * it (Herdr's "properties any node can have"). Everything else on the root is the window's own
 * (titlebar, traffic_lights, theme, fonts, preview, …) and stays on the root.
 */
const NODE = new Set(["id", "type", "children", "content", "active", "header", "size", "min", "max", "hidden", "background", "border", "radius", "shadow", "focus", "padding", "gap", "divider", "resizable", "floating", "window_drag"]);

const has = (node, mod) => node?.content?.mod === mod || (Array.isArray(node?.children) && node.children.some((c) => has(c, mod)));
const spacesColumn = (node) => node?.type === "column" && Array.isArray(node.children) && node.children.some((c) => c.type === "block" && c.content?.mod === "spaces");
const anywhere = (node, ok) => ok(node) || (Array.isArray(node?.children) && node.children.some((c) => anywhere(c, ok)));

/** Where withAtrium puts Atrium in this layout: "atrium" when it is there already. */
export function placeOf(layout) {
  if (has(layout, "atrium")) return "atrium";
  if (anywhere(layout, spacesColumn)) return "spaces";
  return has(layout, "office") ? "office" : "edge";
}

/**
 * Any Herdr layout with Atrium in it, once. It goes under the list of spaces when the layout has
 * one: that column is always in view and mostly empty, and the office keeps its full width (beside
 * it, the office's desks were cut off as soon as there were more than two). A layout without such
 * a list but with the office gets it to the right of the office, `width` wide. A layout with
 * neither (Board, Threads, …) gets it as a column of its own at the window's right edge. A layout
 * that already shows Atrium is given back as it is. The given layout is never changed.
 */
export function withAtrium(layout, { hub, width }) {
  const block = (extra) => ({ id: "atrium", type: "block", content: { mod: "atrium", props: { hub } }, ...extra });
  const side = () => block({ size: { px: width }, min: 220, max: 640 });
  const place = placeOf(layout);
  if (place === "atrium") return layout;
  let done = false;
  const map = (node, change) => {
    if (!node || typeof node !== "object") return node;
    const next = done ? node : change(node);
    return next === node && Array.isArray(node.children) ? { ...node, children: node.children.map((c) => map(c, change)) } : next;
  };
  // Under the spaces: the column that holds the list is shared, half each.
  if (place === "spaces") {
    return map(layout, (node) => {
      if (!spacesColumn(node)) return node;
      done = true;
      const children = [...node.children];
      children.splice(children.findIndex((c) => c.type === "block" && c.content?.mod === "spaces") + 1, 0, block({ size: { weight: 1 }, min: 140 }));
      return { ...node, children };
    });
  }
  if (place === "office") {
    return map(layout, (node) => {
      if (node.type !== "block" || node.content?.mod !== "office") return node;
      done = true;
      const { size, min, max, hidden, ...office } = node;
      return {
        id: "office-row", type: "row", ...(size ? { size } : {}), ...(min ? { min } : {}), ...(max ? { max } : {}), ...(hidden ? { hidden } : {}),
        children: [{ ...office, size: { weight: 1 } }, side()],
      };
    });
  }
  // Neither: a row at the top gets one more child on its right; anything else is put in a row of
  // its own, beside Atrium, and the window's own settings stay on the root.
  if (layout.type === "row" && Array.isArray(layout.children)) return { ...layout, children: [...layout.children, side()] };
  const inner = Object.fromEntries(Object.entries(layout).filter(([k]) => NODE.has(k)));
  const root = Object.fromEntries(Object.entries(layout).filter(([k]) => !NODE.has(k) || k === "background"));
  return { ...root, id: "atrium-root", type: "row", children: [{ ...inner, size: { weight: 1 } }, side()] };
}
