// The keys under a live terminal (term.js): the nine the old page has, and three it has not. Shift+Tab sends its bytes as
// the nine do. Ctrl and Alt send nothing themselves: pressed, one is locked (aria-pressed, and a mark beside its name, not
// its colour alone) for what is typed or pressed next, which term-model.js withLocks() changes, and is let go by it;
// pressed again, it is let go with nothing sent. A phone's keyboard has none of these, which is what the row is for.
import { html } from "./lib.js";
import { KEYS, MORE_KEYS } from "./term-model.js";

/** The row's name (what a person, or a screen reader, is told), and the mark beside a key that is locked. */
export const KEYS_ROW = "終端機按鍵", LOCKED = "●";
/** Every key of the row, in its order. */
export const ROW = [...KEYS, ...MORE_KEYS];

/**
 * `locks`: { ctrl, alt }, which of the two are locked. `on.send(bytes)`: a key that sends was pressed; `on.lock(name)`:
 * Ctrl or Alt was. A key does not take the focus from the terminal (the press is kept from doing so), and whoever is
 * given `on` puts it back there after.
 */
export function TermKeys({ locks = {}, on = {} }) {
  const keep = (e) => e.preventDefault();
  return html`<div class="term-keys" role="group" aria-label=${KEYS_ROW}>
    ${ROW.map((k) => (k.lock
      ? html`<button key=${k.label} type="button" class="btn sm" aria-pressed=${locks[k.lock] ? "true" : "false"} onMouseDown=${keep} onClick=${() => on.lock?.(k.lock)}>${k.label}${locks[k.lock] ? html`<span class="term-keys-on" aria-hidden="true">${LOCKED}</span>` : null}</button>`
      : html`<button key=${k.label} type="button" class="btn sm" onMouseDown=${keep} onClick=${() => on.send?.(k.bytes)}>${k.label}</button>`))}
  </div>`;
}
