import { generateSite, type OwnerPhotoSource } from "@/lib/pipeline/run";
import { blockedSentences, type BlockedSentence } from "@/lib/pipeline/blocked-sentences";
import type { Finding, QaReport } from "@/lib/pipeline/qa";
import { mediaIdsInText } from "@/lib/pipeline/qa-rendered";
import type { OwnerPhotoRender } from "@/lib/photos/owner";
import type { SlotKind } from "@/lib/photos/slots";
import type { OwnerImage, PlacedImage } from "@/lib/photos/stock";
import type { StockLibraryPort } from "@/lib/pipeline/stock";
import { derivePresentation } from "@/lib/design/derive";
import type { PresentationRecord } from "@/lib/design/variation";
import type { ClaimsContract, SitePlan } from "@/lib/schemas/site";
import { tierIdOrDefault, type TierId } from "@/lib/billing/tier-caps";
import { factsDigest, proofDigest, SITE_INPUTS_SCHEMA, type StoredSiteInputs } from "./inputs";
import { claimsContractForChannel } from "./provider-bootstrap";
import { renderFromInputs } from "./render";
import { gateServedBytes } from "./served-gate";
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
 *
 * OWNER PHOTOS (ADR-0019 decision 6: "with no served version yet, approval
 * only records, and the next generation's DRESS stage reads approved rows").
 * With `ownerPhotos`, DRESS places the caller's approved map and the stored
 * inputs record what it drew, as `ownerPhotos` and as the version's
 * `ownerChange.added`: this version put those photos up. That is the same
 * record a promote leaves when its ledger write fails after the swap, so the
 * promote's own machinery finishes it: `ownerLedgerMissing` names the ids,
 * the promote's step 1 writes one site_photos action_log row per grant at
 * this version's `generation.finishedAt` (INV-1), its step 7 sends the
 * photos-up email and stamps `notified_at` (INV-2, INV-14 B5), CF2's
 * needs-attention lists the version until then, and a regenerate refuses
 * `owner_ledger_pending`. The caller that stores the version runs the
 * promote right after the write lands. The stored bytes are gated again
 * here, rendered from the stored inputs with the derived presentation, with
 * the rendered gate's owner rule handed the same map. A first generation
 * only: `pin` means a served site exists, whose photos the regenerate
 * carries forward itself, so the two together are refused before any spend.
 *
 * THE CLAIMS CONTRACT (ADR-0026). The pipeline is handed the channel and the
 * contract `claimsContractForChannel` gives it (`./provider-bootstrap.ts`):
 * 2 on the live API channel, the recorded fixture's own contract (1 today)
 * on fixture replay. A contract 2 run is stored as `claimsContract: 2` on its
 * inputs; a contract 1 run stores no field, so its inputs are what they were.
 * A pinned regenerate writes new copy, so it takes the channel's contract,
 * not the served version's: the pin keeps the look, never the rule.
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
  /**
   * Approved owner photos for a first generation, built by the caller from
   * LIVE rows (approved, grant unrevoked, variant readable) through the
   * promote's `buildOwnerMap`, never from a stored map. Omitted, none are
   * placed and the stored map is empty, exactly as before.
   */
  readonly ownerPhotos?: OwnerPhotoSource;
  /** Omitted, `claimsContractForChannel(channel)`. The pipeline refuses 1 on the "api" channel. */
  readonly claimsContract?: ClaimsContract;
  /** Tenant subscription tier. Unknown or omitted means Foundation. */
  readonly tier?: string | null;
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
  | (Spend & { readonly status: "qa_failed"; readonly failure: FailureRecord; readonly plan: SitePlan; readonly qa: QaReport; readonly blocked?: readonly BlockedSentence[] })
  /** Rendered from its inputs; the pages are exactly what would be served. */
  | (Spend & { readonly status: "built"; readonly site: StoredSite & { inputs: StoredSiteInputs } });

export async function buildCandidate(req: CandidateRequest): Promise<Candidate> {
  const now = req.now ?? (() => new Date());
  const { slug, record, stockPort } = req;
  const seed = record.seed ?? slug;
  const siteUrl = `https://${slug}.${TENANT_ROOT}`;
  if (req.ownerPhotos && req.pin) {
    // Checked before the first model call, so a misuse spends nothing.
    throw new Error("Owner photos are placed by a first generation only; a pinned regenerate carries served photos forward itself.");
  }
  // Stock is wired only now that `/_media` serves it (src/app/_lib/media/
  // serve.ts): a band whose bytes 404 is worse than no band. With no port,
  // or an empty library, generateSite places nothing and makes no place
  // call, and the pages below render byte for byte as before stock.
  const claimsContract = req.claimsContract ?? claimsContractForChannel(req.channel);
  const tier: TierId = tierIdOrDefault(req.tier);
  const result = await generateSite(record.facts, {
    proof: record.proof,
    surface: "preview",
    siteUrl,
    channel: req.channel,
    claimsContract,
    tier,
    ...(record.vertical ? { pack: record.vertical } : {}),
    ...(stockPort ? { stock: { port: stockPort, slug, seed } } : {}),
    ...(req.pin ? { pin: { presentation: req.pin } } : {}),
    ...(req.ownerPhotos ? { ownerPhotos: req.ownerPhotos } : {}),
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
      // CR #66 v6 (d): a failed attempt's spend is recorded as a ready one's is.
      costUsd: result.costUsd,
      ms: result.ms,
    };
    return { ...spend, status: "qa_failed", failure, plan: result.plan, qa: result.qa, blocked: blockedSentences(result.pages, result.qa.findings) };
  }

  // A pinned run echoes the pin; storing anything else would change the look
  // the pin exists to keep. An absent echo is a pipeline fault, not a reason
  // to derive a new look.
  let presentation: PresentationRecord;
  if (req.pin) {
    if (!result.presentation) throw new Error("A pinned generation returned no presentation; the served look cannot be kept.");
    presentation = result.presentation;
  } else {
    presentation = derivePresentation(seed, result.plan.theme, result.plan.pack);
  }

  // What the pages are rendered from, stored beside them so a later owner
  // photo promote can rebuild this exact site with no model call
  // (`./inputs.ts`, ADR-0019 decision 6). The placed stock is exactly what
  // the QA gate rendered and passed, stored as root-relative /_media URLs
  // under the tenant's media ids; the tenant `media` rows DRESS minted are
  // its durable record. An empty placement renders no band, so the page
  // bytes match a site generated before stock existed.
  // Owner photos (ADR-0019 decision 6): exactly what DRESS drew and the
  // pipeline's gate passed, recorded as this version's owner change so the
  // promote's ledger finish and email complete it (see the module comment).
  const ownerMap = result.ownerPhotos ?? {};
  const ownerEntries = Object.entries(ownerMap) as [SlotKind, OwnerPhotoRender][];
  const ownerIds = ownerEntries.map(([, p]) => p.mediaId).sort();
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
    builtFacts: record.facts,
    proofSha256: proofDigest(record.proof),
    seed,
    tier,
    ownerPhotos: ownerIds.length > 0 ? ownerMap : {},
    ...(ownerIds.length > 0 ? { ownerChange: { added: ownerIds, removed: [] } } : {}),
    // The pipeline echoes 2 only on a contract 2 run; absent is 1.
    ...(result.claimsContract === 2 ? { claimsContract: 2 as const } : {}),
  };
  const pages = renderFromInputs(inputs, { facts: record.facts, ...(record.proof ? { proof: record.proof } : {}) });

  if (ownerIds.length > 0) {
    // The pipeline gated its own render; what is stored renders from these
    // inputs with the derived presentation. Gate those exact bytes with the
    // same map (ADR-0019 decision 6), and hold them to drawing exactly it.
    const owners: OwnerImage[] = ownerEntries.map(([kind, photo]) => ({
      source: "owner",
      slotKind: kind,
      slotId: req.ownerPhotos?.slotIdOf?.(photo.mediaId) ?? kind,
      mediaId: photo.mediaId,
      alt: photo.alt,
    }));
    const placed: PlacedImage[] = [...inputs.stock, ...owners];
    const gated = gateServedBytes({
      inputs,
      pages,
      facts: record.facts,
      ...(record.proof ? { proof: record.proof } : {}),
      placed,
      ownerPhotos: ownerMap,
    });
    const drawn = new Set(Object.values(pages).flatMap((html) => mediaIdsInText(html)).filter((id) => ownerIds.includes(id)));
    const findings: Finding[] = [...gated.qa.findings];
    if (drawn.size !== ownerIds.length) {
      findings.push({
        severity: "blocker",
        rule: "ADR-0019 render-unstable",
        where: "owner photos",
        detail: "The stored pages draw a different set of owner photos from the map the pipeline placed.",
      });
    }
    const blockers = findings.filter((f) => f.severity === "blocker");
    if (blockers.length > 0) {
      const failure: FailureRecord = {
        error: `QA gate failed on the stored pages with owner photos: ${blockers.length} blocker${blockers.length === 1 ? "" : "s"}.`,
        at: finishedAt.toISOString(),
        qa: { findings },
        costUsd: result.costUsd,
        ms: result.ms,
      };
      return { ...spend, status: "qa_failed", failure, plan: result.plan, qa: { passed: false, metrics: gated.qa.metrics, findings }, blocked: blockedSentences(result.pages, findings) };
    }
  }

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
