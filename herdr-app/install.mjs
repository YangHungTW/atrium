#!/usr/bin/env node
// Puts Atrium into the Herdr app: the `atrium` mod, and a layout `atrium-<name>` that is one of
// your Herdr layouts with the mod in it. By default that is `atrium-office`, from your installed
// office layout (github.com/DustyPolk/herdr-office). Any other layout works too: give its name
// (a file `layouts/<name>.json` of the Herdr app) or a layout file. Run it again after changing
// either, or with another layout to change to it. It writes only the mod and `atrium-<name>`,
// under ~/.config/herdr-app (or $HERDR_APP_HOME): the layout it starts from is only read.
//
//   node herdr-app/install.mjs [--layout office|<name>|<file.json>] [--hub http://127.0.0.1:4800] [--width 340]
//   node herdr-app/install.mjs --list     # the Herdr layouts there are, and where Atrium would go
//
// `--base <name>` is the older name of `--layout`.
//
// With --agy it does one other thing instead, and only that: it registers the office tools in
// Antigravity's global MCP configuration (~/.gemini/config/mcp_config.json, through
// `agy mcp add`), which is the only place agy reads MCP servers from. Every agy on this
// computer then starts that server; for one that is not an office agent it offers no tools.
// Undo it with: agy mcp remove office
//
//   node herdr-app/install.mjs --agy
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { placeOf, withAtrium } from "./layout.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const home = process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app");
const here = dirname(fileURLToPath(import.meta.url));
const hub = arg("hub", "http://127.0.0.1:4800"), base = arg("layout", arg("base", "office")), width = Number(arg("width", "340"));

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

const WHERE = { spaces: "under the list of spaces", office: "beside the office", edge: "at the right edge", atrium: "has Atrium already (made by this installer)" };
if (process.argv.includes("--list")) {
  // Only reads: each layout of the Herdr app, and where Atrium would go in it.
  const dir = join(home, "layouts");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    let where;
    try { where = WHERE[placeOf(JSON.parse(readFileSync(join(dir, file), "utf8")))]; } catch { where = "not a layout this installer can read"; }
    console.log(`${file.slice(0, -".json".length).padEnd(24)} ${where}`);
  }
  console.log(`\nUse one: node herdr-app/install.mjs --layout <name>`);
  process.exit(0);
}

// A name is a layout of the Herdr app; a path (with a / or ending in .json) is a layout file.
const file = base.includes("/") || base.endsWith(".json");
const name = file ? basename(base, ".json") : base;
const from = file ? resolve(base) : join(home, "layouts", `${name}.json`);
if (!existsSync(from)) { console.error(file ? `No layout file at ${from}.` : `No layout "${name}" at ${from}: install it first (herdr.dev/layouts/DustyPolk/herdr-office), or see the ones there are with --list.`); process.exit(1); }
if (name.startsWith("atrium-")) { console.error(`"${name}" is a layout this installer made: give the one it was made from (${name.slice("atrium-".length)}).`); process.exit(1); }

cpSync(join(here, "mods/atrium"), join(home, "mods/atrium"), { recursive: true });

const to = join(home, "layouts", `atrium-${name}.json`);
writeFileSync(to, JSON.stringify(withAtrium(JSON.parse(readFileSync(from, "utf8")), { hub, width }), null, 2) + "\n");
console.log(`Atrium mod: ${join(home, "mods/atrium")}\nLayout: ${to} (hub ${hub})\nShow it: herdr-app do layout.switch --name atrium-${name}`);
