import { SitePage, type BusinessFacts, type ClaimsContract, type SitePlan } from "@/lib/schemas/site";
import { PLAN_SYSTEM, planUser, WRITE_SYSTEM, writeUser } from "@/lib/prompts/site";
import type { PackId } from "@/lib/industry/packs";
import type { ModelProvider } from "@/lib/providers/types";
import { normalizePlanShape, packLine, planSchemaFor, type HomeSectionOptions } from "./plan-shape";

/**
 * The exact PLAN and WRITE requests the pipeline hands the model provider, in
 * one place, so `run.ts` and `scripts/live-model-probe.ts` send the same thing
 * and a probe run proves what production will do.
 */
type Call<T> = Parameters<ModelProvider["structured"]>[0] & { parse: (raw: unknown) => T };

/** PLAN: pinned to the tenant record's pack when it names one, never defaulted. */
export function planCall(facts: BusinessFacts, pack?: PackId, home: HomeSectionOptions = {}): Call<SitePlan> {
  const schema = planSchemaFor(pack);
  return {
    stage: "plan",
    system: PLAN_SYSTEM,
    user: pack ? planUser(facts) + packLine(pack, facts, home) : planUser(facts),
    parse: (raw): SitePlan => schema.parse(normalizePlanShape(raw)),
    schema,
  };
}

/** WRITE: one page of the plan, with the cached system prefix. */
export function writeCall(
  facts: BusinessFacts,
  plan: SitePlan,
  spec: SitePlan["pages"][number],
  claimsContract: ClaimsContract,
): Call<SitePage> {
  return {
    stage: "write",
    system: WRITE_SYSTEM,
    user: writeUser(facts, plan, spec, claimsContract),
    parse: (raw) => SitePage.parse(raw),
    cachePrefix: WRITE_SYSTEM,
    schema: SitePage,
  };
}
