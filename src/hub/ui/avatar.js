// A person's face: DiceBear Notionists from their seed (the same face every time) on a light
// round ground by state, with the platform's badge in the corner. Pages only (it makes blob:
// URLs, as the pages' policy allows no data: images).

import { avatar } from "/vendor/dicebear/dicebear.js";
import { h } from "./dom.js";
import { PLATFORMS, platformTitle } from "./people.js";

export { PLATFORMS, platformTitle, tagClass } from "./people.js";

const urls = new Map();
/** The face's picture as a blob: URL, made once a seed. */
export function faceUrl(seed) {
  const key = String(seed);
  if (!urls.has(key)) urls.set(key, URL.createObjectURL(new Blob([avatar(key)], { type: "image/svg+xml" })));
  return urls.get(key);
}

/** What a face's ring says, for who cannot see it. */
const STATE = { working: "工作中", waiting: "等你", idle: "待命", offline: "離線" };

/**
 * A face for a member of buildBoard(): .av with its state's ground and ring, and the badge.
 * `check`: the person checks (a green ring instead of cyan). `size` in px.
 */
export function face(m, { size, badge = true } = {}) {
  const check = (m.tag ?? "").startsWith("檢查");
  return h("div", { class: `av s-${m.state}${check ? " check" : ""}`, role: "img", "aria-label": STATE[m.state] ?? m.state, style: size ? `width:${size}px;height:${size}px` : null },
    h("img", { src: faceUrl(m.seed ?? m.id), alt: "", draggable: "false" }),
    badge && m.platform ? h("span", { class: `pf pf-${m.platform}`, title: platformTitle(m.platform, m.model) }, PLATFORMS[m.platform]?.mark ?? "?") : null);
}
