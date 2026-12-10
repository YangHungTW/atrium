#!/usr/bin/env node
// Puts Atrium into the Herdr app: the `atrium` mod, and a layout `atrium-office` that is
// your installed office layout (github.com/DustyPolk/herdr-office) with the mod beside the
// office. Run it again after changing either. It writes only these two things, under
// ~/.config/herdr-app (or $HERDR_APP_HOME).
//
//   node herdr-app/install.mjs [--hub http://127.0.0.1:4800] [--base office] [--width 340] [--board]
//
// With --agy it does one other thing instead, and only that: it registers the office tools in
// Antigravity's global MCP configuration (~/.gemini/config/mcp_config.json, through
// `agy mcp add`), which is the only place agy reads MCP servers from. Every agy on this
// computer then starts that server; for one that is not an office agent it offers no tools.
// Undo it with: agy mcp remove office
//
//   node herdr-app/install.mjs --agy
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { withAtrium, withBoard } from "./layout.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const home = process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app");
const here = dirname(fileURLToPath(import.meta.url));
const hub = arg("hub", "http://127.0.0.1:4800"), base = arg("base", "office"), width = Number(arg("width", "340"));

if (process.argv.includes("--agy")) {
  const script = join(here, "../src/hub/office-mcp.ts");
  try {
    execFileSync("agy", ["mcp", "add", "office", process.execPath, script], { stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    console.error(`Could not register the office tools with Antigravity: ${String(e.stderr ?? e.message).trim()}`);
    process.exit(1);
  }
  console.log(`Antigravity now starts the office tools (${script}) as the MCP server "office".\nAtrium can hire on Antigravity from now on; nothing needs a restart.\nUndo: agy mcp remove office`);
  process.exit(0);
}

if (!existsSync(home)) { console.error(`No Herdr app configuration at ${home}: open the Herdr app once first.`); process.exit(1); }
const from = join(home, "layouts", `${base}.json`);
if (!existsSync(from)) { console.error(`No layout "${base}" at ${from}: install it first (herdr.dev/layouts/DustyPolk/herdr-office).`); process.exit(1); }

cpSync(join(here, "mods/atrium"), join(home, "mods/atrium"), { recursive: true });

// --board: the board layout instead (atrium-board): the board in the sidebar, no office picture.
if (process.argv.includes("--board")) {
  cpSync(join(here, "mods/atrium-board"), join(home, "mods/atrium-board"), { recursive: true });
  const to = join(home, "layouts", "atrium-board.json");
  writeFileSync(to, JSON.stringify(withBoard(JSON.parse(readFileSync(from, "utf8")), { hub, width }), null, 2) + "\n");
  console.log(`Atrium board: ${join(home, "mods/atrium-board")}\nLayout: ${to} (hub ${hub})\nShow it: herdr-app do layout.switch --name atrium-board\nBack: herdr-app do layout.switch --name atrium-office`);
  process.exit(0);
}

const to = join(home, "layouts", "atrium-office.json");
writeFileSync(to, JSON.stringify(withAtrium(JSON.parse(readFileSync(from, "utf8")), { hub, width }), null, 2) + "\n");
console.log(`Atrium mod: ${join(home, "mods/atrium")}\nLayout: ${to} (hub ${hub})\nShow it: herdr-app do layout.switch --name atrium-office`);
