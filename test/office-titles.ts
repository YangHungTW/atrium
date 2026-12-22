// The titles the office itself gives to what it hands someone to do, read out of its source: every
// `title:` written in English in src/hub/hub.ts and src/engines/builtin.ts. A test of how the page says
// them (src/hub/web/state.js) asks here, so a title added to the office is a title the test knows.
import { readFileSync } from "node:fs";

const SOURCES = ["../src/hub/hub.ts", "../src/engines/builtin.ts"];
/** What stands for somebody's own words in a title (a name, another title): no Latin letter in it. */
export const OWN = "甲";

/**
 * Each title as the office can write it: `sample` with OWN where somebody's words go (each way of a choice between two
 * fixed words is a sample of its own), `start` the fixed English it begins with, `at` where it is written.
 */
export function officeTitles(): { sample: string; start: string; at: string }[] {
  const out: { sample: string; start: string; at: string }[] = [];
  for (const file of SOURCES) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const m of text.matchAll(/\btitle: (?:`((?:[^`\\]|\\.)*)`|"([^"\n]*)")/g)) {
      const raw = m[1] ?? m[2];
      if (!/^[A-Z]/.test(raw)) continue;
      const at = `${file.replace("../", "")}:${text.slice(0, m.index).split("\n").length}`;
      // A choice between two fixed words (stuck or finished), or a fixed word when a name is missing: every way is a sample.
      let ways = [raw];
      for (const re of [/\$\{[^{}]*\? "([^"]*)" : "([^"]*)"\}/, /\$\{[^{}]*\?\? "([^"]*)"\}/]) {
        ways = ways.flatMap((w) => { const c = re.exec(w); return c ? [...c.slice(1).map((word) => w.replace(c[0], word)), ...(c.length === 2 ? [w.replace(c[0], OWN)] : [])] : [w]; });
      }
      for (const way of ways) {
        const sample = way.replace(/\$\{[^{}]*\}/g, OWN);
        out.push({ sample, start: /^[A-Za-z' ]*[A-Za-z]/.exec(sample.split(OWN)[0].split(":")[0])?.[0] ?? "", at });
      }
    }
  }
  return out;
}
