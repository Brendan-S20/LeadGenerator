import { renderSite, type RenderInput } from "@/lib/render/html";
import type { BusinessFacts, ProofFeed } from "@/lib/schemas/site";
import { claimsContractOf, ownerMapOf, presentationOf, type StoredSiteInputs } from "./inputs";

/**
 * Every page of a site, rendered from its stored inputs. The one place a
 * stored site's documents are made: generate-on-request calls it for a fresh
 * generation and the owner photo promote calls it for a re-dress, so the two
 * can only differ by what the inputs say (the owner photo map), never by how
 * they call the renderer.
 *
 * No model, no store, no network: the renderer is a pure function of its
 * input, and this module imports nothing that could reach a provider. The
 * promote's "no model call" test pins that by import closure as well as by a
 * counting model provider.
 *
 * An empty owner photo map is omitted from the render input, so a site with
 * no owner photos renders byte for byte as it did before owner photos
 * existed, the same rule the stock band follows.
 */

export interface RenderContext {
  readonly facts: BusinessFacts;
  readonly proof?: ProofFeed;
}

/**
 * ADR-0026: the renderer draws the template-owned cells only for a contract 2
 * version, from an optional `claimsContract` on its input (the designer's
 * field). Passed only when the renderer declares it, so this compiles before
 * and after that field lands, and only for 2, so a contract 1 version renders
 * byte for byte as before.
 * TODO(ADR-0026, platform): when `RenderInput.claimsContract` lands in
 * src/lib/render/html.ts, confirm its name and type and drop this guard.
 */
type RenderContractField = "claimsContract" extends keyof RenderInput ? Pick<RenderInput, "claimsContract" & keyof RenderInput> : Record<never, never>;

function contractFieldOf(inputs: StoredSiteInputs): RenderContractField {
  return (claimsContractOf(inputs) === 2 ? { claimsContract: 2 } : {}) as RenderContractField;
}

export function renderInputFor(inputs: StoredSiteInputs, ctx: RenderContext, activePath: string): RenderInput {
  const ownerPhotos = ownerMapOf(inputs);
  return {
    facts: ctx.facts,
    plan: inputs.plan,
    pages: inputs.pages,
    activePath,
    siteUrl: inputs.siteUrl,
    ...(ctx.proof ? { proof: ctx.proof } : {}),
    previewBanner: inputs.previewBanner,
    presentation: presentationOf(inputs),
    ...(inputs.stock.length > 0 ? { stock: inputs.stock } : {}),
    ...(Object.keys(ownerPhotos).length > 0 ? { ownerPhotos } : {}),
    ...contractFieldOf(inputs),
  };
}

export function renderFromInputs(inputs: StoredSiteInputs, ctx: RenderContext): Record<string, string> {
  const pages: Record<string, string> = {};
  for (const page of inputs.pages) pages[page.path] = renderSite(renderInputFor(inputs, ctx, page.path));
  return pages;
}
