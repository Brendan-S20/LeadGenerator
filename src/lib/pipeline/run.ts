import { SitePage, SitePlan, type BusinessFacts, type ProofFeed } from "@/lib/schemas/site";
import { providers } from "@/lib/providers";
import { checkPlanFit, runQaGate, type QaReport, type QaSurface } from "./qa";
import { PLAN_SYSTEM, planUser, WRITE_SYSTEM, writeUser } from "@/lib/prompts/site";

/**
 * The generation pipeline. docs/02-architecture.md section 4.
 *
 * Six stages: DISCOVER, CONFIRM, PLAN, WRITE, DRESS, QA. DISCOVER and CONFIRM
 * live in the onboarding flow because CONFIRM is a human step and it is the
 * licensing boundary (ADR-0003). This module owns PLAN through QA.
 *
 * Budget: under $1.00 and under 180 seconds at p95 for a full preview. Both are
 * measured here and returned, because an unmeasured budget is a wish.
 */

export interface GenerationResult {
  plan: SitePlan;
  pages: SitePage[];
  qa: QaReport;
  costUsd: number;
  ms: number;
}

export interface GenerateSiteOptions {
  /**
   * The site's live proof, reviews included. The QA gate needs this to check
   * what a rendered reviews section will actually be filled with: reviews no
   * longer travel through generated page copy. Ruling 2026-09-21b, 10l.
   */
  proof?: ProofFeed;
  /** Which surface this run is being built for. Defaults to the safer, narrower preview rules. */
  surface?: QaSurface;
}

export async function generateSite(
  facts: BusinessFacts,
  options: GenerateSiteOptions = {},
): Promise<GenerationResult> {
  const started = Date.now();
  const { models } = providers();
  let costUsd = 0;

  const planned = await models.structured({
    stage: "plan",
    system: PLAN_SYSTEM,
    user: planUser(facts),
    parse: (raw) => SitePlan.parse(raw),
  });
  costUsd += planned.costUsd;

  // Pages share a cached prompt prefix. That caching is the difference between
  // roughly eighteen cents and sixty cents per site.
  const pages: SitePage[] = [];
  for (const spec of planned.value.pages) {
    const written = await models.structured({
      stage: "write",
      system: WRITE_SYSTEM,
      user: writeUser(facts, planned.value, spec),
      parse: (raw) => SitePage.parse(raw),
      cachePrefix: WRITE_SYSTEM,
    });
    costUsd += written.costUsd;
    pages.push(written.value);
  }

  const qa = runQaGate(pages, facts, planned.value.pack, options.proof, options.surface ?? "preview");
  qa.findings.push(...checkPlanFit(planned.value));
  qa.passed = qa.findings.every((f) => f.severity !== "blocker");

  return { plan: planned.value, pages, qa, costUsd, ms: Date.now() - started };
}
