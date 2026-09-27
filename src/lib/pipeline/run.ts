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
import { THEME_IDS, type ThemeId } from "@/lib/design/themes";
import type { PresentationRecord } from "@/lib/design/variation";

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
  /**
   * Present only when the run was pinned (`GenerateSiteOptions.pin`): the
   * pinned presentation, verbatim, which the rendered gate drew with. Store
   * this as the candidate's `inputs.presentation`; never re-derive it. Absent
   * on an unpinned run, so an unpinned result is exactly what it was before
   * the pin existed.
   */
  presentation?: PresentationRecord;
}

/**
 * The look of an already served site, held fixed across a regenerate. INV-20:
 * a claimed customer's look does not change on a regenerate. ADR-0023
 * decision 6.
 *
 * One field on purpose. The served `inputs.presentation` already carries its
 * theme id, so a separate theme field could only ever disagree with it.
 */
export interface GenerationPin {
  /**
   * The served site's `inputs.presentation`, passed verbatim. Its `theme`
   * replaces the theme PLAN chose, before WRITE runs, so WRITE, DRESS, plan
   * fit and the whole QA gate see only the pinned theme. Its accent, motif and
   * rhythm ids are reused as they are: not re-derived, not validated against
   * the current option sets (the renderer's INV-20 fallback covers a retired
   * option id). An unknown theme id refuses with `GenerationPinError`.
   */
  readonly presentation: PresentationRecord;
}

/**
 * `unknown_theme`: the pinned theme id is not in `THEME_IDS`.
 * `malformed_presentation`: accent, motif or rhythm is not a string, so the
 * record cannot be reused verbatim.
 */
export type GenerationPinErrorKind = "unknown_theme" | "malformed_presentation";

/**
 * A pin the pipeline will not honor. Thrown before any model call, so a
 * refused pin spends nothing. Never a fallback to the model's choice or to a
 * default theme: a regenerate that cannot keep the served look must not run.
 */
export class GenerationPinError extends Error {
  readonly name = "GenerationPinError";
  readonly kind: GenerationPinErrorKind;
  /** The pinned theme id, as given. A design id, safe to log. */
  readonly theme: string;
  constructor(kind: GenerationPinErrorKind, theme: string) {
    super(
      kind === "unknown_theme"
        ? `Pinned theme "${theme}" is not a known theme (${THEME_IDS.join(", ")}). Refusing; the served look cannot be kept.`
        : `Pinned presentation for theme "${theme}" is missing an accent, motif or rhythm id. Refusing; the served look cannot be kept.`,
    );
    this.kind = kind;
    this.theme = theme;
  }
}

export function isGenerationPinError(value: unknown): value is GenerationPinError {
  return value instanceof GenerationPinError;
}

function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value);
}

/**
 * Validate a pin and take a snapshot of it, so a caller mutating its own
 * record while the run is in flight cannot change what was pinned.
 */
function acceptPin(pin: GenerationPin): PresentationRecord {
  const record = pin.presentation as Partial<Record<keyof PresentationRecord, unknown>> | undefined;
  const themeId = record?.theme;
  if (!isThemeId(themeId)) throw new GenerationPinError("unknown_theme", String(themeId));
  const { accent, motif, rhythm } = record ?? {};
  if (typeof accent !== "string" || typeof motif !== "string" || typeof rhythm !== "string") {
    throw new GenerationPinError("malformed_presentation", themeId);
  }
  return { theme: themeId, accent, motif, rhythm };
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
  /**
   * Keep a served site's look (ADR-0023 decision 6, INV-20). Applied after
   * PLAN: the plan's theme is overwritten with the pinned one before WRITE,
   * DRESS, plan fit and the QA gate, and the rendered gate draws with the
   * pinned presentation. Omitted, the run is exactly the unpinned pipeline.
   */
  pin?: GenerationPin;
}

export async function generateSite(
  facts: BusinessFacts,
  options: GenerateSiteOptions = {},
): Promise<GenerationResult> {
  const started = Date.now();
  // A refused pin refuses here, before the first model call spends anything.
  const pinned = options.pin ? acceptPin(options.pin) : undefined;
  const { models } = providers();
  let costUsd = 0;

  const modelPlan = await models.structured({
    stage: "plan",
    system: PLAN_SYSTEM,
    user: planUser(facts),
    parse: (raw) => SitePlan.parse(raw),
  });
  costUsd += modelPlan.costUsd;
  // The pin, applied after PLAN and before everything that reads the plan.
  // The model's theme choice is discarded, not merged; plan fit below judges
  // the pinned theme against the pack, so a pin the pack does not allow fails
  // the gate rather than being quietly swapped for one it does.
  const planned = pinned ? { ...modelPlan, value: { ...modelPlan.value, theme: pinned.theme } } : modelPlan;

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
      ...(pinned ? { presentation: pinned } : {}),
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

  return {
    plan: planned.value,
    pages,
    qa,
    stock: placement.images,
    stockSkipped: placement.skipped,
    costUsd,
    ms: Date.now() - started,
    ...(pinned ? { presentation: { ...pinned } } : {}),
  };
}
