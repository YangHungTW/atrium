#!/usr/bin/env node
// `npm test`: every test file (or the ones named after `npm test --`), run by node's own test runner,
// with one thing mended in the environment first.
//
// PATH: folders that are not there are dropped. npm puts nine in front of it for a script (a
// node_modules/.bin for this folder and every folder above it, and its node-gyp's). Starting a program
// by its name (git, node, sh: the hub does it thousands of times in a run) then tries each of them
// first, and on macOS every try that fails holds the program's start back. Measured: test/hub.test.ts
// takes 14 s as `node --test` runs it, 37 s under npm's PATH and 16 s with this; the whole run, 268 s
// under npm's PATH and 125 s without. Nothing can be found in a folder that is not there, so nothing
// is lost. (Here and not in a module loaded before each test file: loading one moves when Node says
// its warnings, which a test that reads the log then sees.)
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter } from "node:path";

const PATH = (process.env.PATH ?? "").split(delimiter).filter((dir) => dir && existsSync(dir)).join(delimiter);
const asked = process.argv.slice(2);
const files = asked.some((a) => !a.startsWith("-")) ? [] : ["test/**/*.test.ts"];
const run = spawn(process.execPath, ["--test", "--test-timeout=300000", ...asked, ...files], { stdio: "inherit", env: { ...process.env, PATH } });
run.on("error", (e) => { console.error(e.message); process.exit(1); });
run.on("close", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
