#!/usr/bin/env node
// Puts Openplan into the Herdr app: the `openplan` mod, and a layout `openplan-office` that is
// your installed office layout (github.com/DustyPolk/herdr-office) with the mod beside the
// office. Run it again after changing either. It writes only these two things, under
// ~/.config/herdr-app (or $HERDR_APP_HOME).
//
//   node herdr-app/install.mjs [--hub http://127.0.0.1:4800] [--base office] [--width 340]
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { withOpenplan } from "./layout.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const home = process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app");
const here = dirname(fileURLToPath(import.meta.url));
const hub = arg("hub", "http://127.0.0.1:4800"), base = arg("base", "office"), width = Number(arg("width", "340"));

if (!existsSync(home)) { console.error(`No Herdr app configuration at ${home}: open the Herdr app once first.`); process.exit(1); }
const from = join(home, "layouts", `${base}.json`);
if (!existsSync(from)) { console.error(`No layout "${base}" at ${from}: install it first (herdr.dev/layouts/DustyPolk/herdr-office).`); process.exit(1); }

cpSync(join(here, "mods/openplan"), join(home, "mods/openplan"), { recursive: true });

const to = join(home, "layouts", "openplan-office.json");
writeFileSync(to, JSON.stringify(withOpenplan(JSON.parse(readFileSync(from, "utf8")), { hub, width }), null, 2) + "\n");
console.log(`Openplan mod: ${join(home, "mods/openplan")}\nLayout: ${to} (hub ${hub})\nShow it: herdr-app do layout.switch --name openplan-office`);
