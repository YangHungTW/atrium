// Deterministic look for an employee: the same id always yields the same
// gender, name and sprite seed, so a character never changes appearance.
import { createHash } from "node:crypto";
import type { Platform } from "../core/types.ts";

const NAMES = {
  f: ["Mika", "Yuna", "Lena", "Aria", "Noor", "Ines", "Sora", "Vera", "Hana", "Cleo", "Elif", "Rina"],
  m: ["Otto", "Kai", "Leo", "Idris", "Mateo", "Ren", "Nils", "Emir", "Tomas", "Arlo", "Jun", "Yusuf"],
};

export interface Persona {
  gender: "f" | "m";
  name: string;
  seed: number;
}

export function persona(id: string, taken: Set<string> = new Set()): Persona {
  const hash = createHash("sha256").update(id).digest();
  const seed = hash.readUInt32BE(0);
  const gender: "f" | "m" = hash[4] % 2 === 0 ? "f" : "m";
  const pool = NAMES[gender];
  let name = pool[hash[5] % pool.length];
  for (let i = 1; taken.has(name) && i < pool.length; i++) name = pool[(hash[5] + i) % pool.length];
  if (taken.has(name)) name = `${name} ${(seed % 90) + 10}`;
  return { gender, name, seed };
}

export const PLATFORM_LABEL: Record<Platform, string> = { claude: "Claude Code", codex: "Codex", agy: "Antigravity", pi: "Pi" };
