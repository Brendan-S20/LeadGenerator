/**
 * robots.txt, per RFC 9309 (Robots Exclusion Protocol, September 2022).
 *
 * INV-23: "`robots.txt` is read and honored before any request past what it
 * allows. A `Disallow` is a hard stop, never a signal to route around." This
 * module only answers the question; `fetcher.ts` is what refuses to ask a
 * server for a path this module says is disallowed, so a caller cannot skip it.
 *
 * Semantics implemented, each from the RFC:
 * - Groups. One or more `user-agent` lines followed by rules. A crawler obeys
 *   every group naming its product token, or, if none does, every `*` group.
 *   With no applicable group, everything is allowed.
 * - Matching. The most specific rule wins, meaning the longest matching path
 *   pattern in octets. On a tie between an allow and a disallow, allow wins.
 * - Patterns. `*` matches any run of characters, `$` anchors the end. A rule
 *   with an empty path matches nothing (so `Disallow:` alone allows all).
 * - `/robots.txt` itself is always allowed.
 * - Status handling lives in the fetcher and follows section 2.3.1: a 4xx is
 *   "unavailable" and allows everything, a 5xx or a network failure is
 *   "unreachable" and disallows everything.
 * - Only the first 500 KiB is parsed (section 2.5 lets a crawler stop there).
 *
 * `crawl-delay` is not in the RFC. It is honored anyway when it is longer than
 * our own interval, because it is the site telling us what it can bear.
 */

/**
 * The names this crawler answers to in a `user-agent` line. Compared
 * case-insensitively and exactly, so a site that writes `User-agent: Northlight`
 * reaches us as surely as one that writes the full product token.
 */
export const ROBOTS_TOKENS = ["northlight-discover", "northlight"] as const;

export const ROBOTS_MAX_BYTES = 500 * 1024;

interface Rule {
  allow: boolean;
  pattern: string;
}

interface Group {
  agents: string[];
  rules: Rule[];
  crawlDelaySeconds?: number;
}

export interface RobotsPolicy {
  /** True when `path` (with its query string) may be fetched. */
  isAllowed(pathAndQuery: string): boolean;
  /** A crawl-delay named by the governing group, if any. */
  crawlDelaySeconds?: number;
  /**
   * `Sitemap:` lines, in file order, as written. These sit outside any group,
   * so they apply whoever is asking. A listed sitemap is still a request like
   * any other: the fetcher scopes it and checks it against these same rules.
   */
  sitemaps?: readonly string[];
}

export const ALLOW_ALL: RobotsPolicy = { isAllowed: () => true };
export const DISALLOW_ALL: RobotsPolicy = {
  isAllowed: (p) => stripQuery(p) === "/robots.txt",
};

function stripQuery(p: string): string {
  const i = p.search(/[?#]/);
  return i === -1 ? p : p.slice(0, i);
}

/** At most this many `Sitemap:` lines are kept; the crawler uses one or two. */
const MAX_SITEMAP_LINES = 10;

function parseGroups(text: string, sitemaps: string[] = []): Group[] {
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const raw of text.slice(0, ROBOTS_MAX_BYTES).split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "sitemap") {
      // Not a group member (RFC 9309 2.2.4), so it neither opens nor closes a group.
      if (value && sitemaps.length < MAX_SITEMAP_LINES) sitemaps.push(value);
      continue;
    }
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "allow" || key === "disallow") {
      current.rules.push({ allow: key === "allow", pattern: value });
    } else if (key === "crawl-delay") {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) current.crawlDelaySeconds = n;
    }
  }
  return groups;
}

/** Percent-encoding normalization so `/a%2fb` and `/a%2Fb` compare equal, per RFC 9309 2.2.2. */
function normalizePath(p: string): string {
  return p.replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase());
}

function patternMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = new RegExp(
    "^" +
      body
        .split("*")
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*") +
      (anchored ? "$" : ""),
  );
  return re.test(path);
}

export function parseRobots(text: string): RobotsPolicy {
  const sitemaps: string[] = [];
  const groups = parseGroups(text, sitemaps);
  const ours = groups.filter((g) => g.agents.some((a) => (ROBOTS_TOKENS as readonly string[]).includes(a)));
  const applicable = ours.length > 0 ? ours : groups.filter((g) => g.agents.includes("*"));
  if (applicable.length === 0) return { ...ALLOW_ALL, sitemaps };

  const rules = applicable.flatMap((g) => g.rules).filter((r) => r.pattern.length > 0);
  const delays = applicable
    .map((g) => g.crawlDelaySeconds)
    .filter((d): d is number => d !== undefined);
  const crawlDelaySeconds = delays.length > 0 ? Math.max(...delays) : undefined;

  return {
    crawlDelaySeconds,
    sitemaps,
    isAllowed(pathAndQuery: string): boolean {
      if (stripQuery(pathAndQuery) === "/robots.txt") return true;
      const path = normalizePath(pathAndQuery);
      let best: Rule | null = null;
      for (const rule of rules) {
        const pattern = normalizePath(rule.pattern);
        if (!patternMatches(pattern, path)) continue;
        if (
          !best ||
          pattern.length > best.pattern.length ||
          (pattern.length === best.pattern.length && rule.allow && !best.allow)
        ) {
          best = { allow: rule.allow, pattern };
        }
      }
      return best ? best.allow : true;
    },
  };
}
