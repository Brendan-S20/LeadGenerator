/**
 * Field limits for a town page's evidence, in a module of their own (#513).
 * The owner's town form is a Client Component and needs these numbers; taking
 * them from `@/lib/schemas/site` pulled that whole module, and with it the
 * content checks in `@/lib/industry/offers` and their regex lookbehinds, into
 * the /control/account browser chunk, which Safari and iOS before 16.4 cannot
 * parse. Keep this file free of imports.
 */
export const TOWN_EVIDENCE_LIMITS = Object.freeze({ town: 80, job: 600, detail: 400, author: 60, review: 600 });
