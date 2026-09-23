import type {
  BillingProvider,
  DomainProvider,
  GbpProvider,
  ModelProvider,
  OutboundEmailProvider,
  PlacesProvider,
  TransactionalEmail,
} from "./types";

/**
 * Composition root. Swap implementations here, including the fakes used by the
 * test suite, which must pass with no API keys present.
 */
export interface Providers {
  models: ModelProvider;
  places: PlacesProvider;
  gbp: GbpProvider;
  domains: DomainProvider;
  email: TransactionalEmail;
  /**
   * Outbound (cold) email, INV-8 and INV-25. Built only with a
   * `SuppressionGate` (see `./outbound`), so whatever registers it here has
   * already wired the suppression store in.
   */
  outbound: OutboundEmailProvider;
  /**
   * Optional as of 2026-09-21-e, the sprint that introduced it: every
   * existing `setProviders` call site outside this sprint's scope predates
   * billing and does not register one. Tighten this to required once
   * platform-engineer's bootstrap and every test fixture pass a
   * `BillingProvider`, and not before, or those call sites stop compiling.
   * `providers().billing` is `undefined` until then; a caller that needs it
   * must check.
   */
  billing?: BillingProvider;
}

let registry: Providers | null = null;

export function setProviders(p: Providers): void {
  registry = p;
}

export function providers(): Providers {
  if (!registry) throw new Error("Providers not configured. Call setProviders at startup.");
  return registry;
}

export type * from "./types";
