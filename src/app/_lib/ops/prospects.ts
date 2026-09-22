import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadProspect, readFailure, readStoredSite } from "@/app/_lib/sites/store";
import { loadSubscription } from "@/app/_lib/billing/store";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { mintPreviewToken, previewSecret } from "@/app/_lib/preview-token";
import { SitePlan } from "@/lib/schemas/site";
import { subdirectoryNames } from "./dirs";
import { defaultOpsRoots, type OpsRoots } from "./roots";

/**
 * One row per prospect record, assembled from the prospect store, the site
 * store and the subscription store. Every loader here is imported, never
 * reimplemented: the console must see exactly what the request path sees, and
 * a second copy of "what counts as a finished site" is how a console starts
 * lying.
 */

const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN ?? "northlight.site";

/**
 * What the stores can actually tell us about generation.
 *
 * `generating` is inferred, not recorded: `generate.ts` keeps its single
 * flight map in process and exports nothing, so the only externally visible
 * sign of a run is a site directory that exists with neither a finished
 * `generation.json` nor a `failure.json` in it. A run that has not written
 * anything yet therefore reads as `none` for a moment. Phase 2's database
 * lease (ADR-0006) is what makes this observable properly; until then this is
 * the honest answer and the console says so on the page.
 */
export type GenerationState = "none" | "generating" | "ready" | "failed";

export type PreviewLink =
  | { status: "ready"; url: string }
  | { status: "no_secret" }
  | { status: "unmintable"; reason: string };

export interface ProspectRow {
  slug: string;
  /** Null when the record could not be read; `error` says why. */
  businessName: string | null;
  city: string | null;
  /** Industry pack id, from a recorded `plan.json`. Null when nothing on disk
   * records one, which today is every prospect: see `verticalFor`. */
  vertical: string | null;
  generation: GenerationState;
  channel: string | null;
  costUsd: number | null;
  ms: number | null;
  qaPassed: boolean | null;
  pageCount: number | null;
  failure: { error: string; at: string } | null;
  previewLink: PreviewLink;
  subscriptionState: SubscriptionState;
  /** Set when `facts.json` is unparseable. The row still renders, because one
   * bad record must not blank the whole listing. */
  error: string | null;
}

export async function listProspects(roots: OpsRoots = defaultOpsRoots()): Promise<ProspectRow[]> {
  const hasSecret = previewSecret() !== null;
  const rows: ProspectRow[] = [];
  for (const slug of subdirectoryNames(roots.prospectsRoot)) {
    rows.push(await row(slug, roots, hasSecret));
  }
  return rows;
}

async function row(slug: string, roots: OpsRoots, hasSecret: boolean): Promise<ProspectRow> {
  const storeRoots = { prospectsRoot: roots.prospectsRoot, sitesRoot: roots.sitesRoot };
  const subscription = loadSubscription(slug, { subscriptionsRoot: roots.subscriptionsRoot });

  const base = {
    slug,
    businessName: null as string | null,
    city: null as string | null,
    vertical: verticalFor(slug, roots),
    previewLink: await previewLink(slug, hasSecret),
    subscriptionState: subscription.state,
    error: null as string | null,
  };

  let record: ReturnType<typeof loadProspect> = null;
  try {
    record = loadProspect(slug, storeRoots);
  } catch (err) {
    return {
      ...base,
      ...emptyGeneration(),
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (!record) {
    // A directory with no `facts.json` is not a record (store.ts's rule). It
    // is still worth a line, because an operator who made the directory and
    // forgot the file needs to see that, not silence.
    return { ...base, ...emptyGeneration(), error: "no facts.json, not a record" };
  }

  return {
    ...base,
    businessName: record.facts.displayName,
    city: record.facts.city ?? null,
    ...generationFor(slug, storeRoots),
  };
}

function emptyGeneration() {
  return {
    generation: "none" as GenerationState,
    channel: null,
    costUsd: null,
    ms: null,
    qaPassed: null,
    pageCount: null,
    failure: null,
  };
}

function generationFor(slug: string, storeRoots: { prospectsRoot: string; sitesRoot: string }) {
  const failure = readFailure(slug, storeRoots);
  if (failure) {
    return { ...emptyGeneration(), generation: "failed" as GenerationState, failure: { error: failure.error, at: failure.at } };
  }

  const stored = readStoredSite(slug, storeRoots);
  if (stored) {
    return {
      generation: "ready" as GenerationState,
      channel: stored.generation.channel,
      costUsd: stored.generation.costUsd,
      ms: stored.generation.ms,
      qaPassed: stored.generation.qa.passed,
      pageCount: Object.keys(stored.pages).length,
      failure: null,
    };
  }

  if (existsSync(join(storeRoots.sitesRoot, slug))) {
    return { ...emptyGeneration(), generation: "generating" as GenerationState };
  }
  return emptyGeneration();
}

/**
 * The prospect store records no vertical. The industry pack is chosen at PLAN
 * time and lives in the `SitePlan`, which generation does not persist:
 * `GenerationRecord` carries channel, cost, duration and the QA report and
 * nothing about the pack. So this reads an optional `plan.json` beside
 * `facts.json`, which is what a handoff-channel fixture directory carries, and
 * otherwise returns null and the page prints "not recorded".
 *
 * The fix is one field on `GenerationRecord`, owned by the site store, not by
 * this console. Inventing a vertical from the services list would be a guess
 * printed as a fact, which is the failure mode INV-9 exists to prevent even
 * when the reader is an operator.
 */
function verticalFor(slug: string, roots: OpsRoots): string | null {
  const file = join(roots.prospectsRoot, slug, "plan.json");
  if (!existsSync(file)) return null;
  try {
    const parsed = SitePlan.safeParse(JSON.parse(readFileSync(file, "utf8")) as unknown);
    return parsed.success ? parsed.data.pack : null;
  } catch {
    return null;
  }
}

/**
 * Mints a real, usable link, because this page is behind the operator gate and
 * a link an operator has to go and mint by hand is a link they will not check.
 *
 * `unmintable` is a directory name that is not a DNS label, which the preview
 * token refuses to sign (`PreviewSlug`). That prospect can never be served at
 * all, so saying so here is the point rather than an edge case to swallow.
 */
async function previewLink(slug: string, hasSecret: boolean): Promise<PreviewLink> {
  if (!hasSecret) return { status: "no_secret" };
  try {
    const token = await mintPreviewToken(slug);
    return { status: "ready", url: `https://${slug}.${TENANT_ROOT}/?k=${token}` };
  } catch (err) {
    return { status: "unmintable", reason: err instanceof Error ? err.message : String(err) };
  }
}
