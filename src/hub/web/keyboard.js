// A phone's keyboard, as the old page deals with it (trackViewport and letGoOfBox of src/hub/app.html):
// the page is held to the part of the screen that can be seen, so that an open keyboard neither covers
// the box being typed in nor pushes the page away from it; and a tap anywhere but a box or a button
// puts the keyboard away. What is worked out is a function of numbers (a test asks it directly); what
// listens to the browser is below it.

/** How much shorter than the screen the view must be for a keyboard to be what took the room (px). */
export const KEYBOARD_MIN = 120;
/**
 * `full`: the height with no keyboard. `height`, `top`: the part that can be seen (visualViewport's
 * height and offsetTop). `small`: a phone, or a screen under a finger. `typing`: a box has the focus.
 * Answers what the page is held to (px, whole) and whether the keyboard is open.
 */
export function keyboardOf({ full, height, top = 0, small = false, typing = false }) {
  return { height: Math.round(height), top: Math.round(top), open: !!small && !!typing && full - height > KEYBOARD_MIN };
}
/** A phone, or a screen under a finger: its keyboard has no Shift+Enter, so Enter there starts a new line (the old page's `touchy`). */
export const touchy = () => typeof matchMedia === "function" && (matchMedia("(max-width: 760px)").matches || matchMedia("(pointer: coarse)").matches);

const BOX = /^(checkbox|radio|button|submit|reset|range|file|color|image)$/;
/** The box being typed in, if one is. */
function typingIn(doc) {
  const el = doc.activeElement;
  return el && (el.tagName === "TEXTAREA" || el.isContentEditable || (el.tagName === "INPUT" && !BOX.test(el.type))) ? el : null;
}

/**
 * Keeps --vvh and --vv-top (the part that can be seen) and .kb-open (the keyboard is open) on the page's
 * root, which shell.css places the page by; iOS scrolls the window itself towards a box, which is taken
 * back. A tap that is on no box, button or link takes the focus off the box (a drag to read is no tap).
 * A browser without visualViewport is left as it is. Returns { sync } or null.
 */
export function trackKeyboard(win, doc, small = touchy) {
  const vv = win.visualViewport, root = doc.documentElement;
  if (!vv) return null;
  // The height with no keyboard: Android makes the window itself shorter with the keyboard, iOS only the view.
  let full = Math.max(win.innerHeight, vv.height);
  const sync = () => {
    const typing = !!typingIn(doc);
    if (!typing) full = Math.max(win.innerHeight, vv.height);
    if (small() && win.scrollY > 0) win.scrollTo(0, 0);
    const k = keyboardOf({ full, height: vv.height, top: vv.offsetTop, small: small(), typing });
    root.style.setProperty("--vvh", `${k.height}px`);
    root.style.setProperty("--vv-top", `${k.top}px`);
    root.classList.toggle("kb-open", k.open);
  };
  for (const e of ["resize", "scroll"]) vv.addEventListener(e, sync);
  win.addEventListener("resize", sync);
  doc.addEventListener("focusin", sync);
  // Where the focus goes next is known only once this has passed.
  doc.addEventListener("focusout", () => win.setTimeout(sync, 0));
  doc.addEventListener("click", (e) => { const el = typingIn(doc); if (el && small() && !e.target?.closest?.("textarea, input, select, button, a, label, [contenteditable]")) el.blur(); }, true);
  sync();
  return { sync };
}
