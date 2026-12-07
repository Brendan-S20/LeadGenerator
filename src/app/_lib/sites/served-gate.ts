import { checkPlanFit, runQaGate, type Finding } from "@/lib/pipeline/qa";
import { checkPlacedStock } from "@/lib/pipeline/qa-stock";
import { gateRenderedSite, type RenderedGateContext } from "@/lib/pipeline/qa-rendered";
import type { OwnerPhotoMap } from "@/lib/photos/owner";
import type { PlacedImage } from "@/lib/photos/stock";
import type { BusinessFacts, ProofFeed } from "@/lib/schemas/site";
import { claimsContractOf, type StoredSiteInputs } from "./inputs";
import type { GenerationRecord } from "./store";

/**
 * The full gate over the exact bytes a swap would serve. ADR-0019 decision 6
 * (the promote's step 4) and ADR-0023 decision 2 (a regenerate candidate
 * passes the same gate before it may replace a served site).
 *
 * The same four calls `generateSite` makes, run again over the stored inputs
 * and the documents rendered from them, because the pipeline gates what it
 * rendered and the store serves what `renderFromInputs` renders: the two
 * differ by the stored presentation, so a gate that passed inside the
 * pipeline is not yet a gate that passed on the served bytes.
 *
 *   1. the text gate (`runQaGate`) over the written pages, the facts and the
 *      proof on record, on the inputs' surface;
 *   2. plan fit (`checkPlanFit`), which is where a pinned theme the pack does
 *      not allow fails;
 *   3. placed images (`checkPlacedStock`), stock plus whatever the caller
 *      places beside it (the owner photo promote passes its owner photos);
 *   4. the rendered gate (`gateRenderedSite`) over every document, which
 *      holds every `/_media` reference to placed stock or an owner photo in
 *      `ownerPhotos` at its own kind's position (ADR-0019 decisions 6 and 7).
 *
 * THE CONTRACT (ADR-0026). The text gate runs at the claims contract the
 * inputs record (`claimsContractOf`, absent is 1), never at the caller's or
 * the channel's: a version is judged by the rule its copy was written under,
 * so a promote or a regenerate's gate over a contract 1 version gates as it
 * always did, and a contract 2 version is never let back down to 1.
 *
 * `ownerPhotos` defaults to empty, never to the stored inputs' map: the rule
 * trusts the map it is given, so only a caller that built it from approved
 * rows with unrevoked grants (the promote, the regenerate's carry-forward)
 * passes one, and any owner photo drawn without one fails.
 *
 * Pure: no model, no store, no network.
 */

export interface ServedGateInput {
  readonly inputs: StoredSiteInputs;
  /** Every document, exactly as it would be served, by path. */
  readonly pages: Readonly<Record<string, string>>;
  readonly facts: BusinessFacts;
  readonly proof?: ProofFeed;
  /** Every placed image. Omitted, the inputs' stock. */
  readonly placed?: readonly PlacedImage[];
  /** The tenant's stock media rows, for the credit check. Omitted, credits are checked against the placement alone. */
  readonly media?: RenderedGateContext["media"];
  /** The owner photos approved and placed, built from live approved rows. Omitted, none. */
  readonly ownerPhotos?: OwnerPhotoMap;
  /** Tenant subscription tier. Omitted, the stored inputs tier is used. */
  readonly tier?: string | null;
  /** Ad landing pages the command-service added to the inputs' pages. Never stored. */
  readonly landingPaths?: ReadonlySet<string>;
}

export interface ServedGateResult {
  readonly passed: boolean;
  readonly qa: GenerationRecord["qa"];
}

export const passedOf = (findings: readonly Finding[]): boolean => findings.every((f) => f.severity !== "blocker");

export function gateServedBytes(input: ServedGateInput): ServedGateResult {
  const { inputs, facts, proof } = input;
  const pack = inputs.plan.pack;
  // `undefined` for claim numbers keeps runQaGate's own default (KK15-P1 on).
  const report = runQaGate(inputs.pages, facts, pack, proof, inputs.surface, undefined, claimsContractOf(inputs), input.tier ?? inputs.tier, input.landingPaths);
  const findings: Finding[] = [...report.findings];
  findings.push(...checkPlanFit(inputs.plan));
  findings.push(...checkPlacedStock([...(input.placed ?? inputs.stock)], inputs.pages, facts, pack));
  findings.push(
    ...gateRenderedSite(
      Object.entries(input.pages).map(([path, html]) => ({ path, html })),
      {
        siteUrl: inputs.siteUrl,
        stock: inputs.stock,
        pack,
        // KK7-F1: the record the free offer's terms are checked against.
        facts,
        ownerPhotos: input.ownerPhotos ?? {},
        ...(input.media ? { media: input.media } : {}),
      },
    ),
  );
  const passed = passedOf(findings);
  return { passed, qa: { passed, metrics: report.metrics, findings } };
}
