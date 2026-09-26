import { SitePage, SitePlan, type BusinessFacts, type ProofFeed } from "@/lib/schemas/site";
import { providers } from "@/lib/providers";
import { checkPlanFit, runQaGate, type QaReport, type QaSurface } from "./qa";
import { PLAN_SYSTEM, planUser, WRITE_SYSTEM, writeUser } from "@/lib/prompts/site";
import { renderSite } from "@/lib/render/html";
import type { StockImage } from "@/lib/photos/stock";
import { placeStock, type StockLibraryPort, type StockPlacement, type StockSkip } from "./stock";
import { checkPlacedStock } from "./qa-stock";
import { gateRenderedSite } from "./qa-rendered";
import { composePages } from "./dress";

/**
 * The generation pipeline. docs/02-architecture.md section 4.
 *
 * Six stages: DISCOVER, CONFIRM, PLAN, WRITE, DRESS, QA. DISCOVER and CONFIRM
 * live in the onboarding flow because CONFIRM is a human step and it is the
 * licensing boundary (ADR-0003). This module owns PLAN through QA.
 *
 * Budget: under $1.00 and under 180 seconds at p95 for a full preview. Both are
 * measured here and returned, because an unmeasured budget is a wish.
 */

export interface GenerationResult {
  plan: SitePlan;
  pages: SitePage[];
  qa: QaReport;
  /**
   * The stock DRESS placed, gated with the pages. Pass it to `renderSite` as
   * `stock` so the stored pages draw exactly what the gate saw; omit it and
   * the pages render with no stock, which is always safe.
   */
  stock: StockImage[];
  /** Positions left without stock, and why. Informational: a skipped position is a correct outcome. */
  stockSkipped: StockSkip[];
  costUsd: number;
  ms: number;
}

export interface GenerateSiteOptions {
  /**
   * The site's live proof, reviews included. The QA gate needs this to check
   * what a rendered reviews section will actually be filled with: reviews no
   * longer travel through generated page copy. Ruling 2026-09-21b, 10l.
   */
  proof?: ProofFeed;
  /** Which surface this run is being built for. Defaults to the safer, narrower preview rules. */
  surface?: QaSurface;
  /**
   * The site's own canonical URL, `https://<slug>.<TENANT_ROOT>`. The rendered
   * gate treats an absolute image URL on this origin as ours (S2). Omitted,
   * every absolute image URL fails, which is the stricter reading.
   */
  siteUrl?: string;
  /**
   * The stock library, for DRESS's placement step (INV-29, ADR-0020). Omitted,
   * no stock is placed and no store is called: the site renders exactly as it
   * did before stock existed. An empty library behaves the same way.
   */
  stock?: {
    readonly port: StockLibraryPort;
    /** The store key the tenant's media rows are written under. */
    readonly slug: string;
    /** ADR-0010's tenant identity. Defaults to the slug. */
    readonly seed?: string;
  };
}

export async function generateSite(
  facts: BusinessFacts,
  options: GenerateSiteOptions = {},
): Promise<GenerationResult> {
  const started = Date.now();
  const { models } = providers();
  let costUsd = 0;

  const planned = await models.structured({
    stage: "plan",
    system: PLAN_SYSTEM,
    user: planUser(facts),
    parse: (raw) => SitePlan.parse(raw),
  });
  costUsd += planned.costUsd;

  // Pages share a cached prompt prefix. That caching is the difference between
  // roughly eighteen cents and sixty cents per site.
  const written: SitePage[] = [];
  for (const spec of planned.value.pages) {
    const page = await models.structured({
      stage: "write",
      system: WRITE_SYSTEM,
      user: writeUser(facts, planned.value, spec),
      parse: (raw) => SitePage.parse(raw),
      cachePrefix: WRITE_SYSTEM,
    });
    costUsd += page.costUsd;
    written.push(page.value);
  }

  // DRESS: page composition. The standard close on a page WRITE left without
  // one, and the neutral reviews heading on service pages. No model is asked;
  // the gate below judges, and the caller stores, exactly these pages.
  const pages = composePages(written, facts, planned.value);

  // DRESS: stock placement. Design data and the tenant's identity pick; no
  // model is asked anything. INV-29, ADR-0020 decision 3.
  const placement: StockPlacement = options.stock
    ? await placeStock(
        {
          pack: planned.value.pack,
          pages,
          facts,
          slug: options.stock.slug,
          seed: options.stock.seed ?? options.stock.slug,
        },
        options.stock.port,
      )
    : { images: [], media: [], skipped: [] };

  const surface = options.surface ?? "preview";
  const qa = runQaGate(pages, facts, planned.value.pack, options.proof, surface);
  qa.findings.push(...checkPlanFit(planned.value));
  qa.findings.push(...checkPlacedStock(placement.images, pages, facts, planned.value.pack));

  // QA over what will be served: every page rendered with its stock and
  // gated for image hosts (S2), stock placement in the markup (S5) and the
  // band's placement and media row. The caller renders again to store; the
  // inputs that decide an image URL are the same ones passed here.
  const rendered = pages.map((page) => ({
    path: page.path,
    html: renderSite({
      facts,
      plan: planned.value,
      pages,
      activePath: page.path,
      siteUrl: options.siteUrl ?? "https://preview.invalid",
      ...(options.proof ? { proof: options.proof } : {}),
      previewBanner: surface === "preview",
      stock: placement.images,
    }),
  }));
  qa.findings.push(
    ...gateRenderedSite(rendered, {
      ...(options.siteUrl ? { siteUrl: options.siteUrl } : {}),
      stock: placement.images,
      media: placement.media,
    }),
  );
  qa.passed = qa.findings.every((f) => f.severity !== "blocker");

  return { plan: planned.value, pages, qa, stock: placement.images, stockSkipped: placement.skipped, costUsd, ms: Date.now() - started };
}
