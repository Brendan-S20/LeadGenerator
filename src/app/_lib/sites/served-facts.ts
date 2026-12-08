import { AsyncLocalStorage } from "node:async_hooks";
import { ROUTING_ONLY_FACT_KEYS, type BusinessFacts } from "@/lib/schemas/site";

/**
 * Issue #520: while a published page is served, every read of that tenant's
 * record (home and town pages, legal pages, shop, blog, custom orders, ad
 * landing pages) sees the facts the live version was built
 * and published with, not newer facts the owner saved and has not confirmed.
 * Scoped to one request by `withServedFacts`; a record write for the pinned
 * tenant inside it is refused, so pinned facts never reach the store.
 */
const scope = new AsyncLocalStorage<{ readonly slug: string; readonly facts: BusinessFacts }>();

export function withServedFacts<T>(slug: string, facts: BusinessFacts, run: () => Promise<T>): Promise<T> {
  return scope.run({ slug, facts }, run);
}

/** The record as this request may see it: the pinned facts for the pinned tenant, else unchanged. */
export function pinnedRecord<R extends { readonly slug: string; readonly facts: BusinessFacts }>(record: R | null): R | null {
  const pin = scope.getStore();
  if (!record || pin?.slug !== record.slug) return record;
  return { ...record, facts: withCurrentRouting(pin.facts, record.facts) };
}

/**
 * Routing-only keys (`practiceArea`) are outside the facts digest and never
 * render, so they are not "confirmed" facts: the pin keeps the record's current
 * value, the one lead routing (`leads/eligibility.ts`) reads.
 */
export function withCurrentRouting(pinned: BusinessFacts, current: BusinessFacts): BusinessFacts {
  const out: Record<string, unknown> = { ...pinned };
  for (const key of ROUTING_ONLY_FACT_KEYS) {
    if (current[key] === undefined) delete out[key];
    else out[key] = current[key];
  }
  return out as BusinessFacts;
}

export function refuseWriteWhilePinned(slug: string): void {
  if (scope.getStore()?.slug === slug) throw new Error(`refusing to write ${slug}'s record while serving its published facts`);
}
