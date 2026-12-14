#!/usr/bin/env node
// Runs before `npm start` and `npm test`. Atrium has no build step: Node runs its .ts files
// itself, which an older Node cannot (it stops with ERR_UNKNOWN_FILE_EXTENSION). Say so plainly.
import { readFileSync } from "node:fs";

const need = Number(/\d+/.exec(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).engines.node)[0]);
const have = Number(process.versions.node.split(".")[0]);
if (have < need) {
  console.error(`Atrium needs Node.js ${need} or later; this is Node ${process.versions.node} (${process.execPath}).
Atrium runs its TypeScript directly, which older versions cannot do (ERR_UNKNOWN_FILE_EXTENSION ".ts").
Install Node ${need}+ (nodejs.org, or your version manager), then run this again.`);
  process.exit(1);
}
