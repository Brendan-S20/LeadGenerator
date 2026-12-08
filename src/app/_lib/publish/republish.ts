import { alertProductionError } from "@/app/_lib/ops/error-alert";
import { renderFromInputs } from "@/app/_lib/sites/render";
import type { LivePublishDeps } from "@/app/_lib/sites/fact-draft";
import type { FactDraft, ProspectRecord } from "@/app/_lib/sites/store";
import { purgeTenantCache } from "@/app/_lib/tenant-cache";
import { defaultPublishSource, gatePublishable, pagesDigest, publishInputsOf } from "./pages";
import { publishStore, type PublishStore } from "./store";

/**
 * Issue #520: publishing a confirmed fact draft on a live site (ADR-0041,
 * ADR-0034). The public host serves only the version its last `publish` row
 * names, so a promote on a live site writes that row for the new version.
 *
 * The owner's "Confirm and Publish" is the review: they confirmed the facts
 * the draft was built from (KK6-F5, checked by the promote). The publish gate
 * runs on the draft's publish render BEFORE the swap, the same gate
 * `publishSite` runs, so a draft it blocks is never swapped in and the live
 * version keeps serving. Plan, hold and pause checks need no repeat: the site
 * is live, and each of those takes it off `live` itself.
 */

export const FACTS_CONFIRM_PUBLISH_ACTOR = "owner:facts_confirm";
export const FACTS_CONFIRM_PUBLISH_RESULT = "facts_confirmed";

export function livePublishDeps(store: PublishStore = publishStore(), now: () => Date = () => new Date()): LivePublishDeps {
  return {
    liveRef: async (slug) => {
      if ((await store.state(slug)).status !== "live") return null;
      return (await store.latestEvent(slug, "publish"))?.siteRef ?? null;
    },
    passes: async (slug, draft, record) => (await gateDraft(slug, draft, record)).passed,
    publish: async (slug, ref) => {
      try {
        await store.logEvent(slug, { action: "publish", result: FACTS_CONFIRM_PUBLISH_RESULT, actor: FACTS_CONFIRM_PUBLISH_ACTOR, siteRef: ref, rules: [], at: now() });
      } catch (err) {
        // The swap stands and the site answers the retry page until ops writes the row.
        await alertProductionError({ failure: "publish", route: "/account/facts", slug, error: err });
        throw err;
      }
      await purgeTenantCache(slug);
    },
  };
}

/** The draft as it would publish, through the publish gate. Never public. */
export async function gateDraft(slug: string, draft: FactDraft, record: ProspectRecord) {
  if (!draft.inputs) return { passed: false, rules: [] as readonly string[] };
  const inputs = publishInputsOf(draft.inputs);
  const pages = renderFromInputs(inputs, { facts: record.facts, ...(record.proof ? { proof: record.proof } : {}) });
  return gatePublishable(
    slug,
    {
      ref: "draft",
      channel: draft.generation.channel,
      inputs,
      record,
      pages,
      index: inputs.pages.map((p) => ({ path: p.path, title: p.title })),
      sha256: pagesDigest(pages),
    },
    defaultPublishSource(),
  );
}
