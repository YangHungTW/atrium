// What every screen says about a person beside their face: the platform badge and its hover
// text, and the colour of their role tag. Pure, so node tests it; avatar.js draws with it.

import { tr } from "./i18n.js";

/** The platforms' badges: a mark and a colour apart from the state colours. */
export const PLATFORMS = {
  claude: { mark: "C", name: "Claude Code" },
  agy: { mark: "G", name: "Antigravity" },
  pi: { mark: "π", name: "Pi" },
  codex: { mark: "X", name: "Codex" },
};

/** What the badge says on hover: the platform and the model; Pi's model is provider/model, so both are named. */
export function platformTitle(platform, model) {
  const p = PLATFORMS[platform]?.name ?? platform ?? "";
  if (!model) return p;
  if (platform === "pi" && model.includes("/")) {
    const [provider, ...rest] = model.split("/");
    return `${p} · ${tr("provider")} ${provider} · ${tr("model")} ${rest.join("/")}`;
  }
  return `${p} · ${model}`;
}

/** A role tag's chip colour ("開發 #2", "檢查 #3", "lead"…): red while they wait, green for checks, cyan while at work. */
export const tagClass = (m) => m.state === "waiting" ? "c-wait" : m.tag.startsWith("檢查") ? "c-check" : m.tag === "lead" || m.tag === "前台" || !m.tag ? "c-dim" : m.state === "working" ? "c-work" : "c-dim";
