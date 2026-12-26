import { tenantHasPhone } from "@/app/_lib/accounts/phone-gate";
import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { alertProductionError } from "@/app/_lib/ops/error-alert";
import type { LiveSwapPublish } from "@/app/_lib/photos/promote";
import { ownerMapOf } from "@/app/_lib/sites/inputs";
import { takedownStore } from "@/app/_lib/takedown/store";
import { purgeTenantCache } from "@/app/_lib/tenant-cache";
import { defaultPublishSource, gatePublishable, readPublishable } from "./pages";
import { planRefusal } from "./plan-rule";
import { publishStore, type PublishStore } from "./store";

/**
 * Publishing a photo swap on a live site (ADR-0034): owner photos approved or
 * withdrawn, and a withdrawn library photo. The checks are the publish gate
 * over the candidate read exactly as `publishSite` would read it, plus the two
 * holds that still apply to a live site: an open take-down request and a
 * missing phone. Plan and pause each take the site off `live` themselves,
 * except on an outreach site, which is live with no plan: it takes owner
 * photos only with a plan that could publish (ADR-0034 decision 12).
 *
 * Not in `republish.ts`: that reaches the billing provider through
 * `publish.ts`, and the stock takedown may not (INV-29, SR4).
 */

export const MEDIA_SWAP_PUBLISH_ACTOR = "system:media_swap";
export const MEDIA_SWAP_PUBLISH_RESULT = "media_updated";
/** An outreach site stays one: its take-down notice and public serving hang on this result. */
const OUTREACH = "outreach";

export function livePublishSwap(
  deps: {
    readonly store?: PublishStore;
    readonly openTakedowns?: (slug: string) => Promise<number>;
    readonly now?: () => Date;
    readonly subscription?: (slug: string) => Promise<Pick<SubscriptionRecord, "state" | "live">>;
  } = {},
): LiveSwapPublish {
  const store = () => deps.store ?? publishStore();
  return {
    liveRef: async (slug) => {
      if ((await store().state(slug)).status !== "live") return null;
      return (await store().latestEvent(slug, "publish"))?.siteRef ?? null;
    },
    check: async (slug, candidate, record, ownerTables) => {
      const open = await (deps.openTakedowns ?? ((s: string) => takedownStore().openCountForTenant(s)))(slug);
      if (open > 0) return { passed: false, rules: ["takedown_requested"] };
      if (!(await tenantHasPhone(slug, async () => record))) return { passed: false, rules: ["no_phone"] };
      // A plan that cannot be read throws, and the caller refuses the swap's publish.
      if (Object.keys(ownerMapOf(candidate.inputs)).length > 0 && (await store().latestEvent(slug, "publish"))?.result === OUTREACH) {
        const plan = planRefusal(await (deps.subscription ?? ((s: string) => loadSubscription(s)))(slug));
        if (plan) return { passed: false, rules: [plan] };
      }
      const source = {
        ...defaultPublishSource(),
        prospect: async () => record,
        served: async () => ({
          ref: "candidate",
          pages: {},
          inputs: candidate.inputs,
          generation: { channel: candidate.channel, costUsd: 0, ms: 0, startedAt: "", finishedAt: "", qa: { passed: true, metrics: { words: 0, readingGrade: 0, sections: 0 }, findings: [] } },
        }),
        ownerTables: () => ownerTables,
      };
      const read = await readPublishable(slug, source);
      if (!read.ok) return { passed: false, rules: [read.reason] };
      return gatePublishable(slug, read.site, source);
    },
    publish: async (slug, ref) => {
      try {
        const last = await store().latestEvent(slug, "publish");
        const result = last?.result === OUTREACH ? OUTREACH : MEDIA_SWAP_PUBLISH_RESULT;
        const at = (deps.now ?? (() => new Date()))();
        await store().logEvent(slug, { action: "publish", result, actor: MEDIA_SWAP_PUBLISH_ACTOR, siteRef: ref, rules: [], at });
      } catch (err) {
        // The swap stands and the site answers the retry page until it is published again.
        await alertProductionError({ failure: "publish", route: "/media/swap", slug, error: err });
      }
      await purgeTenantCache(slug);
    },
  };
}
