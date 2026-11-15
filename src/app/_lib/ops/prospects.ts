import { existsSync } from "node:fs";
import {
  isGenerating,
  listProspectSlugs,
  loadProspect,
  loadProspectVertical,
  readFailure,
  readStoredSite,
  type StoreRoots,
} from "@/app/_lib/sites/store";
import { failureCauseOf, type FailureCause } from "@/app/_lib/sites/failure-cause";
import { ownerTodosFrom, type OwnerTodo } from "@/lib/pipeline/owner-todos";
import { loadSubscription } from "@/app/_lib/billing/store";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { mintPreviewToken, previewSecret } from "@/app/_lib/preview-token";
import { candidatesPath, InvalidSlugError } from "@/lib/pipeline/discover/store";
import { subdirectoryNames } from "./dirs";
import { defaultOpsRoots, type OpsRoots } from "./roots";
import { callablePhone } from "@/app/_lib/accounts/phone-gate";

/**
 * One row per prospect record, assembled from the prospect store, the site
 * store and the subscription store. Every loader here is imported, never
 * reimplemented: the console must see exactly what the request path sees, and
 * a second copy of "what counts as a finished site" is how a console starts
 * lying.
 */

const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN ?? "customerready.app";

/**
 * What the stores can tell us about generation. `generating` is a recorded
 * status (ADR-0017): `generate.ts` records it through the site store's
 * `beginGeneration` before the first model call, and the store answers
 * `isGenerating` from `generating.json` (files) or the newest `sites` row's
 * status (postgres). A run that crashed mid-flight leaves that status behind
 * until the next request regenerates or an operator clears it.
 */
export type GenerationState = "none" | "generating" | "ready" | "failed";

/**
 * What the prospect store holds for a listed slug. `crawl_only` is a DISCOVER
 * `candidates.json` with no confirmed record beside it: a prospect the crawler
 * has seen and nobody has confirmed yet, which is a normal state, not a fault.
 * `missing` is a slug with neither (in files mode, a directory an operator made
 * and left empty). `unreadable` is a record that failed its parse.
 */
export type RecordState = "record" | "crawl_only" | "missing" | "unreadable";

export type PreviewLink =
  | { status: "ready"; url: string }
  | { status: "no_secret" }
  | { status: "unmintable"; reason: string };

export interface ProspectRow {
  slug: string;
  /** Null when the record could not be read; `error` says why. */
  businessName: string | null;
  city: string | null;
  /** Industry pack id, from the site store's `loadProspectVertical` (a
   * recorded `plan.json`, or `tenants.vertical`). Null when nothing records
   * one, which today is nearly every prospect; never inferred (INV-9). */
  vertical: string | null;
  generation: GenerationState;
  channel: string | null;
  costUsd: number | null;
  ms: number | null;
  qaPassed: boolean | null;
  pageCount: number | null;
  /** When the stored generation finished, from `generation.finishedAt`. Null
   * for a slug with no ready site. Never inferred: a failure carries its own
   * `failure.at` instead. */
  finishedAt: string | null;
  /** `cause` says whether the QA gate failed or a step threw (a model or
   * provider error, for one), so the console never calls a crash a QA failure. */
  failure: { error: string; at: string; cause: FailureCause } | null;
  /** Issue #225: what the owner still has to give us, from the stored generation's preview QA warnings. Empty when none, or when nothing is stored. */
  ownerTodos?: readonly OwnerTodo[];
  previewLink: PreviewLink;
  subscriptionState: SubscriptionState;
  /**
   * Issue #54: whether the confirmed facts carry a phone a customer could
   * call. Null when there is no readable record. False refuses claim,
   * checkout and publish, and puts the tenant in the ops "No phone" group.
   */
  phoneOnFile: boolean | null;
  record: RecordState;
  /** Set when `facts.json` is unparseable, or when a slug has no record and no
   * candidates either. The row still renders, because one
   * bad record must not blank the whole listing. */
  error: string | null;
}

export async function listProspects(roots: OpsRoots = defaultOpsRoots()): Promise<ProspectRow[]> {
  const hasSecret = previewSecret() !== null;
  const rows: ProspectRow[] = [];
  for (const slug of await prospectSlugs(roots)) {
    rows.push(await row(slug, roots, hasSecret));
  }
  return rows;
}

/**
 * The store's slugs plus any crawl-only slug: a directory under the prospect
 * root that holds a DISCOVER `candidates.json` and no record. Candidates stay
 * file backed (the crawler's store, not this swap), so in postgres mode the
 * store's list does not include them and they are added here; in files mode
 * the store's directory listing already does, and the union changes nothing.
 */
async function prospectSlugs(roots: OpsRoots): Promise<string[]> {
  const slugs = new Set(await listProspectSlugs(storeRootsOf(roots)));
  for (const name of subdirectoryNames(roots.prospectsRoot)) {
    if (hasCandidatesFile(name, roots)) slugs.add(name);
  }
  return [...slugs].sort();
}

function hasCandidatesFile(slug: string, roots: OpsRoots): boolean {
  try {
    return existsSync(candidatesPath(slug, roots.prospectsRoot));
  } catch (err) {
    if (err instanceof InvalidSlugError) return false;
    throw err;
  }
}

function storeRootsOf(roots: OpsRoots): StoreRoots {
  return { prospectsRoot: roots.prospectsRoot, sitesRoot: roots.sitesRoot };
}

async function row(slug: string, roots: OpsRoots, hasSecret: boolean): Promise<ProspectRow> {
  const storeRoots = storeRootsOf(roots);
  const subscription = await loadSubscription(slug, { subscriptionsRoot: roots.subscriptionsRoot });

  const base = {
    slug,
    businessName: null as string | null,
    city: null as string | null,
    vertical: await loadProspectVertical(slug, storeRoots),
    previewLink: await previewLink(slug, hasSecret),
    subscriptionState: subscription.state,
    phoneOnFile: null as boolean | null,
    error: null as string | null,
  };

  let record: Awaited<ReturnType<typeof loadProspect>> = null;
  try {
    record = await loadProspect(slug, storeRoots);
  } catch (err) {
    return {
      ...base,
      ...emptyGeneration(),
      record: "unreadable",
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (!record) {
    // Candidates with no confirmed record: the crawler has been here and
    // CONFIRM has not. Labelled as that state rather than as a fault.
    if (hasCandidatesFile(slug, roots)) return { ...base, ...emptyGeneration(), record: "crawl_only" };
    // A directory with no `facts.json` is not a record (store.ts's rule). It
    // is still worth a line, because an operator who made the directory and
    // forgot the file needs to see that, not silence.
    return { ...base, ...emptyGeneration(), record: "missing", error: "no facts.json, not a record" };
  }

  return {
    ...base,
    record: "record",
    businessName: record.facts.displayName,
    city: record.facts.city ?? null,
    phoneOnFile: callablePhone(record.facts) !== null,
    ...(await generationFor(slug, storeRoots)),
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
    finishedAt: null,
    failure: null,
    ownerTodos: [] as readonly OwnerTodo[],
  };
}

async function generationFor(slug: string, storeRoots: StoreRoots) {
  const failure = await readFailure(slug, storeRoots);
  if (failure) {
    return { ...emptyGeneration(), generation: "failed" as GenerationState, failure: { error: failure.error, at: failure.at, cause: failureCauseOf(failure) } };
  }

  const stored = await readStoredSite(slug, storeRoots);
  if (stored) {
    return {
      generation: "ready" as GenerationState,
      channel: stored.generation.channel,
      costUsd: stored.generation.costUsd,
      ms: stored.generation.ms,
      qaPassed: stored.generation.qa.passed,
      pageCount: Object.keys(stored.pages).length,
      finishedAt: stored.generation.finishedAt,
      failure: null,
      ownerTodos: ownerTodosFrom(stored.generation.qa.findings),
    };
  }

  if (await isGenerating(slug, storeRoots)) {
    return { ...emptyGeneration(), generation: "generating" as GenerationState };
  }
  return emptyGeneration();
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
