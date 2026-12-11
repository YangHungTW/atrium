// The design tokens of every Atrium screen: the web pages (/app, /m), and the Herdr board mod,
// which cannot read CSS and takes these colours as they are (faces come to it as SVG files).
// theme.css says the same in CSS; test/ui-shared.test.ts keeps the two equal.

export const TOKENS = {
  dark: {
    bg: "#07090f", card: "#0d1220", card2: "#121a2e", line: "#1f2a48", line2: "#2a3760",
    text: "#e8edf7", muted: "#8a9bbb", dim: "#6f7d99",
    work: "#53e3f0", "work-bg": "#0e3a44", "work-face": "#c9f1f6",
    check: "#4ee39a", "check-bg": "#123a2a", "check-face": "#cdf1dd",
    wait: "#ff5d73", "wait-bg": "#3a1220", "wait-card": "#1a0f17", "wait-line": "#5a1f2c", "wait-face": "#ffd3da",
    plan: "#a99bff", "plan-bg": "#221d45",
    "idle-face": "#dde3ee",
    "pf-claude": "#e9b37a", "pf-agy": "#7fb2ff", "pf-pi": "#c7a6ff", "pf-codex": "#b8c2d6",
  },
  light: {
    bg: "#f3f5fa", card: "#ffffff", card2: "#f6f8fc", line: "#dde3ef", line2: "#c9d2e4",
    text: "#141a2a", muted: "#5a6683", dim: "#8390ab",
    work: "#0a8fa0", "work-bg": "#dcf5f8", "work-face": "#c9f1f6",
    check: "#13824f", "check-bg": "#ddf3e8", "check-face": "#cdf1dd",
    wait: "#d62845", "wait-bg": "#fde4e8", "wait-card": "#fff5f6", "wait-line": "#f3b5c0", "wait-face": "#ffd3da",
    plan: "#5b47d6", "plan-bg": "#ebe8fd",
    "idle-face": "#dde3ee",
    "pf-claude": "#b8742f", "pf-agy": "#2f6fd6", "pf-pi": "#8a5fd6", "pf-codex": "#5a6683",
  },
};

/** A token's colour in a theme ("dark" or "light"). */
export const color = (theme, name) => TOKENS[theme]?.[name] ?? TOKENS.dark[name];
