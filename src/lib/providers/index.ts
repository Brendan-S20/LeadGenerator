import type {
  BillingProvider,
  Db,
  DomainProvider,
  GbpProvider,
  ModelProvider,
  OutboundEmailProvider,
  OwnerBytesStore,
  PlacesProvider,
  StockBytesStore,
  StockProvider,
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
  /**
   * The database (ADR-0017), optional for the same reason `billing` is:
   * every existing `setProviders` call site predates it. Store modules do
   * not read it from here; they select their backend once at module load
   * (STATE.md, sprint 2026-09-23-l) and get a `Db` from their own
   * bootstrap. This slot exists so a composition root that wants one `Db`
   * for everything can hold it. Server only: a `Db` wraps the service-role
   * key, and this file is types-plus-registry, so registering one is only
   * ever done from server code.
   */
  db?: Db;
  /**
   * Stock photos (INV-14), optional for the same reason as `billing` and
   * `db`: every existing `setProviders` call site predates it. Register
   * `stockProviderFromEnv()` from `./stock` on the server: the keyless fake
   * unless STOCK_PROVIDER=pexels and PEXELS_API_KEY are set, which gives the
   * live Pexels adapter (INV-29, the only ruled provider). Unsplash and
   * Pixabay refuse with `NotConfiguredError`.
   */
  stock?: StockProvider;
  /**
   * The stock bytes store (ADR-0020 decision 3), optional for the same
   * reason as `stock`. Server only: register `supabaseStockBytesStore()`
   * from `./storage`, which needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
   * and the private `stock-photos` bucket. There is no keyless fallback here
   * on purpose: `fakeStockBytesStore()` keeps bytes in memory, so a library
   * row recorded against it would outlive its photo. Tests register the fake.
   */
  stockBytes?: StockBytesStore;
  /**
   * The owner photo store (ADR-0019 decision 3), optional for the same
   * reason. Server only: register `supabaseOwnerBytesStore()` from
   * `./storage`, which needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and the
   * private `owner-photos` bucket. No keyless fallback, as for `stockBytes`:
   * a media row recorded against `fakeOwnerBytesStore()` would outlive its
   * photo. Tests register the fake.
   */
  ownerBytes?: OwnerBytesStore;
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
