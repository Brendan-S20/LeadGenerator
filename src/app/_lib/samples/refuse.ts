import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import { refuseSample, type SampleRefusedPath } from "@/lib/schemas/sample";

/**
 * SG1 at an app path (docs/03 INV-10, ruling 2026-09-29, sprint kk): "every
 * claim, checkout, publish, photo link, transactional and outbound path
 * refuses a flagged record". Throws `SampleRecordRefusal` before the path
 * reads or writes anything.
 *
 * A record is a sample when its facts carry `sample: true`, or when its slug
 * is one of `SAMPLE_FIXTURES` (served) or `TEST_SAMPLE_FIXTURES` (kept for
 * tests since issue #43), the pipeline's lists. The slug half exists because most of these paths hold a
 * slug and no facts (a subscription, a stored site, a send); the facts half
 * catches a flagged record under any slug. The sample names passed SG2's
 * collision check, so no real business answers to one of those slugs.
 */
export function refuseSampleTenant(
  slug: string | null | undefined,
  path: SampleRefusedPath,
  facts?: { readonly sample?: boolean } | null,
): void {
  refuseSample({ sample: facts?.sample === true || (typeof slug === "string" && isSampleSlug(slug)) }, path);
}
