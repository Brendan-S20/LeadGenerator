/**
 * The back house's navigation, one model for the layout, every page head, the
 * redirect stubs, the tests and the screenshot script (issue #169, phase 2 of
 * the redesign, #167). Six destinations replace the fifteen top-level links
 * the console carried before; each old page is a sub-page of one destination
 * now, and every old URL still answers (ADR-0057):
 *
 *   - a page whose directory held only the page and its own helpers moved
 *     under its destination, and its old path is a redirect stub that keeps
 *     the query string (`movedTo`), so a form target or a bookmark that still
 *     names the old path lands on the same records;
 *   - a page with dynamic children (`prospects/[slug]`, `indexing/[slug]`,
 *     `shop/catalog/[slug]`), a confirm step reached from a form, or a page
 *     behind a code flag that is off (`gbp`, `shop`) stays at its path and is
 *     listed as a sub-page of its destination; phase 3 (#170) and phase 4
 *     (#171) rebuild those and decide their final addresses.
 *
 * A feature that is not available is not in primary navigation: Offers and
 * the owner gallery are sub-pages, the Business Profile and shop pages are
 * listed only while their flags are on. Nothing here reads a flag; the
 * caller passes `NavFlags` from the flag modules so this module stays pure.
 */

import type { Route } from "next";

export type DestinationId = "home" | "requests" | "businesses" | "work" | "media" | "settings";

/** A code flag a sub-page is listed behind. */
export type PageFlag = "gbp" | "shop";

export interface NavFlags {
  readonly gbp: boolean;
  readonly shop: boolean;
}

export interface OpsPage {
  readonly href: string;
  readonly label: string;
  /** Listed only while this flag is on. */
  readonly flag?: PageFlag;
  /** Path prefixes that count as this tab when a page under them has no tab of its own (a record, a confirm step). */
  readonly also?: readonly string[];
}

export interface Destination {
  readonly id: DestinationId;
  readonly href: string;
  readonly label: string;
  /** The one-line job, from the issue's table. */
  readonly job: string;
  /** The sub-pages, the first one being what the destination itself shows. */
  readonly pages: readonly OpsPage[];
}

export const DESTINATIONS: readonly Destination[] = [
  {
    id: "home",
    href: "/ops",
    label: "Home",
    job: "Priorities, pipeline, service health",
    pages: [{ href: "/ops", label: "Home" }],
  },
  {
    id: "requests",
    href: "/ops/requests",
    label: "Requests",
    job: "Triage inquiries and start work",
    pages: [
      { href: "/ops/requests", label: "Inbox" },
      { href: "/ops/requests/interest", label: "Interest form list" },
    ],
  },
  {
    id: "businesses",
    href: "/ops/businesses",
    label: "Businesses",
    job: "Find a business and manage its full record",
    pages: [
      { href: "/ops/businesses", label: "All businesses", also: ["/ops/prospects/", "/ops/generation/"] },
      { href: "/ops/businesses/subscriptions", label: "Subscriptions", also: ["/ops/subscriptions/"] },
      { href: "/ops/businesses/domains", label: "Domains", also: ["/ops/domains/"] },
      { href: "/ops/businesses/command", label: "Command" },
      { href: "/ops/businesses/offers", label: "Offers" },
      { href: "/ops/gbp", label: "Business Profile", flag: "gbp" },
      { href: "/ops/shop", label: "Stripe Connect", flag: "shop" },
      { href: "/ops/shop/catalog", label: "Shop catalogs", flag: "shop", also: ["/ops/shop/catalog/"] },
    ],
  },
  {
    id: "work",
    href: "/ops/work",
    label: "Work queue",
    job: "Tasks with owners and due dates",
    pages: [
      { href: "/ops/work", label: "All tasks" },
      { href: "/ops/work/takedowns", label: "Take-down ledger" },
      { href: "/ops/indexing", label: "Indexing", also: ["/ops/indexing/"] },
    ],
  },
  {
    id: "media",
    href: "/ops/media",
    label: "Media",
    job: "Stock and owner images",
    pages: [
      { href: "/ops/media", label: "Stock", also: ["/ops/stock/"] },
      { href: "/ops/media/uploads", label: "Owner uploads", also: ["/ops/uploads/"] },
      { href: "/ops/media/gallery", label: "Owner gallery" },
    ],
  },
  {
    id: "settings",
    href: "/ops/settings",
    label: "Settings",
    job: "Account, service config, diagnostics",
    pages: [
      { href: "/ops/settings", label: "Your account" },
      { href: "/ops/settings/outbox", label: "Outbox" },
      { href: "/ops/settings/health", label: "Service health" },
    ],
  },
];

/**
 * Every old top-level path and where it went. Each key has a redirect stub
 * `page.tsx` at its old directory that answers with `movedTo`; the test in
 * `ops-nav.test.ts` reads the tree and fails on a key without one, a value
 * without a page, or a page directory nobody lists.
 */
export const MOVED: Readonly<Record<string, string>> = {
  "/ops/intake": "/ops/requests",
  "/ops/interest": "/ops/requests/interest",
  "/ops/prospects": "/ops/businesses",
  "/ops/subscriptions": "/ops/businesses/subscriptions",
  "/ops/domains": "/ops/businesses/domains",
  "/ops/command": "/ops/businesses/command",
  "/ops/offers": "/ops/businesses/offers",
  "/ops/change-requests": "/ops/work",
  "/ops/takedowns": "/ops/work/takedowns",
  "/ops/stock": "/ops/media",
  "/ops/uploads": "/ops/media/uploads",
  "/ops/gallery": "/ops/media/gallery",
  "/ops/account": "/ops/settings",
  "/ops/outbox": "/ops/settings/outbox",
};

/** The flags as production has them today: both off. The layout reads the real ones. */
export const FLAGS_OFF: NavFlags = { gbp: false, shop: false };

export function visiblePages(destination: Destination, flags: NavFlags): readonly OpsPage[] {
  return destination.pages.filter((p) => p.flag === undefined || flags[p.flag]);
}

export function destinationById(id: DestinationId): Destination {
  const found = DESTINATIONS.find((d) => d.id === id);
  if (!found) throw new Error(`no destination ${id}`);
  return found;
}

/** The page a browser path belongs to: an exact sub-page, or the one whose `also` prefix covers it. Null for a path nothing lists. */
export function pageOf(path: string): { readonly destination: Destination; readonly page: OpsPage } | null {
  const bare = path.split("?")[0] ?? path;
  for (const destination of DESTINATIONS) {
    const exact = destination.pages.find((p) => p.href === bare);
    if (exact) return { destination, page: exact };
  }
  for (const destination of DESTINATIONS) {
    const under = destination.pages.find((p) => (p.also ?? []).some((prefix) => bare.startsWith(prefix)));
    if (under) return { destination, page: under };
  }
  const moved = MOVED[bare];
  return moved ? pageOf(moved) : null;
}

/** The destination a path sits under. Home for `/ops`; null for a path nothing lists. */
export function destinationOf(path: string): Destination | null {
  return pageOf(path)?.destination ?? null;
}

type Query = Readonly<Record<string, string | readonly string[] | undefined>>;

/**
 * Where an old path's request goes, with its query string intact, so a
 * result banner (`?audit=failed`, `?life=paused`) a write route sent back to
 * the old path still reaches the page that explains it.
 */
export function movedTo(oldPath: string, query: Query = {}): Route {
  const target = MOVED[oldPath];
  if (!target) throw new Error(`${oldPath} did not move`);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value as string]) params.append(key, v);
  }
  const qs = params.toString();
  // `typedRoutes` wants a literal route type; the targets are the static paths this module lists, checked by ops-nav.test.ts against the tree.
  return (qs ? `${target}?${qs}` : target) as Route;
}

/**
 * Every page the nav can reach with the given flags, flat, in destination
 * order: what the old `OPS_NAV` list was, kept for the tests and the
 * screenshot script that enumerate the console.
 */
export function navPages(flags: NavFlags = FLAGS_OFF): readonly OpsPage[] {
  return DESTINATIONS.flatMap((d) => visiblePages(d, flags));
}
