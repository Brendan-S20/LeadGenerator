import { isSampleSlug } from "@/lib/pipeline/fixture-samples";

/**
 * Which tenants the operator's photo-link proof may send for. Issue #66, U2
 * and U7: `photo-link <slug> --send-proof --to <address>` sends one real
 * photo-link email through the live SMTP sender to an inbox the operator
 * names, so the delivered headers can be posted as evidence. It must never
 * reach a real owner's tenant, so it runs only for a tenant marked test.
 *
 * The marker is the slug. No column records "test" (and this issue adds no
 * migration), so a test tenant is one whose slug starts with
 * `PROOF_TEST_TENANT_PREFIX`: create it under a business name that begins
 * "CR Test" (for example "CR Test Roofing" gives `cr-test-roofing`). No real
 * business is named that way, and the runbook
 * (`docs/runbooks/issue-66-acceptance.md`) says how to make one.
 *
 * A made-up sample (SG1, docs/03 INV-10) is never a proof tenant: nobody owns
 * it, and the transactional path refuses it anyway.
 */
export const PROOF_TEST_TENANT_PREFIX = "cr-test-";

export function isProofTestTenant(slug: string): boolean {
  return slug.startsWith(PROOF_TEST_TENANT_PREFIX) && slug.length > PROOF_TEST_TENANT_PREFIX.length && !isSampleSlug(slug);
}
