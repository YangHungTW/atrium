// The directory of services the Connect page offers, by what they are for: how each is set up
// ("one-click", or what the user must bring first, and where), how it signs in, whether that can
// be done from another computer, and the three steps of connecting it. Written out here, not
// read from anything a connection holds: nothing in it is a secret.
import { offsiteOf, type Auth, type Category, type Kind, type Offsite } from "./connect.ts";
import type { SafeFetch } from "./safe-net.ts";

/** How a service is set up: in one step, after the user brings something (needs), or not on this computer. */
export type Setup = "one-click" | "needs-user" | "unavailable";
/** What connecting it starts: a remote server the hub knows (preset), a service built into the hub, or a kind. */
export type DirectoryAction = `preset:${PresetId}` | "builtin:google" | "kind:gmail" | "kind:line";

export interface DirectoryEntry {
  id: string;
  label: string;
  /** What is in it, in a few words. */
  about?: string;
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
export interface Preset {
  label: string;
  url: string;
  category: Category;
  about?: string;
  /** Signed in with a token the user types on this computer (checked first), sent with `headers` on every request; otherwise with OAuth. */
  token?: "github";
  headers?: Record<string, string>;
  /** Its sign-in comes back to the Mac alone (localhost): a redirect to the office's public address is refused at registration. */
  macOnly?: true;
}
export const PRESETS = {
  notion: { label: "Notion", url: "https://mcp.notion.com/mcp", category: "docs", about: "Pages and databases" },
  // GitHub's own MCP server, its read tools alone (X-MCP-Readonly), with a fine-grained token that reads.
  github: { label: "GitHub (read-only)", url: "https://api.githubcopilot.com/mcp/", category: "code", token: "github", headers: { "X-MCP-Readonly": "true" } },
  // Each service's own server, at the address it publishes. All of them register the office by
  // themselves (RFC 7591) and sign in with PKCE, tried on 2026-12-12: one that does neither (Slack,
  // Asana, HubSpot, Box, and Figma, which refuses who it does not know) is not one click, and not here.
  linear: { label: "Linear", url: "https://mcp.linear.app/mcp", category: "projects", about: "Issues, projects and cycles" },
  atlassian: { label: "Atlassian (Jira and Confluence)", url: "https://mcp.atlassian.com/v1/mcp", category: "projects", about: "Jira issues and Confluence pages" },
  clickup: { label: "ClickUp", url: "https://mcp.clickup.com/mcp", category: "projects", about: "Tasks, lists and docs" },
  monday: { label: "monday.com", url: "https://mcp.monday.com/mcp", category: "projects", about: "Boards and items" },
  todoist: { label: "Todoist", url: "https://ai.todoist.net/mcp", category: "projects", about: "Your tasks and projects" },
  airtable: { label: "Airtable", url: "https://mcp.airtable.com/mcp", category: "projects", about: "Bases, tables and records" },
  granola: { label: "Granola", url: "https://mcp.granola.ai/mcp", category: "docs", about: "Meeting notes" },
  // Dropbox and Vercel register a client only for a redirect back to this Mac (localhost), tried on 2026-12-14: signed in on the Mac alone.
  dropbox: { label: "Dropbox", url: "https://mcp.dropbox.com/mcp", category: "calendar-files", about: "Files and folders", macOnly: true },
  gitlab: { label: "GitLab", url: "https://gitlab.com/api/v4/mcp", category: "code", about: "Projects, issues and merge requests on gitlab.com" },
  sentry: { label: "Sentry", url: "https://mcp.sentry.dev/mcp", category: "code", about: "Errors and their traces" },
  vercel: { label: "Vercel", url: "https://mcp.vercel.com", category: "code", about: "Projects, deployments and their logs", macOnly: true },
  cloudflare: { label: "Cloudflare", url: "https://mcp.cloudflare.com/mcp", category: "code", about: "Workers, storage and DNS" },
  supabase: { label: "Supabase", url: "https://mcp.supabase.com/mcp", category: "code", about: "Projects and their databases" },
  canva: { label: "Canva", url: "https://mcp.canva.com/mcp", category: "design", about: "Designs and brand kits" },
  miro: { label: "Miro", url: "https://mcp.miro.com", category: "design", about: "Boards" },
  webflow: { label: "Webflow", url: "https://mcp.webflow.com/mcp", category: "design", about: "Sites, pages and their content" },
  stripe: { label: "Stripe", url: "https://mcp.stripe.com", category: "business", about: "Payments, customers and invoices" },
  paypal: { label: "PayPal", url: "https://mcp.paypal.com/mcp", category: "business", about: "Invoices, orders and transactions" },
  intercom: { label: "Intercom", url: "https://mcp.intercom.com/mcp", category: "business", about: "Conversations and contacts" },
  zapier: { label: "Zapier", url: "https://mcp.zapier.com/api/v1/connect", category: "business", about: "The actions you set up at Zapier, in other apps" },
} satisfies Record<string, Preset>;
export type PresetId = keyof typeof PRESETS;

/** Where a GitHub token is checked before it is kept. */
export const GITHUB_API = "https://api.github.com";
/** What GitHub calls its tokens other than fine-grained ones: classic (ghp_, whose repo scope writes too), OAuth apps', apps', users' and refresh tokens. */
const NOT_FINE_GRAINED = /^(ghp|gho|ghs|ghu|ghr)_/;

/**
 * A GitHub token, before it is kept: a fine-grained one (github_pat_…) alone, and one GitHub says
 * is good (GET /user, 200). What it may do cannot be read back: GitHub has no API for a
 * fine-grained token's permissions, so the page asks for read-only Contents and Metadata.
 * Neither the token nor anything of it is in what is thrown.
 */
export async function checkGithubToken(token: string, fetch: SafeFetch, api = GITHUB_API): Promise<{ login?: string }> {
  if (NOT_FINE_GRAINED.test(token)) throw new Error("That is a classic GitHub token (ghp_, gho_, ghs_…), whose access to repositories includes writing: it is not kept. Make a fine-grained token (github_pat_…) with read-only Contents and Metadata.");
  if (!/^github_pat_[A-Za-z0-9_]{20,255}$/.test(token)) throw new Error("That is not a fine-grained GitHub token: those start with github_pat_.");
  let r;
  try {
    r = await fetch(`${api}/user`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "atrium-hub" }, maxBytes: 256 * 1024, timeoutMs: 15_000 });
  } catch (err: any) {
    throw new Error(`GitHub could not be reached to check the token: ${String(err?.message ?? err).replaceAll(token, "…")}`);
  }
  if (r.status === 401) throw new Error("GitHub did not accept this token (401): it may be mistyped, expired or revoked.");
  if (r.status !== 200) throw new Error(`GitHub did not confirm this token (${r.status}).`);
  let login: unknown;
  try { login = JSON.parse(r.body.toString("utf8"))?.login; } catch { login = undefined; }
  return typeof login === "string" && /^[A-Za-z0-9-]{1,39}$/.test(login) ? { login } : {};
}
export const presetOf = (source: string): PresetId | undefined => (source.startsWith("preset:") && Object.hasOwn(PRESETS, source.slice(7)) ? (source.slice(7) as PresetId) : undefined);

/** The order the groups are shown in, whatever is listed. */
const ORDER: Category[] = ["mail", "calendar-files", "docs", "projects", "code", "design", "chat", "business", "other"];
export const STEPS: [string, string, string] = ["Choose the service", "Allow access", "Choose the offices"];

/** What the directory needs of the hub: its kinds (whether Gmail and LINE can run here) and whether OAuth can be signed in from elsewhere now. */
/** Why a service whose sign-in comes back to the Mac alone is signed in there. */
export const MAC_ONLY: Offsite = { why: "This service sends its sign-in back to the Mac that runs Atrium alone (localhost), never to the office's public address.", how: "On the Mac that runs Atrium, open the Connect page and do it there." };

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
      needs: { what: "A Google Cloud OAuth client: the one Gmail's connector already uses on this Mac, or a JSON file (web application or desktop)", where: "Uploaded on the Connect page of this Mac" },
      steps: STEPS, action: "builtin:google",
    },
    // Every remote server known by name that is signed in on its own page.
    ...(Object.entries(PRESETS) as [PresetId, Preset][]).filter(([, p]) => !p.token).map(([id, p]): DirectoryEntry => ({
      id, label: p.label, about: p.about, category: p.category, auth: "oauth", offsite: "macOnly" in p ? MAC_ONLY : oauthOffsite(), setup: "one-click", steps: STEPS, action: `preset:${id}`,
    })),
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
