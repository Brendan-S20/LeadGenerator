import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { checkoutAllowed, type FactsGate } from "@/app/_lib/accounts/fact-confirm-gate";
import { loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import { PAUSE_UNKNOWN, pauseOf, type PauseRead } from "@/app/_lib/accounts/tenant-state";
import { phoneDigits } from "@/app/_lib/intake/schema";
import { purgeTenantCache } from "@/app/_lib/tenant-cache";
import type { ServedGateAuditSource } from "@/app/_lib/ops/served-gate-audit";
import { ownerMapOf } from "@/app/_lib/sites/inputs";
import { PUBLISH_LIVE, PUBLISH_TEST_MODE_ALLOWED } from "@/app/control/_components/launch-flags";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import type { PublishEventInput, TenantStatus } from "@/lib/providers/db/types";
import { defaultPublishSource, gatePublishable, readPublishable, type PublishableSite } from "./pages";
import { clearIndexApprovalOnPublish, planRefusal, PUBLISHABLE_FROM, servedIsUnpublished } from "./publish";
import { publishStore, type PublishStore } from "./store";
import { indexingStore } from "@/app/_lib/indexing/store";
import type { IndexingTable } from "@/lib/providers/db/indexing";

/**
 * Outreach publishing (issue #98, the ADR-0034 amendment). We publish a
 * prospect's site before the business has bought anything, the way a
 * directory lists a business; the owner buys to take it over, or asks us to
 * take it down. Two pieces live here:
 *
 *   `publishReadiness` is the dry run on /ops/prospects/<slug>. It runs every
 *   check both publish paths run, writes nothing (no tenant row, no ledger
 *   row, no review), and lists each blocker by code with the paths it
 *   applies to. It does not stop at the first blocker, so ops sees the whole
 *   list at once.
 *
 *   `publishOutreach` is the operator's publish of an UNCLAIMED prospect. It
 *   skips the plan and the owner's review, because there is no owner yet,
 *   and keeps everything else:
 *
 *     1. a sample never publishes (SG1);
 *     2. the launch hold, `PUBLISH_LIVE`, refuses before any read. Billing
 *        flags play no part: outreach needs no plan at all;
 *     3. not already live, not closed;
 *     4. unclaimed: the subscription state is `none`. A claimed tenant has
 *        an owner, and an owner's site publishes only through the owner's
 *        review (ADR-0034 decision 3), so ops cannot publish over a stale
 *        or missing review by calling it outreach. And the business has not
 *        asked us to take it down: once a site came down for
 *        `owner_takedown_request`, only the owner buying brings it back;
 *     5. the publishable pages exist for the record's current facts;
 *     6. a valid 10 digit US phone (#54: launch is call-only);
 *     7. what an outreach site may show: no reviews and no rating (the
 *        business gave us none), and no owner photos;
 *     8. the QA gate on the publish surface, INV-9 and the INV-11 state
 *        rules included.
 *
 *   Then `publishing`, `live` with `published_at`, and one `publish` row with
 *   result `outreach`, which is what 0039's serving rule reads.
 */

/** `publish_events.result` on an outreach publish. 0039's `resolve_published_tenant` reads it. */
export const OUTREACH_RESULT = "outreach";

export type ReadinessCode =
  | "sample"
  | "launch_hold"
  | "already_live"
  | "unavailable"
  | "owner_claimed"
  | "takedown_requested"
  | "plan_not_active"
  | "test_mode"
  | "plan_paused"
  | "facts_unconfirmed"
  | "no_site"
  | "facts_changed"
  | "no_phone"
  | "outreach_proof"
  | "owner_photos"
  | "review_needed"
  | "review_stale"
  | "qa_blocked";

export type OutreachRefusal = Exclude<
  ReadinessCode,
  "plan_not_active" | "test_mode" | "plan_paused" | "facts_unconfirmed" | "review_needed" | "review_stale"
>;

export interface ReadinessBlocker {
  readonly code: ReadinessCode;
  /** Blocks the operator's outreach publish. */
  readonly outreach: boolean;
  /** Blocks the owner's publish (ADR-0034 decision 2). */
  readonly owner: boolean;
}

export interface Readiness {
  /** The path a publish takes now: outreach while unclaimed, the owner's review once claimed. */
  readonly path: "outreach" | "owner";
  readonly status: TenantStatus | null;
  /** The served version the checks read, when there is one. */
  readonly ref: string | null;
  readonly blockers: readonly ReadinessBlocker[];
  /** QA blocker rule ids, printable labels only. */
  readonly rules: readonly string[];
  readonly outreachReady: boolean;
  readonly ownerReady: boolean;
}

/** Which path each code blocks. One table, so the panel and the tests agree. */
export const READINESS_APPLIES: Readonly<Record<ReadinessCode, { outreach: boolean; owner: boolean }>> = {
  sample: { outreach: true, owner: true },
  launch_hold: { outreach: true, owner: true },
  already_live: { outreach: true, owner: true },
  unavailable: { outreach: true, owner: true },
  owner_claimed: { outreach: true, owner: false },
  takedown_requested: { outreach: true, owner: false },
  plan_not_active: { outreach: false, owner: true },
  test_mode: { outreach: false, owner: true },
  plan_paused: { outreach: false, owner: true },
  facts_unconfirmed: { outreach: false, owner: true },
  no_site: { outreach: true, owner: true },
  facts_changed: { outreach: true, owner: true },
  no_phone: { outreach: true, owner: true },
  outreach_proof: { outreach: true, owner: false },
  owner_photos: { outreach: true, owner: false },
  review_needed: { outreach: false, owner: true },
  review_stale: { outreach: false, owner: true },
  qa_blocked: { outreach: true, owner: true },
};

export interface OutreachDeps {
  /** Omitted, `PUBLISH_LIVE`. */
  readonly live?: boolean;
  /** Omitted, `PUBLISH_TEST_MODE_ALLOWED`. Read by the dry run's owner-path rows only. */
  readonly allowTestMode?: boolean;
  readonly store?: PublishStore;
  readonly source?: ServedGateAuditSource;
  readonly subscription?: (slug: string) => Promise<SubscriptionRecord>;
  readonly factsGate?: (slug: string) => Promise<FactsGate>;
  readonly pause?: (slug: string) => Promise<PauseRead>;
  /** Omitted, `indexingStore()`. Issue #41: the stale-approval clear before going live. */
  readonly indexing?: IndexingTable;
  readonly now?: () => Date;
}

/** Whether the newest unpublish honored a removal request from the business. */
async function takedownHonored(store: PublishStore, slug: string): Promise<boolean> {
  return (await store.latestEvent(slug, "unpublish"))?.result === "owner_takedown_request";
}

/** Whether the record's phone is a dialable 10 digit US number (#54). */
export function hasDialablePhone(phone: string | undefined): boolean {
  return typeof phone === "string" && phoneDigits(phone) !== null;
}

/** Why the site's content cannot go out as an outreach site, or null. */
export function outreachContentRefusal(site: Pick<PublishableSite, "record" | "inputs">): "outreach_proof" | "owner_photos" | null {
  const proof = site.record.proof;
  if (proof && (proof.reviews.length > 0 || proof.averageRating !== undefined || proof.reviewCount !== undefined)) return "outreach_proof";
  if (Object.keys(ownerMapOf(site.inputs)).length > 0) return "owner_photos";
  return null;
}

/**
 * The dry run. Reads only: tenant status, the subscription, the provider's
 * pause (for a claimed tenant), the facts gate, the publish render, the
 * owner's latest review and the QA gate. Never calls a store write.
 */
export async function publishReadiness(slug: string, deps: OutreachDeps = {}): Promise<Readiness> {
  const found: ReadinessCode[] = [];
  const add = (code: ReadinessCode) => {
    if (!found.includes(code)) found.push(code);
  };
  let status: TenantStatus | null = null;
  let ref: string | null = null;
  let rules: readonly string[] = [];
  let claimed = false;

  if (isSampleSlug(slug)) add("sample");
  if (!(deps.live ?? PUBLISH_LIVE)) add("launch_hold");

  const store = deps.store ?? publishStore();
  try {
    status = (await store.state(slug)).status;
    const unnamed = status === "live" && (await servedIsUnpublished(slug, store, deps.source ?? defaultPublishSource()));
    if (status === "live" && !unnamed) add("already_live");
    else if (status !== "live" && !PUBLISHABLE_FROM.has(status)) add("unavailable");
    if (status !== "live" && (await takedownHonored(store, slug))) add("takedown_requested");
  } catch {
    add("unavailable");
  }

  try {
    const sub = await (deps.subscription ?? ((s: string) => loadSubscription(s)))(slug);
    claimed = sub.state !== "none";
    if (claimed) add("owner_claimed");
    const plan = planRefusal(sub, deps.allowTestMode ?? PUBLISH_TEST_MODE_ALLOWED);
    if (plan) add(plan);
    else {
      const pause = await (deps.pause ?? ((s: string) => pauseOf(s)))(slug);
      if (pause === PAUSE_UNKNOWN) add("unavailable");
      else if (pause !== null) add("plan_paused");
    }
  } catch {
    add("unavailable");
  }

  try {
    const gate = await (deps.factsGate ?? ((s: string) => loadFactsGate(s)))(slug);
    if (!checkoutAllowed(gate)) add("facts_unconfirmed");
  } catch {
    add("facts_unconfirmed");
  }

  const source = deps.source ?? defaultPublishSource();
  const read = await readPublishable(slug, source);
  if (!read.ok) {
    add(read.reason === "facts_changed" ? "facts_changed" : "no_site");
  } else {
    const site = read.site;
    ref = site.ref;
    if (!hasDialablePhone(site.record.facts.phone)) add("no_phone");
    const content = outreachContentRefusal(site);
    if (content) add(content);
    try {
      const review = await store.latestReview(slug);
      if (!review) add("review_needed");
      else if (review.siteRef !== site.ref || review.pagesSha256 !== site.sha256) add("review_stale");
    } catch {
      add("unavailable");
    }
    try {
      const qa = await gatePublishable(slug, site, source);
      if (!qa.passed) {
        add("qa_blocked");
        rules = qa.rules;
      }
    } catch {
      add("qa_blocked");
    }
  }

  const order = Object.keys(READINESS_APPLIES) as ReadinessCode[];
  const blockers = order.filter((c) => found.includes(c)).map((code) => ({ code, ...READINESS_APPLIES[code] }));
  return {
    path: claimed ? "owner" : "outreach",
    status,
    ref,
    blockers,
    rules,
    outreachReady: !blockers.some((b) => b.outreach),
    ownerReady: !blockers.some((b) => b.owner),
  };
}

export type OutreachOutcome =
  | { readonly ok: true; readonly publishedAt: string; readonly ref: string }
  | { readonly ok: false; readonly reason: OutreachRefusal; readonly rules: readonly string[] };

async function logQuietly(store: PublishStore, slug: string, event: PublishEventInput): Promise<void> {
  try {
    await store.logEvent(slug, event);
  } catch {
    // ADR-0024's posture: the ledger never decides the outcome.
  }
}

/** The operator's publish of an unclaimed prospect. `actor` is `operator:<id>`. */
export async function publishOutreach(slug: string, actor: string, deps: OutreachDeps = {}): Promise<OutreachOutcome> {
  const now = (deps.now ?? (() => new Date()))();
  if (isSampleSlug(slug)) return { ok: false, reason: "sample", rules: [] };
  const store = deps.store ?? publishStore();
  const refuse = async (reason: OutreachRefusal, rules: readonly string[] = []): Promise<OutreachOutcome> => {
    await logQuietly(store, slug, { action: "refused", result: reason, actor, siteRef: null, rules, at: now });
    return { ok: false, reason, rules };
  };

  if (!(deps.live ?? PUBLISH_LIVE)) return refuse("launch_hold");

  try {
    const state = await store.state(slug);
    const source = deps.source ?? defaultPublishSource();
    const again = state.status === "live";
    if (again && !(await servedIsUnpublished(slug, store, source))) return refuse("already_live");
    if (!again && !PUBLISHABLE_FROM.has(state.status)) return refuse("unavailable");

    const sub = await (deps.subscription ?? ((s: string) => loadSubscription(s)))(slug);
    if (sub.state !== "none") return refuse("owner_claimed");
    if (await takedownHonored(store, slug)) return refuse("takedown_requested");

    const read = await readPublishable(slug, source);
    if (!read.ok) return refuse(read.reason === "facts_changed" ? "facts_changed" : "no_site");
    const site = read.site;

    if (!hasDialablePhone(site.record.facts.phone)) return refuse("no_phone");
    const content = outreachContentRefusal(site);
    if (content) return refuse(content);

    const qa = await gatePublishable(slug, site, source);
    if (!qa.passed) return refuse("qa_blocked", qa.rules);

    const event: PublishEventInput = { action: "publish", result: OUTREACH_RESULT, actor, siteRef: site.ref, rules: [], at: now };
    const publishedAt = (again ? state.publishedAt : null) ?? now.toISOString();
    if (again) {
      // As publish.ts: the site is live, and the row is the whole publish.
      await store.logEvent(slug, event);
      await purgeTenantCache(slug);
    } else {
      // Issue #41: no stale index approval rides a republish (publish.ts).
      if ((await clearIndexApprovalOnPublish(deps.indexing ?? indexingStore(), slug, actor, now)) === "failed") return refuse("unavailable");

      await store.setState(slug, { status: "publishing" });
      await store.setState(slug, { status: "live", publishedAt });
      await logQuietly(store, slug, event);
    }
    return { ok: true, publishedAt, ref: site.ref };
  } catch {
    return refuse("unavailable");
  }
}

/**
 * Whether a live tenant is serving as an outreach site: its last publish was
 * an outreach publish and nobody has bought it. The same test as 0039's
 * outreach branch, for the take-down notice the site route adds. Never throws.
 */
export async function servesAsOutreach(
  slug: string,
  deps: { readonly store?: PublishStore; readonly subscription?: (slug: string) => Promise<Pick<SubscriptionRecord, "state">> } = {},
): Promise<boolean> {
  try {
    const last = await (deps.store ?? publishStore()).latestEvent(slug, "publish");
    if (last?.result !== OUTREACH_RESULT) return false;
    const sub = await (deps.subscription ?? ((s: string) => loadSubscription(s)))(slug);
    return sub.state === "none" || sub.state === "claimed";
  } catch {
    // Unknown reads as outreach: the notice is the safe side to err on.
    return true;
  }
}
