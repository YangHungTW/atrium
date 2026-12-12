// Which agent a call of an office tool comes from. An id is no proof: every agent can read the
// others' ids. So each agent is given a key of its own when it is started, in a file only the
// user's account may read (its path in the environment of the office bridge, never the key on a
// command line, which every account of this computer may list), and the hub takes an office tool
// only with the key of the agent it is asked for.
//
// A key is made from the agent's id and a secret of the hub's, kept in its database: nothing to
// store for each agent, the same after a restart (agents outlive the hub), and worth nothing
// once the agent has left, since the hub also asks that it still works here.
//
// Not a wall between agents that run any program: they are the same account of this computer and
// may read each other's files. It ends taking another's place with nothing but a public id.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Store } from "./store.ts";

const SECRET = "keySecret";

export class Keys {
  #secret: Buffer;

  constructor(store: Pick<Store, "get" | "set">) {
    let kept = store.get<string>(SECRET);
    if (!kept) store.set(SECRET, (kept = randomBytes(32).toString("hex")));
    this.#secret = Buffer.from(kept, "hex");
  }

  /** The key of an agent, for its office tools. */
  agent(id: string): string { return createHmac("sha256", this.#secret).update(`agent:${id}`).digest("base64url"); }
  isAgent(id: string, given: string | undefined): boolean {
    const a = Buffer.from(this.agent(id)), b = Buffer.from(String(given ?? ""));
    return a.length === b.length && timingSafeEqual(a, b);
  }
}

/** The key a request carries: `Authorization: Bearer <key>`. */
export function keyOf(header: string | undefined): string | undefined {
  return /^Bearer ([\w-]{1,200})$/.exec(header ?? "")?.[1];
}

/** Write a key to a file that only the user's account may read, also when it was there already. */
export function writeKey(file: string, key: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, key, { mode: 0o600 });
  chmodSync(file, 0o600);
}
