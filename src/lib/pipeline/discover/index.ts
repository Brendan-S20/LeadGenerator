/**
 * DISCOVER. INV-23. Not yet wired into the generation pipeline's stage order;
 * that is a later integration. See `discover.ts` for the contract.
 */
export { discover, followUps, CrawlRefusedError, MapsContentInCrawlError, type DiscoverOptions } from "./discover";
export { writeCandidates, readCandidates, candidatesPath, InvalidSlugError } from "./store";
export {
  PoliteFetcher,
  DomainLimiter,
  SHARED_LIMITER,
  DEFAULT_FETCHER_CONFIG,
  defaultUserAgent,
  fetchTransport,
  realClock,
  type Clock,
  type FetcherConfig,
  type Transport,
  type TransportRequest,
  type TransportResponse,
} from "./fetcher";
export { parseRobots, ROBOTS_TOKENS } from "./robots";
export { registeredDomain, refuseOrigin } from "./domain";
