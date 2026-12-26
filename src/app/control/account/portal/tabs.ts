/**
 * The subscriber portal's six tabs (issue #172): one model for the nav, the
 * page, the tests and the fixture walk-through. A tab is a query value on
 * /account (`?tab=site`), not a route of its own, so every existing server
 * action keeps redirecting to `/account?<code>` exactly as it does today and
 * the page still reads every code it reads now. With no `tab`, the page picks
 * the tab the code belongs to (`tabFor`), so a "Request received." line lands
 * on Requests and a domain line on Plan & domain, never on a tab that does not
 * draw it. Pure.
 */

export type PortalTab = "overview" | "site" | "requests" | "photos" | "plan" | "help";

export interface PortalTabDef {
  readonly id: PortalTab;
  readonly label: string;
}

export const PORTAL_TABS: readonly PortalTabDef[] = [
  { id: "overview", label: "Overview" },
  { id: "site", label: "My site" },
  { id: "requests", label: "Requests" },
  { id: "photos", label: "Photos" },
  { id: "plan", label: "Plan & domain" },
  { id: "help", label: "Help" },
];

const IDS: ReadonlySet<string> = new Set(PORTAL_TABS.map((t) => t.id));

export function isPortalTab(value: unknown): value is PortalTab {
  return typeof value === "string" && IDS.has(value);
}

/** The href of a tab, with an optional anchor on it. Overview is bare /account. */
export function tabHref(tab: PortalTab, anchor?: string): string {
  const base = tab === "overview" ? "/account" : `/account?tab=${tab}`;
  return anchor ? `${base}#${anchor.replace(/^#/, "")}` : base;
}

/**
 * The query codes the page reads, and the tab whose sections draw each line.
 * `error` is not here: an error line draws on every tab.
 */
const CODE_TAB: ReadonlyArray<readonly [string, PortalTab]> = [
  ["facts", "site"],
  ["publish", "site"],
  ["address", "site"],
  ["reviews", "site"],
  ["replies", "site"],
  ["directory", "site"],
  ["gbp", "site"],
  ["gbp_sync", "site"],
  ["gbp_q", "site"],
  ["gbp_off", "site"],
  ["gbp_on", "site"],
  // A second location's save line (Command) draws on My site, with its section.
  ["locations", "site"],
  ["shop", "site"],
  // Issue #211: the offer lines (a corrected offer after an ops takedown) draw on My site.
  ["offer", "site"],
  ["change", "requests"],
  ["calls", "requests"],
  ["alerts", "requests"],
  ["texts", "requests"],
  ["c_from", "requests"],
  ["c_to", "requests"],
  ["c_source", "requests"],
  ["domain", "plan"],
  ["plan", "plan"],
  ["addon", "plan"],
  ["canceled", "plan"],
  ["cancel", "plan"],
  ["checkout_session", "plan"],
  ["call", "help"],
  ["gallery", "photos"],
];

export function tabFor(query: Readonly<Record<string, string | undefined>>): PortalTab {
  if (isPortalTab(query.tab)) return query.tab;
  for (const [code, tab] of CODE_TAB) if (query[code] !== undefined && query[code] !== "") return tab;
  return "overview";
}
