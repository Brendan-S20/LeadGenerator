import { randomBytes } from "node:crypto";
import type { CrawlPage, FactCandidate, FactField, Refusal, RobotsDecision } from "@/lib/schemas/discover";
import { FACT_FIELDS } from "@/lib/schemas/discover";
import { CrawlRefusedError, discover, MapsContentInCrawlError, type DiscoverEvent, type DiscoverOptions } from "./discover";
import { candidatesPath, defaultProspectsRoot, InvalidSlugError, NoCandidatesError, writeCandidates } from "./store";

/**
 * The local operator CLI: `npm run discover -- <url> [slug]`.
 *
 * Brendan types a URL on his own terminal and watches the crawl happen, one
 * line per event. This is the operator path, which needs no ruling: the URL is
 * operator-typed by definition, is echoed once so he can see what he asked
 * for, and is never written anywhere. What lands on disk is exactly what
 * `writeCandidates` writes for any caller, under the same store discipline
 * (registered domain and paths in the log, per-field `sourceUrl` on
 * candidates, nothing when no candidate was admitted).
 *
 * What prints, and what never does:
 * - robots decisions, each page (path, how discovered, outcome, bytes, ms),
 *   each discovery step, each admitted candidate with its value (a crawled
 *   own-site fact that has passed the schema, shown on the operator's own
 *   screen), and each refusal as field, method, path and reason code. The
 *   refused value is never printed: the event does not carry it.
 * - A Maps-scan hit prints marker classes and a count only, which is all the
 *   error carries (compliance merge condition F2).
 *
 * The logic lives here, in the module, so it is tested with a fixture
 * transport and zero network; `scripts/discover-run.ts` only wires it to the
 * real process. Nothing here calls `console`: output goes through `io`.
 */

export const EXIT = {
  /** candidates.json written. */
  written: 0,
  /** The crawl admitted no candidate (a robots stop, an unavailable home page, or nothing extractable). Nothing written. */
  dropped: 1,
  /** Bad arguments, a slug the store will not accept, or an origin DISCOVER refuses before any request. */
  usage: 2,
  /** The Maps-content scan hit on output. Nothing written. INV-21, INV-22. */
  mapsHit: 3,
  /** Anything unexpected. Nothing written. */
  failed: 4,
} as const;

export interface CliIo {
  out(line: string): void;
  err(line: string): void;
}

export interface CliDeps {
  /** Test seam: transport, resolver, clock, limiter. Production passes nothing. */
  discoverOptions?: Omit<DiscoverOptions, "onEvent">;
  /** Prospect store root. Defaults to `data/prospects` under the working directory. */
  root?: string;
  /** How a written path is shown. Defaults to relative to the working directory. */
  displayPath?: (absolute: string) => string;
}

export const USAGE = [
  "usage: npm run discover -- <url> [slug]",
  "",
  "  <url>   the business's own website; a bare domain is read as https",
  "  [slug]  where the record lands, data/prospects/<slug>/candidates.json;",
  "          defaults to the registered domain with dots as hyphens",
  "",
  "exit codes: 0 written, 1 dropped (no candidates), 2 usage or refused origin, 3 Maps content hit, 4 unexpected",
].join("\n");

const SLUG_MAX = 64;

/** `great-lakes-electric.test` to `great-lakes-electric-test`. Always a valid store slug, or null. */
export function mintOpaqueSlug(): string {
  return `op-${randomBytes(4).toString("hex")}`;
}

/**
 * Retained for tests and explicit operator use only. Compliance C1: never on
 * the default path, because a domain-derived slug is a domain written to disk.
 */
export function slugFromDomain(domain: string): string | null {
  const slug = domain
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
  return slug.length > 0 ? slug : null;
}

/** An operator types `example.com` as often as `https://example.com`. */
export function operatorUrl(raw: string): string {
  const trimmed = raw.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function kb(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

function col(text: string, width: number): string {
  return text.length >= width ? `${text} ` : text.padEnd(width);
}

function valueText(c: FactCandidate): string {
  if (c.field === "hours") return `${c.value.days.join(" ")} ${c.value.opens} to ${c.value.closes}`;
  return String(c.value);
}

export function formatRobots(d: RobotsDecision): string {
  const parts = [col("robots", 10), col(d.hostLabel, 6), col(d.state, 26)];
  if (d.status !== undefined) parts.push(`status ${d.status}`);
  if (d.crawlDelaySeconds !== undefined) parts.push(`  crawl-delay ${d.crawlDelaySeconds}s`);
  return parts.join("").trimEnd();
}

export function formatPage(p: CrawlPage): string {
  const label = p.discoveredVia === "sitemap_file" ? "sitemap" : "page";
  return [
    col(label, 10),
    col(p.path, 34),
    col(p.discoveredVia ?? "", 14),
    col(p.outcome, 20),
    col(p.status !== undefined ? String(p.status) : "", 5),
    col(kb(p.bytes), 10),
    `${Math.round(p.ms)} ms`,
  ].join("");
}

export function formatCandidate(c: FactCandidate, path: string): string {
  return [col("accept", 10), col(c.field, 16), col(valueText(c), 40), col(c.method, 16), path].join("").trimEnd();
}

/** Field, method, path and reason code. There is no value to print: a `Refusal` has no value field. */
export function formatRefusal(r: Refusal): string {
  return [col("refuse", 10), col(r.field, 16), col(r.reason, 40), col(r.method, 16), r.path].join("").trimEnd();
}

export function formatEvent(e: DiscoverEvent): string {
  switch (e.type) {
    case "robots":
      return formatRobots(e.decision);
    case "page":
      return formatPage(e.page);
    case "candidate":
      return formatCandidate(e.candidate, e.path);
    case "refusal":
      return formatRefusal(e.refusal);
    case "discovery":
      return e.source === "probe"
        ? `${col("discover", 10)}fewer than 3 pages found; probing ${e.queued} common path(s)`
        : `${col("discover", 10)}${e.source === "sitemap" ? `sitemap ${e.path}` : `links on ${e.path}`}: ${e.queued} page(s) queued`;
  }
}

function fieldSummary(candidates: FactCandidate[]): { found: string; missing: string } {
  const counts = new Map<FactField, number>();
  for (const c of candidates) counts.set(c.field, (counts.get(c.field) ?? 0) + 1);
  const found = FACT_FIELDS.filter((f) => counts.has(f)).map((f) => `${f} ${counts.get(f)}`);
  const missing = FACT_FIELDS.filter((f) => !counts.has(f));
  return { found: found.join(", ") || "none", missing: missing.join(", ") || "none" };
}

export async function runDiscoverCli(argv: readonly string[], io: CliIo, deps: CliDeps = {}): Promise<number> {
  const args = argv.filter((a) => a !== "--");
  if (args.includes("-h") || args.includes("--help")) {
    io.out(USAGE);
    return EXIT.written;
  }
  const flags = args.filter((a) => a.startsWith("-"));
  const positional = args.filter((a) => !a.startsWith("-"));
  if (flags.length > 0 || positional.length < 1 || positional.length > 2) {
    io.err(USAGE);
    return EXIT.usage;
  }

  const url = operatorUrl(positional[0] ?? "");
  const explicitSlug = positional[1];
  const root = deps.root ?? defaultProspectsRoot();
  const display = deps.displayPath ?? ((p: string) => p);

  if (explicitSlug !== undefined) {
    try {
      candidatesPath(explicitSlug, root);
    } catch (err) {
      if (err instanceof InvalidSlugError) {
        io.err(`usage     ${err.message}`);
        return EXIT.usage;
      }
      throw err;
    }
  }

  // The one place the typed URL appears. Terminal only.
  io.out(`${col("crawl", 10)}${url}`);
  io.out(`${col("", 10)}(as typed; shown once here, never written to the record or any log)`);

  let result;
  try {
    result = await discover(url, { ...deps.discoverOptions, onEvent: (e) => io.out(formatEvent(e)) });
  } catch (err) {
    if (err instanceof CrawlRefusedError) {
      io.err(`${col("refused", 10)}DISCOVER will not crawl this origin: ${err.refusal.kind}${err.refusal.kind === "not_own_site" ? `. ${err.refusal.why}` : ""}`);
      return EXIT.usage;
    }
    if (err instanceof MapsContentInCrawlError) {
      io.err(`${col("stopped", 10)}Maps content in the crawl output: ${err.hitCount} hit(s), marker classes ${err.markerClasses.join(", ")}. Nothing written.`);
      io.err(`${col("", 10)}Report the marker class to the compliance officer before crawling anything else.`);
      return EXIT.mapsHit;
    }
    io.err(`${col("failed", 10)}${err instanceof Error ? err.name : "UnknownError"}. Nothing written.`);
    return EXIT.failed;
  }

  const log = result.log;
  const fetched = log.pages.filter((p) => p.outcome === "fetched" && p.discoveredVia !== "sitemap_file").length;
  io.out(
    `${col("summary", 10)}${result.domain}: ${log.requests} requests, ${fetched} page(s) fetched, ` +
      `${result.candidates.length} candidate(s), ${log.refusals.length} refusal(s), ${(log.durationMs / 1000).toFixed(1)} s, stopped by ${log.stoppedBy}`,
  );
  const fields = fieldSummary(result.candidates);
  io.out(`${col("fields", 10)}${fields.found}`);
  io.out(`${col("missing", 10)}${fields.missing}`);

  if (result.candidates.length === 0) {
    io.out(`${col("dropped", 10)}no candidate admitted; nothing written`);
    return EXIT.dropped;
  }

  // Compliance merge condition C1, 2026-09-23: the default slug is NEVER
  // derived from the domain. The slug becomes a directory name, an /ops URL
  // and an h1, and a domain slug rebuilds the domain index that the INV-22
  // pin forbids writing to disk. Opaque by default; an operator-chosen slug
  // still wins.
  const slug = explicitSlug ?? mintOpaqueSlug();
  let written: string;
  try {
    written = writeCandidates(slug, result, root);
  } catch (err) {
    if (err instanceof NoCandidatesError) {
      io.out(`${col("dropped", 10)}no candidate admitted; nothing written`);
      return EXIT.dropped;
    }
    if (err instanceof MapsContentInCrawlError) {
      io.err(`${col("stopped", 10)}Maps content at write time: ${err.hitCount} hit(s), marker classes ${err.markerClasses.join(", ")}. Nothing written.`);
      return EXIT.mapsHit;
    }
    io.err(`${col("failed", 10)}${err instanceof Error ? err.name : "UnknownError"} while writing. Nothing written.`);
    return EXIT.failed;
  }
  io.out(`${col("wrote", 10)}${display(written)}`);
  io.out(`${col("view", 10)}with OPS_TOKEN set: npm run dev, sign in at /ops/enter, then /ops/prospects/${slug}`);
  return EXIT.written;
}
