/**
 * Hosts, registered domains, and which origins DISCOVER will visit at all.
 *
 * The registered domain is what INV-23's "one request in flight per domain"
 * keys on, and it is the only form of the address the crawl log persists (the
 * INV-22 2026-09-23 ruling: the pointer is read in process and never written).
 *
 * Approximation, stated rather than hidden: without the Public Suffix List this
 * takes the last two labels, or three under a short list of known two-level
 * suffixes. The error direction is deliberate. Where it is wrong it merges two
 * sites into one lane (`a.github.io` and `b.github.io` both key as
 * `github.io`), which makes the rate limit stricter, never looser.
 */

const TWO_LEVEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au", "co.nz", "co.jp",
  "com.br", "com.mx", "co.za", "com.cn", "co.in", "k12.mi.us",
]);

export function isIpLiteral(host: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.startsWith("[") || host.includes(":");
}

export function registeredDomain(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (isIpLiteral(h)) return h;
  const labels = h.split(".");
  if (labels.length <= 2) return h;
  const lastTwo = labels.slice(-2).join(".");
  const lastThree = labels.slice(-3).join(".");
  if (TWO_LEVEL_SUFFIXES.has(lastTwo)) return labels.slice(-3).join(".");
  if (TWO_LEVEL_SUFFIXES.has(lastThree)) return labels.slice(-4).join(".");
  return lastTwo;
}

/** "apex", "www", or "other", for the robots log, which carries no hostname. */
export function hostLabel(host: string): "apex" | "www" | "other" {
  const h = host.toLowerCase();
  const reg = registeredDomain(h);
  if (h === reg) return "apex";
  if (h === `www.${reg}`) return "www";
  return "other";
}

/**
 * Origins that are not a business's own publication, so a crawl of them is not
 * the INV-23 crawl at all.
 *
 * - Google surfaces. A Business Profile site, a Maps link, a short link into
 *   Maps: all Google Maps or Business Profile Content, which INV-21 and INV-22
 *   bar from seeding a preview whatever the mechanism.
 * - Social and directory platforms. Amendment 2026-09-23c under INV-22: "A
 *   business's own page on a social platform is not first-party in that sense:
 *   it sits under the platform's terms, which are unread", and "a compiled
 *   directory whose terms are unread is not a source." BBB was read and fails.
 *
 * A match is a refusal before any request is made. Registry sites are INV-24's
 * and are refused by the same list.
 */
const REFUSED_REGISTERED_DOMAINS: ReadonlyMap<string, string> = new Map([
  ["google.com", "Google surface. INV-21, INV-22."],
  ["goo.gl", "Google short link, typically into Maps. INV-21, INV-22."],
  ["g.page", "Business Profile short link. INV-21, INV-22."],
  ["business.site", "Business Profile generated site. INV-21, INV-22."],
  ["googleusercontent.com", "Google hosted content. INV-21, INV-22."],
  ["facebook.com", "Social platform, terms unread. Amendment 2026-09-23c."],
  ["fb.com", "Social platform, terms unread. Amendment 2026-09-23c."],
  ["instagram.com", "Social platform, terms unread. Amendment 2026-09-23c."],
  ["linkedin.com", "Social platform, terms unread. Amendment 2026-09-23c."],
  ["x.com", "Social platform, terms unread. Amendment 2026-09-23c."],
  ["twitter.com", "Social platform, terms unread. Amendment 2026-09-23c."],
  ["tiktok.com", "Social platform, terms unread. Amendment 2026-09-23c."],
  ["youtube.com", "Social platform, terms unread. Amendment 2026-09-23c."],
  ["nextdoor.com", "Social platform, terms unread. Amendment 2026-09-23c."],
  ["yelp.com", "Directory, terms unread. Amendment 2026-09-23c."],
  ["bbb.org", "Directory, terms read 2026-09-23 and they bar sales and marketing use."],
  ["angi.com", "Directory, terms unread. Amendment 2026-09-23c."],
  ["angieslist.com", "Directory, terms unread. Amendment 2026-09-23c."],
  ["homeadvisor.com", "Directory, terms unread. Amendment 2026-09-23c."],
  ["thumbtack.com", "Directory, terms unread. Amendment 2026-09-23c."],
  ["houzz.com", "Directory, terms unread. Amendment 2026-09-23c."],
  ["yellowpages.com", "Directory, terms unread. Amendment 2026-09-23c."],
  ["manta.com", "Directory, terms unread. Amendment 2026-09-23c."],
  ["mapquest.com", "Directory, terms unread. Amendment 2026-09-23c."],
  ["buildzoom.com", "Directory, terms unread. Amendment 2026-09-23c."],
  ["justia.com", "Directory, terms unread. Amendment 2026-09-23c."],
  ["martindale.com", "Directory, terms unread. Amendment 2026-09-23c."],
  ["michigan.gov", "State registry, automated access forbidden. INV-24."],
  ["state.mi.us", "State registry, automated access forbidden. INV-24."],
]);

export type OriginRefusal =
  | { kind: "not_a_url" }
  | { kind: "scheme" }
  | { kind: "credentials" }
  | { kind: "port" }
  | { kind: "private_host" }
  | { kind: "not_own_site"; why: string };

/**
 * Hosts a production crawler must never be pointed at, whoever supplies the
 * URL: loopback, link-local metadata endpoints, bare IPs, single-label and
 * internal names. DNS rebinding to a private address is not caught here, it
 * needs resolution-time checking in the transport, and is named as open.
 */
function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase();
  if (isIpLiteral(h)) return true;
  if (!h.includes(".")) return true;
  // `.test` is RFC 2606 reserved and never resolves publicly, so it is left
  // open for fixtures; it cannot reach anything in production.
  return /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp|invalid)$/.test(h);
}

export function refuseOrigin(url: URL): OriginRefusal | null {
  if (url.protocol !== "http:" && url.protocol !== "https:") return { kind: "scheme" };
  if (url.username || url.password) return { kind: "credentials" };
  if (url.port && url.port !== "80" && url.port !== "443") return { kind: "port" };
  if (isPrivateHost(url.hostname)) return { kind: "private_host" };
  // Matched on the full host by label suffix, not on the approximated
  // registered domain: `val.apps.lara.state.mi.us` approximates to `mi.us`,
  // and the refusal has to reach it anyway.
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  for (const [refused, why] of REFUSED_REGISTERED_DOMAINS) {
    if (host === refused || host.endsWith(`.${refused}`)) return { kind: "not_own_site", why };
  }
  const reg = registeredDomain(host);
  // Every national Google domain (google.de, google.co.uk) is a Google surface.
  if (/^google\.[a-z.]+$/.test(reg)) return { kind: "not_own_site", why: "Google surface. INV-21, INV-22." };
  return null;
}
