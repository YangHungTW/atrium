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

/** Whether someone has a non-collapsed text selection inside `root`: a page holds off data-only redraws while they highlight and copy. */
export function selectingIn(root) {
  if (!root) return false;
  const s = (typeof window !== "undefined" && window.getSelection ? window.getSelection() : globalThis.getSelection?.()) ?? null;
  if (!s || s.isCollapsed || !s.rangeCount) return false;
  const inside = (n) => !!n && (root.contains(n) || (!!n.parentNode && root.contains(n.parentNode)));
  return inside(s.anchorNode) || inside(s.focusNode);
}

/**
 * Enter sends what is written in `el`; Shift+Enter or Alt+Enter starts a new line; Cmd/Ctrl+Enter sends
 * everywhere. `multiline` (a note of several lines) and `touch()` (a phone's keyboard, which has no Shift)
 * keep Enter a new line: the button sends there. An Enter that picks a word in an input method
 * (注音, 倉頡, 拼音) never sends: not while composing (composing, isComposing, keyCode 229), and not the
 * one macOS Safari fires just after compositionend, in the same task or within 50ms of it. Only that one
 * Enter is held: the next is sent, and so is one after anything typed since.
 */
export function enterToSend(el, onSend, { multiline = false, touch, now = () => performance.now() } = {}) {
  let composing = false, justComposed = false, endedAt = 0;
  const touching = () => typeof touch === "function" && !!touch();
  el.enterKeyHint = multiline || touching() ? "enter" : "send";
  el.addEventListener("compositionstart", () => { composing = true; });
  el.addEventListener("compositionend", () => {
    composing = false; justComposed = true; endedAt = now();
    setTimeout(() => { justComposed = false; }, 0);
  });
  el.addEventListener("input", (e) => { if (!composing && !e.isComposing) endedAt = 0; });
  el.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.defaultPrevented) { if (!composing && !e.isComposing) endedAt = 0; return; }
    if (composing || e.isComposing || e.keyCode === 229) return;
    if (justComposed || (endedAt > 0 && now() - endedAt < 50)) { justComposed = false; endedAt = 0; return; }
    if (e.metaKey || e.ctrlKey) { e.preventDefault(); onSend(); return; }
    if (e.shiftKey || e.altKey || multiline || touching()) return;
    e.preventDefault();
    onSend();
  });
}
