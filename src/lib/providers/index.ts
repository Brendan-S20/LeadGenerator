import type {
  DomainProvider,
  GbpProvider,
  ModelProvider,
  OutboundEmail,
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
  outbound: OutboundEmail;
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
