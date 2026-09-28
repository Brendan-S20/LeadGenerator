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
 * internal names. This reads the name only. A public name that resolves to a
 * private address is caught by `vetResolvedHost`, which the fetcher runs
 * before every request and every redirect hop, and the default transport
 * connects only to the addresses that check passed (security review L5).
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

/* -------------------------------------------------------------------------- */
/* Resolved addresses (security review 2026-09-28, L5)                         */
/* -------------------------------------------------------------------------- */

/**
 * Every address a name resolves to. The seam tests replace: a test hands in a
 * map and never touches DNS. Production uses `systemResolver`, which asks the
 * operating system the same way the platform's own connect would, every
 * address, both families.
 */
export type Resolver = (hostname: string) => Promise<readonly string[]>;

export const systemResolver: Resolver = async (hostname) => {
  const { lookup } = await import("node:dns/promises");
  const found = await lookup(hostname, { all: true, verbatim: true });
  return found.map((a) => a.address);
};

const V4_REFUSED: readonly (readonly [string, number])[] = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // CGNAT shared space
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, including the 169.254.169.254 metadata endpoint
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, and the broadcast address
];

function v4ToInt(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p) || Number(p) > 255) return null;
    n = n * 256 + Number(p);
  }
  return n;
}

function isRefusedV4(n: number): boolean {
  return V4_REFUSED.some(([base, bits]) => {
    const b = v4ToInt(base)!;
    const size = 2 ** (32 - bits);
    return n >= b && n < b + size;
  });
}

/** Eight hextets, or null when the text is not an IPv6 address. Accepts `::` and a dotted IPv4 tail. */
function v6Hextets(address: string): number[] | null {
  let a = address.toLowerCase();
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(a);
  if (tail) {
    const n = v4ToInt(tail[1]!);
    if (n === null) return null;
    a = `${a.slice(0, -tail[1]!.length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = a.split("::");
  if (halves.length > 2) return null;
  const parse = (s: string) => (s === "" ? [] : s.split(":"));
  const head = parse(halves[0]!);
  const rest = halves.length === 2 ? parse(halves[1]!) : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill("0"), ...rest];
  if (all.length !== 8 || all.some((h) => !/^[0-9a-f]{1,4}$/.test(h))) return null;
  return all.map((h) => parseInt(h, 16));
}

/**
 * True when a resolved address is anything but a public unicast address:
 * private, loopback, link-local, CGNAT, unique-local, multicast, reserved,
 * documentation, or a cloud metadata endpoint. IPv6 is allow-listed to global
 * unicast (2000::/3); an IPv4-mapped, NAT64 or 6to4 address is judged by the
 * IPv4 address inside it. Anything unparseable is refused.
 */
export function isPrivateAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const v4 = v4ToInt(bare);
  if (v4 !== null) return isRefusedV4(v4);
  const h = v6Hextets(bare);
  if (!h) return true;
  const embedded = (hi: number, lo: number) => isRefusedV4(((hi << 16) >>> 0) + lo);
  // ::ffff:a.b.c.d, IPv4-mapped.
  if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) return embedded(h[6]!, h[7]!);
  // 64:ff9b::/96, the well-known NAT64 prefix.
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((x) => x === 0)) return embedded(h[6]!, h[7]!);
  // Outside global unicast: ::, ::1, fc00::/7 unique-local (and fd00:ec2::254,
  // the AWS metadata endpoint), fe80::/10 link-local, ff00::/8 multicast.
  if ((h[0]! & 0xe000) !== 0x2000) return true;
  // 2001::/23 protocol assignments (Teredo included) and 2001:db8::/32 documentation.
  if (h[0] === 0x2001 && (h[1]! < 0x200 || h[1] === 0xdb8)) return true;
  // 2002::/16, 6to4: the IPv4 address in the next 32 bits.
  if (h[0] === 0x2002) return embedded(h[1]!, h[2]!);
  return false;
}

export type HostVetting =
  | { readonly ok: true; readonly addresses: readonly string[] }
  | { readonly ok: false; readonly reason: "private_address" | "unresolved" };

/**
 * Resolve a name and refuse it if any address it resolves to is private. Any,
 * not all: a name answering with one public and one private address can be
 * steered to the private one. A lookup that fails or answers nothing is
 * `unresolved`, which the fetcher treats as a network failure.
 */
export async function vetResolvedHost(hostname: string, resolver: Resolver): Promise<HostVetting> {
  let addresses: readonly string[];
  try {
    addresses = await resolver(hostname.replace(/\.$/, ""));
  } catch {
    return { ok: false, reason: "unresolved" };
  }
  if (addresses.length === 0) return { ok: false, reason: "unresolved" };
  if (addresses.some(isPrivateAddress)) return { ok: false, reason: "private_address" };
  return { ok: true, addresses };
}
