// The pages' second language, for the new screens' modules. The words live in /i18n.js (one
// table for every page); a page loads it as a plain script before its modules, and this reads it.
// /i18n.js declares `const I18N` at the top of a script: that is a global binding modules can
// name, but not a property of globalThis. Without it (a test, or a page that did not load it)
// the English stays.

/** `text` in the language in use. */
export const tr = (text) => (typeof I18N !== "undefined" ? I18N.tr(text) : text);
