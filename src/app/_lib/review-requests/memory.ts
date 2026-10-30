import type { ReviewCustomersTable } from "@/lib/providers/db";
import { fakeReviewCustomers } from "@/lib/providers/db/review-customers-fake";

/**
 * The files backend's review request list: the fake Db's table over one
 * in-process map, keyed by slug, as the gallery's memory store. A local
 * server forgets the list on restart. No Place ID is on record in files
 * mode unless a test sets one.
 */

const bySlug = (slug: string) => ({ id: slug });
const build = () => fakeReviewCustomers({ tenantOrThrow: (_op, slug) => bySlug(slug), tenantBySlug: bySlug, slugOf: (id) => id });

let table = build();
let installed: ReviewCustomersTable | null = null;

export function memoryReviewCustomers(): ReviewCustomersTable {
  return installed ?? table.reviewCustomers;
}

/** Tests: install a table (or null for a fresh memory one), and set a Place ID on the memory table. */
export function installMemoryReviewCustomersForTests(store: ReviewCustomersTable | null): void {
  installed = store;
  table = build();
}

export function setMemoryPlaceIdForTests(slug: string, placeId: string | null): void {
  table.setPlaceId(slug, placeId);
}
