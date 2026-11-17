/** The layout with the office block in a row of its own, Openplan to its right. */
export function withOpenplan(layout, { hub, width }) {
  let done = false;
  const walk = (node) => {
    if (!node || typeof node !== "object") return node;
    if (node.type === "block" && node.content?.mod === "office" && !done) {
      done = true;
      const { size, min, max, hidden, ...office } = node;
      return {
        id: "office-row", type: "row", ...(size ? { size } : {}), ...(min ? { min } : {}), ...(max ? { max } : {}), ...(hidden ? { hidden } : {}),
        children: [
          { ...office, size: { weight: 1 } },
          { id: "openplan", type: "block", size: { px: width }, min: 220, max: 640, content: { mod: "openplan", props: { hub } } },
        ],
      };
    }
    return Array.isArray(node.children) ? { ...node, children: node.children.map(walk) } : node;
  };
  const out = walk(layout);
  if (!done) throw new Error(`the layout has no block showing the "office" mod`);
  return out;
}
