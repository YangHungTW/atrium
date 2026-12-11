// The directory of services the Connect page offers, by what they are for: how each is set up
// ("one-click", or what the user must bring first, and where), how it signs in, whether that can
// be done from another computer, and the three steps of connecting it. Written out here, not
// read from anything a connection holds: nothing in it is a secret.
import { offsiteOf, type Auth, type Category, type Kind, type Offsite } from "./connect.ts";

/** How a service is set up: in one step, after the user brings something (needs), or not on this computer. */
export type Setup = "one-click" | "needs-user" | "unavailable";
/** What connecting it starts: a remote server the hub knows (preset), a service built into the hub, or a kind. */
export type DirectoryAction = "preset:notion" | "preset:github" | "builtin:google" | "kind:gmail" | "kind:line";

export interface DirectoryEntry {
  id: string;
  label: string;
  category: Category;
  /** How it is signed in, as the directory says it: on the service's page, with a token, or nothing to type here. */
  auth: "none" | "token" | "oauth";
  offsite: Offsite;
  setup: Setup;
  /** needs-user only: what the user brings, and where it is given to the office. */
  needs?: { what: string; where: string };
  /** Choose the service, allow access, choose the offices. */
  steps: [string, string, string];
  action: DirectoryAction;
}

export interface DirectoryGroup { category: Category; entries: DirectoryEntry[] }

/**
 * The remote servers the hub knows by name (POST /api/connections {source: "preset:<id>"}): their
 * own https address, signed in with OAuth (the client registered on the fly, with PKCE), open to
 * no office and with every tool closed until the user opens them.
 */
export const PRESETS = {
  notion: { label: "Notion", url: "https://mcp.notion.com/mcp", category: "docs" as Category },
} as const;
export type PresetId = keyof typeof PRESETS;
export const presetOf = (source: string): PresetId | undefined => (source.startsWith("preset:") && Object.hasOwn(PRESETS, source.slice(7)) ? (source.slice(7) as PresetId) : undefined);

/** The order the groups are shown in, whatever is listed. */
const ORDER: Category[] = ["mail", "calendar-files", "docs", "code", "chat", "other"];
export const STEPS: [string, string, string] = ["Choose the service", "Allow access", "Choose the offices"];

/** What the directory needs of the hub: its kinds (whether Gmail and LINE can run here) and whether OAuth can be signed in from elsewhere now. */
export interface DirectoryContext { kinds: readonly Kind[]; blocked: (k: Kind) => unknown; offsiteOAuth?: () => Offsite }

export function directory(ctx: DirectoryContext): DirectoryGroup[] {
  const oauthOffsite = () => offsiteOf({ auth: "oauth", runsHere: false, oauth: ctx.offsiteOAuth?.() });
  /** A kind of the hub's, as it is now: unavailable when this computer does not have it or cannot run it. */
  const kind = (id: "gmail" | "line", auth: DirectoryEntry["auth"], offsiteAuth: Auth): Pick<DirectoryEntry, "setup" | "offsite" | "auth"> => {
    const k = ctx.kinds.find((x) => x.id === id);
    return { auth, offsite: offsiteOf({ auth: offsiteAuth, runsHere: true }), setup: !k || ctx.blocked(k) ? "unavailable" : "one-click" };
  };
  const entries: DirectoryEntry[] = [
    { id: "gmail", label: "Gmail", category: "mail", ...kind("gmail", "oauth", "oauth"), steps: STEPS, action: "kind:gmail" },
    {
      id: "google", label: "Google Calendar and Drive (read-only)", category: "calendar-files", auth: "oauth", offsite: oauthOffsite(), setup: "needs-user",
      needs: { what: "A Google Cloud OAuth client for a web application (its JSON file)", where: "Uploaded on the Connect page of this Mac" },
      steps: STEPS, action: "builtin:google",
    },
    { id: "notion", label: "Notion", category: "docs", auth: "oauth", offsite: oauthOffsite(), setup: "one-click", steps: STEPS, action: "preset:notion" },
    {
      id: "github", label: "GitHub (read-only)", category: "code", auth: "token", offsite: offsiteOf({ auth: "token", runsHere: false }), setup: "needs-user",
      needs: { what: "A fine-grained, read-only GitHub token", where: "The Connect page of this Mac" },
      steps: STEPS, action: "preset:github",
    },
    // LINE signs in with a phone number and a PIN on the phone: nothing to type or allow on a page here.
    { id: "line", label: "LINE", category: "chat", ...kind("line", "none", "phone"), steps: STEPS, action: "kind:line" },
  ];
  return ORDER.map((category) => ({ category, entries: entries.filter((e) => e.category === category) })).filter((g) => g.entries.length);
}
