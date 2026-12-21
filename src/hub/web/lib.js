// The one place /app2's components get React and htm from, so that the page has one React: they import
// from "./lib.js" (or "../lib.js"), never from vendor/react/ themselves. The paths are relative, the
// same on disk as in the browser (/web/lib.js beside /vendor/react/), so a test draws a component in
// node with these very files; in the browser the page's import map gives each its version.
// (react-dom-client.js is the browser's alone: only the module that starts the page imports it.)
import React from "../vendor/react/react.js";
import htm from "../vendor/react/htm.js";

export * from "../vendor/react/react.js";
export { React };
/** A component's markup, written as a tagged template: html`<${Row} title=${t} />`. */
export const html = htm.bind(React.createElement);
