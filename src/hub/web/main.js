// Starts /app2: the one module the page names. It reads the office and keeps listening, and draws the
// page into #root, in place of the line that said it was being read (and of the link that says it failed).
import { createRoot } from "../vendor/react/react-dom-client.js";
import { html } from "./lib.js";
import { Office } from "./office.js";
import { App } from "./app.js";
import { VIEWS } from "./views.js";
import { MOVED } from "./place.js";
import { trackKeyboard } from "./keyboard.js";

// The page is written in Chinese: what it shows of the hub's own English is in Chinese too, as on the old page.
if (typeof I18N !== "undefined") I18N.lang = "zh-TW";

// Where there is a box to type in, a phone's keyboard must not cover it: the page is held to what can be seen.
if (MOVED.includes("say")) trackKeyboard(window, document);
else if (MOVED.includes("chat")) trackKeyboard(window, document);

const office = new Office(window);
office.start();
createRoot(document.getElementById("root")).render(html`<${App} office=${office} views=${VIEWS} />`);
