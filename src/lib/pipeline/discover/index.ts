/**
 * DISCOVER. INV-23. Not yet wired into the generation pipeline's stage order;
 * that is a later integration. See `discover.ts` for the contract.
 */
export {
  discover,
  followUps,
  CrawlRefusedError,
  MapsContentInCrawlError,
  type DiscoverEvent,
  type DiscoverOptions,
} from "./discover";
export { writeCandidates, readCandidates, candidatesPath, InvalidSlugError, NoCandidatesError } from "./store";
export { classifyPath, linkTargets, sitemapTargets, TARGET_KINDS, type Target, type TargetKind } from "./targets";
export { runDiscoverCli, EXIT as DISCOVER_CLI_EXIT, mintOpaqueSlug } from "./cli";
export {
  PoliteFetcher,
  DomainLimiter,
  SHARED_LIMITER,
  DEFAULT_FETCHER_CONFIG,
  defaultUserAgent,
  fetchTransport,
  pinnedLookup,
  realClock,
  SITEMAP_BYTE_CAP,
  type Clock,
  type FetcherConfig,
  type Transport,
  type TransportRequest,
  type TransportResponse,
} from "./fetcher";
export { parseRobots, ROBOTS_TOKENS } from "./robots";
export { registeredDomain, refuseOrigin, isPrivateAddress, systemResolver, vetResolvedHost, type Resolver } from "./domain";
