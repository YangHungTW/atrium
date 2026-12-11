// The one way the new screens make elements: strings become text, never HTML, so what agents,
// plugins and outside services wrote cannot become markup.

/** A DOM element. Props: on* listeners, class, style, other attributes; kids: nodes or text. */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

/** Whether someone is typing in `root`: then a page does not redraw it. A box that is ticked, or a file chosen, is not typing: a page answers it at once. */
const NOT_TYPING = new Set(["checkbox", "radio", "file", "button", "submit", "reset", "range", "color"]);
export const typingIn = (root) => {
  const a = document.activeElement;
  return !!a && (a.tagName === "TEXTAREA" || a.tagName === "SELECT" || (a.tagName === "INPUT" && !NOT_TYPING.has(String(a.type).toLowerCase()))) && root.contains(a);
};
