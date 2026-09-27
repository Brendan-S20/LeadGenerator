import { generateSite } from "@/lib/pipeline/run";
import type { QaReport } from "@/lib/pipeline/qa";
import type { StockLibraryPort } from "@/lib/pipeline/stock";
import { derivePresentation } from "@/lib/design/derive";
import type { PresentationRecord } from "@/lib/design/variation";
import type { SitePlan } from "@/lib/schemas/site";
import { factsDigest, proofDigest, SITE_INPUTS_SCHEMA, type StoredSiteInputs } from "./inputs";
import { renderFromInputs } from "./render";
import type { FailureRecord, GenerationRecord, ProspectRecord, StoredSite } from "./store";

/**
 * One generation, built and rendered, written nowhere. ADR-0023 decision 2:
 * the store-free extraction of `runGeneration` (`./generate.ts`). It calls
 * the pipeline, builds the stored inputs and renders every page from them,
 * and returns the result. It never calls `beginGeneration`,
 * `writeStoredSite` or `writeFailure`: generate-on-request wraps it with
 * those writes, and the regenerate (`./regenerate.ts`) wraps it with the
 * promote's gate and compare and set instead, so a candidate can be built
 * beside a served site without touching it.
 *
 * The one side effect is the pipeline's own: DRESS may mint tenant `media`
 * rows for the stock it places (idempotent per tenant and photo, never
 * served until a page draws them), exactly as a first generation does.
 *
 * THE PIN (ADR-0023 decision 6, INV-20). With `pin`, the pipeline keeps the
 * served look: the theme id replaces PLAN's choice before WRITE and the
 * presentation is stored verbatim from the pipeline's own echo
 * (`GenerationResult.presentation`), never re-derived. A pin the pipeline
 * refuses throws `GenerationPinError` before the first model call, so the
 * caller can refuse with nothing spent. Without a pin the presentation is
 * derived from the tenant's seed and the plan's theme, exactly as before.
 */

const TENANT_ROOT =
  // Mirrors `middleware.ts`'s own default. Kept as a separate constant rather
  // than imported from there: this value only ever builds a canonical URL and
  // JSON-LD `@id`, never a host-to-tenant trust decision, so it does not
  // belong sharing a definition with the file that makes that decision.
  process.env.TENANT_ROOT_DOMAIN ?? "customerready.app";

export interface CandidateRequest {
  readonly slug: string;
  readonly record: ProspectRecord;
  /** The stock library DRESS places from, or null for none. */
  readonly stockPort: StockLibraryPort | null;
  /** The generation's channel label, recorded on the result (`api`, `fixture-replay`, ...). */
  readonly channel: string;
  /** When the caller started the attempt; the result's `startedAt`. */
  readonly startedAt: Date;
  /** The served presentation to keep. Omitted, the presentation is derived. */
  readonly pin?: PresentationRecord;
  readonly now?: () => Date;
}

/** Spend and timing, present on every settled candidate. */
interface Spend {
  readonly costUsd: number;
  readonly ms: number;
  readonly startedAt: string;
  readonly finishedAt: string;
}

export type Candidate =
  /** The pipeline's own QA gate refused it. Nothing was rendered for serving. */
  | (Spend & { readonly status: "qa_failed"; readonly failure: FailureRecord; readonly plan: SitePlan; readonly qa: QaReport })
  /** Rendered from its inputs; the pages are exactly what would be served. */
  | (Spend & { readonly status: "built"; readonly site: StoredSite & { inputs: StoredSiteInputs } });

export async function buildCandidate(req: CandidateRequest): Promise<Candidate> {
  const now = req.now ?? (() => new Date());
  const { slug, record, stockPort } = req;
  const seed = record.seed ?? slug;
  const siteUrl = `https://${slug}.${TENANT_ROOT}`;
  // Stock is wired only now that `/_media` serves it (src/app/_lib/media/
  // serve.ts): a band whose bytes 404 is worse than no band. With no port,
  // or an empty library, generateSite places nothing and makes no place
  // call, and the pages below render byte for byte as before stock.
  const result = await generateSite(record.facts, {
    proof: record.proof,
    surface: "preview",
    siteUrl,
    ...(stockPort ? { stock: { port: stockPort, slug, seed } } : {}),
    ...(req.pin ? { pin: { presentation: req.pin } } : {}),
  });
  const finishedAt = now();
  const spend: Spend = {
    costUsd: result.costUsd,
    ms: result.ms,
    startedAt: req.startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
  };

  if (!result.qa.passed) {
    // The QA gate's word is final here exactly as it is on every other
    // channel: a site that fails it is a failed generation, not a degraded
    // one. The caller decides where that is recorded.
    const blockers = result.qa.findings.filter((f) => f.severity === "blocker");
    const failure: FailureRecord = {
      error: `QA gate failed: ${blockers.length} blocker${blockers.length === 1 ? "" : "s"}.`,
      at: finishedAt.toISOString(),
      qa: { findings: result.qa.findings },
    };
    return { ...spend, status: "qa_failed", failure, plan: result.plan, qa: result.qa };
  }

  // A pinned run echoes the pin; storing anything else would change the look
  // the pin exists to keep. An absent echo is a pipeline fault, not a reason
  // to derive a new look.
  let presentation: PresentationRecord;
  if (req.pin) {
    if (!result.presentation) throw new Error("A pinned generation returned no presentation; the served look cannot be kept.");
    presentation = result.presentation;
  } else {
    presentation = derivePresentation(seed, result.plan.theme);
  }

  // What the pages are rendered from, stored beside them so a later owner
  // photo promote can rebuild this exact site with no model call
  // (`./inputs.ts`, ADR-0019 decision 6). The placed stock is exactly what
  // the QA gate rendered and passed, stored as root-relative /_media URLs
  // under the tenant's media ids; the tenant `media` rows DRESS minted are
  // its durable record. An empty placement renders no band, so the page
  // bytes match a site generated before stock existed.
  const inputs: StoredSiteInputs = {
    schema: SITE_INPUTS_SCHEMA,
    plan: result.plan,
    pages: result.pages,
    stock: result.stock,
    presentation,
    siteUrl,
    surface: "preview",
    previewBanner: true,
    factsSha256: factsDigest(record.facts),
    proofSha256: proofDigest(record.proof),
    seed,
    ownerPhotos: {},
  };
  const pages = renderFromInputs(inputs, { facts: record.facts, ...(record.proof ? { proof: record.proof } : {}) });

  const generation: GenerationRecord = {
    channel: req.channel,
    costUsd: result.costUsd,
    ms: result.ms,
    startedAt: spend.startedAt,
    finishedAt: spend.finishedAt,
    qa: { passed: result.qa.passed, metrics: result.qa.metrics, findings: result.qa.findings },
  };
  return { ...spend, status: "built", site: { pages, generation, inputs } };
}
