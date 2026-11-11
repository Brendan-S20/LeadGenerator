/**
 * The back house nav, one list for the layout and the screenshot script.
 * Domains, Change requests, Intake, Offers and Take-downs joined it in issue #97; before
 * that they were linked only from the overview. Command joined it in issue #70, Gallery in issue #66, Indexing in issue #41.
 */
export const OPS_NAV: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/ops", label: "Overview" },
  { href: "/ops/prospects", label: "Prospects" },
  { href: "/ops/subscriptions", label: "Subscriptions" },
  { href: "/ops/domains", label: "Domains" },
  { href: "/ops/change-requests", label: "Change requests" },
  { href: "/ops/command", label: "Command" },
  { href: "/ops/intake", label: "Intake" },
  { href: "/ops/offers", label: "Offers" },
  { href: "/ops/gallery", label: "Gallery" },
  { href: "/ops/takedowns", label: "Take-downs" },
  { href: "/ops/indexing", label: "Indexing" },
  { href: "/ops/interest", label: "Interest" },
  { href: "/ops/outbox", label: "Outbox" },
  { href: "/ops/stock", label: "Stock" },
  { href: "/ops/uploads", label: "Uploads" },
  { href: "/ops/account", label: "Account" },
];
