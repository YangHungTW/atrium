// The page's line icons, as the page as it was draws them: paths on a 24 grid, split at "|".
import { html } from "./lib.js";

export const I = {
  board: "M4 5h7v6H4z|M13 5h7v4h-7z|M13 11h7v8h-7z|M4 13h7v6H4z",
  needs: "M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z|M10 20.5a2.2 2.2 0 0 0 4 0",
  reports: "M5 4h14v16H5z|M8 8h8M8 12h8M8 16h5",
  chat: "M4 5h16v11H9l-5 4z|M8 9.5h8M8 12.5h5",
  docs: "M7 3h7l5 5v13H7z|M14 3v5h5|M10 13h6M10 16.5h6",
  plan: "M5 4h14v16H5z|M8.5 9l1.5 1.5L13 7.5|M8.5 15l1.5 1.5L13 13.5|M15 9.5h1M15 15.5h1",
  set: "M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z|M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3a1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.6a1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8a1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1.1a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  reload: "M20 5v5h-5|M19.4 10A8 8 0 1 0 20 14",
};

/** One icon, by its name in I. */
export function Icon({ name }) {
  return html`<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    ${I[name].split("|").map((d, i) => html`<path key=${i} d=${d} />`)}
  </svg>`;
}
